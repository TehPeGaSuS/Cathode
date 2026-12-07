import { state } from './state.js';
import { rewriteOpeningCommand } from './actions.js';
import { activateBuffer } from './buffers.js';
import { onInputSent } from './typing.js';
import { wsSend } from './connection.js';
import { cmdPopupKey, hideCmdPopup } from './cmdpopup.js';

const el = id => document.getElementById(id);

// Emoji tab completion via emoji-mart SearchIndex.
// Lazily initialised on first use so it doesn't block startup.
let emojiSearchReady = false;
async function initEmojiSearch() {
  if (emojiSearchReady) return;
  if (!window.EmojiMart?.SearchIndex) return;
  try {
    const res  = await fetch('vendor/emoji-data.json');
    const data = await res.json();
    await EmojiMart.init({ data });
    emojiSearchReady = true;
  } catch (e) {
    console.warn('Emoji search init failed:', e);
  }
}

async function searchEmoji(stem) {
  await initEmojiSearch();
  if (!emojiSearchReady) return [];
  const results = await EmojiMart.SearchIndex.search(stem);
  return (results || []).map(e => e.skins[0].native + e.id);
}

const hist = { lines: [], pos: -1, draft: '' };
const tab  = { matches: [], pos: -1, stem: '' };
// WeeChat's own completion (POST /api/completion): the text before and after
// the word being completed stay fixed while Tab cycles through the list.
const wc   = { matches: [], pos: -1, head: '', tail: '', suffix: '', nickStart: false };
let completionApi = true;    // off after a 404 (relay without the resource)
let pendingTab    = null;    // { gen, val, caret } of the Tab waiting for an answer
const MAX_HIST_LINES = 500;

// Bumped on every keystroke so an in-flight async emoji search can tell,
// once it resolves, whether the user has typed/moved since it started.
let inputGeneration = 0;

// Sent messages, newest first, without repeats — for the "Recent messages"
// sheet (phone keyboards have no ↑ to walk the history)
export function recentMessages(max = 25) {
  return [...new Set(hist.lines)].slice(0, max);
}

export function sendInput(wsSend) {
  const buf  = state.buffers.get(state.activeBufferId);
  const text = el('chat-input').value.trim();
  if (!buf || !text) return;
  hist.lines.unshift(text);
  if (hist.lines.length > MAX_HIST_LINES) hist.lines.length = MAX_HIST_LINES;
  hist.pos    = -1;
  tab.matches = [];
  tab.pos     = -1;
  // /join and /query get -noswitch so WeeChat's own window doesn't move;
  // Cathode switches to the new buffer itself once it opens.
  const command = rewriteOpeningCommand(text, buf, activateBuffer);
  wsSend({ request: 'POST /api/input', body: { buffer_name: buf.name, command } });
  onInputSent(buf, text, wsSend);
  el('chat-input').value = '';
  hideCmdPopup();
}

export function onInputKey(e, wsSend) {
  if (e.key === 'Tab') {
    e.preventDefault();
    doTabComplete();
    return;
  }
  // Alt+↑/↓/A switch buffers (main.js): not history or popup keys
  if (e.altKey && !e.ctrlKey && !e.metaKey) return;
  if (cmdPopupKey(e)) return;
  inputGeneration++;
  if (e.key !== 'Shift') { tab.matches = []; tab.pos = -1; wc.matches = []; wc.pos = -1; pendingTab = null; }

  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendInput(wsSend);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (hist.pos === -1) hist.draft = el('chat-input').value;
    hist.pos = Math.min(hist.pos + 1, hist.lines.length - 1);
    if (hist.lines[hist.pos] !== undefined) el('chat-input').value = hist.lines[hist.pos];
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    hist.pos = Math.max(hist.pos - 1, -1);
    el('chat-input').value = hist.pos === -1 ? hist.draft : hist.lines[hist.pos];
  }
}

// For the mobile completion button — on-screen keyboards have no Tab key.
// A click blurs #chat-input before this runs, but selectionStart/End (read
// inside doTabComplete) survive a blur, and refocusing afterward restores
// the caret to wherever doComplete() left it and reopens the keyboard.
export function triggerTabComplete() {
  doTabComplete();
  el('chat-input').focus();
}

