'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PDFDocument } = require('pdf-lib');

const { parseRouteSheetPdf, parsePageItems } = require('../src/core/pdfParser');
const { parseAssociates, parseRoutes, parseCsvRows, namesAgree } = require('../src/core/tableParsers');
const { distribute } = require('../src/core/matcher');
const { buildEml, extractPages } = require('../src/core/exporter');
const { renderEmailHtml } = require('../src/core/emailRender');
const { Store } = require('../src/core/store');
const { Service, detectKind, routesFileNameInfo } = require('../src/core/service');
const { ASSOCIATES_CSV, ROUTES_CSV, SHEETS, buildRouteSheetPdf } = require('./fixtures');

let pdfBuffer;
let parsed;
test.before(async () => {
  pdfBuffer = await buildRouteSheetPdf();
  parsed = await parseRouteSheetPdf(pdfBuffer);
});

const associates = () => parseAssociates(parseCsvRows(ASSOCIATES_CSV)).associates;
const routes = () => parseRoutes(parseCsvRows(ROUTES_CSV)).routes;
const byCode = (d, code) => d.routes.find((r) => r.routeCode === code);

test('PDF: reads header, bags, overflow and totals exactly as printed', () => {
  assert.equal(parsed.sheets.length, 8);
  const s = parsed.sheets[0];
  assert.equal(s.routeCode, 'CX101');
  assert.equal(s.staging, 'STG.A1.1');
  assert.equal(s.dsp, 'ACME');
  assert.equal(s.serviceType, 'Standard Parcel Electric - Rivian MEDIUM');
  assert.equal(s.station, 'XYZ1');
  assert.equal(s.date, '2026-09-24');
  assert.equal(s.cycle, 'CYCLE_1');
  assert.equal(s.waveTime, '09:50 AM');
  assert.deepEqual(s.bags, [
    { index: 1, sortZone: 'A-1.1A', bag: 'Green 1069', packages: 18 },
    { index: 2, sortZone: '', bag: 'Orange 5270', packages: 11 },
    { index: 3, sortZone: 'A-1.3A', bag: 'Navy 0566', packages: 5 },
  ]);
  assert.deepEqual(s.overflow, [
    { index: 1, sortZone: 'A-99.JW', packages: 1 },
    { index: 2, sortZone: 'A-6.3U', packages: 2 },
  ]);
  assert.equal(s.totalPackages, 37);
  assert.equal(s.commercialPackages, 4);
});

test('PDF: a blank Sort Zone stays blank (row is not shifted) and is reported as a note', () => {
  const s = parsed.sheets[0];
  assert.equal(s.check.ok, true);
  assert.deepEqual(s.check.notes, ['Bag #2 (Orange 5270) has no Sort Zone printed on the sheet']);
});

test('PDF: numbers that do not add up fail the check', () => {
  const s = parsed.sheets.find((x) => x.routeCode === 'CX108');
  assert.equal(s.check.ok, false);
  assert.match(s.check.problems.join(' '), /Total Packages says 99/);
});

test('PDF: parser works from positioned items without widths (fallback path)', () => {
  const items = [
    { str: 'STG.X1.1', x: 36, y: 60, size: 57 }, { str: 'CX1', x: 36, y: 130, size: 36 },
    { str: 'ACME · Svc', x: 348, y: 138, size: 10.5 }, { str: 'XYZ1 · THU, SEP 24, 2026 · CYCLE_1 · 09:50 AM', x: 346, y: 155, size: 10.5 },
    { str: '1 bags', x: 36, y: 225, size: 15 }, { str: '2 overflow', x: 322, y: 225, size: 15 },
    { str: '1', x: 36, y: 274, size: 10.5 }, { str: 'Z-1', x: 67, y: 274, size: 10.5 }, { str: 'Green 1', x: 171, y: 274, size: 10.5 }, { str: '5', x: 253, y: 274, size: 10.5 },
    { str: '1', x: 322, y: 274, size: 10.5 }, { str: 'Z-9', x: 358, y: 274, size: 10.5 }, { str: '2', x: 540, y: 274, size: 10.5 },
    { str: 'Total Packages', x: 322, y: 320, size: 10.5 }, { str: '7', x: 540, y: 320, size: 10.5 },
    { str: 'Commercial Packages', x: 322, y: 337, size: 10.5 }, { str: '0', x: 540, y: 337, size: 10.5 },
  ];
  const s = parsePageItems(items, 612, 1);
  assert.equal(s.check.ok, true, s.check.problems.join('; '));
  assert.deepEqual(s.bags, [{ index: 1, sortZone: 'Z-1', bag: 'Green 1', packages: 5 }]);
});

test('PDF: headings split into separate runs ("24" + "bags", "ETDT ·" + service) are still read', () => {
  // Layout taken from a real sheet generated on 2026-10-10, where the count and the word became
  // separate text runs and the service line split after the "·".
  const items = [
    { str: 'STG.G6.1', x: 36, y: 108.7, width: 236, size: 57 }, { str: 'CX203', x: 36, y: 165.7, width: 106.9, size: 36 },
    { str: 'ETDT ·', x: 348.1, y: 148.5, width: 30.2, size: 10.5 }, { str: 'Standard Parcel Electric - Rivian MEDIUM', x: 381.1, y: 148.5, width: 194.9, size: 10.5 },
    { str: 'DHO8 · SAT, OCT 10, 2026 · CYCLE_1 · 09:50 AM', x: 347.2, y: 165, width: 228.8, size: 10.5 },
    { str: '2', x: 36, y: 238.5, width: 17.6, size: 15 }, { str: 'bags', x: 57.5, y: 238.5, width: 33, size: 15 },
    { str: 'Sort Zone', x: 66.7, y: 267, width: 46.9, size: 10.5 }, { str: 'Bag', x: 209.9, y: 267, width: 18.1, size: 10.5 }, { str: 'Pkgs', x: 243.3, y: 267, width: 22.2, size: 10.5 },
    { str: '1', x: 36, y: 283.5, width: 6.2, size: 10.5 }, { str: 'E-11.2C', x: 66.7, y: 283.5, width: 37.4, size: 10.5 }, { str: 'Yellow 7936', x: 167.7, y: 283.5, width: 60.3, size: 10.5 }, { str: '20', x: 253.2, y: 283.5, width: 12.3, size: 10.5 },
    { str: '2', x: 36, y: 300, width: 6.2, size: 10.5 }, { str: 'E-11.4C', x: 66.7, y: 300, width: 37.4, size: 10.5 }, { str: 'Green 7445', x: 171.2, y: 300, width: 56.8, size: 10.5 }, { str: '13', x: 253.2, y: 300, width: 12.3, size: 10.5 },
    { str: '3', x: 322.2, y: 238.5, width: 17.6, size: 15 }, { str: 'overflow', x: 343.7, y: 238.5, width: 62.3, size: 15 },
    { str: 'Sort Zone', x: 353, y: 267, width: 46.9, size: 10.5 }, { str: 'Pkgs', x: 529.5, y: 267, width: 22.2, size: 10.5 },
    { str: '1', x: 322.2, y: 283.5, width: 6.2, size: 10.5 }, { str: 'E-11.2Z', x: 353, y: 283.5, width: 38, size: 10.5 }, { str: '1', x: 545.5, y: 283.5, width: 6.2, size: 10.5 },
    { str: '2', x: 322.2, y: 300, width: 6.2, size: 10.5 }, { str: 'E-11.3W', x: 353, y: 300, width: 41.7, size: 10.5 }, { str: '2', x: 545.5, y: 300, width: 6.2, size: 10.5 },
    { str: 'Total Packages', x: 322.2, y: 654, width: 73.6, size: 10.5 }, { str: '36', x: 533.2, y: 654, width: 18.5, size: 10.5 },
    { str: 'Commercial Packages', x: 322.2, y: 669, width: 107.4, size: 10.5 }, { str: '6', x: 539.4, y: 669, width: 12.3, size: 10.5 },
  ];
  const s = parsePageItems(items, 612, 1);
  assert.equal(s.check.ok, true, s.check.problems.join('; '));
  assert.equal(s.dsp, 'ETDT');
  assert.equal(s.serviceType, 'Standard Parcel Electric - Rivian MEDIUM');
  assert.equal(s.bagCount, 2);
  assert.equal(s.overflowCount, 3);
  assert.deepEqual(s.bags.map((b) => b.packages), [20, 13]);
  assert.deepEqual(s.overflow.map((o) => o.packages), [1, 2]);
  assert.equal(s.totalPackages, 36);
});

