import { parseRelay, relayBase } from './relayaddr.js';
import { state, saveSettings, BLOCKED_PORTS } from './state.js';
import { applyPrefixWidth, sysMsg } from './chat.js';
import { updateWakeLock } from './wakelock.js';
import {
  onBufOpened, onBufUpdated, onBufCleared, onBufClosed,
  onLineAdded, onLineChanged, onNickAdded, onNickRemoved, onGroupChanged,
  onBufNumbers, onOlderLines, collectNicks, rebuildBufList, activateBuffer, clearBufList,
  onLineRemoved, onLinesFiltered, onRefetchedLines, allInWeechat, onHotlist } from './buffers.js';
import { onCompletion, completionFailed, resetCompletionSupport } from './input.js';
import { onCmdCompletion, cmdCompletionFailed, resetCmdPopupSupport } from './cmdpopup.js';
import { onTypingNick, onTypingReset, typingUnsupported, resetTypingSupport } from './typing.js';
import { handshake, buildAuth, cryptoAvailable, sealPassword, forgetPassword } from './auth.js';

const el = id => document.getElementById(id);

// ─── Reconnect state ──────────────────────────────────────────────────────────
const reconnect = {
  enabled:  false,   // set true after first successful connect; false on user disconnect
  timer:    null,
  backoff:  1000,    // ms, doubles each attempt up to MAX_BACKOFF
};
const MAX_BACKOFF  = 30_000;
const INIT_LINES   = 200;   // per buffer at connect; older ones on demand
const INITIAL_BACKOFF = 1_000;

// Periodic POST /api/ping: keeps idle reverse proxies (nginx
// proxy_read_timeout, …) from dropping a quiet connection, and detects a dead
// one — after a phone sleeps or hops from Wi-Fi to mobile data the socket can
// stay "open" for minutes with nothing arriving. Anything received counts as
// alive; no reply within PING_TIMEOUT means reconnect.
const PING_INTERVAL = 60_000;
const PING_TIMEOUT  = 20_000;
let pingTimer  = null;
let aliveTimer = null;
let lastRx     = 0;
let current    = null;   // { host, port, pass, tls } of the live/last connection

// ─── Float-safe ID parser ─────────────────────────────────────────────────────
// The relay sometimes sends buffer IDs as JSON floats (e.g. 1709932823649184.0).
// Parsing those as Number loses precision — parse as string when safe.
export function parseId(v) {
  if (v == null) return null;
  if (typeof v === 'string') return v;          // already a string key
  if (typeof v === 'number') return String(Math.round(v)); // float → integer string
  return String(v);
}

// JSON.parse loses precision on integers past 2^53 *before* parseId ever sees
// them (a plain `Number` conversion during tokenizing), so quoting large IDs
// in the raw text — for keys named "id" or ending in "_id" — before parsing
// is the only way to preserve them. Only touches `"...id":<digits>` value
// positions, so it can't misfire on numbers embedded in message/string content.
const ID_KEY_RE = /"([a-zA-Z_]*id)":(-?\d{16,})([,}\]])/g;
function preserveLargeIds(text) {
  return text.replace(ID_KEY_RE, '"$1":"$2"$3');
}

// ─── WebSocket send ───────────────────────────────────────────────────────────
export function wsSend(obj) {
  if (state.ws && state.ws.readyState === WebSocket.OPEN)
    state.ws.send(JSON.stringify(obj));
}

// ─── Connect ──────────────────────────────────────────────────────────────────
export function connect() {
  const relay = parseRelay(el('host').value, el('port').value);
  const pass  = el('password').value;
  const tls   = el('tls').checked;

  if (relay.error) return showConnError(relay.error);
  if (BLOCKED_PORTS.has(relay.port)) return showConnError(
    `Port ${relay.port} is blocked by browsers. Use a different port — e.g. 9000.`);

  reconnect.enabled = false;   // reset; re-enabled on first successful connect
  clearReconnectTimer();
  connectTo(relay, pass, tls);
}

