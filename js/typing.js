// ─── Typing notifications (WeeChat ≥ 5.0.0) ──────────────────────────────────
// Incoming: typing_nick_changed / typing_buffer_reset events (sync typing:true)
// fill buf.typing (nick → state); the active buffer shows "x is typing…".
// Outgoing: POST /api/typing while the user types a message (not a /command).
// WeeChat only passes it on to IRC when irc.look.typing_status_self is on.
// Older relays answer 404, which turns sending off for the session.
import { state } from './state.js';
import { parseId } from './connection.js';

const el = id => document.getElementById(id);
const RESEND_MS = 3000;   // "active" must be repeated, every 3 s recommended
const STALE_MS  = 30000;  // drop an "active" nick we never heard "done" from

let unsupported = false;
let lastSent    = 0;
let sentState   = 'done';
let sentBuffer  = null;

export function typingUnsupported() { unsupported = true; }
export function resetTypingSupport() { unsupported = false; sentState = 'done'; sentBuffer = null; }

export function onTypingNick(rawId, body) {
  const b = state.buffers.get(parseId(rawId));
  if (!b || !body || !body.nick) return;
  b.typing = b.typing || {};
  if (body.state === 'done') delete b.typing[body.nick];
  else b.typing[body.nick] = { state: body.state, at: Date.now() };
  if (state.activeBufferId === b.id) renderTyping();
}

export function onTypingReset(rawId) {
  const b = state.buffers.get(parseId(rawId));
  if (!b) return;
  b.typing = {};
  if (state.activeBufferId === b.id) renderTyping();
}

export function renderTyping() {
  const bar = el('typing-bar');
  if (!bar) return;
  const b   = state.buffers.get(state.activeBufferId);
  const now = Date.now();
  const who = b && b.typing
    ? Object.entries(b.typing)
        .filter(([, t]) => t.state === 'active' && now - t.at < STALE_MS)
        .map(([nick]) => nick)
    : [];
  bar.textContent = !who.length ? ''
    : who.length === 1 ? `${who[0]} is typing…`
    : who.length <= 3 ? `${who.slice(0, -1).join(', ')} and ${who.at(-1)} are typing…`
    : 'Several people are typing…';
  bar.classList.toggle('show', who.length > 0);
}
setInterval(renderTyping, 5000);   // expire stale "active" entries

function send(buf, st, wsSend) {
  if (unsupported || !buf) return;
  wsSend({ request: 'POST /api/typing', request_id: 'typing',
           // buffer_name: ids are kept as strings (too big for a JS number)
           // and the API wants an integer there
           body: { buffer_name: buf.name, state: st } });
  sentState  = st;
  sentBuffer = buf.id;
  lastSent   = Date.now();
}

// Call on every input change
export function onInputTyping(wsSend) {
  const buf  = state.buffers.get(state.activeBufferId);
  const text = el('chat-input').value;
  const isMsg = text.trim() !== '' && !(text.startsWith('/') && !text.startsWith('//'));
  if (sentBuffer != null && sentBuffer !== state.activeBufferId && sentState === 'active')
    send(state.buffers.get(sentBuffer), 'done', wsSend);
  if (!buf || (buf.local_variables || {}).type === 'server') return;
  if (isMsg) {
    if (sentState !== 'active' || Date.now() - lastSent >= RESEND_MS) send(buf, 'active', wsSend);
  } else if (sentState === 'active') {
    send(buf, 'done', wsSend);
  }
}

// Call right after a message was sent from the input
export function onInputSent(buf, text, wsSend) {
  if (sentState !== 'active' || !buf) return;
  send(buf, text.startsWith('/') && !text.startsWith('//') ? 'done' : 'sent', wsSend);
}