test('PDF: a long route whose tables spill onto the next page is read as one sheet, and blank pages are skipped', async () => {
  const long = { ...SHEETS[0], routeCode: 'CX901', continued: true };
  const buf = await buildRouteSheetPdf([SHEETS[1], long, { blank: true }, SHEETS[2]]);
  const r = await parseRouteSheetPdf(buf);
  assert.deepEqual(r.sheets.map((s) => s.routeCode), ['CX102', 'CX901', 'CX103']);
  const s = r.sheets[1];
  assert.equal(s.check.ok, true, s.check.problems.join('; '));
  assert.equal(s.pageNumber, 2);
  assert.deepEqual(s.pageNumbers, [2, 3]);
  assert.equal(s.bagCount, 3);
  assert.equal(s.bags.length, 3);
  assert.equal(s.overflow.length, 2);
  assert.equal(s.totalPackages, 37);
  assert.deepEqual(r.sheets[2].pageNumbers, [5]);
  assert.equal(r.pageCount, 5);
  assert.deepEqual(r.pageErrors.map((e) => e.pageNumber), [4]);
  assert.match(r.pageErrors[0].message, /blank/);
  // The PDF a driver gets carries both pages of the route.
  const both = await PDFDocument.load(await extractPages(buf, s.pageNumbers));
  assert.equal(both.getPageCount(), 2);
});

test('Email: when the page failed its number check, the email tells the driver to use the attached PDF', () => {
  const { renderEmailText } = require('../src/core/emailRender');
  const bad = parsed.sheets.find((x) => x.routeCode === 'CX108');
  assert.equal(bad.check.ok, false);
  assert.ok(renderEmailHtml(bad, { name: 'Alice Driver' }).includes('<b>Please use the attached PDF.</b>'));
  assert.match(renderEmailText(bad, { name: 'Alice Driver' }), /PLEASE USE THE ATTACHED PDF/);
  assert.ok(!renderEmailHtml(parsed.sheets[0], { name: 'Alice Driver' }).includes('attached PDF'), 'a page that read fine has no such note');
});

test('Associates: parses, collapses double spaces, uppercases IDs, flags duplicates', () => {
  const csv = `${ASSOCIATES_CSV}\nDupe Person,aaaa1111,,,,,,,ACTIVE`;
  const { associates: list, warnings } = parseAssociates(parseCsvRows(csv));
  assert.equal(list.length, 5);
  assert.equal(list.find((a) => a.transporterId === 'AAAA1111').name, 'Alice Marie Driver');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /listed twice/);
});

test('Routes: splits pipe-separated Transporter IDs and names in order', () => {
  const r = routes().find((x) => x.routeCode === 'CX102');
  assert.deepEqual(r.drivers, [
    { transporterId: 'BBBB2222', driverName: 'Bob Builder' },
    { transporterId: 'EEEE5555', driverName: 'Eve Helper' },
  ]);
});

test('Name check tolerates middle names but catches a different person', () => {
  assert.equal(namesAgree('Alice Driver', 'Alice Marie Driver'), true);
  assert.equal(namesAgree('Carol Smith', 'Carol Jane  Smith'), true);
  assert.equal(namesAgree('Bob Builder', 'Alice Marie Driver'), false);
});

