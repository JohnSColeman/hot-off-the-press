# Hot Off The Press! — Own-Phone (Wi-Fi) Edition: Implementation Plan

Status: plan, for review. Branch: `p2p`.

## 1. Goal

Let 2 to 6 editors play on their own phones over the same Wi-Fi network (or one phone's hotspot), instead of passing one device around. Each phone shows only its owner's hand, in its owner's language.

The pass-and-play game stays exactly as it is. Players pick a version by URL:

| Version | URL | Source |
|---|---|---|
| Pass-and-play (one device) | `https://johnscoleman.github.io/hot-off-the-press/` | `main` branch |
| Own phones (Wi-Fi) | `https://johnscoleman.github.io/hot-off-the-press/p2p/` | `p2p` branch |

Each start screen links to the other version.

## 2. Decisions taken

| Topic | Decision |
|---|---|
| Pairing | **QR codes, no server.** The host shows a QR code; the guest scans it and shows a reply QR code; the host scans that. A copy/paste text code is the fallback when a camera isn't available. |
| Versions | **Two URLs, one site.** A GitHub Actions workflow publishes `main` at the root and `p2p` under `/p2p/`. Each is a separately installable PWA. |
| Interruptions (Lines Down) | **All at once, first tap wins.** Every eligible rival sees a "Lines Down!" button for a 6-second countdown on their own phone. |
| Host drops out | **Pause, host rejoins.** All phones pause. The host reopens the game, which resumes from its saved state, and guests rejoin by scanning again. |

Smaller choices made in this plan, open to change:

- **Network shape:** a star, with one host phone and up to 5 guests, rather than every phone connected to every other. The host holds the only full copy of the game; this avoids disagreements between phones and keeps rivals' hands off other phones.
- **Google's public STUN server is used** (changed after testing at home: the router stopped two iPhones reaching each other directly). Each phone also offers its public address, so phones can try to connect through the router. Google sees each phone's public IP address; no game data passes through it.
- **An optional relay (TURN) on Metered**, for networks where the phones cannot reach each other at all (PeerJS's public relay was tried first and gave no relay addresses). The host types the relay login on their phone (hosting screen › Relay); it is kept there and carried to each guest inside the pairing code, so it is never in the code or the repository. The relay forwards the encrypted traffic and cannot read it. Without a login, the game uses direct connections and Google's STUN server only.
- **Bankruptcy bids are collected from all rivals at once.** Turn order still breaks ties, as Waddington rule 7 says. **Displaced Star Story offers** go to each rival in turn, as the rule describes.
- **Wake Lock** keeps each phone's screen on while a game is open.

## 3. How it works

```
          ┌───────────── Host phone ─────────────┐
          │  Engine (full game state G)          │
          │    ├─ applies actions, checks rules  │
          │    ├─ builds a view for each seat    │
          │    └─ saves after every action       │
          │  Host's own screen = seat 0 client   │
          └──────┬──────────┬──────────┬─────────┘
       WebRTC data channel (one per guest, on local Wi-Fi)
          ┌──────┴───┐ ┌────┴─────┐ ┌──┴───────┐
          │ Guest 1  │ │ Guest 2  │ │ Guest n  │   each shows only its own view
          └──────────┘ └──────────┘ └──────────┘
```

- **Guests never hold the full state.** They send *actions*, such as "claim these cards into space g2" or "bid for story X", and receive a *view*: their own hand plus public information.
- **The host's own player** uses exactly the same path, through a loop-back channel, so there is one code path for every seat.
- **Random draws and telephone outcomes** happen only on the host.
- **Known limit:** the host's device holds every hand. A host who opens the browser's developer tools could look at them. That is unavoidable without a trusted server, and acceptable for a game among friends. The rules text will say so.

### Messages

All messages are JSON on a reliable, ordered data channel.

| Direction | Message | Purpose |
|---|---|---|
| guest → host | `hello {clientId, name, lang, version}` | join or rejoin; `clientId` is kept in localStorage |
| guest → host | `action {seq, a}` | a move: claim, exchange, reserve, buy, pass, endTurn, dial, take, goPress, linesDown, bid, sell, buyStar, … |
| host → guest | `welcome {seat}` / `reject {reason}` | seat granted or refused (game full, version mismatch) |
| host → guest | `view {rev, v}` | that seat's complete view after every change (about 2–6 KB) |
| host → guest | `fx {k}` | play a sound or animation: dial tone, dial pulses, outcome sound, fanfare |
| host → guest | `prompt {id, kind, deadline, data}` | a question for this seat: Lines Down window, bid, sale offer, Triple Star choice |
| both | `ping` / `pong` | detect a dropped connection within about 5 s |

**Keeping guests in step:** each message carries a sequence or revision number, so the host ignores duplicate actions and a guest ignores out-of-date views. The host checks every action: it must be from the right seat, in the right phase, and legal under the rules.

## 4. Code changes

The game today is one 2,000-line `index.html`. The rules logic calls dialogs directly (13 `openModal` sites) and waits for clicks with callbacks. The main job is to separate the rules from the screen.

### 4.1 Engine (rules, no DOM)

Move these into an engine module that works on `G` and never touches the page:

- dealing, turn order, buying and the 7-card limit;
- reserve, exchange, claiming, SCOOP, substitution and placing stories;
- the telephone, Triple Star, PRESS, Lines Down and bankruptcy bidding;
- star-story sales, the end of the game and scoring.

**The key change:** flows that wait for a person become explicit *pending decisions* stored in state, not callbacks:

```js
G.pending = { id, kind: "linesDown", seats: [2,4], deadline, data: {...} }
// kinds: dial, outcome (take / take Triple / go to press), linesDown, bid, sellChoice,
//        starOffer, handOver (pass-and-play only), bankruptOut
```

`engine.apply(G, seat, action)` checks the action, updates `G` and returns the effects (sounds, log lines). The 6-second Lines Down window runs as a timer on the host; when it expires, the host sends a `timeout` action to the engine.

### 4.2 Per-seat views

`viewFor(G, seat)` builds what one seat may see:

- **own:** hand, reserve, papers with values, spares, cash;
- **rivals:** name, cash, hand *count*, reserve cards (public), papers without values;
- **table:** pile counts, discard top, story-pile counts, log, turn, current pending decision if it involves this seat.

The existing rules already decide what is hidden (rival values and totals are hidden until the game ends), so `viewFor` applies them at the source.

### 4.3 Screen (client)

`render(view)` replaces `render()` reading `G` directly. Dialogs are driven by `view.pending`. Removed in the p2p edition: the hand-over overlay and the "pass to the next editor" steps. Kept: per-player language, sounds, HELP, RULES.

### 4.4 Share the engine with pass-and-play

Pass-and-play would then use the same engine, with all seats on one screen and the hand-over overlay. This is done on `p2p` first and only merged back to `main` later, if you approve, after it has proved itself. Until then, `main` is untouched apart from the one service-worker fix in section 7.

### 4.5 File layout on `p2p`

```
p2p branch (published at /p2p/)
  index.html          screen and lobby
  engine.js           rules, pending decisions, viewFor
  net.js              WebRTC host/guest, QR pairing, ping, reconnect
  qr/                 vendored QR libraries (see 5.3)
  sw.js               cache "hotpress-p2p-vN", scope /p2p/
  manifest.webmanifest  name "Hot Off The Press! (Own Phones)", id/start_url/scope ./
  icons/              same icons with a small Wi-Fi badge
```

No build step: plain ES modules, matching the current no-dependency style.

## 5. Networking

### 5.1 Connection

- One `RTCPeerConnection` per guest, each with one data channel set to `ordered: true`.
- `iceServers`: Google's public STUN server only. Candidates are local addresses plus each phone's public address. Browsers disguise local IP addresses as `.local` names unless the page is using the camera, so the camera is on while each code is made.
- **Non-trickle ICE:** wait for candidate gathering to finish (about 1 s on a LAN, capped at 3 s), then put the complete offer in one QR code. This avoids a third scan.

### 5.2 Pairing flow (QR)

1. **Host:** taps "Host a game" and sets player count, papers and the Lines Down option.
2. **Host:** taps "Add a player". The screen shows **QR A**, containing the offer and a seat token.
3. **Guest:** opens `/p2p/`, taps "Join", enters name and language, and scans **QR A**. The guest's phone shows **QR B**, containing the answer.
4. **Host:** taps "Scan reply" and scans **QR B**. The connection opens, and the lobby shows "Editor 2 · ไทย · connected".
5. Repeat for each guest, then the host taps **Start**.

**Size:** a trimmed offer is about 400–900 characters before compression. It is compressed with the browser's `CompressionStream("deflate-raw")` (Safari 16.4+, Chrome 80+) and base64url-encoded, giving a QR code of version 10–20 that phone cameras scan reliably. The **text fallback** shows the same code for copying and pasting, through Messages or AirDrop for example.

### 5.3 QR libraries

Vendored as static files, so they still work offline:

| Job | Library | Licence |
|---|---|---|
| Draw QR codes | `qrcode-generator` (Kazuhiko Arase) | MIT |
| Scan QR codes | The browser's `BarcodeDetector` where available (Chrome on Android), else `jsQR` | Apache-2.0 |

Camera access needs HTTPS, which GitHub Pages provides.

### 5.4 Disconnects and rejoining

- **A guest drops** (no pong for 5 s, or the channel closes): the game pauses for everyone, showing "Waiting for Editor 3…". The host's lobby shows a **rejoin QR code** for that seat. The guest reloads and scans it; the matching `clientId` gets the seat back, and the host sends the current view.
- **The host drops:** the guests show "Host disconnected — waiting". The host reopens `/p2p/`, the game restores from its saved state, and rejoin QR codes for every seat appear. Guests scan them again.
- **Saving:** the host saves `G` after every action, under `hotpress-p2p-host`. Guests save only their `clientId` and the host's game id.

### 5.5 Phones going to sleep

- **Wake Lock:** `navigator.wakeLock.request("screen")` is taken while a game is open and taken again when the page becomes visible.
- **iPhone switching apps:** iOS suspends Safari's connections when it is backgrounded. Reconnecting then follows 5.4, and a banner says "Keep the game open on your phone".

## 6. Gameplay on separate phones

| Moment | Pass-and-play today | Own phones |
|---|---|---|
| Turn start | Hand-over overlay | The current editor's phone shows "Your turn" (with a sound); others show whose turn it is |
| Ringing the Editor | Dialog on the shared screen | **Lines Down:** each eligible rival sees a 6-second "LINES DOWN!" button, first tap wins. Then the dial, dialling sound and outcome play on **every** phone, and only the caller gets the take or go-to-press buttons |
| SCOOP | Tap a rival's reserve card | Same, on your own phone; the rival sees "Editor 2 scooped your Photographer" |
| Bankruptcy | Bids asked in turn on one screen | Bid prompts go to all eligible rivals at once; the seller chooses on their phone |
| Displaced Star Story | Offered round the table | Offered to each rival's phone in turn |
| Game over | Results on one screen | Results on every phone, each in its owner's language |

## 7. Deploying both versions

1. **Fix `main`'s service worker first** (a small change, released on its own):
   - only delete caches whose names start with `hotpress-v`;
   - ignore requests under `/p2p/`.

   Without this, the current worker would delete the p2p edition's offline copy, and could serve the pass-and-play page in its place.
2. **Separate storage keys:** the p2p edition uses `hotpress-p2p-*` keys, so the two versions never overwrite each other's saved games. Both run on the same site, so they share browser storage.
3. **GitHub Actions workflow** (`.github/workflows/pages.yml`, on `main`): on a push to `main` or `p2p`, check out `main` into `_site/` and `p2p` into `_site/p2p/`, then publish with `actions/upload-pages-artifact` and `actions/deploy-pages`.
4. **Your step:** in the repository's Settings → Pages, change **Source** from "Deploy from a branch" to **"GitHub Actions"**. Until then the site keeps working as now.
5. **Links:** the pass-and-play start screen gets "Play on separate phones →", and the p2p start screen gets "Play on one device →".

## 8. Milestones

| # | Milestone | Content | Estimate |
|---|---|---|---|
| M0 | Deployment groundwork | Service-worker fix on `main`; Pages workflow; `p2p` placeholder page at `/p2p/` | 0.5 day |
| M1 | Engine | Rules moved to `engine.js` with pending decisions and `apply`. The current UI on top, still hot-seat, playing identically (bot games, rules tests) | 4–6 days |
| M2 | Views | `viewFor` and `render(view)`; privacy tests that no seat's view holds another seat's hand | 1–2 days |
| M3 | Networking | `net.js`: WebRTC host/guest, QR show/scan, text fallback, ping, lobby | 2–3 days |
| M4 | Remote decisions | Lines Down countdown, bids, sales, telephone on all phones, sounds, Wake Lock | 2–3 days |
| M5 | Resilience | Pause/rejoin, host restore, version check, error messages | 1–2 days |
| M6 | Release | Rules and help text in English and Thai, links between versions, device testing, deploy | 1–2 days |
|  | **Total** |  | **about 12–18 working days** |

Each milestone ends with tests passing and a commit on `p2p`. I'll check with you before each push and before anything touches `main`.

## 9. Testing

- **Automated (Playwright, headless Chromium):**
  - two to six browser contexts on one machine connect over real WebRTC, with the QR step replaced by passing the text code directly;
  - full bot games across 6 seats;
  - privacy checks on every view;
  - Lines Down races: two rivals tap within milliseconds, and exactly one blocks;
  - a dropped guest or host, then rejoin;
  - the existing rule tests (plays a/b/c, 7-card limit, Triple Star, PRESS, bidding, substitution, placing in the tapped space) re-run against the engine.
- **On real devices** (I can't do this; it needs your phones):
  - iPhone + Android on the same Wi-Fi;
  - all phones on an iPhone's hotspot;
  - a guest locking their phone;
  - the host closing Safari and returning;
  - 6 phones at once.

  I'll provide a checklist.

## 10. Risks

| Risk | Effect | Mitigation |
|---|---|---|
| Wi-Fi that isolates devices (guest, hotel, office networks) | Phones can't connect | Detect a failed connection after 10 s and suggest a phone hotspot |
| iOS suspending Safari when switched away | Guest drops | Wake Lock, a "keep the game open" banner, quick rejoin by QR |
| QR code too dense for some cameras | Scan fails | Compression, a large on-screen code, the text fallback |
| Moving the rules code into an engine introduces bugs | Rules regressions in both versions | The engine lands on `p2p` only; existing tests and bot games are run against it; `main` keeps its current code until you approve a merge |
| Host can inspect hands | Cheating is possible | Stated in the rules; acceptable for a friendly game |
| Two installed apps on one site | Confusion between versions | Different names ("… (Own Phones)"), a Wi-Fi badge on the icon, separate storage |

## 11. Out of scope (possible later)

- Room codes through a small signalling service, for smoother joining.
- Spectator phones.
- Handing the game to another phone when the host leaves.
- Playing across different networks or over the internet (needs STUN/TURN).
- A native Bluetooth app.
