// Makes light copies of the puzzle pictures so the game runs smoothly on a TV.
//   src/Puzzle 1.png ... src/Puzzle 5.png  ->  assets/puzzles/1.jpg ... 5.jpg   (1280 px wide)
// Your originals in src/ are never changed. Run again whenever you add or replace a picture:
//   node tools/optimize-images.js
// Then list the new files under "puzzle.images" in config.json.
// Picture files named "<anything> <number>.png" become "<number>.jpg"; any other name is kept as a lowercase slug.
// Needs ffmpeg (https://ffmpeg.org) or ImageMagick ("magick" / "convert") installed.
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const OUT = path.join(ROOT, 'assets', 'puzzles');
const WIDTH = 1280;

const tools = {
  ffmpeg: (input, output) =>
    ['ffmpeg', ['-y', '-loglevel', 'error', '-i', input, '-vf', `scale=${WIDTH}:-2:flags=lanczos`, '-q:v', '3', output]],
  magick: (input, output) =>
    ['magick', [input, '-resize', `${WIDTH}x`, '-quality', '88', output]],
  convert: (input, output) =>
    ['convert', [input, '-resize', `${WIDTH}x`, '-quality', '88', output]],
};

function pickTool() {
  for (const [name, build] of Object.entries(tools)) {
    const probe = spawnSync(name, ['-version'], { stdio: 'ignore' });
    if (!probe.error && probe.status === 0) return build;
  }
  return null;
}

const build = pickTool();
if (!build) {
  console.error('Neither ffmpeg nor ImageMagick was found.\n' +
    `Install one of them, or resize the pictures by hand to about ${WIDTH} px wide (JPG) into assets/puzzles/.`);
  process.exit(1);
}

// "Puzzle 3.png" -> "3.jpg", "Sunset View.png" -> "sunset-view.jpg"
function outputName(file) {
  const base = path.parse(file).name;
  const number = base.match(/(\d+)\s*$/);
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${number ? number[1] : slug}.jpg`;
}

fs.mkdirSync(OUT, { recursive: true });
const jobs = fs.readdirSync(SRC)
  .filter((f) => /\.(png|jpe?g|webp)$/i.test(f) && !/^background\./i.test(f))
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  .map((f) => [path.join(SRC, f), path.join(OUT, outputName(f))]);

if (jobs.length === 0) {
  console.error('No pictures found in src/.');
  process.exit(1);
}

let failed = 0;
for (const [input, output] of jobs) {
  const [cmd, args] = build(input, output);
  const run = spawnSync(cmd, args, { stdio: 'inherit' });
  const ok = !run.error && run.status === 0;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${path.relative(ROOT, input)} -> ${path.relative(ROOT, output)}` +
    (ok ? `  (${Math.round(fs.statSync(output).size / 1024)} KB)` : ''));
}
process.exit(failed ? 1 : 0);