test('Distribute: exact single match is ready; everything else needs a person to decide', () => {
  const d = distribute({ sheets: parsed.sheets, routes: routes(), associates: associates() });
  assert.equal(byCode(d, 'CX101').state, 'ready');
  assert.deepEqual(byCode(d, 'CX101').recipients.map((p) => p.transporterId), ['AAAA1111']);

  const dup = byCode(d, 'CX102');
  assert.equal(dup.state, 'needs-decision');
  assert.equal(dup.suggestion, 'BBBB2222', 'Eve is on two routes, so Bob is suggested');

  assert.equal(byCode(d, 'CX104').state, 'exception');
  assert.match(byCode(d, 'CX104').headline, /INACTIVE/);
  assert.equal(byCode(d, 'CX105').state, 'exception');
  assert.match(byCode(d, 'CX105').headline, /not in the associate data/);
  assert.equal(byCode(d, 'CX107').state, 'exception');
  assert.match(byCode(d, 'CX107').headline, /not on the routes file/);
  assert.equal(byCode(d, 'CX108').state, 'exception');
  assert.match(byCode(d, 'CX108').headline, /couldn't read its tables.*attached PDF/);
  assert.equal(byCode(d, 'CX999').state, 'no-sheet');
});

test('Distribute: explains who gets no route sheet and why; flags people getting several', () => {
  const d = distribute({ sheets: parsed.sheets, routes: routes(), associates: associates(), decisions: { CX102: { recipients: ['BBBB2222'] }, CX103: { skipped: true } } });
  const eve = d.people.notReceiving.find((p) => p.transporterId === 'EEEE5555');
  assert.deepEqual(eve.routes.map((r) => r.reason), ['CX102 is going to Bob Builder instead', 'You chose not to send CX103']);
  const zed = d.people.notReceiving.find((p) => p.transporterId === 'ZZZZ9999');
  assert.equal(zed.inRoster, false);
  assert.match(zed.routes[0].reason, /not in the associate data/);
  const alice = d.people.notReceiving.find((p) => p.transporterId === 'AAAA1111');
  assert.equal(alice, undefined, 'Alice receives CX101, so she is not listed even though CX999 has no sheet');
  assert.deepEqual(d.people.multiple.map((p) => [p.transporterId, p.routes]), [['AAAA1111', ['CX101', 'CX106']]]);
});

test('Distribute: manual assignment resolves an exception', () => {
  const d = distribute({ sheets: parsed.sheets, routes: routes(), associates: associates(), decisions: { CX107: { recipients: ['EEEE5555'], manual: true } } });
  assert.equal(byCode(d, 'CX107').state, 'ready');
  assert.equal(byCode(d, 'CX107').recipients[0].name, 'Eve Helper');
});

test('Email HTML escapes values and marks blank cells', () => {
  const s = { ...parsed.sheets[0], staging: '<b>x</b>' };
  const html = renderEmailHtml(s, { name: 'Alice Marie Driver' });
  assert.ok(html.includes('&lt;b&gt;x&lt;/b&gt;'));
  assert.ok(html.includes('Hi Alice,'));
  assert.ok(html.includes('blank on sheet'));
});

test('EML draft opens as unsent with recipients, HTML body and PDF attachment', async () => {
  const pdf = await extractPages(pdfBuffer, [1]);
  const doc = await PDFDocument.load(pdf);
  assert.equal(doc.getPageCount(), 1);
  const eml = buildEml({ to: ['a@example.com'], subject: 'Route Sheet: CX101 · STG', html: '<p>hi</p>', text: 'hi', attachments: [{ filename: 'x.pdf', content: pdf, contentType: 'application/pdf' }] });
  assert.match(eml, /^X-Unsent: 1\r\n/);
  assert.match(eml, /\r\nTo: a@example\.com\r\n/);
  assert.match(eml, /Subject: =\?UTF-8\?B\?/);
  assert.match(eml, /Content-Type: text\/html/);
  assert.match(eml, /filename="x.pdf"/);
});

test('Service: import in any order, persist decisions, export drafts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const files = { a: path.join(dir, 'AssociateData.csv'), r: path.join(dir, 'Routes.csv'), p: path.join(dir, 'sheets.pdf') };
    fs.writeFileSync(files.a, ASSOCIATES_CSV);
    fs.writeFileSync(files.r, ROUTES_CSV);
    fs.writeFileSync(files.p, pdfBuffer);
    assert.equal(await detectKind(files.a, fs.readFileSync(files.a)), 'associates');
    assert.equal(await detectKind(files.r, fs.readFileSync(files.r)), 'routes');

    const store = new Store(path.join(dir, 'data'));
    const sv = new Service(store);
    await sv.importFile(files.r);
    await sv.importFile(files.a);
    await sv.importFile(files.p);
    assert.equal(sv.run.id, 'XYZ1_2026-09-24_CYCLE1');
    assert.equal(sv.run.routes.length, 7, 'routes imported before the PDF are carried into the run');
    assert.equal(sv.acceptSuggestions(), 2);

    const reopened = new Service(store);
    reopened.loadRun('XYZ1_2026-09-24_CYCLE1');
    assert.deepEqual(reopened.run.decisions.CX102.recipients, ['BBBB2222']);

    const out = await reopened.exportAll(path.join(dir, 'out'));
    const drafts = fs.readdirSync(path.join(out.folder, 'Email drafts'));
    assert.ok(drafts.includes('CX101 - Alice Marie Driver.eml'));
    assert.ok(fs.existsSync(path.join(out.folder, 'Distribution summary.html')));
    assert.equal(out.drafts, reopened.state().distribution.counts.ready);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- email sending (fake SMTP transport; nothing leaves the machine) ----------
const mailer = require('../src/core/mailer');

const fakeSecrets = {
  available: () => true,
  encrypt: (s) => `enc:${Buffer.from(s).toString('base64')}`,
  decrypt: (b) => {
    if (!b.startsWith('enc:')) throw new Error('not ours');
    return Buffer.from(b.slice(4), 'base64').toString();
  },
};

/** Records what would be sent; `fail` makes chosen recipients' sends fail, `authFail` rejects the login. */
function fakeTransport({ fail = [], authFail = false } = {}) {
  const log = { options: null, sent: [], verified: 0, closed: 0 };
  const create = (options) => {
    log.options = options;
    return {
      verify: async () => {
        log.verified++;
        if (authFail) throw Object.assign(new Error('Invalid login: 535-5.7.8 Username and Password not accepted'), { code: 'EAUTH', responseCode: 535 });
        return true;
      },
      sendMail: async (m) => {
        if (m.to.some((t) => fail.includes(t.address || t))) throw Object.assign(new Error('Mailbox unavailable'), { code: 'EENVELOPE', response: '550 Mailbox unavailable' });
        log.sent.push(m);
        return { messageId: String(log.sent.length) };
      },
      close: () => { log.closed++; },
    };
  };
  return { create, log };
}

async function serviceWithRun(dir, transport) {
  const files = { a: path.join(dir, 'AssociateData.csv'), r: path.join(dir, 'Routes.csv'), p: path.join(dir, 'sheets.pdf') };
  fs.writeFileSync(files.a, ASSOCIATES_CSV);
  fs.writeFileSync(files.r, ROUTES_CSV);
  fs.writeFileSync(files.p, pdfBuffer);
  const store = new Store(path.join(dir, 'data'));
  const sv = new Service(store, { secrets: fakeSecrets, createTransport: transport && transport.create });
  for (const f of [files.a, files.r, files.p]) await sv.importFile(f);
  return { sv, store };
}

test('Email all: a route fixed while emails are going out joins the same send', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const fast = fakeTransport();
    // Real emails take a moment each; that is the time the user has to fix a route.
    const transport = { create: (o) => { const t = fast.create(o); return { ...t, sendMail: async (m) => { await new Promise((r) => setTimeout(r, 40)); return t.sendMail(m); } }; } };
    const { sv } = await serviceWithRun(dir, transport);
    sv.saveEmailSettings({ fromAddress: 'dispatch@gmail.com', password: 'abcd efgh ijkl mnop' });
    assert.equal(await sv.queueRoutes(['CX102']), null, 'nothing is being sent yet');
    const unsent = sv.unsentRoutes();
    assert.ok(!unsent.includes('CX102'), 'CX102 waits on a decision');
    const progress = [];
    let joined;
    const out = await sv.emailRoutes(unsent, (p) => {
      progress.push(p);
      // The user picks a driver for CX102 just as the first email is going out.
      if (p.sending && !joined) {
        sv.setDecision('CX102', { recipients: ['BBBB2222'] });
        joined = sv.queueRoutes(['CX102', 'CX104']);
      }
    });
    const q = await joined;
    assert.deepEqual(q.queued, ['CX102']);
    assert.equal(q.skipped[0].routeCode, 'CX104', 'a route that still cannot be sent is left out, with the reason');
    assert.deepEqual(out.sent, [...unsent, 'CX102']);
    assert.ok(sv.run.sent.CX102, 'and it is marked as sent');
    assert.deepEqual(progress.find((p) => p.added).added, [{ routeCode: 'CX102', names: ['Bob Builder'] }]);
    assert.equal(progress.at(-1).total, unsent.length + 1);
    assert.equal(await sv.queueRoutes(['CX103']), null, 'once the send is over there is nothing to join');

    // Picked in the first moment, while the emails are still being put together: it waits and joins.
    sv.setDecision('CX103', { recipients: ['EEEE5555'] });
    sv.run.sent = {};
    const again = sv.emailRoutes(sv.unsentRoutes().filter((c) => c !== 'CX103'));
    const early = await sv.queueRoutes(['CX103']);
    assert.deepEqual(early.queued, ['CX103']);
    assert.ok((await again).sent.includes('CX103'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Mailer: Gmail defaults use STARTTLS on 587; 465 uses TLS from the start', () => {
  const s = mailer.normalizeSettings({ fromAddress: ' me@gmail.com ' });
  assert.equal(s.smtpHost, 'smtp.gmail.com');
  assert.equal(s.fromAddress, 'me@gmail.com');
  const o = mailer.transportOptions(s, 'pw');
  assert.equal(o.port, 587);
  assert.equal(o.secure, false);
  assert.equal(o.requireTLS, true);
  assert.deepEqual(o.auth, { user: 'me@gmail.com', pass: 'pw' }, 'login defaults to the From address');
  assert.equal(mailer.transportOptions({ ...s, smtpPort: 465, username: 'other' }, 'pw').secure, true);
  assert.equal(mailer.transportOptions({ ...s, username: 'other' }, 'pw').auth.user, 'other');
});

test('Mailer: explains what is missing and turns SMTP errors into plain words', () => {
  const s = mailer.normalizeSettings({});
  assert.match(mailer.validateConfig(s, 'pw'), /From/);
  assert.match(mailer.validateConfig({ ...s, fromAddress: 'nope' }, 'pw'), /not a valid email/);
  assert.match(mailer.validateConfig({ ...s, fromAddress: 'me@gmail.com' }, ''), /App Password/);
  assert.match(mailer.validateConfig({ ...s, fromAddress: 'me@gmail.com', bcc: 'x' }, 'pw'), /BCC/);
  assert.equal(mailer.validateConfig({ ...s, fromAddress: 'me@gmail.com' }, 'pw'), null);
  assert.match(mailer.describeError({ code: 'EAUTH', message: 'Invalid login' }), /App Password/);
  assert.match(mailer.describeError({ code: 'ETIMEDOUT', message: 'timeout' }), /Could not reach/);
  assert.match(mailer.describeError({ responseCode: 550, response: '550 5.4.5 Daily user sending limit exceeded' }), /daily sending limit/);
});

test('Email settings: App Password is stored encrypted, Gmail spaces removed, unreadable blobs count as not set', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const store = new Store(path.join(dir, 'data'));
    const sv = new Service(store, { secrets: fakeSecrets });
    assert.match(sv.emailSettings().problem, /From/);
    const saved = sv.saveEmailSettings({ fromAddress: 'dispatch@gmail.com', fromName: 'Dispatch', password: 'abcd efgh ijkl mnop' });
    assert.equal(saved.hasPassword, true);
    assert.equal(saved.problem, null);
    assert.equal(saved.password, undefined, 'the password is never sent back to the screen');
    const raw = fs.readFileSync(path.join(dir, 'data', 'settings.json'), 'utf8');
    assert.ok(!raw.includes('abcd'), 'no plain-text password in settings.json');
    assert.equal(sv.emailPassword(), 'abcdefghijklmnop');

    sv.saveEmailSettings({ ...saved, fromName: 'Dispatch 2' });
    assert.equal(sv.emailPassword(), 'abcdefghijklmnop', 'saving with a blank password keeps the saved one');

    store.setSettings({ emailPassword: 'from-another-pc' });
    assert.equal(sv.emailSettings().hasPassword, false);
    assert.match(sv.emailProblem(), /App Password/);

    sv.saveEmailSettings({ ...saved, password: 'x' });
    assert.equal(sv.saveEmailSettings({ ...saved, clearPassword: true }).hasPassword, false);
    assert.throws(() => new Service(store, { secrets: { ...fakeSecrets, available: () => false } }).saveEmailSettings({ ...saved, password: 'x' }), /securely/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Email all: sends one email per ready route with its PDF page, marks each sent, skips what it cannot send', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  const t = fakeTransport({ fail: ['eve@example.com'] });
  try {
    const { sv, store } = await serviceWithRun(dir, t);
    await assert.rejects(sv.emailRoutes(['CX101']), /isn't set up/);
    assert.equal(t.log.verified, 0, 'nothing is attempted before email is set up');

    sv.saveEmailSettings({ fromAddress: 'dispatch@gmail.com', fromName: 'Dispatch', password: 'pw', bcc: 'boss@example.com' });
    sv.setDecision('CX102', { recipients: ['BBBB2222'] });
    sv.setDecision('CX103', { recipients: ['CCCC3333'] }); // Carol has no email
    sv.setDecision('CX107', { recipients: ['EEEE5555'], manual: true }); // Eve's mailbox rejects

    const ready = sv.distribution().routes.filter((r) => r.state === 'ready').map((r) => r.routeCode);
    const unsent = sv.unsentRoutes();
    assert.ok(!unsent.includes('CX103'), 'a driver with no email is left out of Email all');
    assert.equal(sv.state().email.unsent, unsent.length);

    const progress = [];
    const out = await sv.emailRoutes([...unsent, 'CX103', 'CX104'], (p) => progress.push(p));
    assert.deepEqual(out.failed.map((f) => f.routeCode), ['CX107']);
    assert.match(out.failed[0].error, /refused the address/);
    assert.deepEqual(out.skipped.map((x) => x.routeCode), ['CX103', 'CX104']);
    assert.match(out.skipped[0].reason, /No email address on file for Carol/);
    assert.deepEqual(out.sent.sort(), unsent.filter((c) => c !== 'CX107').sort());
    assert.ok(ready.includes('CX101'));
    assert.equal(t.log.verified, 1, 'one login for the whole batch');
    assert.equal(t.log.closed, 1);
    const last = progress.at(-1);
    assert.deepEqual({ done: last.done, total: last.total, routeCode: last.routeCode }, { done: unsent.length, total: unsent.length, routeCode: unsent.at(-1) });
    assert.equal(progress.filter((p) => p.ok === true).length, out.sent.length, 'each email that went out is reported');
    assert.ok(progress.filter((p) => p.ok === false).every((p) => p.error), 'each failure comes with its reason');
    assert.deepEqual(progress[0].routes.map((r) => r.routeCode), unsent, 'the first update lists every email that will go out');
    assert.ok(progress[0].routes.every((r) => r.names.length), 'with the driver names');
    assert.deepEqual(progress[1], { done: 0, total: unsent.length, routeCode: unsent[0], sending: true });

    const m = t.log.sent.find((x) => x.subject.includes('CX101'));
    assert.deepEqual(m.from, { name: 'Dispatch', address: 'dispatch@gmail.com' });
    assert.deepEqual(m.to, [{ name: 'Alice Marie Driver', address: 'alice@example.com' }]);
    assert.equal(m.bcc, 'boss@example.com');
    assert.ok(m.html.includes('Hi Alice,'));
    assert.equal(m.attachments.length, 1);
    assert.equal(m.attachments[0].contentType, 'application/pdf');
    assert.equal((await PDFDocument.load(m.attachments[0].content)).getPageCount(), 1);

    const saved = store.loadRun(sv.run.id);
    assert.equal(saved.sent.CX101.how, 'emailed');
    assert.deepEqual(saved.sent.CX101.to, ['alice@example.com']);
    assert.equal(saved.sent.CX107, undefined, 'a failed send is not marked sent');
    assert.deepEqual(sv.unsentRoutes(), ['CX107'], 'only the failed one is left for the next Email all');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('History summary: shows each wave with its pad, what was sent with which pad, what failed and what was not sent', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  const t = fakeTransport({ fail: ['eve@example.com'] });
  try {
    const { sv } = await serviceWithRun(dir, t);
    sv.saveEmailSettings({ fromAddress: 'dispatch@gmail.com', password: 'pw' });
    const waves = sv.distribution().waves;
    for (const [i, w] of waves.entries()) sv.setWavePad(w.waveTime, String(i + 1));
    sv.setDecision('CX107', { recipients: ['EEEE5555'], manual: true }); // Eve's mailbox rejects
    await sv.emailRoutes(sv.unsentRoutes());
    sv.markSent('CX103', 'copied');

    const sum = sv.runSummary(sv.run.id);
    assert.equal(sum.label, sv.state().run.label);
    assert.deepEqual(sum.waves.map((w) => w.pad).filter(Boolean), waves.map((_, i) => String(i + 1)));
    const all = sum.waves.flatMap((w) => w.routes);
    const r101 = all.find((r) => r.routeCode === 'CX101');
    assert.equal(r101.result, 'sent');
    assert.equal(r101.how, 'Emailed');
    assert.deepEqual(r101.names, ['Alice Marie Driver']);
    assert.deepEqual(r101.to, ['alice@example.com']);
    assert.equal(r101.padSent, sum.waves.find((w) => w.waveTime === r101.waveTime).pad, 'the pad that went out is kept');
    const r107 = all.find((r) => r.routeCode === 'CX107');
    assert.equal(r107.result, 'failed');
    assert.match(r107.error, /refused the address/);
    assert.equal(all.find((r) => r.routeCode === 'CX103').how, 'Copied');
    assert.equal(sum.counts.failed, 1);
    assert.equal(sum.counts.sentOther, 1);
    assert.equal(sum.counts.emailed + sum.counts.sentOther + sum.counts.failed + sum.counts.notSent, sum.counts.routes);

    // Changing a pad after sending is called out, so a wrong pad can be traced.
    sv.setWavePad(r101.waveTime, '9');
    assert.ok(sv.runSummary(sv.run.id).problems.some((p) => p.startsWith('CX101 was sent with pad')));

    // A failed send that later goes through is no longer listed as failed.
    t.log.sent.length = 0;
    sv.markSent('CX107', 'manual');
    assert.equal(sv.runSummary(sv.run.id).counts.failed, 0);
    assert.throws(() => sv.runSummary('nope'), /could not be found/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Email all: a rejected login stops the batch before anything is sent', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  const t = fakeTransport({ authFail: true });
  try {
    const { sv } = await serviceWithRun(dir, t);
    sv.saveEmailSettings({ fromAddress: 'dispatch@gmail.com', password: 'wrong' });
    await assert.rejects(sv.emailRoutes(sv.unsentRoutes()), /Gmail rejected the login/);
    await assert.rejects(sv.sendTestEmail(), /Gmail rejected the login/);
    assert.equal(t.log.sent.length, 0);
    assert.deepEqual(sv.run.sent, {});
    assert.equal(sv.sending, false, 'a failed batch does not block the next one');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- what's new ----------
const { RELEASE_NOTES, compareVersions, notesBetween } = require('../src/core/releaseNotes');

test("What's new: notes cover the running version and pick the versions in between", () => {
  assert.equal(RELEASE_NOTES[0].version, require('../package.json').version, 'add release notes for the version in package.json');
  assert.ok(compareVersions('1.10.0', '1.9.0') > 0);
  assert.equal(compareVersions('1.1.0', '1.1'), 0);
  assert.deepEqual(notesBetween('1.0.0', '1.1.1').map((n) => n.version), ['1.1.1', '1.1.0']);
  assert.deepEqual(notesBetween('1.1.1', '1.1.1'), []);
});

test("What's new: shown once after an update, never on a fresh install", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const fresh = new Service(new Store(path.join(dir, 'fresh')));
    assert.deepEqual(fresh.whatsNewOnStart('1.1.1'), [], 'fresh install: nothing to announce');
    assert.deepEqual(fresh.whatsNewOnStart('1.1.1'), []);

    // Someone who used 1.0.0 or 1.1.0 (no version recorded) and just updated.
    const oldStore = new Store(path.join(dir, 'old'));
    oldStore.setSettings({ theme: 'dark' });
    const updated = new Service(oldStore);
    assert.deepEqual(updated.whatsNewOnStart('1.1.1').map((n) => n.version), ['1.1.1', '1.1.0']);
    assert.deepEqual(updated.whatsNewOnStart('1.1.1'), [], 'only shown the first time');

    oldStore.setSettings({ lastSeenVersion: '1.1.0' });
    assert.deepEqual(new Service(oldStore).whatsNewOnStart('1.1.1').map((n) => n.version), ['1.1.1']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- new day, Associate Data age, output folder ----------
const { addMonth } = require('../src/core/service');

test('Associate Data: due for a new import one calendar month after it was imported', () => {
  const local = (y, m, d) => new Date(y, m - 1, d, 9, 30).toISOString();
  assert.equal(addMonth(local(2026, 8, 15)), local(2026, 9, 15));
  assert.equal(addMonth(local(2026, 1, 31)), local(2026, 2, 28), 'short months use their last day');
  assert.equal(addMonth(local(2026, 12, 10)), local(2027, 1, 10));
  assert.equal(addMonth('not a date'), null);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const store = new Store(dir);
    store.saveAssociates({ fileName: 'a.csv', importedAt: local(2026, 8, 15), associates: associates(), warnings: [] });
    assert.equal(new Service(store).state().associatesMeta.refreshDueAt, local(2026, 9, 15));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const savedRun = (store, id, date, updatedAt) => {
  store.writeJson(path.join(store.runDir(id), 'run.json'), { id, date, sheets: [], routes: [], decisions: {}, sent: {}, updatedAt });
};

test('New day: asks once per day, clears only runs from earlier days, keeps the Associate Data', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const store = new Store(dir);
    store.saveAssociates({ fileName: 'a.csv', importedAt: new Date().toISOString(), associates: associates(), warnings: [] });
    savedRun(store, 'XYZ1_2026-09-23_CYCLE_1', '2026-09-23', '2026-09-23T15:00:00.000Z');
    savedRun(store, 'XYZ1_2026-09-24_CYCLE_1', '2026-09-24', '2026-09-24T15:00:00.000Z');
    savedRun(store, 'XYZ1_2026-09-25_CYCLE_1', '2026-09-25', '2026-09-25T15:00:00.000Z');
    const service = new Service(store);
    service.loadRun('XYZ1_2026-09-24_CYCLE_1');

    assert.deepEqual(service.newDayCheck('2026-09-25'), { previousRuns: 2 });
    assert.deepEqual(service.newDayCheck('2026-09-25'), { previousRuns: 0 }, 'only asked the first time that day');

    assert.equal(service.clearPreviousRuns('2026-09-25'), 2);
    assert.deepEqual(store.listRuns().map((r) => r.id), ['XYZ1_2026-09-25_CYCLE_1']);
    assert.equal(service.state().run.id, 'draft', 'the open run was cleared, so a new one starts');
    assert.equal(service.associates().length, associates().length, 'Associate Data is kept');

    assert.deepEqual(service.newDayCheck('2026-09-26'), { previousRuns: 1 }, 'the next day asks again');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Output folder: changing it moves the saved runs, and the app keeps using it after a restart', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const store = new Store(path.join(dir, 'data'));
    savedRun(store, 'RUN_A', '2026-09-24', '2026-09-24T15:00:00.000Z');
    savedRun(store, 'RUN_B', '2026-09-25', '2026-09-25T15:00:00.000Z');
    store.saveRunPdf('RUN_A', Buffer.from('%PDF-1.4 test'));
    const service = new Service(store);
    assert.equal(service.state().output.isDefault, true);

    const out = path.join(dir, 'My runs');
    assert.deepEqual(service.setOutputDir(out), { dir: out, moved: 2 });
    assert.deepEqual(store.runIds(store.defaultRunsDir), [], 'nothing left behind');
    assert.equal(store.readRunPdf('RUN_A').toString(), '%PDF-1.4 test');
    assert.deepEqual(service.state().output, { dir: out, isDefault: false, problem: null });

    const reopened = new Store(path.join(dir, 'data'));
    assert.equal(reopened.runsDir, out);
    assert.deepEqual(reopened.listRuns().map((r) => r.id), ['RUN_B', 'RUN_A']);

    // A folder that already has a run with the same name: nothing moves.
    const other = path.join(dir, 'other');
    savedRun({ runDir: (id) => path.join(other, id), writeJson: store.writeJson }, 'RUN_B', '2026-09-20', '2026-09-20T15:00:00.000Z');
    assert.throws(() => reopened.setOutputDir(other), /already has a folder named RUN_B/);
    assert.equal(reopened.runsDir, out);
    assert.deepEqual(reopened.runIds().sort(), ['RUN_A', 'RUN_B']);

    assert.throws(() => reopened.setOutputDir(path.join(out, 'RUN_A', 'inside')), /inside the saved run/);

    // Moving back to the default folder clears the setting.
    reopened.setOutputDir(reopened.defaultRunsDir);
    assert.equal(reopened.getSettings().outputDir, null);
    assert.deepEqual(reopened.runIds().sort(), ['RUN_A', 'RUN_B']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- display (text size, contrast) ----------
const { normalizeDisplay, zoomFor, stepTextSize, frostedSupported, frostedActive } = require('../src/core/display');

test('Display: the frosted look needs Windows 11 22H2 or newer, and High contrast turns it off', () => {
  assert.equal(normalizeDisplay({ frosted: true }).frosted, true);
  assert.equal(normalizeDisplay({ frosted: 'yes' }).frosted, false);
  assert.equal(frostedSupported('win32', '10.0.22621'), true);
  assert.equal(frostedSupported('win32', '10.0.26100'), true);
  assert.equal(frostedSupported('win32', '10.0.22000'), false); // first Windows 11
  assert.equal(frostedSupported('win32', '10.0.19045'), false); // Windows 10
  assert.equal(frostedSupported('darwin', '24.0.0'), false);
  assert.equal(frostedSupported('win32', ''), false);
  assert.equal(frostedActive({ frosted: true, contrast: 'normal' }, true), true);
  assert.equal(frostedActive({ frosted: true, contrast: 'high' }, true), false);
  assert.equal(frostedActive({ frosted: true, contrast: 'normal' }, false), false);
  assert.equal(frostedActive({ frosted: false, contrast: 'normal' }, true), false);
});

test('Display: defaults, text size steps stop at the ends, unknown values are ignored', () => {
  assert.deepEqual(normalizeDisplay({}), { theme: 'dark', textSize: 'normal', contrast: 'normal', frosted: false });
  assert.deepEqual(normalizeDisplay({ theme: 'light', textSize: 'huge', contrast: 'high', outputDir: 'x' }), { theme: 'light', textSize: 'normal', contrast: 'high', frosted: false });
  assert.equal(stepTextSize('normal', 1), 'large');
  assert.equal(stepTextSize('normal', -1), 'normal');
  assert.equal(stepTextSize('largest', 1), 'largest');
  assert.equal(stepTextSize('bogus', 1), 'large');
  assert.equal(zoomFor('normal'), 1);
  assert.ok(zoomFor('largest') > zoomFor('larger'));
});

// ---------- pads for each wave ----------
test('Distribute: lists each wave time in clock order with its route count and pad', () => {
  const d = distribute({ sheets: parsed.sheets, routes: routes(), associates: associates(), wavePads: { '09:55 AM': '2' } });
  assert.deepEqual(d.waves, [
    { waveTime: '09:50 AM', routes: 1, pad: null },
    { waveTime: '09:55 AM', routes: 7, pad: '2' },
  ]);
  assert.equal(byCode(d, 'CX101').sheet.pad, null);
  assert.equal(byCode(d, 'CX102').sheet.pad, '2');
  assert.equal(byCode(d, 'CX999').sheet, null, 'a route with no page has no sheet, so no pad');
});

test('Email: the pad shows as its own box and in the subject only when one is set', () => {
  const { renderEmailText, subjectFor } = require('../src/core/emailRender');
  const plain = parsed.sheets[0];
  assert.ok(!renderEmailHtml(plain).includes('Pad #'));
  assert.ok(!subjectFor(plain).includes('Pad'));

  const s = { ...plain, pad: '3 <b>' };
  const html = renderEmailHtml(s, { name: 'Alice Marie Driver' });
  assert.ok(html.includes('Pad #'));
  assert.ok(html.includes('3 &lt;b&gt;'), 'the pad is escaped like every other value');
  assert.ok(subjectFor(s).endsWith(' · 09:50 AM · Pad 3 <b>'));
  assert.match(renderEmailText(s), /\r\nPAD #: 3 <b>\r\n/);
});

test('Email: the pad is a tall box on the right, beside the route, staging, wave and date', () => {
  const plain = parsed.sheets[0];
  const html = renderEmailHtml({ ...plain, pad: '12' });
  const topRow = html.slice(html.indexOf('<tr>'), html.indexOf('</tr>'));
  assert.deepEqual(topRow.match(/>(Route|Staging|Pad #)</g), ['>Route<', '>Staging<', '>Pad #<']);
  assert.match(topRow, /<td rowspan="2"[^>]*>\s*<div[^>]*>Pad #</, 'reaches down beside Wave and Date');
  assert.ok(!renderEmailHtml(plain).includes('rowspan'), 'no pad, no pad column');

  // "Pad #" is bigger and bolder than the other labels.
  const labelSize = (label) => Number(html.match(new RegExp(`font-size:(\\d+)px;[^"]*">${label}<`))[1]);
  assert.ok(labelSize('Pad #') > labelSize('Route'));
  assert.match(html, /font-weight:800;[^"]*">Pad #</);

  // Values never split onto two lines by themselves, even on a narrow phone.
  assert.match(html, /white-space:nowrap;">09:50 AM</);

  const size = (pad) => Number(renderEmailHtml({ ...plain, pad }).match(/>Pad #<\/div>\s*<div style="font-size:(\d+)px;/)[1]);
  assert.equal(size('1'), size('12'));
  assert.ok(size('12') > size('B12') && size('B12') > size('DOOR 10 B2'), 'longer pads get a smaller number so they fit');
});

test('Email: the Date box shows the full day name, with the date on the line under it', () => {
  const dateBox = (sheet) => renderEmailHtml(sheet).match(/>Date<\/div>\s*<div style="([^"]*)">(.*?)<\/div>/);
  const [, style, text] = dateBox(parsed.sheets[0]);
  assert.equal(text, 'Thursday<br>Sep 24, 2026');
  assert.match(style, /white-space:nowrap;/, '"Sep 24" stays with "2026"');

  const days = { MON: 'Monday', TUE: 'Tuesday', WED: 'Wednesday', THU: 'Thursday', FRI: 'Friday', SAT: 'Saturday', SUN: 'Sunday' };
  for (const [abbr, day] of Object.entries(days)) assert.equal(dateBox({ ...parsed.sheets[0], dateLabel: `${abbr}, MAY 5, 2027` })[2], `${day}<br>May 5, 2027`);
  assert.equal(dateBox({ ...parsed.sheets[0], dateLabel: null })[2], '2026-09-24', 'no printed date: the plain one, as before');
});

test('Email: the greeting says the full day name too; the subject keeps it short', () => {
  const { renderEmailText, subjectFor } = require('../src/core/emailRender');
  const who = { name: 'Alice Driver' };
  assert.ok(renderEmailHtml(parsed.sheets[0], who).includes('Hi Alice, here is your route sheet for <span style="white-space:nowrap;">Thursday, Sep 24, 2026.</span></p>'), 'the date stays on one line');
  const text = renderEmailText(parsed.sheets[0], who);
  assert.ok(text.startsWith('Hi Alice, here is your route sheet for Thursday, Sep 24, 2026.\r\n'));
  assert.match(text, /\r\nWAVE: 09:50 AM {4}DATE: Thursday, Sep 24, 2026\r\n/);
  assert.match(subjectFor(parsed.sheets[0]), / · Thu, Sep 24, 2026 · 09:50 AM$/);
});

test('Email: the date stands out in a maroon box with white writing and a big, bold label', () => {
  for (const sheet of [parsed.sheets[0], { ...parsed.sheets[0], pad: '1' }]) {
    const html = renderEmailHtml(sheet);
    const dateBox = html.match(/<td [^>]*>\s*<div[^>]*>Date<\/div>\s*<div[^>]*>/)[0];
    assert.match(dateBox, /background:#8b1a2b;/);
    assert.match(dateBox, /<div style="[^"]*color:#ffffff;[^"]*">$/, 'the date itself is white');
    assert.equal(html.match(/background:#8b1a2b;/g).length, 1, 'only the date box is maroon');
  }
  const html = renderEmailHtml({ ...parsed.sheets[0], pad: '1' });
  const labelStyle = (label) => html.match(new RegExp(`<div style="([^"]*)">${label}</div>`))[1];
  assert.equal(labelStyle('Date'), labelStyle('Pad #'), '"Date" is as big and bold as "Pad #"');
  assert.notEqual(labelStyle('Date'), labelStyle('Wave'));
});

test('Email: the words in every box at the top are centered, side to side and top to bottom', () => {
  for (const sheet of [parsed.sheets[0], { ...parsed.sheets[0], pad: '1' }]) {
    const html = renderEmailHtml(sheet);
    const boxes = html.slice(html.indexOf('<table'), html.indexOf('</table>')).match(/<td [^>]*>/g);
    assert.equal(boxes.length, sheet.pad ? 5 : 4);
    for (const box of boxes) assert.match(box, /text-align:center;vertical-align:middle;/);
  }
});

test('Service: pads are saved with the run, trimmed, cleared with a blank, and put on the email and summary', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const store = new Store(path.join(dir, 'data'));
    const sv = new Service(store);
    fs.writeFileSync(path.join(dir, 'sheets.pdf'), pdfBuffer);
    fs.writeFileSync(path.join(dir, 'AssociateData.csv'), ASSOCIATES_CSV);
    fs.writeFileSync(path.join(dir, 'Routes.csv'), ROUTES_CSV);
    await sv.importFile(path.join(dir, 'sheets.pdf'));
    await sv.importFile(path.join(dir, 'AssociateData.csv'));
    await sv.importFile(path.join(dir, 'Routes.csv'));

    assert.equal(sv.setWavePad('09:50 AM', '  4 '), '4');
    assert.equal(sv.setWavePad('09:55 AM', 'B12'), 'B12');
    assert.throws(() => sv.setWavePad('', '1'), /wave time/);
    assert.deepEqual(sv.state().run.wavePads, { '09:50 AM': '4', '09:55 AM': 'B12' });
    assert.deepEqual(sv.state().distribution.waves.map((w) => w.pad), ['4', 'B12']);

    const reopened = new Service(store);
    reopened.loadRun(sv.run.id);
    assert.deepEqual(reopened.wavePads(), { '09:50 AM': '4', '09:55 AM': 'B12' });
    assert.equal(reopened.sheet('CX101').pad, '4');
    assert.match(reopened.preview('CX101').subject, /Pad 4$/);
    assert.ok(reopened.preview('CX101').html.includes('Pad #'));
    const e = await reopened.emailFor('CX101');
    assert.match(e.text, /PAD #: 4/);

    // Re-importing the same PDF keeps the pads; a run saved before pads existed just has none.
    await reopened.importFile(path.join(dir, 'sheets.pdf'));
    assert.equal(reopened.sheet('CX101').pad, '4');
    delete reopened.run.wavePads;
    assert.deepEqual(reopened.wavePads(), {});
    assert.equal(reopened.sheet('CX101').pad, null);

    // "Email all" first shows each wave, earliest first, with the pad its emails will carry.
    const plan = sv.sendPlan(['CX103', 'CX101', 'CX102']);
    assert.equal(plan.total, 3);
    assert.deepEqual(plan.waves.map((w) => [w.waveTime, w.pad, w.routes, w.sharedPad]),
      [['09:50 AM', '4', ['CX101'], false], ['09:55 AM', 'B12', ['CX103', 'CX102'], false]]);
    assert.equal(plan.missingPads, 0);
    // The same pad on two waves is flagged; a wave with no pad is counted.
    sv.setWavePad('09:55 AM', '4');
    assert.deepEqual(sv.sendPlan(['CX101', 'CX102']).waves.map((w) => w.sharedPad), [true, true]);
    sv.setWavePad('09:55 AM', '');
    const gap = sv.sendPlan(['CX101', 'CX102', 'CX103']);
    assert.equal(gap.missingPads, 2);
    assert.deepEqual(gap.waves.map((w) => w.sharedPad), [false, false]);
    sv.setWavePad('09:55 AM', 'B12');

    assert.equal(sv.setWavePad('09:50 AM', '   '), null);
    assert.deepEqual(sv.wavePads(), { '09:55 AM': 'B12' });
    const out = await sv.exportAll(path.join(dir, 'out'));
    const csv = fs.readFileSync(path.join(out.folder, 'Distribution summary.csv'), 'utf8');
    assert.match(csv, /^"Route","Staging","Wave","Pad",/);
    assert.match(csv, /"CX102","STG\.A2\.1","09:55 AM","B12"/);
    assert.match(csv, /"CX101","STG\.A1\.1","09:50 AM",""/);
    assert.match(fs.readFileSync(path.join(out.folder, 'Distribution summary.html'), 'utf8'), /<th>Pad<\/th>/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Associates: an email changed in the app is used, checked, and kept across imports', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const file = path.join(dir, 'AssociateData.csv');
    fs.writeFileSync(file, ASSOCIATES_CSV);
    const store = new Store(path.join(dir, 'data'));
    const sv = new Service(store);
    await sv.importFile(file);

    assert.throws(() => sv.setAssociateEmail('CCCC3333', 'carol at example'), /not a valid email/);
    assert.throws(() => sv.setAssociateEmail('CCCC3333', '  '), /Type an email/);
    assert.throws(() => sv.setAssociateEmail('ZZZZ9999', 'z@example.com'), /not in the Associate Data/);

    sv.setAssociateEmail('CCCC3333', ' carol@example.com ');
    sv.setAssociateEmail('BBBB2222', 'bob.new@example.com');
    const carol = sv.state().associates.find((x) => x.transporterId === 'CCCC3333');
    assert.equal(carol.email, 'carol@example.com');
    assert.equal(carol.emailEdited, true);
    assert.equal(carol.importedEmail, '');
    assert.equal(sv.state().associatesMeta.missingEmail, 0);
    assert.equal(sv.state().associatesMeta.editedEmail, 2);

    // Typing the imported address again removes the change.
    sv.setAssociateEmail('BBBB2222', 'BOB@example.com');
    assert.equal(sv.state().associates.find((x) => x.transporterId === 'BBBB2222').emailEdited, undefined);
    sv.setAssociateEmail('BBBB2222', 'bob.new@example.com');

    // A new import keeps both changes; once the file has Carol's address, her change is dropped.
    const r1 = await new Service(store).importFile(file);
    assert.match(r1.message, /Kept 2 email addresses/);
    fs.writeFileSync(file, ASSOCIATES_CSV.replace('1/30/2032,,,,ACTIVE', '1/30/2032,,,carol@example.com,ACTIVE'));
    const sv2 = new Service(store);
    const r2 = await sv2.importFile(file);
    assert.match(r2.message, /Kept 1 email address you/);
    assert.deepEqual(Object.keys(store.getEmailEdits()), ['BBBB2222']);
    assert.equal(sv2.associates().find((x) => x.transporterId === 'BBBB2222').email, 'bob.new@example.com');

    assert.equal(sv2.resetAssociateEmail('BBBB2222'), 'bob@example.com');
    assert.equal(sv2.associates().find((x) => x.transporterId === 'BBBB2222').email, 'bob@example.com');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Service: finds today\'s files in the Downloads folder by what is inside them', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const dl = path.join(dir, 'Downloads');
    fs.mkdirSync(dl);
    const now = new Date();
    const noon = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
    const sv = new Service(new Store(path.join(dir, 'data')));

    // Nothing useful yet: an unrelated PDF and spreadsheet, and a folder that only looks like a file.
    fs.writeFileSync(path.join(dl, 'invoice.pdf'), await PDFDocument.create().then((d) => { d.addPage(); return d.save(); }));
    fs.writeFileSync(path.join(dl, 'notes.csv'), 'a,b\n1,2\n');
    fs.mkdirSync(path.join(dl, 'folder.pdf'));
    let r = await sv.importFromFolder(dl, { now: noon });
    assert.deepEqual(r.imported, []);
    assert.deepEqual(r.missing, ['pdf', 'routes', 'associates']);

    // The real files, with the kind of names browsers and Cortex give them.
    const routesName = `Routes_XYZ1_${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}_10_15 (PDT).csv`;
    fs.writeFileSync(path.join(dl, 'Scan 0042 (1).pdf'), pdfBuffer);
    fs.writeFileSync(path.join(dl, routesName), ROUTES_CSV);
    fs.writeFileSync(path.join(dl, 'AssociateData (3).csv'), ASSOCIATES_CSV);
    r = await sv.importFromFolder(dl, { now: new Date(Date.now() + 1000) });
    assert.deepEqual(r.imported.map((x) => [x.kind, x.fileName]), [
      ['pdf', 'Scan 0042 (1).pdf'], ['routes', routesName], ['associates', 'AssociateData (3).csv']]);
    assert.deepEqual(r.missing, []);
    assert.equal(sv.run.id, 'XYZ1_2026-09-24_CYCLE1');
    assert.equal(sv.run.routes.length, 7);
    assert.ok(sv.store.getAssociates());

    // Asking again loads nothing twice.
    r = await sv.importFromFolder(dl, { now: new Date(Date.now() + 1000) });
    assert.deepEqual(r.imported, []);
    assert.deepEqual(r.already, ['pdf', 'routes', 'associates']);
    assert.deepEqual(r.missing, []);

    // No Associate Data file at all: the other two still load, and the miss is reported.
    fs.rmSync(path.join(dl, 'AssociateData (3).csv'));
    const fresh = new Service(new Store(path.join(dir, 'data2')));
    r = await fresh.importFromFolder(dl, { now: new Date(Date.now() + 1000) });
    assert.deepEqual(r.imported.map((x) => x.kind), ['pdf', 'routes']);
    assert.deepEqual(r.missing, ['associates']);

    // A missing folder gives a plain message instead of a crash.
    await assert.rejects(sv.importFromFolder(path.join(dir, 'nope')), /Downloads folder/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Service: finding files never uses yesterday\'s PDF or Routes file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const dl = path.join(dir, 'Downloads');
    fs.mkdirSync(dl);
    for (const [file, data] of [['old sheets.pdf', pdfBuffer], ['Routes_old.csv', ROUTES_CSV], ['AssociateData.csv', ASSOCIATES_CSV]]) {
      fs.writeFileSync(path.join(dl, file), data);
    }
    const sv = new Service(new Store(path.join(dir, 'data')));
    // The files were saved just now, so a day later they are yesterday's.
    const tomorrow = new Date(Date.now() + 26 * 3600 * 1000);
    const r = await sv.importFromFolder(dl, { now: tomorrow });
    // With no driver list loaded at all, an older Associate Data file is still better than none.
    assert.deepEqual(r.imported.map((x) => x.kind), ['associates']);
    assert.deepEqual(r.missing, ['pdf', 'routes']);
    assert.equal(sv.run.pdf, null);

    // A PDF with that day's date in its name still counts when it was downloaded the evening before,
    // and it wins over a newer PDF named for another day.
    const mdY = `${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}-${tomorrow.getFullYear()}`;
    const named = `ETDT - XYZ1 - ${mdY} - CYCLE_1.pdf`;
    const dated = new Service(new Store(path.join(dir, 'data3')));
    fs.writeFileSync(path.join(dl, named), pdfBuffer);
    fs.writeFileSync(path.join(dl, 'ETDT - XYZ1 - 01-02-2020 - CYCLE_1.pdf'), pdfBuffer);
    const early = await dated.importFromFolder(dl, { kinds: ['pdf'], now: tomorrow });
    assert.deepEqual(early.imported.map((x) => x.fileName), [named]);
    fs.rmSync(path.join(dl, named));

    // A PDF named for another day is skipped, even when it was only just downloaded.
    const wrongDay = new Service(new Store(path.join(dir, 'data4')));
    const dl2 = path.join(dir, 'Downloads2');
    fs.mkdirSync(dl2);
    fs.writeFileSync(path.join(dl2, 'ETDT - XYZ1 - 01-02-2020 - CYCLE_1.pdf'), pdfBuffer);
    const skipped = await wrongDay.importFromFolder(dl2, { kinds: ['pdf'] });
    assert.deepEqual([skipped.imported, skipped.missing], [[], ['pdf']]);
    assert.equal(skipped.otherDayPdf, 'ETDT - XYZ1 - 01-02-2020 - CYCLE_1.pdf');
    fs.rmSync(path.join(dl, 'ETDT - XYZ1 - 01-02-2020 - CYCLE_1.pdf'));

    // One file at a time: only that kind is looked for, and a miss is always reported.
    const one = await sv.importFromFolder(dl, { kinds: ['pdf'], now: tomorrow });
    assert.deepEqual([one.imported, one.already, one.missing], [[], [], ['pdf']]);
    const today = await sv.importFromFolder(dl, { kinds: ['routes'] });
    assert.deepEqual(today.imported.map((x) => x.kind), ['routes']);
    assert.equal(sv.run.pdf, null, 'the PDF was not asked for');
    // Asking for the Associate Data alone takes a newer file of any age.
    fs.writeFileSync(path.join(dl, 'AssociateData (1).csv'), ASSOCIATES_CSV);
    const roster = await sv.importFromFolder(dl, { kinds: ['associates'], now: tomorrow });
    assert.deepEqual(roster.imported.map((x) => x.fileName), ['AssociateData (1).csv']);
    const again = await sv.importFromFolder(dl, { kinds: ['associates'], now: tomorrow });
    assert.deepEqual([again.imported, again.already], [[], ['associates']]);
    // The disk's clock can run a little ahead of the app's clock (seen on Windows). A file stamped a
    // moment after it was loaded is still the same file, so it is not loaded a second time.
    const ahead = path.join(dl, 'AssociateData (2).csv');
    fs.writeFileSync(ahead, ASSOCIATES_CSV);
    const soon = new Date(Date.now() + 800);
    fs.utimesSync(ahead, soon, soon);
    const first = await sv.importFromFolder(dl, { kinds: ['associates'], now: tomorrow });
    assert.deepEqual(first.imported.map((x) => x.fileName), ['AssociateData (2).csv']);
    const second = await sv.importFromFolder(dl, { kinds: ['associates'], now: tomorrow });
    assert.deepEqual([second.imported, second.already], [[], ['associates']]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Service: warns when the Routes file is for another day or station than the PDF', async () => {
  assert.deepEqual(routesFileNameInfo('Routes_DHO8_2026-12-20_12_55 (CST).xlsx'), { station: 'DHO8', date: '2026-12-20' });
  assert.deepEqual(routesFileNameInfo('routes_dho8_2026-12-20_12_55 (CST) (1).csv'), { station: 'DHO8', date: '2026-12-20' });
  assert.equal(routesFileNameInfo('Routes.csv'), null);
  assert.equal(routesFileNameInfo('My Routes_DHO8_2026-12-20.xlsx'), null);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const put = (name, data) => { const f = path.join(dir, name); fs.writeFileSync(f, data); return f; };
    const sv = new Service(new Store(path.join(dir, 'data')));
    // Only one of the two files: nothing to compare yet.
    await sv.importFile(put('Routes_XYZ1_2026-09-23_09_41 (PDT).csv', ROUTES_CSV));
    assert.equal(sv.state().run.routesMismatch, null);
    // The PDF is for XYZ1 on Sep 24, the Routes file says Sep 23.
    await sv.importFile(put('sheets.pdf', pdfBuffer));
    let mm = sv.state().run.routesMismatch;
    assert.deepEqual([mm.station, mm.date], [false, true]);
    assert.match(mm.message, /a different day/);
    assert.match(mm.detail, /XYZ1 on Wed, Sep 23, 2026.*XYZ1 on Thu, Sep 24, 2026/);
    assert.equal(sv.sendPlan().routesMismatch.date, true, 'the check before emailing carries the warning too');
    // Another station on the right day.
    await sv.importFile(put('Routes_ABC2_2026-09-24_09_41 (PDT).csv', ROUTES_CSV));
    mm = sv.state().run.routesMismatch;
    assert.deepEqual([mm.station, mm.date], [true, false]);
    // The right file clears it, and so does a name that says nothing.
    await sv.importFile(put('Routes_XYZ1_2026-09-24_09_41 (PDT).csv', ROUTES_CSV));
    assert.equal(sv.state().run.routesMismatch, null);
    assert.equal(sv.sendPlan().routesMismatch, null);
    await sv.importFile(put('Routes.csv', ROUTES_CSV));
    assert.equal(sv.state().run.routesMismatch, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Service: Auto find uses the day and station in the Routes file\'s name', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const dl = path.join(dir, 'Downloads');
    fs.mkdirSync(dl);
    const now = new Date();
    const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const today = iso(now);
    const put = (name, data = ROUTES_CSV) => fs.writeFileSync(path.join(dl, name), data);
    const wait = () => new Promise((r) => setTimeout(r, 15));

    // Only a Routes file named for another day: skipped, and named in the result.
    put('Routes_XYZ1_2020-01-02_09_41 (PDT).csv');
    let sv = new Service(new Store(path.join(dir, 'data1')));
    let r = await sv.importFromFolder(dl, { kinds: ['routes'] });
    assert.deepEqual([r.imported, r.missing], [[], ['routes']]);
    assert.equal(r.otherDayRoutes, 'Routes_XYZ1_2020-01-02_09_41 (PDT).csv');

    // Named for today beats a newer download with a plain name.
    put(`Routes_ABC2_${today}_09_41 (PDT).csv`);
    await wait();
    put('Routes.csv');
    r = await sv.importFromFolder(dl, { kinds: ['routes'] });
    assert.deepEqual(r.imported.map((x) => x.fileName), [`Routes_ABC2_${today}_09_41 (PDT).csv`]);
    assert.equal(r.otherDayRoutes, null);

    // Two stations named for today: the PDF's station (XYZ1) wins, even though the other is newer.
    put(`Routes_XYZ1_${today}_09_41 (PDT).csv`);
    await wait();
    put(`Routes_ABC2_${today}_09_45 (PDT).csv`);
    put('sheets.pdf', pdfBuffer);
    sv = new Service(new Store(path.join(dir, 'data2')));
    r = await sv.importFromFolder(dl, { now: new Date(Date.now() + 1000) });
    assert.equal(r.imported.find((x) => x.kind === 'routes').fileName, `Routes_XYZ1_${today}_09_41 (PDT).csv`);

    // A Routes file named for a day still counts when it was downloaded the evening before.
    const tomorrow = new Date(now.getTime() + 24 * 3600 * 1000);
    fs.rmSync(dl, { recursive: true });
    fs.mkdirSync(dl);
    put(`Routes_XYZ1_${iso(tomorrow)}_20_05 (PDT).csv`);
    sv = new Service(new Store(path.join(dir, 'data3')));
    r = await sv.importFromFolder(dl, { kinds: ['routes'], now: tomorrow });
    assert.deepEqual(r.imported.map((x) => x.fileName), [`Routes_XYZ1_${iso(tomorrow)}_20_05 (PDT).csv`]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Service: Auto find uses the copy with the highest number in brackets', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const dl = path.join(dir, 'Downloads');
    fs.mkdirSync(dl);
    const put = (name, data, minsAgo = 0) => {
      const f = path.join(dl, name);
      fs.writeFileSync(f, data);
      return f;
    };
    const wait = () => new Promise((r) => setTimeout(r, 15));
    // The numbered copies are written first, so going by time alone would pick the plain names.
    put('Routes_XYZ1 (CST) (10).csv', ROUTES_CSV);
    put('Routes_XYZ1 (CST) (2).csv', ROUTES_CSV);
    put('sheets (2).pdf', pdfBuffer);
    put('sheets (1).pdf', pdfBuffer);
    put('AssociateData (1).csv', ASSOCIATES_CSV);
    await wait();
    put('Routes_XYZ1 (CST).csv', ROUTES_CSV);
    put('sheets.pdf', pdfBuffer);
    put('AssociateData.csv', ASSOCIATES_CSV);
    const sv = new Service(new Store(path.join(dir, 'data')));
    const r = await sv.importFromFolder(dl, { now: new Date(Date.now() + 1000) });
    assert.deepEqual(r.imported.map((x) => x.fileName), ['sheets (2).pdf', 'Routes_XYZ1 (CST) (10).csv', 'AssociateData (1).csv']);

    // A different file downloaded later still wins over older numbered copies.
    await wait();
    put('new sheets.pdf', pdfBuffer);
    const next = await sv.importFromFolder(dl, { kinds: ['pdf'], now: new Date(Date.now() + 1000) });
    assert.deepEqual(next.imported.map((x) => x.fileName), ['new sheets.pdf']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('launch times are split into three parts and only the newest are kept', () => {
  const launchLog = require('../src/core/launchLog');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-launch-'));
  try {
    assert.deepEqual(launchLog.read(dir), []);
    const t = Date.parse('2026-12-20T15:00:00Z');
    const first = launchLog.record(dir, { processStart: t, codeStart: t + 1500, windowMade: t + 1900, screenDrawn: t + 2400 }, '1.5.9');
    assert.deepEqual({ ...first[0], at: undefined }, { at: undefined, version: '1.5.9', newVersion: true, before: 1500, setup: 400, screen: 500, total: 2400 });

    // The same version again is not a "new version" launch; an unknown start time leaves that part out.
    const second = launchLog.record(dir, { processStart: null, codeStart: t + 1500, windowMade: t + 1900, screenDrawn: t + 2400 }, '1.5.9');
    assert.equal(second.length, 2);
    assert.equal(second[0].newVersion, false);
    assert.equal(second[0].before, null);
    assert.equal(second[0].total, 900);
    assert.match(launchLog.asText(second), /total 0\.9 s \| Windows starting the app \? \| app getting ready 0\.4 s \| showing the screen 0\.5 s/);

    for (let i = 0; i < launchLog.KEEP + 5; i++) launchLog.record(dir, { processStart: t, codeStart: t + 1, windowMade: t + 2, screenDrawn: t + 3 }, '1.6.0');
    assert.equal(launchLog.read(dir).length, launchLog.KEEP);
    // A damaged file is treated as empty instead of stopping the app.
    fs.writeFileSync(path.join(dir, 'launch-times.json'), '{oops');
    assert.deepEqual(launchLog.read(dir), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
