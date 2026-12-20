'use strict';
// Keeps a short record of how long the app took to open, so slow launches can be explained.
// Each launch is split into three parts, in milliseconds:
//   before  from the moment Windows started the app until the app's own code began to run
//           (Windows loading the program, security scans)
//   setup   from then until the window was made (loading the app's code and saved settings)
//   screen  from then until the first screen was drawn
// The record lives in launch-times.json in the app's data folder (the newest KEEP launches).

const fs = require('fs');
const path = require('path');

const KEEP = 30;
const fileIn = (dir) => path.join(dir, 'launch-times.json');

function read(dir) {
  try {
    const list = JSON.parse(fs.readFileSync(fileIn(dir), 'utf8'));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

const span = (from, to) => (Number.isFinite(from) && Number.isFinite(to) ? Math.max(0, Math.round(to - from)) : null);

/**
 * Turns the moments noted during a launch (times in ms since 1970) into one record.
 * `processStart` is null when the system can't say when the app was started.
 * @param {{processStart:number|null, codeStart:number, windowMade:number, screenDrawn:number}} marks
 * @param {string} version this app's version
 * @param {object[]} earlier the records so far, newest first
 */
function entryFor(marks, version, earlier = []) {
  const before = span(marks.processStart, marks.codeStart);
  const setup = span(marks.codeStart, marks.windowMade);
  const screen = span(marks.windowMade, marks.screenDrawn);
  const last = earlier[0];
  return {
    at: new Date(marks.screenDrawn).toISOString(),
    version,
    // The first time a new version opens (right after an update, or a fresh install).
    newVersion: !last || last.version !== version,
    before,
    setup,
    screen,
    total: (before || 0) + (setup || 0) + (screen || 0),
  };
}

/** Adds this launch to the record. Never throws: a full disk must not stop the app opening. */
function record(dir, marks, version) {
  try {
    const earlier = read(dir);
    const list = [entryFor(marks, version, earlier), ...earlier].slice(0, KEEP);
    fs.writeFileSync(fileIn(dir), JSON.stringify(list, null, 1));
    return list;
  } catch {
    return read(dir);
  }
}

const secs = (ms) => (ms == null ? '?' : `${(ms / 1000).toFixed(1)} s`);

/** The record as plain lines of text, newest first, for copying into a message. */
function asText(list) {
  if (!list.length) return 'No launches have been timed yet.';
  return list.map((e) => [
    new Date(e.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
    `version ${e.version}${e.newVersion ? ' (first time opening this version)' : ''}`,
    `total ${secs(e.total)}`,
    `Windows starting the app ${secs(e.before)}`,
    `app getting ready ${secs(e.setup)}`,
    `showing the screen ${secs(e.screen)}`,
  ].join(' | ')).join('\n');
}

module.exports = { read, record, entryFor, asText, KEEP };
