// The high score rule: the FASTEST winning time (in milliseconds). Shared by the Node server
// (saves to data/highscore.json) and by the browser (saves to localStorage when there is no Node server,
// e.g. VS Code Live Server). Pure functions: they never touch disk or storage.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Highscore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // `record` is what is stored: { ms, date } or null when nobody has won yet.
  const best = (record) => (record && Number.isFinite(record.ms) && record.ms > 0 ? record.ms : null);

  const view = (record) => ({ best: best(record) });

  // A finished, WON game took `input.ms` milliseconds. Returns { status, body, next };
  // `next` is the record to save, or null when the stored one stays.
  function submit(record, input, config, now = new Date()) {
    const ms = Math.round(Number(input && input.ms) / 100) * 100; // tenths of a second, like the clock
    const limit = config.game.timeLimitSeconds * 1000;
    if (!Number.isFinite(ms) || ms <= 0 || ms > limit) return { status: 400, body: { error: 'BAD_TIME' }, next: null };
    const current = best(record);
    const isRecord = current === null || ms < current;
    return {
      status: 200,
      body: { best: isRecord ? ms : current, isRecord },
      next: isRecord ? { ms, date: now.toISOString() } : null,
    };
  }

  return { view, submit };
});
