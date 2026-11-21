// Optional server: serves the game and stores the high score (fastest time) in a real file (data/highscore.json).
// Run with:  node server.js
// (Without it the game still works from any static server such as VS Code Live Server;
//  the high score is then kept in the browser's localStorage instead.)
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const Highscore = require('./highscore.js');

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const CONFIG_FILE = path.join(ROOT, 'config.json');
const RECORD_FILE = path.join(DATA_DIR, 'highscore.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
};

// The game lives in the project root (so Live Server can open index.html directly).
// Only these files are ever sent to the browser: never server.js, data/, the PSD master file and the full-size originals in src/...
const STATIC_ALLOW = [
  /^\/(index\.html|style\.css|app\.js|highscore\.js)$/,
  /^\/fonts\/[\w.-]+\.(ttf|woff2)$/,
  /^\/lang\/[\w-]+\.json$/,
  /^\/assets\/(puzzles\/)?[\w.-]+\.(png|jpe?g|webp)$/i,
  /^\/src\/background\.png$/,
];

// ---------- config (re-read on every request so edits apply on page reload) ----------
function readConfig() {
  return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
}

// ---------- storage ----------
function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') console.error(`Could not read ${file}:`, err.message);
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file); // atomic: a power cut can't leave a half-written file
}

const loadRecord = () => readJson(RECORD_FILE, null);

// ---------- helpers ----------
function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': MIME['.json'],
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
  });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 10_000) {
        reject(new Error('Body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

// ---------- API ----------
async function handleApi(req, res, url) {
  const config = readConfig();

  if (req.method === 'GET' && url.pathname === '/api/config') {
    return sendJson(res, 200, config);
  }

  if (req.method === 'GET' && url.pathname === '/api/highscore') {
    return sendJson(res, 200, Highscore.view(loadRecord()));
  }

  if (req.method === 'POST' && url.pathname === '/api/highscore') {
    const body = await readBody(req);
    const out = Highscore.submit(loadRecord(), body, config);
    if (out.status === 200 && out.next) writeJson(RECORD_FILE, out.next);
    return sendJson(res, out.status, out.body);
  }

  return sendJson(res, 404, { error: 'NOT_FOUND' });
}

// ---------- static files ----------
function serveStatic(req, res, url) {
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (pathname === '/') pathname = '/index.html';

  const file = path.join(ROOT, pathname);
  if (!STATIC_ALLOW.some((re) => re.test(pathname)) || !file.startsWith(ROOT + path.sep)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
    return;
  }

  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
      return;
    }
    const ext = path.extname(file).toLowerCase();
    const isAsset = ext !== '.html' && ext !== '.css' && ext !== '.js';
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': isAsset ? 'public, max-age=86400' : 'no-cache',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

// ---------- boot ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    serveStatic(req, res, url);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) sendJson(res, 500, { error: 'SERVER_ERROR' });
  }
});

const { host, port } = readConfig().server;
server.listen(port, host, () => {
  console.log(`Puzzle game running at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
});
