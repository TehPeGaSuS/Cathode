// ─── /command popup ──────────────────────────────────────────────────────────
// Typing "/" plus at least one letter or digit lists the matching commands
// (names from WeeChat's own completion, so aliases and script commands are
// there too); once a space follows the name, the command's syntax is shown.
// Descriptions and syntax come from js/commands.json, generated from
// WeeChat's docs by tools/gen-commands.py; commands it doesn't know (scripts,
// your own aliases) are listed by name only.
import { state } from './state.js';
import { wsSend } from './connection.js';

const el   = id => document.getElementById(id);
const esc  = s  => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
const LIST_RE = /^\/([a-zA-Z0-9]+)$/;
const HINT_RE = /^\/([a-zA-Z0-9]+)\s/;
const MAX_ROWS = 8;

let docs      = null;     // { commands, aliases } once loaded
let docsAsked = false;
let apiOk     = true;     // POST /api/completion available
let mode      = null;     // 'list' | 'hint' | null
let items     = [];       // names shown in list mode
let sel       = -1;
let dismissed = null;     // input value the user closed the popup on (Esc)
let timer     = null;
let reqVal    = null;     // input value the pending completion is for

function loadDocs() {
  if (docsAsked) return;
  docsAsked = true;
  fetch('js/commands.json').then(r => r.ok ? r.json() : null)
    .then(d => { docs = d; onCmdInput(); }).catch(() => {});
}

function lookup(name) {
  if (!docs) return null;
  const n = name.toLowerCase();
  if (Object.hasOwn(docs.commands, n)) return { ...docs.commands[n], name: n };
  if (Object.hasOwn(docs.aliases, n)) {
    const target = docs.aliases[n];
    const base   = target.replace(/^\//, '').split(/\s/)[0];
    const c      = Object.hasOwn(docs.commands, base) ? docs.commands[base] : null;
    return { p: 'alias', d: `alias for ${target}${c ? ' — ' + c.d : ''}`, s: c ? c.s : [], name: n };
  }
  return null;
}

export function hideCmdPopup() {
  const box = el('cmd-popup');
  if (box) { box.hidden = true; box.innerHTML = ''; }
  mode = null; items = []; sel = -1;
}

// Call on every input change
export function onCmdInput() {
  const val = el('chat-input').value;
  if (val === dismissed) return;
  dismissed = null;
  const list = val.match(LIST_RE);
  const hint = !list && val.match(HINT_RE);
  if (!list && !hint) { hideCmdPopup(); return; }
  loadDocs();
  if (hint) { showHint(hint[1]); return; }
  clearTimeout(timer);
  const buf = state.buffers.get(state.activeBufferId);
  if (!apiOk || !buf) { showList(localMatches(list[1])); return; }
  // WeeChat knows every command, alias and script command: ask it
  timer = setTimeout(() => {
    reqVal = val;
    wsSend({ request: 'POST /api/completion', request_id: 'cmdpopup',
             body: { buffer_name: buf.name, command: val } });
  }, 80);
}

function localMatches(stem) {
  if (!docs) return [];
  const s = stem.toLowerCase();
  return [...new Set([...Object.keys(docs.commands), ...Object.keys(docs.aliases)])]
    .filter(n => n.startsWith(s)).sort();
}

// Answer to the popup's POST /api/completion
export function onCmdCompletion(body) {
  const val = el('chat-input').value;
  if (val !== reqVal || val === dismissed) return;
  if (!body || body.context !== 'command') { hideCmdPopup(); return; }
  showList(Array.isArray(body.list) ? body.list : []);
}

export function cmdCompletionFailed(code) {
  if (code === 404) apiOk = false;
  const val = el('chat-input').value;
  const m   = val !== dismissed && val.match(LIST_RE);
  if (m) showList(localMatches(m[1]));
}
export function resetCmdPopupSupport() { apiOk = true; }

function box() {
  const b = el('cmd-popup');
  // Sit right above the input bar (and the typing line, when shown)
  const bar  = el('typing-bar').classList.contains('show') ? el('typing-bar') : el('inputbar');
  const main = b.offsetParent || b.parentElement;
  b.style.bottom = `${main.getBoundingClientRect().bottom - bar.getBoundingClientRect().top}px`;
  return b;
}

function showList(names) {
  items = names.slice(0, MAX_ROWS);
  if (!items.length) { hideCmdPopup(); return; }
  mode = 'list';
  if (sel >= items.length) sel = -1;
  const b = box();
  b.innerHTML = items.map((n, i) => {
    const d = lookup(n);
    return `<div class="cmd-row${i === sel ? ' sel' : ''}" role="option" data-i="${i}" aria-selected="${i === sel}">`
      + `<span class="cmd-name">/${esc(n)}</span>`
      + (d ? `<span class="cmd-desc">${esc(d.d)}</span>` : '')
      + `</div>`;
  }).join('') + (names.length > MAX_ROWS ? `<div class="cmd-more">+${names.length - MAX_ROWS} more — Tab cycles through all</div>` : '');
  b.hidden = false;
}

function showHint(name) {
  const d = lookup(name);
  if (!d || !d.s.length) { hideCmdPopup(); return; }
  mode = 'hint'; items = []; sel = -1;
  const b = box();
  b.innerHTML = `<div class="cmd-hint-desc"><span class="cmd-name">/${esc(d.name)}</span> ${esc(d.d)}</div>`
    + `<pre class="cmd-syntax">${esc(d.s.join('\n'))}</pre>`;
  b.hidden = false;
}

function pick(i) {
  const input = el('chat-input');
  input.value = `/${items[i]} `;
  input.selectionStart = input.selectionEnd = input.value.length;
  input.focus();
  input.dispatchEvent(new Event('input'));
}

// Keys while the popup is open; true when the key was used here
export function cmdPopupKey(e) {
  if (!mode) return false;
  if (e.key === 'Escape') {
    dismissed = el('chat-input').value;
    clearTimeout(timer);
    reqVal = null;
    hideCmdPopup();
    e.preventDefault(); e.stopPropagation();
    return true;
  }
  if (mode !== 'list') return false;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const n = items.length;
    sel = e.key === 'ArrowDown' ? (sel + 1) % n : (sel <= 0 ? n - 1 : sel - 1);
    showList(items);
    return true;
  }
  if (e.key === 'Enter' && sel >= 0) {
    e.preventDefault();
    pick(sel);
    return true;
  }
  return false;
}

export function initCmdPopup() {
  el('cmd-popup').addEventListener('mousedown', e => {
    const row = e.target.closest('.cmd-row');
    if (!row) return;
    e.preventDefault();          // keep focus (and the phone keyboard) in the input
    pick(Number(row.dataset.i));
  });
}
