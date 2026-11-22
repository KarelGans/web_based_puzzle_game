'use strict';

/* Picture Puzzle
   idle (shows the fastest time) -> game -> result -> idle */

// The page is always portrait; the puzzle picture inside it is always landscape (16:9).
const STAGE = { w: 1080, h: 1920 };
const BOARD = { w: 960, h: 540 };
const PIECE_GAP = 16; // the "cut" between pieces, in stage pixels

const $ = (sel) => document.querySelector(sel);
const root = document.documentElement;

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// ---------- stage: a fixed-size layout scaled to fit the screen ----------
function fitStage() {
  root.style.setProperty('--scale', Math.min(window.innerWidth / STAGE.w, window.innerHeight / STAGE.h));
}

window.addEventListener('resize', fitStage);
fitStage();

// Kiosk hardening: no context menu, no pinch zoom, no drag-select.
['contextmenu', 'gesturestart', 'dragstart', 'selectstart'].forEach((type) =>
  document.addEventListener(type, (e) => e.preventDefault())
);

// ---------- timers that are cancelled on every screen change ----------
const timers = new Map();

function later(fn, ms, key = Symbol()) {
  clearTimeout(timers.get(key));
  timers.set(key, setTimeout(() => {
    timers.delete(key);
    fn();
  }, ms));
  return key;
}
function cancel(key) {
  clearTimeout(timers.get(key));
  timers.delete(key);
}
function clearTimers() {
  timers.forEach((id) => clearTimeout(id));
  timers.clear();
}

// ---------- screens ----------
const SCREENS = ['idle', 'game'];
let screenSince = 0;

function show(name) {
  clearTimers();
  SCREENS.forEach((s) => $(`#screen-${s}`).classList.toggle('active', s === name));
  screenSince = performance.now();
}

// ---------- language ----------
let strings = {};

// t('timeUsed', { n: '45.3' }) -> text from lang/<language>.json with {n} filled in
function t(key, vars) {
  return (strings[key] ?? key).replace(/\{(\w+)\}/g, (match, name) => (vars && name in vars ? vars[name] : match));
}

function applyStrings() {
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
}

async function fetchStrings(language) {
  const load = async (code) => {
    if (!/^[a-z]{2,3}(-[A-Za-z0-9]+)?$/.test(code)) throw new Error(`Bad language code "${code}"`);
    const res = await fetch(`lang/${code}.json`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`lang/${code}.json: HTTP ${res.status}`);
    return res.json();
  };
  try {
    return await load(language);
  } catch (err) {
    if (language === 'en') throw err;
    return load('en'); // unknown language: fall back to English
  }
}

// ---------- backend ----------
// 'server': `node server.js` is running -> settings and scores live in files on disk.
// 'local' : plain static hosting (VS Code Live Server, etc.) -> settings come straight from
//           config.json and scores are kept in this browser's localStorage.
// Decided once per page load. All URLs are relative so both ways work from any folder.
let backend = null;
let config = null;

async function fetchConfig() {
  if (backend !== 'local') {
    try {
      const res = await fetch('api/config', { cache: 'no-store' });
      if (res.ok && (res.headers.get('content-type') || '').includes('json')) {
        backend = 'server';
        return await res.json();
      }
    } catch { /* nothing is answering at /api */ }
    if (backend === 'server') throw new Error('The game server stopped answering');
  }
  const res = await fetch('config.json', { cache: 'no-store' });
  if (!res.ok) throw new Error(`config.json: HTTP ${res.status}`);
  const data = await res.json(); // a typo in config.json ends up here
  backend = 'local';
  return data;
}

async function loadSettings() {
  const next = await fetchConfig();
  if (!Array.isArray(next.puzzle?.images) || next.puzzle.images.length === 0) {
    throw new Error('config.json: "puzzle.images" must list at least one picture');
  }
  return { next, nextStrings: await fetchStrings(next.language || 'en') };
}