function doTabComplete() {
  const input  = el('chat-input');
  const val    = input.value;
  const caret  = input.selectionStart;
  const before = val.slice(0, caret);
  const tokenMatch = before.match(/(\S+)$/);
  const token  = tokenMatch ? tokenMatch[1] : '';

  // Still cycling through WeeChat's list from the previous Tab — unless the
  // text changed since without a key press (send button, paste, emoji…)
  if (wc.matches.length) {
    if (val === wc.written) { cycleWeechat(input); return; }
    wc.matches = []; wc.pos = -1;
  }

  const wantEmoji = token.startsWith(':') && token.length > 1;
  if (completionApi && !wantEmoji && val.trim()) {
    const buf = state.buffers.get(state.activeBufferId);
    if (!buf || pendingTab) return;
    pendingTab = { gen: inputGeneration, val, caret };
    // "position" counts characters, not UTF-16 units
    wsSend({ request: 'POST /api/completion', request_id: 'completion',
              body: { buffer_name: buf.name, command: val, position: [...before].length } });
    return;
  }
  if (!token) return;

  const lower = token.toLowerCase();

  if (tab.matches.length === 0 || tab.stem !== lower) {
    const buf = state.buffers.get(state.activeBufferId);
    if (!buf) return;

    const prevWord   = before.slice(0, before.length - token.length).trim().split(/\s+/).pop() || '';
    const wantChannel = token.startsWith('#') || prevWord.toLowerCase() === '/join';

    if (wantEmoji) {
      const stem = token.slice(1).replace(/:$/, '').toLowerCase();
      const gen  = inputGeneration;
      // Async: kick off search and return; next Tab press will use the results
      searchEmoji(stem).then(results => {
        // Bail if the user typed/moved the caret since this search started —
        // val/caret/before/token below would otherwise apply a completion
        // at a position the user has since left.
        if (gen !== inputGeneration || input.value !== val || input.selectionStart !== caret) return;
        tab.matches = results;
        tab.stem    = lower;
        tab.pos     = -1;
        if (results.length > 0) doComplete(input, val, caret, before, token);
      });
      return;  // first Tab fetches; subsequent Tab presses cycle
    }

    let candidates;
    if (wantChannel) {
      candidates = [...state.buffers.values()]
        .filter(b => {
          const lv = b.local_variables || {};
          return lv.type === 'channel' || (b.short_name || '').startsWith('#');
        })
        .map(b => b.short_name || b.name);
    } else {
      candidates = Object.values(buf.nicks || {}).map(n => n.name);
    }

    tab.matches = candidates.filter(c => c.toLowerCase().startsWith(lower));
    tab.matches.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    tab.pos  = -1;
    tab.stem = lower;
    if (tab.matches.length === 0) return;
  }

  doComplete(input, val, caret, before, token);
}

function doComplete(input, val, caret, before, token) {
  if (tab.matches.length === 0) return;
  tab.pos = (tab.pos + 1) % tab.matches.length;
  const match   = tab.matches[tab.pos];
  const isEmoji = /^\p{Emoji}/u.test(match);
  const insert  = isEmoji ? [...match][0] : match;
  const atStart = before.trimStart() === token;
  const isNick  = !insert.startsWith('#') && !isEmoji;
  const suffix  = (atStart && isNick) ? ': ' : ' ';
  const completed = before.slice(0, before.length - token.length) + insert + suffix;
  input.value = completed + val.slice(caret);
  input.selectionStart = input.selectionEnd = completed.length;
}

// ─── WeeChat completion ──────────────────────────────────────────────────────
// Answer to POST /api/completion: { context, base_word, position_replace,
// add_space, list }. position_replace is where the completed word starts.
export function onCompletion(body) {
  const req = pendingTab;
  pendingTab = null;
  const input = el('chat-input');
  if (!req || req.gen !== inputGeneration || input.value !== req.val) return;
  const list = (body && Array.isArray(body.list)) ? body.list : [];
  if (!list.length) return;
  const chars = [...req.val.slice(0, req.caret)];
  const start = chars.slice(0, body.position_replace ?? chars.length).join('').length;
  const buf   = state.buffers.get(state.activeBufferId);
  const nicks = new Set(Object.values((buf && buf.nicks) || {}).map(n => n.name));
  wc.matches  = list;
  wc.pos      = -1;
  wc.head     = req.val.slice(0, start);
  wc.suffix   = body.add_space === false ? '' : ' ';
  // Our suffix replaces a space already after the caret, never adds a second
  wc.tail     = wc.suffix ? req.val.slice(req.caret).replace(/^ /, '') : req.val.slice(req.caret);
  // "nick: " at the start of a message, like WeeChat's nick_completer
  wc.nickStart = start === 0 && body.context !== 'command' && !req.val.startsWith('/') ;
  wc.nicks    = nicks;
  cycleWeechat(input);
}

function cycleWeechat(input) {
  wc.pos = (wc.pos + 1) % wc.matches.length;
  const m      = wc.matches[wc.pos];
  const suffix = wc.nickStart && wc.nicks.has(m) ? ': ' : wc.suffix;
  const done   = wc.head + m + suffix;
  input.value  = done + wc.tail;
  input.selectionStart = input.selectionEnd = done.length;
  wc.written   = input.value;
}

// Relay without /api/completion (404) or a failed request
export function completionFailed(code) {
  const req = pendingTab;
  pendingTab = null;
  if (code !== 404) return;
  completionApi = false;
  // Redo this Tab with Cathode's own nick/channel completion
  if (req && req.gen === inputGeneration && el('chat-input').value === req.val) doTabComplete();
}
export function resetCompletionSupport() { completionApi = true; pendingTab = null; }