// relay: { host, port, path } from parseRelay()
async function connectTo(relay, pass, tls) {
  current = { relay, pass, tls };
  const url      = relayBase(relay, tls ? 'wss' : 'ws') + '/api';
  const retrying = reconnect.enabled;

  hideConnError();
  setConnecting(true);

  // Ask the relay how to log in (hash algorithm, TOTP) on every attempt: a
  // hashed login carries a timestamp, so it can't be reused anyway.
  let hs, auth;
  try {
    hs = await handshake(relayBase(relay, tls ? 'https' : 'http'));
  } catch {
    if (retrying) { setConnecting(false); scheduleReconnect(relay, pass, tls); return; }
    failConnect(location.protocol === 'https:' && !tls
      ? 'Secure connection error — cannot connect to an unencrypted relay (ws://) from an HTTPS page.'
      : 'Could not reach the relay. Check host, port, TLS, and relay config.');
    return;
  }
  const totp = el('totp').value.trim();
  if (hs.totp) {
    el('totp-field').style.display = '';
    if (retrying) {
      // A one-time code can't be reused, so a reconnect needs the user
      reconnect.enabled = false;
      setConnecting(false);
      setStatus('disconnected', 'DISCONNECTED');
      resetToConnectScreen();
      showConnError('Connection lost. Enter a new one-time code to reconnect.');
      el('totp').focus();
      return;
    }
    if (!/^\d{6}$/.test(totp)) {
      failConnect('This relay needs a 6-digit one-time code (TOTP).');
      el('totp').focus();
      return;
    }
  }
  try {
    auth = await buildAuth(pass, hs);
  } catch (e) {
    reconnect.enabled = false;
    failConnect(e.message);
    return;
  }
  const protocols = ['api.weechat', `base64url.bearer.authorization.weechat.${auth}`];
  if (hs.totp) protocols.push(`totp.weechat.${totp}`);

  let ws;
  try {
    ws = new WebSocket(url, protocols);
  } catch (e) {
    setConnecting(false);
    showConnError(`Could not open WebSocket: ${e.message}`);
    return;
  }

  const timer = setTimeout(() => {
    ws.close();
    setConnecting(false);
    showConnError('Connection timed out. Check host, port, and relay config.');
  }, 8000);

  ws.onopen = () => {
    clearTimeout(timer);
    state.ws        = ws;
    state.connected = true;
    reconnect.enabled = true;
    reconnect.backoff = INITIAL_BACKOFF;
    el('totp').value = '';   // used up
    const rememberPass = el('remember-pass').checked && cryptoAvailable();
    // HOST is kept as typed (it may carry :port/path)
    Object.assign(state.settings, { host: el('host').value.trim(), port: el('port').value, tls, rememberPass });
    delete state.settings.pass;   // never kept in clear any more
    if (rememberPass) {
      sealPassword(pass)
        .then(sealed => { state.settings.passEnc = sealed; saveSettings(); })
        .catch(() => { delete state.settings.passEnc; saveSettings(); });
    } else {
      delete state.settings.passEnc;
      forgetPassword();
    }
    saveSettings();
    onConnected();
  };

  ws.onmessage = e => {
    lastRx = Date.now();
    let data;
    try { data = JSON.parse(preserveLargeIds(e.data)); } catch { return; }
    if (Array.isArray(data)) data.forEach(dispatch);
    else dispatch(data);
  };

  ws.onerror = () => {
    clearTimeout(timer);
    setConnecting(false);
    if (!reconnect.enabled) setStatus('disconnected', 'DISCONNECTED');
    if (location.protocol === 'https:' && !tls) {
      showConnError('Secure connection error — cannot connect to an unencrypted relay (ws://) from an HTTPS page.');
    } else if (!reconnect.enabled) {
      showConnError(hs.algo !== 'plain'
        ? 'Login refused or connection failed. Check the password; hashed logins also need this device\'s clock within relay.network.time_window seconds of the relay\'s.'
        : 'WebSocket error. Check host, port, TLS, and relay config.');
    }
  };

  ws.onclose = () => {
    clearTimeout(timer);
    stopPing();
    if (state.connected) onDisconnected(/* userInitiated */ false);
    // Also after a failed *re*connect attempt, or retrying would stop at one
    if (reconnect.enabled) scheduleReconnect(relay, pass, tls);
  };
}