function applySettings({ next, nextStrings }) {
  config = next;
  strings = nextStrings;
  root.lang = config.language || 'en';
  document.title = config.title;
  document.body.classList.toggle('no-cursor', !!config.ui?.hideMouseCursor);
  document.body.classList.add('ready');
  $('#load-error').classList.remove('show');
  applyStrings();
}

function showLoadError(err) {
  $('#load-error-detail').textContent = err.message;
  $('#load-error').classList.add('show');
  document.body.classList.add('ready');
}

// Local storage backend: the same rules as the server, via the shared highscore.js.
// The only thing saved is the fastest winning time: { ms, date } or null.
const LOCAL_KEY = 'puzzleGame.highscore';
let memoryRecord = null; // only used if the browser refuses to give us localStorage

function localRead() {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return memoryRecord;
  }
}

function localWrite(record) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(record));
  } catch {
    memoryRecord = record;
  }
}

function localApi(path, body) {
  let out;
  if (path === 'api/highscore' && !body) {
    out = { status: 200, body: Highscore.view(localRead()) };
  } else if (path === 'api/highscore') {
    out = Highscore.submit(localRead(), body, config);
    if (out.status === 200 && out.next) localWrite(out.next);
  } else {
    out = { status: 404, body: { error: 'NOT_FOUND' } };
  }
  if (out.status !== 200) {
    const err = new Error(out.body.error);
    err.code = out.body.error;
    throw err;
  }
  return out.body;
}

