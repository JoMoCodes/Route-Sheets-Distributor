'use strict';
// Collects the license notices of the open-source packages that ship inside the app, for the
// About page. It reads them from the packages themselves (the same node_modules folder that is
// packed into the installer), so the list always matches what this copy of the app contains.

const fs = require('fs');
const path = require('path');

const NOTICE_FILE = /^(licen[sc]e|copying|notice|unlicense)([._-].*)?$/i;
const MAX_NOTICE_CHARS = 200000;

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_e) {
    return null;
  }
}

/** Finds a package the way Node does: in the asking package's node_modules, then each folder above it. */
function findPackage(name, fromDir, rootDir) {
  let dir = fromDir;
  for (;;) {
    const candidate = path.join(dir, 'node_modules', name);
    if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate;
    if (path.resolve(dir) === path.resolve(rootDir)) return null;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function licenseName(pkg) {
  const l = pkg.license || pkg.licenses;
  if (!l) return '';
  if (typeof l === 'string') return l;
  if (Array.isArray(l)) return l.map((x) => (typeof x === 'string' ? x : x && x.type)).filter(Boolean).join(' OR ');
  return l.type || '';
}

function authorName(pkg) {
  const a = pkg.author;
  if (!a) return '';
  return (typeof a === 'string' ? a : a.name || '').replace(/\s*[<(].*$/, '').trim();
}

function noticeFiles(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch (_e) {
    return [];
  }
}

/**
 * The text of every license or notice file in a package: the ones at the top of its folder, then
 * the ones one folder down (pdf.js keeps the notices for its fonts and decoders there).
 */
function noticeText(dir) {
  const byName = (a, b) => a.name.localeCompare(b.name);
  const top = noticeFiles(dir).sort(byName);
  const files = top.filter((e) => e.isFile() && NOTICE_FILE.test(e.name)).map((e) => ({ label: '', file: path.join(dir, e.name) }));
  for (const sub of top.filter((e) => e.isDirectory() && e.name !== 'node_modules')) {
    for (const e of noticeFiles(path.join(dir, sub.name)).sort(byName)) {
      if (e.isFile() && NOTICE_FILE.test(e.name)) files.push({ label: `${sub.name}/${e.name}`, file: path.join(dir, sub.name, e.name) });
    }
  }
  const parts = [];
  for (const f of files) {
    try {
      const text = fs.readFileSync(f.file, 'utf8').replace(/\r\n/g, '\n').trim();
      if (text) parts.push(f.label ? `${f.label}\n\n${text}` : text);
    } catch (_e) { /* skip a file that can't be read */ }
  }
  return parts.join('\n\n----------\n\n').slice(0, MAX_NOTICE_CHARS);
}

/**
 * Every package the app needs to run (its dependencies, and theirs), sorted by name.
 * Each entry: { name, version, license, author, homepage, text }. `text` is '' when the
 * package ships no license file.
 */
function collectNotices(appDir) {
  const root = readJson(path.join(appDir, 'package.json'));
  if (!root) return [];
  const found = new Map();
  const queue = Object.keys(root.dependencies || {}).map((name) => ({ name, from: appDir }));
  while (queue.length) {
    const { name, from } = queue.shift();
    const dir = findPackage(name, from, appDir);
    if (!dir) continue; // an optional package that isn't installed on this system
    const pkg = readJson(path.join(dir, 'package.json'));
    if (!pkg) continue;
    const key = `${pkg.name || name}@${pkg.version || ''}`;
    if (found.has(key)) continue;
    found.set(key, {
      name: pkg.name || name,
      version: pkg.version || '',
      license: licenseName(pkg),
      author: authorName(pkg),
      homepage: typeof pkg.homepage === 'string' && /^https:\/\//i.test(pkg.homepage) ? pkg.homepage : '',
      text: noticeText(dir),
    });
    for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) queue.push({ name: dep, from: dir });
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

/**
 * The notices that come with the app's engine (Electron, and Chromium inside it). electron-builder
 * puts them next to the app's .exe. `engineDir` is that folder; returns which files are there.
 */
function engineNotices(engineDir) {
  const file = (name) => {
    const p = path.join(engineDir, name);
    return fs.existsSync(p) ? p : '';
  };
  const electronFile = file('LICENSE.electron.txt') || file('LICENSE');
  let electronText = '';
  if (electronFile) {
    try {
      electronText = fs.readFileSync(electronFile, 'utf8').replace(/\r\n/g, '\n').trim().slice(0, MAX_NOTICE_CHARS);
    } catch (_e) { /* shown without its text */ }
  }
  return { electronText, chromiumFile: file('LICENSES.chromium.html') };
}

module.exports = { collectNotices, engineNotices };