function scheduleReconnect(relay, pass, tls) {
  clearReconnectTimer();
  const delay = reconnect.backoff;
  reconnect.backoff = Math.min(reconnect.backoff * 2, MAX_BACKOFF);
  setStatus('connecting', `RECONNECTING in ${Math.round(delay/1000)}s…`);
  reconnect.timer = setTimeout(() => {
    if (!reconnect.enabled) return;
    setStatus('connecting', 'RECONNECTING…');
    connectTo(relay, pass, tls);
  }, delay);
}

function clearReconnectTimer() {
  if (reconnect.timer) { clearTimeout(reconnect.timer); reconnect.timer = null; }
}

export function disconnect() {
  reconnect.enabled = false;
  clearReconnectTimer();
  // There is no "DELETE /api/sync" route; closing the socket (done in
  // onDisconnected) is enough for the relay to drop the sync.
  onDisconnected(/* userInitiated */ true);
}

function startPing() {
  stopPing();
  lastRx    = Date.now();
  pingTimer = setInterval(() => checkAlive(PING_TIMEOUT), PING_INTERVAL);
}

function stopPing() {
  if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
  clearTimeout(aliveTimer); aliveTimer = null;
}

function checkAlive(timeout) {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) return;
  const sent = Date.now();
  wsSend({ request: 'POST /api/ping', request_id: 'ping' });
  clearTimeout(aliveTimer);
  aliveTimer = setTimeout(() => { if (lastRx < sent) dropDeadConnection(); }, timeout);
}

// A dead socket can take minutes to report "close", so don't wait for it
function dropDeadConnection() {
  const ws = state.ws;
  if (!ws) return;
  ws.onclose = ws.onerror = ws.onmessage = null;
  stopPing();
  onDisconnected(/* userInitiated */ false);   // also closes the socket
  if (reconnect.enabled && current)
    scheduleReconnect(current.relay, current.pass, current.tls);
}