async function api(path, body) {
  if (backend === 'local') return localApi(path, body);
  const res = await fetch(path, body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : { cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.code = data.error;
    throw err;
  }
  return data;
}

// 45300 -> "45.3"
const formatSeconds = (ms) => (ms / 1000).toFixed(1);

// Set when the game that just ended beat the record, so the idle screen can make the new time pulse.
let freshRecord = false;


// ---------- puzzle settings ----------
// Columns x rows of the cut, kept between 2 and 8 so a typo in config.json can't break the board.
function puzzleSize() {
  const clamp = (value, fallback) => Math.min(8, Math.max(2, Math.round(Number(value)) || fallback));
  return { cols: clamp(config.puzzle.columns, 4), rows: clamp(config.puzzle.rows, 3) };
}

function shuffle(items) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// One random picture per game, never the same one twice in a row (when there is more than one).
let lastPicture = -1;

function pickPicture() {
  const list = config.puzzle.images;
  let index = Math.floor(Math.random() * list.length);
  if (list.length > 1 && index === lastPicture) {
    index = (index + 1 + Math.floor(Math.random() * (list.length - 1))) % list.length;
  }
  lastPicture = index;
  return list[index];
}

// ---------- 1. IDLE ----------
// Pictures are loaded AND decoded while the idle screen is showing, so a new game never
// has to wait for the browser to decode one.
const imageCache = [];
let preloadKey = '';

function preloadImages() {
  const urls = config.puzzle.images;
  const key = urls.join('|');
  if (key === preloadKey) return;
  preloadKey = key;
  imageCache.length = 0;
  urls.forEach((url) => {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    imageCache.push(img); // keep a reference so the decoded picture stays in memory
    img.decode().catch(() => {}); // a missing picture must not block the game
  });
}

// "SENTUH UNTUK MULAI" is longer than "PRESS TO START": shrink the text until the button fits.
function fitStartButton() {
  const btn = $('#start-btn');
  btn.style.fontSize = '';
  const max = btn.parentElement.clientWidth - 24;
  let size = parseFloat(getComputedStyle(btn).fontSize);
  while (btn.offsetWidth > max && size > 36) {
    size -= 2;
    btn.style.fontSize = `${size}px`;
  }
}

function buildIdle() {
  const [first, ...rest] = config.title.split(' ');
  $('#title-1').textContent = first;
  $('#title-2').textContent = rest.join(' ');

  const fan = $('#fan');
  fan.replaceChildren();
  shuffle(config.puzzle.images).slice(0, 3).forEach((src) => {
    const card = make('div', 'fan-card');
    const bob = make('div', 'fan-bob');
    const img = make('img');
    img.src = src;
    img.alt = '';
    img.decoding = 'async';
    bob.append(img);
    card.append(bob);
    fan.append(card);
  });

  const g = config.game;
  const { cols, rows } = puzzleSize();
  $('#rules').replaceChildren(
    make('li', '', t('ruleTime', { n: g.timeLimitSeconds })),
    make('li', '', t('rulePieces', { n: cols * rows })),
    make('li', '', t('ruleHow'))
  );
  fitStartButton();
}

async function enterIdle() {
  show('idle');
  let loaded = null;
  try {
    loaded = await loadSettings();
  } catch (err) {
    if (!config) { // the very first load must work; otherwise explain and keep trying
      showLoadError(err);
      return later(enterIdle, 3000);
    }
    // later reloads quietly keep the last good settings
  }
  if (!$('#screen-idle').classList.contains('active')) return; // the player already moved on
  if (loaded) applySettings(loaded);

  buildIdle();
  preloadImages();
  renderRecord();
}

// The high score: the fastest winning time, or dashes when nobody has won yet.
async function renderRecord() {
  let best = null;
  try {
    best = (await api('api/highscore')).best;
  } catch { /* show "no record yet" rather than failing */ }
  if (!$('#screen-idle').classList.contains('active')) return;
  $('#record-time').textContent = best === null ? '--.-' : formatSeconds(best);
  const panel = $('#record');
  panel.classList.toggle('empty', best === null);
  panel.classList.toggle('fresh', freshRecord && best !== null);
  freshRecord = false;
}

$('#screen-idle').addEventListener('pointerdown', () => {
  if (!config || performance.now() - screenSince < 500) return; // ignore leftover taps
  startGame();
});

// ---------- 2. GAME ----------
// Where things sit on the game screen, in stage pixels. Everything on it is placed from these numbers.
const LAYOUT = {
  board: { x: 60, y: 298 },                 // top-left corner of the 960x540 puzzle area
  frame: 22,                                // frame border + padding around the puzzle area
  tray: { x: 60, y: 940, w: 960, h: 820 },  // where the loose pieces wait (the cancel button sits below it)
  trayFrame: 20,                            // tray border + padding around that area
};
const TAB_REACH = 0.3; // the furthest a knob can stick out of a piece, as a share of the edge it sits on

let game = null;

const timeEl = $('#time');
const timeBox = $('#time-box');
const barEl = $('#timebar');
const playEl = $('#play');
const boardEl = $('#board');
const trayEl = $('#tray');
const cancelBtn = $('#cancel-btn');

const cellsOf = (zone) => game.cells[zone];
const placedCount = () => game.cells.board.filter((id) => id !== null).length;

function setHud() {
  $('#placed').textContent = `${placedCount()}/${game.total}`;
}

// Only touches the page when the displayed tenth of a second changes (10x per second, not 60x),
// and moves the bar with a transform so no layout is needed.
function renderTime(ms) {
  const tenths = Math.max(0, Math.ceil(ms / 100));
  if (tenths === game.shownTenths) return;
  game.shownTenths = tenths;
  timeEl.textContent = (tenths / 10).toFixed(1);
  barEl.style.transform = `scaleX(${Math.min(1, Math.max(0, ms / (config.game.timeLimitSeconds * 1000)))})`;
  const low = ms <= 10000;
  if (low !== game.low) {
    game.low = low;
    timeBox.classList.toggle('low', low);
    barEl.classList.toggle('low', low);
  }
}

function setHint(text, cls = '') {
  const hint = $('#hint');
  hint.className = `hint ${cls}`;
  hint.textContent = text;
}

// ----- the jigsaw cut -----
const rand = (min, max) => min + Math.random() * (max - min);

// One shared edge between two neighbouring cells, from (x0,y0) to (x1,y1), as 10 bezier points:
// a flat run, a narrow neck, a round knob, the neck again, a flat run. Random: which side the knob sticks out
// of, how big it is, and a little wobble so no two knobs look alike.
// Both pieces that share the edge use these same points, so they always fit together exactly.
function makeEdge(x0, y0, x1, y1) {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const ux = (x1 - x0) / len;
  const uy = (y1 - y0) / len;
  const side = Math.random() < 0.5 ? -1 : 1;
  const t = rand(0.085, 0.105); // knob size
  const j = 0.03;               // wobble
  const [a, b, c, d, e] = [0, 0, 0, 0, 0].map(() => rand(-j, j));
  // l = how far along the edge (0..1), w = how far out from it (as a share of the edge length)
  const P = (l, w) => [x0 + ux * l * len - uy * w * len * side, y0 + uy * l * len + ux * w * len * side];
  return [
    P(0, 0), P(0.2, a), P(0.5 + b + d, -t + c), P(0.5 - t + b, t + c),
    P(0.5 - 2 * t + b - d, 3 * t + c), P(0.5 + 2 * t + b - d, 3 * t + c), P(0.5 + t + b, t + c),
    P(0.5 + b + d, -t + c), P(0.8, e), P(1, 0),
  ];
}

// across[r][c] = the edge below cell (r,c), running left to right.
// down[r][c]   = the edge right of cell (r,c), running top to bottom.
function makeCut(cols, rows, cellW, cellH) {
  const across = Array.from({ length: rows - 1 }, (_, r) =>
    Array.from({ length: cols }, (_, c) => makeEdge(c * cellW, (r + 1) * cellH, (c + 1) * cellW, (r + 1) * cellH)));
  const down = Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols - 1 }, (_, c) => makeEdge((c + 1) * cellW, r * cellH, (c + 1) * cellW, (r + 1) * cellH)));
  return { cols, rows, across, down };
}

