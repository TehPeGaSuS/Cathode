// ─── Image lightbox ──────────────────────────────────────────────────────────
// Tapping an inline image shows it full screen over the chat instead of
// leaving for a new tab. Tap the image to switch between "fit" and actual
// size; close with ×, Esc, the back button, a tap on the backdrop or a
// swipe down. "Open original" still opens it in a new tab.
import { overlayOpened, overlayClosed } from './layout.js';

let box = null;

function hide() {
  if (!box) return;
  box.remove();
  box = null;
  document.removeEventListener('keydown', onKey, true);
}

export function closeLightbox() {
  if (!box) return;
  hide();
  overlayClosed('lightbox');
}

function onKey(e) {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeLightbox(); }
}

export function openLightbox(url) {
  closeLightbox();
  box = document.createElement('div');
  box.className = 'lightbox';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', 'Image');

  const bar  = document.createElement('div');
  bar.className = 'lightbox-bar';
  const open = document.createElement('a');
  open.href = url; open.target = '_blank'; open.rel = 'noopener noreferrer';
  open.textContent = 'Open original ↗';
  const close = document.createElement('button');
  close.type = 'button'; close.className = 'lightbox-close';
  close.setAttribute('aria-label', 'Close'); close.textContent = '×';
  close.addEventListener('click', closeLightbox);
  bar.append(open, close);

  const stage = document.createElement('div');
  stage.className = 'lightbox-stage';
  const img = document.createElement('img');
  img.src = url; img.alt = 'image';
  img.addEventListener('click', e => { e.stopPropagation(); stage.classList.toggle('actual'); });
  stage.appendChild(img);
  stage.addEventListener('click', e => { if (e.target === stage) closeLightbox(); });

  // Swipe down to close (only when the image isn't zoomed to actual size)
  let y0 = null;
  stage.addEventListener('touchstart', e => {
    y0 = (e.touches.length === 1 && !stage.classList.contains('actual')) ? e.touches[0].clientY : null;
  }, { passive: true });
  stage.addEventListener('touchmove', e => {
    if (y0 == null) return;
    const dy = Math.max(0, e.touches[0].clientY - y0);
    img.style.transform = `translateY(${dy}px)`;
    img.style.opacity   = String(Math.max(0.3, 1 - dy / 400));
  }, { passive: true });
  stage.addEventListener('touchend', e => {
    if (y0 == null) return;
    const dy = e.changedTouches[0].clientY - y0;
    y0 = null;
    if (dy > 90) closeLightbox();
    else { img.style.transform = ''; img.style.opacity = ''; }
  });

  box.append(bar, stage);
  document.body.appendChild(box);
  document.addEventListener('keydown', onKey, true);
  overlayOpened('lightbox', hide);
  close.focus();
}
