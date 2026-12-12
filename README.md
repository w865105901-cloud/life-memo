# 生活备忘录

A small to-do list for daily life. On the iPhone it is a home-screen web app that
works offline; when online it syncs to a Google Sheet, and a Google Doc
"生活备忘录 今日" is rewritten for Duet to read each morning.

- `app/` — the web app (plain HTML/JS, no build step). Served by GitHub Pages.
  Data lives in the phone's local storage; `sw.js` keeps the app usable offline.
- `gas/` — Google Apps Script backend (`clasp push` from `gas/`). `config.js`
  holds the sync code and is not in git. `setup()` creates the Sheet and Doc
  and a 5am daily trigger that refreshes the Doc.
- `test/` — `node --test test/logic.test.js` (repeat dates, tick/untick, merges).

## Sync

The app POSTs its whole list with the sync code. The script merges per item
(newest `updated` wins), writes the Sheet, rewrites the Doc and returns the
merged list. Deleted items and items done more than 60 days ago are dropped.
Times come from the device, so keep one main device (the phone).

## One-time setup (teacher)

1. Open the script (`gas/.clasp.json` has the id), choose `setup`, Run, allow access.
2. On the iPhone open the app address in Safari, Share, Add to Home Screen.
3. Open the app, tap the grey button at top right, enter the sync code from
   `SYNC-CODE.txt` (on this computer only).
4. Give Duet the morning instruction in `docs/duet-instruction.md`.

## Changing the script

Edit `gas/Code.js`, then from `gas/`: `clasp push`, and
`clasp deploy -i <deploymentId> -d <note>` so the same web-app address serves
the new code.
