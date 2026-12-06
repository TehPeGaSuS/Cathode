// ─── Relay authentication + remembered-password storage ──────────────────────
//
// Login: POST /api/handshake (no auth needed) tells which hash algorithms the
// relay accepts and whether TOTP is on. Cathode then sends
// hash:<algo>:<timestamp>:… so the password itself never crosses the wire or
// lands in a proxy log (WeeChat's docs warn that proxies may log the
// Sec-WebSocket-Protocol header). A hashed login expires after
// relay.network.time_window seconds (default 5), so the device clock must be
// roughly right.
//
// Storage: a remembered password is AES-GCM encrypted with a key that is
// generated in the browser, marked non-extractable and kept in IndexedDB.
// localStorage only ever holds ciphertext, and the key's raw bytes can't be
// read out, not even by script on this page. Script running on Cathode's
// origin could still ask the browser to decrypt, so this protects against
// storage dumps, backups and synced profiles, not against XSS.
//
// Both need WebCrypto, which browsers only offer on HTTPS or localhost. On a
// plain-HTTP LAN page Cathode falls back to plain-text login and refuses to
// remember the password.

const PREFERRED = ['pbkdf2+sha512', 'pbkdf2+sha256', 'sha512', 'sha256', 'plain'];

export const cryptoAvailable = () => !!(globalThis.crypto && crypto.subtle);

// → { algo, iterations, totp } ; algo is null when the relay allows nothing we
// can do. Throws on a network error (relay unreachable, bad cert, …).
export async function handshake(host, port, tls) {
  const hostFmt = (host.includes(':') && !host.startsWith('[')) ? `[${host}]` : host;
  const offer   = cryptoAvailable() ? PREFERRED : ['plain'];
  const ctrl    = new AbortController();
  const timer   = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(`${tls ? 'https' : 'http'}://${hostFmt}:${port}/api/handshake`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password_hash_algo: offer }),
      signal: ctrl.signal,
    });
    const j = await res.json();
    return {
      algo:       j.password_hash_algo || null,
      iterations: j.password_hash_iterations || 100000,
      totp:       !!j.totp,
    };
  } finally {
    clearTimeout(timer);
  }
}

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

function b64url(str) {
  // WeeChat compares bytes against the UTF-8 password, so encode as UTF-8
  // first (btoa alone throws on non-Latin-1 chars)
  let bin = '';
  for (const b of new TextEncoder().encode(str)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

// Value for the base64url.bearer.authorization.weechat.<…> subprotocol
export async function buildAuth(pw, hs) {
  const enc = new TextEncoder();
  const ts  = String(Math.floor(Date.now() / 1000));
  switch (hs.algo) {
    case 'plain':
      return b64url('plain:' + pw);
    case 'sha256':
    case 'sha512': {
      const h = await crypto.subtle.digest(hs.algo === 'sha256' ? 'SHA-256' : 'SHA-512',
                                           enc.encode(ts + pw));
      return b64url(`hash:${hs.algo}:${ts}:${hex(h)}`);
    }
    case 'pbkdf2+sha256':
    case 'pbkdf2+sha512': {
      const sha  = hs.algo.endsWith('256') ? 'SHA-256' : 'SHA-512';
      const key  = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
      const bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', hash: sha, salt: enc.encode(ts), iterations: hs.iterations },
        key, sha === 'SHA-256' ? 256 : 512);
      return b64url(`hash:${hs.algo}:${ts}:${hs.iterations}:${hex(bits)}`);
    }
    default:
      throw new Error('The relay allows no login method Cathode supports '
        + '(check relay.network.password_hash_algo; on plain-HTTP pages only "plain" works).');
  }
}

// ─── Encrypted remembered password ───────────────────────────────────────────
const DB = 'cathode', STORE = 'keys', KEY_ID = 'pass';

function idb(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx  = open.result.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => { open.result.close(); resolve(req.result); };
      tx.onerror    = () => { open.result.close(); reject(tx.error); };
    };
  });
}

async function storageKey(create) {
  let key = await idb('readonly', s => s.get(KEY_ID));
  if (!key && create) {
    key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 },
                                          /* extractable */ false, ['encrypt', 'decrypt']);
    await idb('readwrite', s => s.put(key, KEY_ID));
  }
  return key || null;
}

const toB64   = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const fromB64 = s   => Uint8Array.from(atob(s), c => c.charCodeAt(0));

// → { iv, ct } (base64) to keep in settings
export async function sealPassword(pw) {
  const key = await storageKey(true);
  const iv  = crypto.getRandomValues(new Uint8Array(12));
  const ct  = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(pw));
  return { iv: toB64(iv), ct: toB64(ct) };
}

// → password, or null if it can't be decrypted (key gone, data cleared, …)
export async function openPassword(sealed) {
  try {
    const key = await storageKey(false);
    if (!key || !sealed) return null;
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(sealed.iv) }, key, fromB64(sealed.ct));
    return new TextDecoder().decode(pt);
  } catch { return null; }
}

export async function forgetPassword() {
  try { await idb('readwrite', s => s.delete(KEY_ID)); } catch {}
}