// The outline of piece (r,c) as an SVG path, with (0,0) at the top-left corner of its own cell.
// Walks clockwise: top, right, bottom, left. Edges on the border of the picture stay straight.
function piecePath(cut, r, c, cellW, cellH) {
  const { cols, rows } = cut;
  const pt = ([x, y]) => `${(x - c * cellW).toFixed(1)} ${(y - r * cellH).toFixed(1)}`;
  const curve = (pts) => {
    let s = '';
    for (let i = 1; i < 10; i += 3) s += `C${pt(pts[i])} ${pt(pts[i + 1])} ${pt(pts[i + 2])}`;
    return s;
  };
  const back = (pts) => [...pts].reverse(); // the same edge walked the other way
  return 'M0 0' +
    (r === 0 ? `L${cellW} 0` : curve(cut.across[r - 1][c])) +
    (c === cols - 1 ? `L${cellW} ${cellH}` : curve(cut.down[r][c])) +
    (r === rows - 1 ? `L0 ${cellH}` : curve(back(cut.across[r][c]))) +
    (c === 0 ? 'L0 0' : curve(back(cut.down[r][c - 1]))) + 'Z';
}

function pieceSvg(id, picture) {
  const { cols, cellW, cellH, padX, padY, bw, bh } = game;
  const d = piecePath(game.cut, Math.floor(id / cols), id % cols, cellW, cellH);
  const mark = (cls, glyph) =>
    `<g class="mark ${cls}" transform="translate(${cellW / 2} ${cellH / 2})"><circle r="32"/><text y="15">${glyph}</text></g>`;
  return `<svg width="${bw}" height="${bh}" viewBox="${-padX} ${-padY} ${bw} ${bh}">` +
    `<defs><clipPath id="clip-${id}"><path d="${d}"/></clipPath></defs>` +
    `<path class="edge-ink" d="${d}"/>` +
    `<image href="${picture}" x="${-(id % cols) * cellW}" y="${-Math.floor(id / cols) * cellH}" width="${BOARD.w}" height="${BOARD.h}" preserveAspectRatio="none" clip-path="url(#clip-${id})"/>` +
    `<path class="edge-white" d="${d}"/>` +
    mark('mark-ok', '✓') + mark('mark-bad', '✗') +
    '</svg>';
}

