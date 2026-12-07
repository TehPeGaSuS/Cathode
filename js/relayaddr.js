// ─── Relay address ───────────────────────────────────────────────────────────
// HOST takes the host and, optionally, the path a reverse proxy serves the
// relay under; the port always comes from the PORT field:
//   relay.example.com         192.168.0.1          [2001:db8::1]   2001:db8::1
//   relay.example.com/weechat 192.168.0.1/weechat  [2001:db8::1]/weechat
// Cathode builds the URL itself: wss://<host>:<port><path>/api

// → { host, port, path } or { error }
export function parseRelay(hostRaw, portRaw) {
  const raw = (hostRaw || '').trim();
  if (!raw) return { error: 'Host is required.' };
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw))
    return { error: 'Leave out the scheme (ws://, https://…): type only the host, e.g. relay.example.com/weechat. Use the TLS box for wss://.' };
  let host, path, m;
  if ((m = raw.match(/^\[([0-9a-fA-F:.]+)\](\/.*)?$/))) {
    [, host, path] = m;                           // [IPv6] or [IPv6]/path
  } else if (/^\[[^\]]*\]:/.test(raw) || /^[^:/[\]\s]+:\d*(\/.*)?$/.test(raw)) {
    return { error: 'Put the port in the PORT field, not in HOST.' };
  } else if ((m = raw.match(/^([0-9a-fA-F]*:[0-9a-fA-F:.]*:[0-9a-fA-F:.]*)(\/.*)?$/))) {
    [, host, path] = m;                           // bare IPv6, optional path
  } else if ((m = raw.match(/^([^\s:/[\]]+)(\/.*)?$/))) {
    [, host, path] = m;
  } else {
    return { error: 'That host doesn\'t look right. Examples: relay.example.com, relay.example.com/weechat, [2001:db8::1].' };
  }
  const port = parseInt(portRaw, 10);
  if (!port || port < 1 || port > 65535) return { error: 'Port is required.' };
  path = (path || '').replace(/\/+$/, '').replace(/\/api$/, '');   // "/weechat/api" → "/weechat"
  return { host, port, path };
}

// Base URL without /api, e.g. wss://relay.example.com:443/weechat
export function relayBase({ host, port, path }, scheme) {
  const h = host.includes(':') ? `[${host}]` : host;
  return `${scheme}://${h}:${port}${path || ''}`;
}
