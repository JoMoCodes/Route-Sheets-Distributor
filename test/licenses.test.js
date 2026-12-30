'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { collectNotices, engineNotices } = require('../src/core/licenses');

function makeApp(packages) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-licenses-'));
  for (const [rel, files] of Object.entries(packages)) {
    for (const [name, content] of Object.entries(files)) {
      const file = path.join(dir, rel, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
    }
  }
  return dir;
}

test('lists what the app needs to run, with each license text, and leaves out build tools', () => {
  const dir = makeApp({
    '.': { 'package.json': { name: 'app', dependencies: { alpha: '1' }, devDependencies: { builder: '1' } } },
    'node_modules/alpha': { 'package.json': { name: 'alpha', version: '1.2.3', license: 'MIT', author: 'Ann <ann@example.com>', homepage: 'https://example.com/alpha', dependencies: { beta: '1' }, optionalDependencies: { missing: '1' } }, 'LICENSE': 'Alpha license\r\ntext' },
    'node_modules/alpha/node_modules/beta': { 'package.json': { name: 'beta', version: '2.0.0', license: { type: 'ISC' }, homepage: 'http://not-secure.example' }, 'fonts/LICENSE_FONT': 'Font notice', 'LICENSE.md': 'Beta license' },
    'node_modules/beta': { 'package.json': { name: 'beta', version: '1.0.0', license: 'ISC' }, 'LICENSE': 'Old beta' },
    'node_modules/builder': { 'package.json': { name: 'builder', version: '9.0.0', license: 'MIT' }, 'LICENSE': 'Builder' },
    'node_modules/bare': { 'package.json': { name: 'bare', version: '1.0.0' } },
  });
  const list = collectNotices(dir);
  assert.deepStrictEqual(list.map((p) => `${p.name}@${p.version}`), ['alpha@1.2.3', 'beta@2.0.0']);
  assert.deepStrictEqual(list[0], { name: 'alpha', version: '1.2.3', license: 'MIT', author: 'Ann', homepage: 'https://example.com/alpha', text: 'Alpha license\ntext' });
  assert.strictEqual(list[1].license, 'ISC');
  assert.strictEqual(list[1].homepage, '');
  assert.match(list[1].text, /^Beta license/);
  assert.match(list[1].text, /fonts\/LICENSE_FONT\n\nFont notice$/);
});

test('a package with no license file is still listed, with empty text', () => {
  const dir = makeApp({
    '.': { 'package.json': { name: 'app', dependencies: { bare: '1' } } },
    'node_modules/bare': { 'package.json': { name: 'bare', version: '1.0.0', license: 'MIT' } },
  });
  assert.deepStrictEqual(collectNotices(dir), [{ name: 'bare', version: '1.0.0', license: 'MIT', author: '', homepage: '', text: '' }]);
  assert.deepStrictEqual(collectNotices(path.join(dir, 'nowhere')), []);
});

test('every package this app ships is listed with a license name', () => {
  const appDir = path.join(__dirname, '..');
  const list = collectNotices(appDir);
  const direct = Object.keys(require('../package.json').dependencies);
  for (const name of direct) assert.ok(list.some((p) => p.name === name), `${name} is missing`);
  for (const p of list) assert.ok(p.license, `${p.name} has no license name`);
  assert.ok(list.find((p) => p.name === 'pdfjs-dist').text.includes('Apache License'));
});

test('finds the engine notices next to the app, and copes when they are not there', () => {
  const dir = makeApp({ '.': { 'LICENSE.electron.txt': 'Electron license', 'LICENSES.chromium.html': '<html></html>' } });
  assert.deepStrictEqual(engineNotices(dir), { electronText: 'Electron license', chromiumFile: path.join(dir, 'LICENSES.chromium.html') });
  assert.deepStrictEqual(engineNotices(path.join(dir, 'nowhere')), { electronText: '', chromiumFile: '' });
});