// The tray: the biggest scale at which all pieces (with their knobs) fit the tray area, in a grid.
function fitTray(total, bw, bh) {
  const { x, y, w, h } = LAYOUT.tray;
  let best = null;
  for (let c = 1; c <= total; c++) {
    const r = Math.ceil(total / c);
    const s = Math.min(1, w / (c * bw), h / (r * bh));
    if (!best || s > best.s + 1e-6) best = { c, r, s };
  }
  const pw = bw * best.s;
  const ph = bh * best.s;
  return { ...best, pw, ph, x0: x + (w - best.c * pw) / 2, y0: y + (h - best.r * ph) / 2 };
}

// Moves a piece's element to wherever it currently is (a board spot, or a tray cell).
function placeEl(id) {
  const { zone, i } = game.where[id];
  let x;
  let y;
  let scale = 1;
  if (zone === 'board') {
    x = LAYOUT.board.x + (i % game.cols) * game.cellW - game.padX;
    y = LAYOUT.board.y + Math.floor(i / game.cols) * game.cellH - game.padY;
  } else {
    const T = game.trayLayout;
    x = T.x0 + (i % T.c) * T.pw;
    y = T.y0 + Math.floor(i / T.c) * T.ph;
    scale = T.s;
  }
  const el = game.pieceEls[id];
  el.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  el.classList.toggle('on-board', zone === 'board');
}

function startGame() {
  show('game');
  const g = config.game;
  const { cols, rows } = puzzleSize();
  const total = cols * rows;
  const picture = pickPicture();
  const cellW = BOARD.w / cols;
  const cellH = BOARD.h / rows;
  // room around a piece's body for its knobs (+ a margin for the outline and shadow)
  const padX = Math.ceil(TAB_REACH * cellH) + 12;
  const padY = Math.ceil(TAB_REACH * cellW) + 12;
  const bw = cellW + 2 * padX;
  const bh = cellH + 2 * padY;

  game = {
    picture, cols, rows, total, cellW, cellH, padX, padY, bw, bh,
    cut: makeCut(cols, rows, cellW, cellH),
    trayLayout: fitTray(total, bw, bh),
    cells: { board: Array(total).fill(null), tray: shuffle([...Array(total).keys()]) }, // tray: random order
    where: [],            // where[id] = { zone: 'board' | 'tray', i }
    pieceEls: [],
    selected: null,       // id of the piece waiting to be placed
    started: false,
    finished: false,
    deadline: 0,
    timeLeftMs: g.timeLimitSeconds * 1000,
    shownTenths: -1,
    low: false,
  };
  game.cells.tray.forEach((id, i) => { game.where[id] = { zone: 'tray', i }; });

  // frame, tray and board spots
  const box = (el, x, y, w, h) => Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
  box(boardEl, LAYOUT.board.x - LAYOUT.frame, LAYOUT.board.y - LAYOUT.frame, BOARD.w + 2 * LAYOUT.frame, BOARD.h + 2 * LAYOUT.frame);
  const T = LAYOUT.tray;
  box(trayEl, T.x - LAYOUT.trayFrame, T.y - LAYOUT.trayFrame, T.w + 2 * LAYOUT.trayFrame, T.h + 2 * LAYOUT.trayFrame);
  boardEl.className = 'board-frame';

  const field = $('#board-field');
  field.replaceChildren();
  if (config.puzzle.showGuide !== false) { // puzzle.showGuide: false = an empty board with only the spots' outlines
    const ghost = make('img', 'board-ghost');
    ghost.src = picture;
    ghost.alt = '';
    ghost.draggable = false;
    ghost.style.opacity = Math.min(1, Math.max(0, Number(config.puzzle.guideOpacity ?? 0.3)));
    field.append(ghost);
  }
  for (let i = 0; i < total; i++) {
    const slot = make('div', 'slot');
    box(slot, (i % cols) * cellW, Math.floor(i / cols) * cellH, cellW, cellH);
    field.append(slot);
  }

  // pieces
  const layer = $('#pieces');
  layer.classList.remove('fade');
  layer.replaceChildren();
  for (let id = 0; id < total; id++) {
    const piece = make('div', 'piece');
    piece.dataset.id = id;
    piece.style.width = `${bw}px`;
    piece.style.height = `${bh}px`;
    piece.innerHTML = pieceSvg(id, picture);
    game.pieceEls[id] = piece;
    placeEl(id); // before it is in the page, so it doesn't slide in from the corner
    layer.append(piece);
  }
  const full = $('#board-full');
  full.classList.remove('show');
  full.src = picture;
  full.style.left = `${LAYOUT.board.x}px`;
  full.style.top = `${LAYOUT.board.y}px`;

  cancelBtn.hidden = false;
  barEl.style.transform = 'scaleX(1)';
  timeBox.classList.remove('low');
  barEl.classList.remove('low');
  $('#banner').className = 'banner';
  setHud();
  renderTime(game.timeLeftMs);

  if (g.startTimerOnFirstTap) {
    setHint(t('hintStart'), 'wait');
  } else {
    setHint('');
    startTimer();
  }
}

