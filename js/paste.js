// ─── Long pastes and multi-line copy ─────────────────────────────────────────
import { state } from './state.js';
import { wsSend } from './connection.js';
import { openSheet } from './sheet.js';
import { uploadAvailable, uploadFile } from './upload.js';

const el = id => document.getElementById(id);
const stripAnsi = s => (s || '').replace(/\x1b\[[0-9;]*m/g, '');
const FLOOD_LINES = 10;

// The input is a single-line box: a pasted text with line breaks would be
// squashed into one line. Ask what to do with it instead.
function onPaste(e) {
  const text = e.clipboardData?.getData('text/plain') || '';
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  while (lines.length && !lines[0].trim()) lines.shift();
  if (lines.length < 2) return;            // one line: normal paste
  e.preventDefault();
  const input = el('chat-input');
  const at    = [input.selectionStart, input.selectionEnd];
  const buf   = state.buffers.get(state.activeBufferId);
  const sendable = lines.filter(l => l.trim());
  const items = [];
  if (buf) items.push({
    icon: '↵', label: `Send ${sendable.length} lines`,
    hint: sendable.length > FLOOD_LINES ? 'may flood the channel' : 'one message each',
    danger: sendable.length > FLOOD_LINES,
    onSelect: () => sendLines(buf, sendable),
  });
  if (uploadAvailable()) items.push({
    icon: '⇪', label: 'Upload as a text file', hint: 'sends a link instead',
    onSelect: () => uploadFile(new File([lines.join('\n') + '\n'], 'paste.txt', { type: 'text/plain' })),
  });
  items.push({
    icon: '⎯', label: 'Paste as one line',
    onSelect: () => insert(input, at, lines.map(l => l.trim()).filter(Boolean).join(' ')),
  });
  openSheet({ title: `Paste ${lines.length} lines?`, subtitleHtml: preview(lines), items });
}

function preview(lines) {
  const esc = s => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const shown = lines.slice(0, 4).map(l => esc(l.length > 80 ? l.slice(0, 80) + '…' : l));
  if (lines.length > 4) shown.push(`… ${lines.length - 4} more`);
  return `<span class="sheet-meta paste-preview">${shown.join('<br>')}</span>`;
}

function insert(input, [s, e], text) {
  input.value = input.value.slice(0, s) + text + input.value.slice(e);
  input.focus();
  input.selectionStart = input.selectionEnd = s + text.length;
}

// Each line as text: a line starting with "/" is doubled so it is sent as
// a message, not run as a command.
function sendLines(buf, lines) {
  wsSend(lines.map(l => ({
    request: 'POST /api/input',
    body: { buffer_name: buf.name, command: l.startsWith('/') ? '/' + l : l },
  })));
}

// Copying a selection that spans several messages gives one clean line per
// message ("12:34 <nick> text") instead of the columns and button labels.
function onCopy(e) {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return;
  const box   = el('messages');
  const range = sel.getRangeAt(0);
  if (!box.contains(range.commonAncestorContainer)) return;
  const seen = new Set(), out = [];
  for (const row of box.querySelectorAll('.msg-row')) {
    if (!row._line || !range.intersectsNode(row) || seen.has(row._line)) continue;
    seen.add(row._line);
    out.push(row._line);
  }
  if (out.length < 2) return;              // within one message: the browser's copy
  const text = out.map(line => {
    const time = row0Time(line);
    const pfx  = stripAnsi(line.prefix).trim();
    const nick = (line.tags || []).some(t => t.startsWith('nick_')) && !/^[-=<>*]+$/.test(pfx) ? `<${pfx}>` : pfx;
    return [time, nick, stripAnsi(line.message)].filter(Boolean).join(' ');
  }).join('\n');
  e.clipboardData.setData('text/plain', text);
  e.preventDefault();
}

function row0Time(line) {
  if (!line.date) return '';
  const d = new Date(line.date);
  return isNaN(d) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function initPaste() {
  el('chat-input').addEventListener('paste', onPaste);
  document.addEventListener('copy', onCopy);
}
