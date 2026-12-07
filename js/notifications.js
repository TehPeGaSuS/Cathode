import { state } from './state.js';
import { notificationsEnabled } from './settings.js';

export function maybeNotify(buf, line, activateBufferFn) {
  if (!line) return;
  const wantPopup = notificationsEnabled();   // Settings → Notifications
  const wantSound = state.settings.sound === true;
  if (!wantPopup && !wantSound) return;

  // Buffer-level notify gate.
  // WeeChat's buffer.notify setting only gates the hotlist — it does NOT affect
  // line.highlight or line.notify_level, so we implement our own gate here.
  // WeeChat ≥ 5.0.0 sends buffer.notify (none/highlight/message/all); older
  // relays don't, and then the notifyServerBuffers config flag is used.
  const lv   = buf.local_variables || {};
  const type = lv.type || '';
  const cfg  = window.CATHODE_CONFIG || {};
  if (buf.notify === 'none') return;
  if (buf.notify === undefined && type === 'server' && cfg.notifyServerBuffers === false) return;

  // Detect highlight — check all three sources WeeChat may use
  const tags      = Array.isArray(line.tags) ? line.tags : [];
  const isHL      = line.highlight
    || (line.notify_level >= 3)
    || tags.includes('notify_highlight');
  const isPrivate = (line.notify_level === 2)
    || tags.includes('notify_private');

  if (!isHL && !isPrivate) return;
  if (buf.notify === 'highlight' && !isHL && !isPrivate) return;

  // Suppress only when tab is visible AND the user is on this exact buffer
  const focused = document.visibilityState === 'visible'
    && state.activeBufferId === buf.id;
  if (focused) return;
  if (wantSound) beep();
  if (!wantPopup) return;

  const bufName   = buf.short_name || buf.name || '?';
  const stripAnsi = s => (s || '').replace(/\x1b\[[0-9;]*m/g, '').trim();
  const prefix    = stripAnsi(line.prefix);
  const body      = stripAnsi(line.message);
  const title     = isPrivate ? `PM from ${prefix}` : `${prefix} in ${bufName}`;

  const n = new Notification(title, {
    body,
    icon: 'apple-touch-icon.png',
    tag:  `cathode-${buf.id}`,  // collapses repeated pings from same buffer
  });
  n.onclick = () => {
    window.focus();
    activateBufferFn(buf.id);
    n.close();
  };
}

// "Hot" buffers, as in weechat-android's bell: highlights, plus private
// messages with anything unread. Ordered by buffer number.
export function hotBuffers() {
  return [...state.buffers.values()]
    .filter(b => b.id !== state.activeBufferId
      && (b.highlight > 0 || ((b.local_variables || {}).type === 'private' && b.unread > 0)))
    .sort((a, b) => a.number - b.number);
}

export function updateTitle() {
  let total = 0;
  for (const buf of state.buffers.values()) total += buf.highlight;
  document.title = total > 0 ? `(${total}) Cathode` : 'Cathode';

  const hot = hotBuffers();
  const btn = document.getElementById('hot-btn');
  if (btn) {
    btn.style.display = hot.length ? '' : 'none';
    btn.querySelector('.hot-count').textContent = hot.length;
    btn.title = hot.length ? `Go to ${hot[0].short_name || hot[0].name}` : '';
  }
  // Dot on ☰: something outside the current buffer wants attention
  const anyUnread = [...state.buffers.values()].some(b => b.id !== state.activeBufferId && b.unread > 0);
  const dot = document.getElementById('drawer-dot');
  if (dot) dot.className = hot.length ? 'hot' : anyUnread ? 'unread' : '';
}

// ─── Sound ───────────────────────────────────────────────────────────────────
// A short two-tone chime made with WebAudio (no sound file to ship), at most
// once every 2 s so a burst of messages doesn't turn into a buzz.
let audioCtx = null, lastBeep = 0;
function beep() {
  const now = Date.now();
  if (now - lastBeep < 2000) return;
  lastBeep = now;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const t = audioCtx.currentTime;
    for (const [freq, at] of [[880, 0], [1320, 0.12]]) {
      const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t + at);
      gain.gain.exponentialRampToValueAtTime(0.15, t + at + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.18);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t + at); osc.stop(t + at + 0.2);
    }
  } catch {}
}
