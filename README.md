# Hot Off The Press!

A pass-and-play newspaper card game for 2 to 6 editors, playable on one shared PC or tablet.
It installs as an app (PWA) and works offline once installed.

**Play:** https://johnscoleman.github.io/hot-off-the-press/

## How to play on one device
Every editor sits round the same screen. At the end of a turn the desk is hidden, and the next
editor confirms who they are before their hand is shown. The game saves itself in the browser,
so you can stop and pick it up later.

## Install as an app
- **Chrome / Edge (Windows, Mac, Linux, Android):** open the link above, then click **Install app**
  on the start screen, or the install icon in the address bar.
- **iPad / iPhone (Safari):** Share → **Add to Home Screen**.
- **Mac (Safari):** File → **Add to Dock**.

## Run locally
```
python3 serve.py
```
This opens http://localhost:8080. A plain `file://` page can be played, but it can't be installed.

## Files
| File | Purpose |
|------|---------|
| `index.html` | The whole game (HTML, CSS and JavaScript, no dependencies) |
| `manifest.webmanifest` | App name, colours and icons for installation |
| `sw.js` | Service worker that lets the game run offline |
| `icons/` | App icons |
| `serve.py` | Small local web server for testing |

When you change `index.html`, increase the cache name in `sw.js` (`hotpress-v2` → `hotpress-v3`)
so installed copies pick up the update.

The newspapers, stories, advertisers and artwork are all fictional.