function startTimer() {
  game.started = true;
  game.deadline = performance.now() + game.timeLeftMs;
  tick();
}

function tick() {
  if (!game || game.finished || !game.started) return;
  game.timeLeftMs = game.deadline - performance.now();
  if (game.timeLeftMs <= 0) {
    renderTime(0);
    endGame('time');
    return;
  }
  renderTime(game.timeLeftMs);
  // wake up again right when the displayed tenth of a second changes
  later(tick, Math.min(game.timeLeftMs, game.timeLeftMs % 100 || 100) + 2, 'tick');
}

// ----- taps -----
// One listener for the whole playfield; pointerdown (not click) so a tap reacts instantly.
// Pieces are moved by tapping a piece and then tapping where it should go, never by dragging.
// What was tapped is worked out from where on the screen it is (which board spot, which tray cell),
// not from which piece was hit, so a knob sticking into the next spot never steals the tap.
function stagePoint(e) {
  const rect = $('#stage').getBoundingClientRect();
  const k = rect.width / STAGE.w;
  return { x: (e.clientX - rect.left) / k, y: (e.clientY - rect.top) / k };
}

function locate({ x, y }) {
  const bx = x - LAYOUT.board.x;
  const by = y - LAYOUT.board.y;
  if (bx >= 0 && by >= 0 && bx < BOARD.w && by < BOARD.h) {
    return { zone: 'board', i: Math.floor(by / game.cellH) * game.cols + Math.floor(bx / game.cellW) };
  }
  const T = game.trayLayout;
  const tx = x - T.x0;
  const ty = y - T.y0;
  if (tx >= 0 && ty >= 0 && tx < T.c * T.pw && ty < T.r * T.ph) {
    const i = Math.floor(ty / T.ph) * T.c + Math.floor(tx / T.pw);
    if (i < game.total) return { zone: 'tray', i };
  }
  return null;
}

playEl.addEventListener('pointerdown', (e) => {
  if (!game || game.finished) return;
  e.preventDefault();
  onTap(locate(stagePoint(e)));
});

function select(id) {
  deselect();
  game.selected = id;
  game.pieceEls[id].classList.add('selected');
  setHint(t('hintPlace'));
}

function deselect() {
  if (game.selected === null) return;
  game.pieceEls[game.selected].classList.remove('selected');
  game.selected = null;
}