// Back from the background or the network came back: check the connection
// now instead of waiting for the next ping, and skip any pending back-off.
function onWake() {
  if (state.connected) { checkAlive(8_000); return; }
  if (reconnect.enabled && reconnect.timer && current) {
    clearReconnectTimer();
    reconnect.backoff = INITIAL_BACKOFF;
    setStatus('connecting', 'RECONNECTING…');
    connectTo(current.relay, current.pass, current.tls);
  }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') onWake(); });
window.addEventListener('online', onWake);

// ─── Message dispatch ─────────────────────────────────────────────────────────
function dispatch(msg) {
  if (!msg) return;
  if (msg.code === 0 && msg.event_name) { handleEvent(msg); return; }
  if (msg.code >= 400) { handleError(msg); return; }
  if (msg.request_id === 'init' && msg.body_type === 'buffers') { handleInit(msg); return; }
  if (msg.request_id === 'numbers' && msg.body_type === 'buffers') { onBufNumbers(msg.body); return; }
  if (msg.request_id === 'completion') { onCompletion(msg.body); return; }
  if (msg.request_id === 'cmdpopup')   { onCmdCompletion(msg.body); return; }
  if (msg.request_id === 'hotlist') { onHotlist(Array.isArray(msg.body) ? msg.body : []); return; }
  if (typeof msg.request_id === 'string' && msg.request_id.startsWith('older:')) {
    onOlderLines(msg.request_id.slice(6), msg.body_type === 'lines' ? msg.body : []);
    return;
  }
  if (typeof msg.request_id === 'string' && msg.request_id.startsWith('refetch:')) {
    onRefetchedLines(msg.request_id.slice(8), msg.body_type === 'lines' ? msg.body : []);
    return;
  }
}

function handleError(msg) {
  // POST /api/typing needs WeeChat ≥ 5.0.0: stop sending, quietly
  if (msg.request_id === 'typing') { if (msg.code === 404) typingUnsupported(); return; }
  if (msg.request_id === 'hotlist') return;   // counts just start at 0
  if (msg.request_id === 'completion') { completionFailed(msg.code); return; }
  if (msg.request_id === 'cmdpopup')   { cmdCompletionFailed(msg.code); return; }
  // Don't leave "fetching…" stuck if the older-lines request failed
  if (typeof msg.request_id === 'string' && msg.request_id.startsWith('older:'))
    onOlderLines(msg.request_id.slice(6), []);
  const detail = (msg.body && msg.body.error) || msg.message || 'error';
  sysMsg(null, `✗ ${msg.request || 'request'}: ${detail} (${msg.code})`);
}

// Buffer numbers shift without any event when a buffer is closed (WeeChat
// renumbers the following buffers silently), so re-read them.
function refreshNumbers() {
  wsSend({ request: 'GET /api/buffers', request_id: 'numbers' });
}

function handleEvent(msg) {
  switch (msg.event_name) {
    case 'buffer_opened':           onBufOpened(msg.body); break;
    case 'buffer_closed':           onBufClosed(msg.buffer_id); refreshNumbers(); break;
    case 'buffer_renamed':
    case 'buffer_title_changed':
    case 'buffer_modes_changed':
    case 'buffer_type_changed':
    case 'buffer_time_for_each_line_changed':
    case 'buffer_prefix_for_each_line_changed':
    case 'buffer_localvar_added':
    case 'buffer_localvar_changed':
    case 'buffer_localvar_removed':
    case 'buffer_moved':
    case 'buffer_merged':
    case 'buffer_unmerged':
    case 'buffer_hidden':
    case 'buffer_unhidden':
    case 'buffer_notify_changed':
    case 'buffer_day_change_changed': onBufUpdated(msg.body); break;
    case 'buffer_lines_filtered':   onBufUpdated(msg.body); onLinesFiltered(msg.buffer_id); break;
    case 'buffer_line_removed':     onLineRemoved(msg.buffer_id, msg.body); break;
    case 'typing_nick_changed':     onTypingNick(msg.buffer_id, msg.body); break;
    case 'typing_buffer_reset':     onTypingReset(msg.buffer_id); break;
    case 'buffer_cleared':          onBufCleared(msg.buffer_id); break;
    case 'buffer_line_added':       onLineAdded(msg.buffer_id, msg.body); break;
    case 'buffer_line_data_changed': onLineChanged(msg.buffer_id, msg.body); break;
    case 'nicklist_nick_added':
    case 'nicklist_nick_changed':   onNickAdded(msg.buffer_id, msg.body); break;
    case 'nicklist_nick_removing':  onNickRemoved(msg.buffer_id, msg.body); break;
    case 'nicklist_group_added':
    case 'nicklist_group_changed':
    case 'nicklist_group_removing': onGroupChanged(msg.buffer_id); break;
    case 'upgrade':                 sysMsg(null, '⟳ WeeChat upgrading…'); break;
    case 'upgrade_ended':           sysMsg(null, '✓ WeeChat upgrade complete.'); break;
    // Let the socket's own onclose handler run the normal close/reconnect
    // path instead of tearing down state here — a relay restart still
    // fires 'quit', and that shouldn't be treated as a user-initiated
    // disconnect that skips auto-reconnect.
    case 'quit':                    if (state.ws) state.ws.close(); break;
  }
}

// ─── Lifecycle ────────────────────────────────────────────────────────────────
function onConnected() {
  resetTypingSupport();
  resetCompletionSupport();
  resetCmdPopupSupport();
  setStatus('connected', 'CONNECTED');
  updateWakeLock();
  // No notification prompt here: it's switched on from Settings, by a tap
  // input: false — Cathode has its own input box; without it every keystroke
  // typed in the WeeChat terminal sends a full buffer object here.
  wsSend([
    { request: `GET /api/buffers?lines=-${INIT_LINES}&nicks=true&colors=ansi`, request_id: 'init' },
    // WeeChat's unread counts, so they survive a reload / reconnect
    { request: 'GET /api/hotlist', request_id: 'hotlist' },
    // typing: WeeChat ≥ 5.0.0, older relays ignore it
    { request: 'POST /api/sync', body: { nicks: true, input: false, typing: true, colors: 'ansi' } }
  ]);
  startPing();
}

function handleInit(msg) {
  // On auto-reconnect, come back to the buffer the user was on.
  const prevActive = state.buffers.get(state.activeBufferId);
  const prevName   = prevActive ? prevActive.name : null;
  state.buffers.clear();
  state.activeBufferId = null;
  const cfg = window.CATHODE_CONFIG || {};
  if (cfg.prefixAlignMax) {
    state.prefixAlignMax          = cfg.prefixAlignMax;
    state.settings.prefixAlignMax = cfg.prefixAlignMax;
  } else if (state.settings.prefixAlignMax) {
    state.prefixAlignMax = state.settings.prefixAlignMax;
  }
  for (const buf of (msg.body || [])) {
    const nicks = {};
    collectNicks(buf.nicklist_root, nicks);
    // Use parseId to handle float IDs from the relay
    const id = parseId(buf.id) ?? buf.id;
    const lines = buf.lines || [];
    state.buffers.set(id, { ...buf, id, lines, nicks, unread:0, highlight:0,
      ...readMarker(buf), allLoaded: lines.length < INIT_LINES || allInWeechat(buf, lines) });
  }
  setConnecting(false);
  el('disconnect-btn').style.display = '';
  applyPrefixWidth();
  showScreen('chat');
  rebuildBufList();
  state.scroll.pinned   = true;
  state.scroll.newCount = 0;
  const prev  = prevName && [...state.buffers.values()].find(b => b.name === prevName);
  const first = prev ? prev.id : state.buffers.keys().next().value;
  if (first != null) activateBuffer(first);
}

// "last_read_line_id" is -1 when there's no read marker; "first_line_not_read"
// then tells whether nothing has been read yet (marker before the first line)
// or everything has.
export function readMarker(buf) {
  const id = buf.last_read_line_id;
  return {
    lastReadId:       (id != null && id !== -1 && id !== '-1') ? parseId(id) : null,
    firstLineNotRead: !!buf.first_line_not_read,
  };
}

export function onDisconnected(userInitiated = true) {
  if (!state.connected && !state.ws) return;
  state.connected = false;
  updateWakeLock();   // let the screen sleep again
  if (state.ws) { try { state.ws.close(); } catch(_){} state.ws = null; }
  setStatus('disconnected', 'DISCONNECTED');
  el('disconnect-btn').style.display = 'none';
  // Only return to connect screen on explicit user disconnect or first-time failure
  // On auto-reconnect we stay on the chat screen showing the status
  if (userInitiated) resetToConnectScreen();
}

function resetToConnectScreen() {
  showScreen('connect');
  state.buffers.clear();
  state.activeBufferId  = null;
  state.scroll.pinned   = true;
  state.scroll.newCount = 0;
  clearBufList();
  el('messages').innerHTML    = '';
  el('nicklist').innerHTML    = '';
  const banner = document.getElementById('new-msg-banner');
  if (banner) banner.remove();
}

// ─── UI helpers (connection-screen) ──────────────────────────────────────────
function showConnError(msg) {
  el('conn-error').textContent   = msg;
  el('conn-error').style.display = 'block';
}
function failConnect(msg) {
  setConnecting(false);
  setStatus('disconnected', 'DISCONNECTED');
  showConnError(msg);
}
function hideConnError() { el('conn-error').style.display = 'none'; }

function setConnecting(on) {
  el('connect-btn').disabled    = on;
  el('connect-btn').textContent = on ? 'CONNECTING…' : 'CONNECT';
  if (on) setStatus('connecting', 'CONNECTING…');
}

function setStatus(s, text) {
  el('status-dot').className    = 'status-dot ' + s;
  el('status-text').textContent = text;
  // Phones hide the top bar on the chat screen; this strip carries the state
  const strip = el('conn-strip');
  strip.textContent = s === 'connected' ? '' : text;
  strip.className   = s === 'connected' ? '' : 'show ' + s;
}

function showScreen(name) {
  el('connect-screen').style.display = name === 'connect' ? '' : 'none';
  el('chat-screen').style.display    = name === 'chat'    ? '' : 'none';
  document.body.classList.toggle('chat-mode', name === 'chat');
}
