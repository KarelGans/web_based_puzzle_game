# Picture Puzzle (32" touchscreen kiosk)

Plain HTML/CSS/JS, same structure and style as `memory_game`. Two ways to run it, same game and same rules:

| | High score saved in | Start with |
|---|---|---|
| **VS Code Live Server** | the browser (`localStorage`) | right-click `index.html` -> *Open with Live Server* |
| **Node server** (optional) | a real file: `data/highscore.json` | `node server.js` (Node 18+), open `http://127.0.0.1:3001` |

The page detects by itself which one it is running under. Opening `index.html` by double-clicking won't work
(browsers block loading `config.json` from a file); it shows an explanation instead.

Kiosk mode on the TV (Chrome): `google-chrome --kiosk --touch-events=enabled <the URL above>`

## Layout
The page is **always portrait** (a fixed 1080x1920 stage scaled to the screen). The puzzle picture inside it is
**always landscape** (16:9, shown at 960x540), so the pictures in `src/` should be 16:9 (1920x1080).

## Flow
Idle (press to start, shows the fastest time) -> Game -> result (a few seconds) -> Idle

There is no name entry, leaderboard or review page. The only thing the game keeps is the **high score: the fastest winning time**.

## How a game works
- Every game picks **one picture at random** (never the same one twice in a row) and cuts it into real **jigsaw pieces
  with knobs** (4 x 3 = 12 by default). The knob shapes are random in every game.
- The board starts **empty** (only a faint copy of the picture and the outline of each spot). All pieces wait
  in the **tray** below it, in a **random order**.
- **Tap a piece, then tap the board to place it there.** Moving things, all by tapping (never by dragging):
  - tap a piece, then an empty board spot: it goes there;
  - tap a piece, then a spot that already holds a piece: the two swap places;
  - tap a piece on the board, then an empty tray cell: it goes back to the tray;
  - tap the selected piece again, or tap beside everything, to put it down.
- **The game never tells you whether a single piece is in the right place.** Nothing turns green, nothing locks, nothing counts up
  while you play, and the counter at the top only shows how many pieces are *placed*, not how many are right.
- **When the last piece is placed:**
  - everything right: the game **finishes by itself** (no button). Every piece gets a green tick and the whole picture appears;
  - board full but something is wrong: only a **red warning** ("not right yet") and a red flash on the board. It does not say
    which pieces are wrong. Keep swapping pieces; it finishes the moment the board is right.
- If the **time runs out**, each placed piece gets a green tick or a red cross, then "time's up" and how many pieces were right.
- The timer starts on the first tap. A win is timed from that first tap to the last piece (in tenths of a second).
- After the result banner (`game.resultSeconds`, 4 s) the game goes straight back to the idle page.

## High score
- The idle page shows **WAKTU TERCEPAT** (fastest time): the quickest completed puzzle so far, or `--.-` when nobody has won yet.
- Only a **win** can set a record, and only if it is strictly faster than the stored one. When it is, the result banner says
  "NEW RECORD!" and the number on the idle page lights up green for a moment.
- Losing (time ran out) never changes the record. There are no names and no points.

## Files
- `index.html`, `style.css`, `app.js`: the game. `highscore.js`: the high score rule (shared by browser and server).
- `config.json`: all settings (time limit, grid size, picture list, how visible the guide picture on the board is, how long the result shows, port...).
  Edits apply the next time the game returns to the idle screen (Live Server also reloads on save).
- `lang/`: all on-screen texts (`id.json`, `en.json`); pick with `language` in `config.json`.
- `src/`: the original pictures (`Puzzle 1.png` ...) and `background.png`. `src/MASTER FILE/` holds the PSD.
- `assets/puzzles/`: light JPG copies of the pictures that the game actually loads.
- `server.js`: the optional Node server (only serves the files the game needs, never the originals or the PSD).

## Changing the pictures or the cut
1. Put 1920x1080 pictures in `src/` (the name can end in a number, e.g. `Puzzle 6.png`).
2. Run `node tools/optimize-images.js` (needs ffmpeg or ImageMagick). It writes `assets/puzzles/6.jpg`.
3. Add `"assets/puzzles/6.jpg"` to `puzzle.images` in `config.json`.
4. The cut is `puzzle.columns` x `puzzle.rows` (2 to 8 each). More pieces = a harder game; raise
   `game.timeLimitSeconds` to match. The tray shrinks the pieces so that all of them always fit.

## Where the high score lives / resetting
- **Node server:** delete `data/highscore.json`. Back up by copying the `data/` folder.
- **Live Server:** the record belongs to the exact address in the browser (`127.0.0.1:5500` is not the same as
  `localhost:5500`, and a different port is a different site), so always open the same URL on the TV.
  Clearing the browser's site data also clears it. To reset: open DevTools (F12) -> Console and run
  `localStorage.removeItem('puzzleGame.highscore')`.

## Rules as implemented
- Time limit: 120 s (`game.timeLimitSeconds`). Win = every piece in its right place. Fastest win = the high score.
- `puzzle.showGuide` (`true` / `false`): show a faint copy of the picture on the empty board, or leave the board blank with only
  the outlines of the spots. `puzzle.guideOpacity` (0 to 1, default 0.3) is how strong that faint picture is.