function onTap(hit) {
  if (!hit) { // tapped beside everything: let go of the piece
    if (game.selected !== null) { deselect(); refreshHint(); }
    return;
  }
  const there = cellsOf(hit.zone)[hit.i];
  const sel = game.selected;

  if (sel === null) {
    if (there === null) return; // an empty spot, and nothing in hand
    if (!game.started) {
      startTimer();
      setHint('');
    }
    select(there);
    return;
  }
  if (there === sel) { // the same piece again: put it down
    deselect();
    refreshHint();
    return;
  }
  const from = game.where[sel];
  if (there !== null && from.zone === 'tray' && hit.zone === 'tray') { // switching to another loose piece
    select(there);
    return;
  }

  // Move the piece in hand to the tapped spot. If another piece sits there it takes the place the first one left.
  game.cells[from.zone][from.i] = there;
  game.cells[hit.zone][hit.i] = sel;
  game.where[sel] = { zone: hit.zone, i: hit.i };
  if (there !== null) game.where[there] = from;
  [sel, there].forEach((id) => {
    if (id === null) return;
    const el = game.pieceEls[id];
    el.classList.add('moving'); // keeps the travelling pieces above the others
    later(() => el.classList.remove('moving'), 450);
    placeEl(id);
  });
  deselect();
  setHud();

  if (isFull() && isSolved()) { // the last piece went in and everything is right: no button to press
    game.finished = true;       // from this moment taps are ignored and the clock stands still
    cancelBtn.hidden = true;
    cancel('tick');
    game.timeLeftMs = game.deadline - performance.now();
    later(() => endGame('solved'), 500); // let the last piece slide into place first
    return;
  }
  refreshHint(true);
}

const isFull = () => placedCount() === game.total;
const isSolved = () => game.cells.board.every((id, spot) => id === spot);

// While the board still has gaps the game says nothing about whether a piece is right.
// Only a FULL board that is not right gets a warning, and it never says which pieces are wrong.
function refreshHint(justMoved = false) {
  if (!(isFull() && !isSolved())) {
    setHint('');
    return;
  }
  setHint(t('hintWrong'), justMoved ? 'warn again' : 'warn');
  if (justMoved) {
    boardEl.classList.remove('warn');
    void boardEl.offsetWidth; // restart the red flash if it warns twice in a row
    boardEl.classList.add('warn');
  }
}

// ----- cancel: give up and go back to the idle screen. Nothing is saved. -----
cancelBtn.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (!game || game.finished) return;
  game.finished = true; // the clock and the taps stop
  enterIdle();          // leaving the screen also cancels every pending timer
});

// ----- the end: the moment every piece is checked -----
// 'solved' = the board was filled correctly, 'time' = the clock ran out.
// A win is timed (the fastest win is the high score); then the result shows and the game goes back to idle.
function endGame(reason) {
  game.finished = true;
  cancelBtn.hidden = true;
  cancel('tick');
  deselect();
  setHint('');
  boardEl.classList.remove('warn');

  let correct = 0;
  game.cells.board.forEach((id, spot) => {
    if (id === null) return;
    const right = id === spot;
    if (right) correct++;
    game.pieceEls[id].classList.add(right ? 'ok' : 'bad');
  });

  const won = correct === game.total;
  if (reason === 'time') renderTime(0);
  else renderTime(game.timeLeftMs);

  // how long the win took, in tenths of a second (the clock runs from the first tap)
  const limitMs = config.game.timeLimitSeconds * 1000;
  const usedMs = Math.max(100, Math.round((limitMs - Math.max(0, game.timeLeftMs)) / 100) * 100);
  const saving = won ? api('api/highscore', { ms: usedMs }).catch(() => null) : Promise.resolve(null);

  // Show which pieces were right and which were wrong for a moment, then the verdict.
  if (won) {
    later(() => {
      $('#board-full').classList.add('show');
      $('#pieces').classList.add('fade'); // the pieces' outlines would peek out around the finished picture
      boardEl.classList.add('solved');
    }, 1500);
  }
  later(async () => {
    const saved = await saving;
    const banner = $('#banner');
    banner.className = `banner show ${won ? 'win' : 'lose'}`;
    banner.replaceChildren(make('div', 'banner-main', t(won ? 'win' : 'lose')));
    if (won) {
      banner.append(make('div', 'banner-sub', t('timeUsed', { n: formatSeconds(usedMs) })));
      if (saved && saved.isRecord) {
        freshRecord = true;
        banner.append(make('div', 'banner-record', t('newRecord')));
      }
    } else {
      banner.append(make('div', 'banner-sub', t('correctOf', { n: correct, total: game.total })));
    }
    later(enterIdle, (config.game.resultSeconds ?? 4) * 1000);
  }, won ? 3400 : 3200);
}


// ---------- boot ----------
enterIdle();
