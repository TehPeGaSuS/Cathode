> [!WARNING]
> This was **definitely** vibecoded. Use at your own risk.\
> That said, I've been using it almost daily without any major issues.

# Cathode

A terminal-style web client for [WeeChat](https://weechat.org/), using the
modern **API relay protocol** (WeeChat ≥ 4.5.0). No build step. No framework.
Drop three files on a web server and go.

---

## Features

- Real-time IRC via WeeChat's JSON/WebSocket relay API
- Terminal aesthetic — white on black (default) and black on white, togglable
- Buffer list, nicklist, message history, input with command history (↑/↓)
- ANSI colour rendering, URL linkification
- Warns on browser-blocked ports before you try to connect
- Self-signed cert helper (opens relay URL in a new tab to accept the warning)
- Zero dependencies, zero build step — plain HTML/CSS/ES-module JS

---

## Requirements

- **WeeChat ≥ 4.5.0** with the relay plugin enabled and the **api** protocol configured
  (the api relay exists since 4.3.0, but passing the password in the WebSocket
  subprotocol and batching requests — both used by Cathode — need 4.5.0)
- TOTP (`relay.network.totp_secret`) needs WeeChat ≥ 5.0.0, the first
  version that takes the one-time code in the WebSocket subprotocol (browsers
  can't set the `x-weechat-totp` header). With TOTP on, Cathode can't
  reconnect by itself: it asks for a new code after a drop
- Serve Cathode over HTTPS (or from localhost): the hashed login and the
  encrypted remembered password need the browser's WebCrypto, which isn't
  available on plain-HTTP pages. There Cathode falls back to a plain-text
  login and won't remember the password
- A web server to serve the three static files (nginx, Caddy, Apache, or even
  `python3 -m http.server`)
- A domain + TLS cert for production use (certbot/Let's Encrypt recommended)

---

## WeeChat relay setup

```
# Inside WeeChat:

# Load the relay plugin if not already loaded
/plugin load relay

# Set a relay password (required)
/set relay.network.password "your_strong_password_here"

# Create the API relay listener on port 9000
# Do NOT use port 6667/6697 — those are blocked by browsers
/relay add api 9000

# For TLS (recommended for non-localhost):
/relay add tls.api 9000

# Verify it's listening:
/relay listport
```

> **Port note:** Ports 6665–6669 and 6697 (the traditional IRC port range)
> are blocked by all major browsers. Use any other port — 9000 is a safe
> default.

---

## Everyday features

- **Typing notifications** _(WeeChat ≥ 5.0.0)_ — "alice is typing…" above
  the input, and your own typing is passed to WeeChat (it reaches IRC only if
  `irc.look.typing_status_self` is on)
- **Follows WeeChat ≥ 5.0.0 changes** — lines deleted from free-content
  buffers disappear, `/filter` changes reload the affected buffer, and
  notifications respect each buffer's notify level (`/buffer set notify …`)
- **Relay behind a web server** — HOST takes the host and, optionally,
  a path (`relay.example.com/weechat`, `[2001:db8::1]/weechat`); the port
  always goes in PORT. Cathode connects to `wss://host:port/path/api`, so a
  relay proxied on port 443 under a path works. *How to connect* on the
  login screen has examples
- **Connection links** — `?host=relay.example.com/weechat&port=443&tls=1`
  after Cathode's address fills the login form; bookmark it for borrowed
  machines. The password is never in the link
- **Disconnect and forget this device** — in the Disconnect menu: also
  wipes the relay address, settings and remembered password from this
  browser (shared or work computers)
- **Hide quiet buffers** (Settings → Messages) — channels and private
  chats with no message for a set time (60 min by default) leave the list
  and come back with their next message; joins/parts/quits don't count.
  Buffers with unread messages always stay
- **Sound** (Settings) — a short chime for highlights and private
  messages when you're not looking at that buffer
- **Tab completion by WeeChat** — Tab (or the TAB button on phones) asks
  WeeChat to complete, so commands, their arguments, option names, nicks
  and script commands complete exactly as in WeeChat; Tab again cycles.
  `:smile` + Tab still completes emoji. Relays without
  `/api/completion` fall back to Cathode's own nick/channel completion
- **Command popup** — typing `/` and at least one letter lists the
  matching commands with a short description (↑/↓ + Enter or a tap picks
  one); after the name and a space it shows the command's syntax. Esc
  closes it. The texts come from `js/commands.json`, generated from
  WeeChat's docs by `tools/gen-commands.py`
- **Previews side by side** — the images, videos and players of one
  message line sit in a row below its text, wrapping when they don't fit
  (two images per row on phones)
- **Image viewer** — tapping an inline image shows it full screen; tap it
  for actual size, close with ×, Esc, back or a swipe down
- **Pasting several lines** asks first: send them as separate messages
  (with a warning past 10 lines), upload them as a text file and send the
  link (when an upload host is set), or join them into one line
- **Copying several messages** gives one line per message, as
  `12:34 <nick> text`, without the time/nick columns or button labels
- **Topic** — copy it, or edit it on IRC channels (`/topic`), from the
  buffer's menu or by clicking the topic in the header. Editing works on
  plain text, so colours in the current topic are not kept
- **Unread counts from WeeChat** — on connect (and after a reload) every
  buffer starts with WeeChat's own hotlist counts instead of zero
- **Keyboard** — Ctrl+K jumps to a buffer (type, then Enter), Alt+↑/↓ go to
  the previous/next buffer, Alt+A to the next one with activity
  (highlights and private messages first)
- **Notifications per buffer** — long-press a buffer (or ⋮) →
  Notifications: all, messages, highlights only, or muted. It sets
  WeeChat's own `/buffer set notify`, so WeeChat and every client follow it
- **Day separators** — a dated line where the day changes (follows the
  buffer's WeeChat `day_change` setting)
- **Away nicks** dimmed in the nick list, when `irc.server.*.away_check` is
  on in WeeChat (it's off by default)
- **Older lines** — 200 lines per buffer are loaded on connect; scrolling to
  the top fetches 300 more at a time (or press *fetch more lines*)
- **Search** — ⋮ → Search on phones, SEARCH or Ctrl+Shift+F on desktop.
  Searches the loaded lines; `/regex/` works, `Aa` toggles case, ↑/↓ (Enter /
  Shift+Enter) step through matches from the newest
- **Connection watchdog** — a ping every minute; no answer within 20s, or
  coming back from the background / regaining network with a dead socket,
  triggers an immediate reconnect, so a phone that slept or changed network
  doesn't sit on a silent "connected" socket
- **Settings** — theme (System/Dark/Light), text size, timestamps
  (12:34:56, 12:34, hidden), nick width, `<nick>` brackets, hide filtered
  lines, dimmed joins/parts, whether reading in Cathode marks buffers read in WeeChat, and
  notifications (switched on here, so the browser asks for permission from a
  tap; on iPhone they need Cathode added to the Home Screen)
- **Show images & videos automatically** (Settings, off by default) — embeds
  linked images/videos as they arrive. They load straight from the linked
  site, which sees your IP address; with it off they only load when you
  press *Show Image* / *Show Video*
- **Streaming players** — links from YouTube (incl. Shorts, live and start
  times), Vimeo, Dailymotion, Twitch (channels, VODs, clips), Kick,
  Streamable, TikTok, SoundCloud and Spotify get a ▶ button that plays them
  inside Cathode with the platform's own embed player (YouTube via
  youtube-nocookie.com). With *Show images & videos automatically* on they
  appear as click-to-play cards; nothing from the player loads until you
  tap. Twitch only embeds on pages served over HTTPS, and Spotify plays
  30-second previews unless you're logged in to Spotify in that browser
- **Keep screen on while open** (Settings, off by default) — holds a screen
  wake lock while Cathode is connected and visible, so the phone doesn't
  lock and background the page. Needs HTTPS (or localhost). Browsers don't
  let a page stay alive once you switch away; on return Cathode reconnects
  and reloads the latest lines at once

---

## Filtered lines and the smart filter

Cathode follows WeeChat's own filters, like weechat-android: lines hidden by
`/filter` arrive marked as not displayed, and Cathode hides them too (and
doesn't count them as unread). *Hide filtered lines* — the FILTERED button
on desktop, ⋮ on phones, or Settings — shows them anyway, slightly faded.

Joins/parts/quits are only hidden if WeeChat filters them. For IRC's smart
filter (hide joins/parts of people who haven't spoken recently), WeeChat
needs the filter itself — `irc.look.smart_filter` only tags the lines:

```
/filter add irc_smart * irc_smart_filter *
```

---

## On a phone

Below 700px wide Cathode switches to a phone layout, modelled on
weechat-android:

- **App bar** — ☰ buffer list (a dot means activity elsewhere), the buffer
  name with its network and user count, a 🔔 button that jumps to the next
  highlight or unread private message, 👥 users and ⋮ for everything else
  (topic, hide filtered lines, leave/close, theme, settings, disconnect)
- **Swipe** right anywhere (edges included) for the buffer list, left for
  users. Cathode turns off the browser's own swipe back/forward (and
  pull-to-refresh) for this. Android's system back gesture still acts as
  back (it closes the open menu or drawer), and Safari's edge swipe in a
  regular tab can't be overridden; installed as a PWA there's no conflict
- **Tap a nick** (in the list or in front of a message) for Mention, Private
  message, Whois, Ignore and — as an op — Kick / Kick & ban with a reason
- **Long-press a message** to mention its author or copy it
- **Long-press a buffer** to mark it read or leave/close it (with a
  confirmation — there's no one-tap close on touch screens)
- The **back button** closes the open menu or drawer instead of leaving
- Nicks are shown inline before the text by default; turn off *Inline nicks*
  in Settings for the aligned column
- The keyboard's Send key sends; the on-screen send and TAB buttons can be
  hidden in Settings (on desktop, Enter sends and there's no SEND button)

- **Recent messages** — long-press the send button (or ⋮ → Recent messages)
  to reuse something you sent, since phone keyboards have no ↑

Installed as a PWA it runs full screen, and the layout respects notches and
the home indicator.

---

## Installation

### 1. Copy the files

```bash
# Clone (or download the ZIP and extract it) — the folder is named
# "Cathode" by default, matching the paths used throughout this README
# and the proxy/ configs:
git clone https://github.com/TehPeGaSuS/Cathode.git /var/www/Cathode

# Or serve from the repo directly for development:
cd Cathode && python3 -m http.server 8080
```

### 2. Set up a reverse proxy (recommended)

For production you'll want a web server in front to handle TLS. What it
should do depends on who uses your Cathode:

- **Personal instance** (Cathode for your own WeeChat): it serves the static
  files *and* proxies `/api` to your relay, so both share one origin. No
  mixed-content issues, no self-signed certs, and you connect to your
  domain on port 443.
- **Public instance** (anyone connects to their own relay): it only serves
  the static files (and uploads, if enabled). Users connect straight to
  their relay's host and port. Delete the `/api` block: it would only
  publish your own machine's relay.

See the `proxy/` directory for ready-to-use configs:

| Server | File |
|--------|------|
| Caddy  | `proxy/Caddyfile` |
| nginx  | `proxy/nginx.conf` |
| Apache | `proxy/apache.conf` |

All three configs follow the same pattern:
- Serve static files at `/`
- Optional built-in uploads under `/upload/`
- A fenced **personal instance only** block proxying `/api*` (with WebSocket
  upgrades) to `localhost:9000`; remove it on a public instance

### 3. Open in browser

Navigate to your domain. Enter the WeeChat relay host/port and password.
"Remember password" stores it encrypted with a browser-held key that can't be
exported (AES-GCM, key in IndexedDB), so only ciphertext is in
`localStorage`. That keeps it out of storage dumps, backups and synced
profiles; it can't stop script already running on Cathode's own origin.
On a personal instance with the `/api` proxy, the host is your domain and
the port is 443; the proxy forwards `/api` internally.

---

## Self-signed certificates

If you can't use Let's Encrypt (no domain, air-gapped, LAN-only), you can
still use TLS with a self-signed cert on the WeeChat relay. The browser will
refuse the WebSocket connection until you accept the cert exception:

1. Enter your host and port in Cathode's connect screen
2. Click the **⚠ CERT** button — this opens `https://host:port/api/version`
   in a new tab
3. Accept the browser's security warning in that tab
4. Return to Cathode and click **CONNECT**

The exception is remembered by the browser for subsequent sessions.

---

## Built-in uploads

Cathode ships a small, self-contained PHP upload backend in `upload/` so you
can host file/image sharing yourself instead of relying on Imgur or a
separate filehost service. It's a couple hundred lines of PHP with no
dependencies of its own — no database, no Composer.

### 1. Requirements

- PHP (8.0+) available to your web server, either via `mod_php` (Apache) or
  `php-fpm` (Apache or nginx/Caddy)
- The `upload/files/` directory writable by the web server user (e.g.
  `www-data`)

### 2. Web server config

`upload/index.php` must be reachable and PHP-executable at `/upload/`, but
`upload/files/` (where uploads are actually stored) must **only ever be
served as static files, with PHP execution disabled** — uploaded content is
untrusted. See the `proxy/` configs for ready-to-use examples of both parts
(search for "Built-in uploads" in each file).

Keep the `Content-Security-Policy` header those examples set on
`upload/files/`. Uploads are served from Cathode's own origin, so without it
an uploaded HTML or SVG file could run scripts there, read a remembered relay
password and take over your WeeChat. As a fallback, the backend also stores
such files with an extra `.txt` extension.

### 3. Configure limits

Edit `upload/config.php` — max file size, retention window, etc. Two things
to double check:

- `MAX_FILESIZE` (in `upload/config.php`) must be **at or below** your
  `php.ini`'s `upload_max_filesize` **and** `post_max_size`. If either ini
  value is lower, PHP silently drops oversized uploads before the script
  ever sees them.
- Multiple PHP SAPIs (CLI, `mod_php`, `php-fpm`) each have their own
  `php.ini` — make sure you're editing the one your **web server** actually
  loads, not just the CLI one (`php --ini` only shows the CLI config).

### 4. Open or private, and limits

By default anyone who can reach Cathode can upload (a public instance). Each
IP gets at most `RATE_LIMIT` uploads per `RATE_WINDOW` seconds (20 per hour
by default; `RATE_PATH` must be outside the web root), and files go after
`FILEAGE` days.

For a private instance, set `UPLOAD_TOKEN` in `upload/config.php`:

```bash
openssl rand -hex 24
```

and paste the same value into Cathode's **Settings → Upload → Upload token**
(stored in the browser, sent in an `X-Cathode-Token` header). Uploads
without it are then refused.

Uploads come back as root-relative URLs that Cathode completes from its own
address. Set `BASE_URL` in `upload/config.php` if you want a fixed one.

### 5. Enable it in Cathode

```js
// config.js
uploadBackend: 'cathode',
```

### 6. Purge old files

Uploads are **not** deleted automatically — run the `purge` command
periodically (e.g. via cron) to enforce the retention window from
`upload/config.php`:

```bash
# /etc/cron.d/cathode-upload-purge
17 * * * * www-data php /var/www/Cathode/upload/index.php purge >> /var/log/cathode-purge.log 2>&1
```

Run it as whichever user owns `upload/files/` (typically the web server
user) so file permissions line up.

---

## LAN / local use (no TLS)

If you're connecting from the same machine or a trusted LAN, you can skip TLS:

- In WeeChat: `/relay add api 9000` (without `tls.`)
- In Cathode: uncheck **USE TLS** before connecting
- Serve Cathode itself over plain HTTP too (or `file://` directly)

Note: `ws://` from an `https://` page is blocked by browsers (mixed content).
Either serve Cathode over plain HTTP as well, or use the reverse proxy approach.

---

## Directory structure

```
Cathode/
├── index.html          — app shell
├── js/                 — client logic (ES modules, no build step)
├── style.css           — terminal theme, dark + light
├── config.js            — operator configuration
├── manifest.json         — installable PWA manifest ("Add to Home Screen")
├── upload/              — optional built-in upload backend (see above)
│   ├── index.php
│   ├── config.php
│   └── files/           — uploaded files live here (gitignored)
├── proxy/
│   ├── Caddyfile       — Caddy reverse proxy config
│   ├── nginx.conf      — nginx reverse proxy config
│   └── apache.conf     — Apache reverse proxy config
└── README.md
```

---

## How it works

Cathode uses WeeChat's **API relay protocol** — a clean JSON-over-WebSocket
protocol introduced in WeeChat 4.3.0, alongside the older binary `weechat`
relay protocol that Glowing Bear was built on.

On connect, Cathode:
1. Asks the relay which login methods it accepts (`POST /api/handshake`),
   then opens a WebSocket to `wss://host:port/api` with the login in the
   `Sec-WebSocket-Protocol` header (the only header the browser WebSocket
   API allows you to set). The password is sent hashed with the strongest
   algorithm the relay allows (PBKDF2-SHA512 by default) and a timestamp, so
   it never crosses the wire or lands in a proxy log; that hash expires after
   `relay.network.time_window` seconds (default 5), so the device clock must
   be roughly right

2. Sends a batched request: fetch all buffers with last 200 lines and nicks,
   then subscribe to real-time events
3. Listens for push events (`buffer_line_added`, `buffer_opened`,
   `nicklist_nick_added`, etc.) and updates the UI accordingly

Switching buffers in Cathode never changes what WeeChat's own windows show:
the read marker and hotlist are updated with `/buffer set unread` and
`/buffer set hotlist -1` sent to the buffer concerned. If you restrict
`relay.network.commands`, keep `buffer` allowed for this to work.

---

## License

GPL-3.0 — same as WeeChat and Glowing Bear.

---

*Cathode — Inspired by [Glowing Bear](https://github.com/glowing-bear/glowing-bear)*
