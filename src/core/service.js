'use strict';
// App logic, independent of Electron so it can be tested with plain Node.

const fs = require('fs');
const path = require('path');
const { parseRouteSheetPdf } = require('./pdfParser');
const { readTable, parseAssociates, parseRoutes, parseCsvRows } = require('./tableParsers');
const { distribute, STATES, waveSortKey } = require('./matcher');
const { buildRouteEmail, extractPages, safeFileName } = require('./exporter');
const { renderEmailHtml, subjectFor, esc } = require('./emailRender');
const mailer = require('./mailer');
const googleAuth = require('./googleAuth');
const gmailApi = require('./gmailApi');
const { privacyPolicyUrl, SUPPORT_EMAIL, ACCESS_REQUEST_URL } = require('./googleConfig');
const { compareVersions, notesBetween } = require('./releaseNotes');

const DRAFT_ID = 'draft';

function localDay(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const localToday = () => localDay(new Date());

/** The same moment one calendar month later; Jan 31 becomes the last day of February. */
function addMonth(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + 1);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return d.toISOString();
}

/** The day a saved run is for: its route sheet date, or the day it was last changed if it has none. */
function runDay(run) {
  if (run.date) return run.date;
  const d = new Date(run.updatedAt || run.createdAt);
  return Number.isNaN(d.getTime()) ? '' : localDay(d);
}

function runIdFor(sheet) {
  const parts = [sheet.station, sheet.date, sheet.cycle].filter(Boolean).map((p) => String(p).replace(/[^A-Za-z0-9-]/g, ''));
  return parts.length ? parts.join('_') : `run_${Date.now()}`;
}

function runLabel(run) {
  if (!run || !run.date) return run && run.id === DRAFT_ID ? 'New run (no route sheet PDF yet)' : run?.id || '';
  const d = new Date(`${run.date}T12:00:00`);
  const pretty = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  return [run.station, pretty, run.cycle].filter(Boolean).join(' · ');
}

// Finding the day's files in Downloads: skip huge files, and don't open more than a few of each type.
const AUTO_FIND_MAX_BYTES = 100 * 1024 * 1024;
const AUTO_FIND_MAX_TRIES = 8;
// A PDF named with today's date may have been downloaded up to two days early.
const AUTO_FIND_EARLY_MS = 2 * 24 * 3600 * 1000;

/**
 * Cortex names the Routes export like "Routes_DHO8_2026-12-20_12_55 (CST).xlsx": station, date,
 * then the time it was downloaded. Returns the station and date, or null for any other name.
 */
function routesFileNameInfo(fileName) {
  const m = /^Routes_([A-Za-z0-9]+)_(\d{4}-\d{2}-\d{2})(?!\d)/i.exec(String(fileName || ''));
  return m ? { station: m[1].toUpperCase(), date: m[2] } : null;
}

const prettyDay = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
};

/**
 * Compares the station and date in the Routes file's name with the ones printed on the route
 * sheet PDF. Route codes repeat from day to day, so yesterday's Routes file would otherwise match
 * today's PDF and send sheets to yesterday's drivers. Returns null when they agree, or when
 * either file is missing or the Routes file's name doesn't follow Cortex's pattern.
 */
function routesMismatch(run) {
  const info = run.routesFile && routesFileNameInfo(run.routesFile.fileName);
  if (!info || !run.pdf || !run.station || !run.date) return null;
  const station = info.station !== String(run.station).toUpperCase();
  const date = info.date !== run.date;
  if (!station && !date) return null;
  const what = station && date ? 'a different station and day' : station ? 'a different station' : 'a different day';
  return {
    station,
    date,
    routesFile: `${info.station} on ${prettyDay(info.date)}`,
    pdf: `${String(run.station).toUpperCase()} on ${prettyDay(run.date)}`,
    message: `The Routes file is for ${what} than the route sheet PDF.`,
    detail: `The Routes file is for ${info.station} on ${prettyDay(info.date)}. The route sheets are for ${String(run.station).toUpperCase()} on ${prettyDay(run.date)}. `
      + 'Route sheets could go to the wrong drivers. Load the Routes file that goes with this PDF.',
  };
}

/** Guesses what kind of file this is from its extension and headers. */
async function detectKind(filePath, buffer) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.pdf') return 'pdf';
  if (ext === '.xlsx') return 'routes';
  if (ext === '.csv' || ext === '.txt') {
    const header = (parseCsvRows(buffer.toString('utf8').split(/\r?\n/).slice(0, 5).join('\n'))[0] || []).map((h) => h.toLowerCase().replace(/[^a-z]/g, ''));
    if (header.includes('routecode')) return 'routes';
    if (header.includes('transporterid')) return 'associates';
  }
  throw new Error(`Can't tell what "${path.basename(filePath)}" is. Use the route sheet PDF, the Routes .xlsx/.csv, or the Associate Data .csv.`);
}

class Service {
  /**
   * @param {Store} store
   * @param {{secrets?: {available():boolean, encrypt(s:string):string, decrypt(s:string):string}, createTransport?: Function,
   *   google?: {clientId:string, clientSecret?:string}, openBrowser?: (url:string)=>any, fetch?: Function}} [options]
   *   secrets encrypts the email App Password and the Google sign-in (Electron safeStorage in the app);
   *   createTransport is nodemailer's, swappable in tests. google holds this build's Google client ID
   *   (see googleConfig.js); without one, "Sign in with Google" is not offered. openBrowser opens the
   *   system web browser for the sign-in, and fetch talks to Google; both are swappable in tests.
   */
  constructor(store, options = {}) {
    this.store = store;
    this.secrets = options.secrets || null;
    this.createTransport = options.createTransport || null;
    this.google = options.google && options.google.clientId ? { clientId: options.google.clientId, clientSecret: options.google.clientSecret || '' } : null;
    this.openBrowser = options.openBrowser || null;
    this.fetch = options.fetch || ((...args) => fetch(...args));
    // The short-lived Google access token is kept in memory only, never on disk.
    this.googleAccess = null;
    this.googleSignInAbort = null;
    this.sending = false;
    // Email must be set up before the app can be used. Anyone who already had it working when
    // this rule arrived (or whose Google sign-in merely ran out) is never shown the set-up screen.
    if (!store.getSettings().emailSetupDone && (!this.emailProblem() || this.googleAccount())) {
      store.setSettings({ emailSetupDone: true });
    }
    // Reopen the last run only if it is for today; older runs stay available under History.
    const last = store.getSettings().lastRunId;
    const run = last && store.loadRun(last);
    this.run = run && (run.date >= localToday() || run.id === DRAFT_ID) ? run : this.emptyRun();
  }

  emptyRun() {
    return { id: DRAFT_ID, station: null, date: null, cycle: null, createdAt: new Date().toISOString(), pdf: null, sheets: [], routesFile: null, routes: [], decisions: {}, sent: {}, wavePads: {} };
  }

  persist() {
    if (!this.run.pdf && !this.run.routesFile) return;
    this.store.saveRun(this.run);
    this.store.setSettings({ lastRunId: this.run.id });
  }

  /** The imported associates, with any email address changed in the app put in place of the imported one. */
  associates() {
    const a = this.store.getAssociates();
    if (!a) return [];
    const edits = this.store.getEmailEdits();
    return a.associates.map((x) => (edits[x.transporterId]
      ? { ...x, email: edits[x.transporterId].email, importedEmail: x.email, emailEdited: true }
      : x));
  }

  /**
   * Changes the email address of one associate. The change is kept when a new Associate Data
   * file is imported, until that file has the same address (then it is no longer needed).
   * Typing the imported address again removes the change.
   */
  setAssociateEmail(transporterId, email) {
    const a = this.store.getAssociates();
    const person = a && a.associates.find((x) => x.transporterId === transporterId);
    if (!person) throw new Error(`Transporter ID ${transporterId} is not in the Associate Data.`);
    const address = String(email || '').trim();
    if (!address) throw new Error('Type an email address.');
    if (!mailer.isEmail(address)) throw new Error(`"${address}" is not a valid email address. It should look like name@example.com.`);
    const edits = { ...this.store.getEmailEdits() };
    if (person.email && person.email.toLowerCase() === address.toLowerCase()) delete edits[transporterId];
    else edits[transporterId] = { email: address, editedAt: new Date().toISOString() };
    this.store.saveEmailEdits(edits);
    return address;
  }

  /** Goes back to the email address from the imported Associate Data file. */
  resetAssociateEmail(transporterId) {
    const edits = { ...this.store.getEmailEdits() };
    delete edits[transporterId];
    this.store.saveEmailEdits(edits);
    const a = this.store.getAssociates();
    const person = a && a.associates.find((x) => x.transporterId === transporterId);
    return person ? person.email : '';
  }

  distribution() {
    return distribute({ sheets: this.run.sheets, routes: this.run.routes, associates: this.associates(), decisions: this.run.decisions, wavePads: this.wavePads() });
  }

  /** Pad number for each wave time in this run, e.g. { '09:50 AM': '3' }. Runs saved before pads existed have none. */
  wavePads() {
    return this.run.wavePads || {};
  }

  padFor(waveTime) {
    return (waveTime && this.wavePads()[waveTime]) || null;
  }

  /** Sets (or, with an empty value, clears) the pad for every route sheet with this wave time. */
  setWavePad(waveTime, pad) {
    const wave = String(waveTime || '').trim();
    if (!wave) throw new Error('That wave time is not in this run.');
    const value = String(pad ?? '').replace(/\s+/g, ' ').trim().slice(0, 10);
    const pads = { ...this.wavePads() };
    if (value) pads[wave] = value;
    else delete pads[wave];
    this.run.wavePads = pads;
    this.persist();
    return value || null;
  }

  state() {
    const a = this.store.getAssociates();
    const list = this.associates();
    return {
      associates: list,
      associatesMeta: a
        ? {
            fileName: a.fileName,
            importedAt: a.importedAt,
            count: list.length,
            active: list.filter((x) => x.status === 'ACTIVE').length,
            inactive: list.filter((x) => x.status !== 'ACTIVE').length,
            missingEmail: list.filter((x) => !x.email).length,
            editedEmail: list.filter((x) => x.emailEdited).length,
            warnings: a.warnings || [],
            // When this import is a month old and a newer Associate Data file should be imported.
            refreshDueAt: addMonth(a.importedAt),
          }
        : null,
      output: { dir: this.store.runsDir, isDefault: this.store.runsDir === this.store.defaultRunsDir, problem: this.store.outputDirProblem },
      runs: this.store.listRuns().map((r) => ({ id: r.id, label: runLabel(r), date: r.date, updatedAt: r.updatedAt, sheets: r.sheets.length, routes: r.routes.length })),
      run: {
        id: this.run.id,
        label: runLabel(this.run),
        station: this.run.station,
        date: this.run.date,
        cycle: this.run.cycle,
        pdf: this.run.pdf,
        routesFile: this.run.routesFile,
        routesMismatch: routesMismatch(this.run),
        sheetCount: this.run.sheets.length,
        checkFailures: this.run.sheets.filter((s) => !s.check.ok).map((s) => s.routeCode),
        sent: this.run.sent,
        decisions: this.run.decisions,
        wavePads: this.wavePads(),
      },
      distribution: this.distribution(),
      email: { problem: this.emailProblem(), setupRequired: this.emailSetupRequired(), method: this.emailMethod(), fromAddress: this.emailSender(), sending: this.sending, unsent: this.unsentRoutes().length },
    };
  }

  async importFile(filePath, buffer, kind) {
    buffer = buffer || fs.readFileSync(filePath);
    kind = kind || (await detectKind(filePath, buffer));
    const fileName = path.basename(filePath);
    const importedAt = new Date().toISOString();

    if (kind === 'associates') {
      const { associates, warnings } = parseAssociates(await readTable(filePath, buffer));
      if (!associates.length) throw new Error(`No associates were found in ${fileName}.`);
      this.store.saveAssociates({ fileName, importedAt, associates, warnings });
      // Email changes made in the app stay, unless the new file already has that address.
      const edits = { ...this.store.getEmailEdits() };
      for (const [id, e] of Object.entries(edits)) {
        const x = associates.find((p) => p.transporterId === id);
        if (x && x.email && x.email.toLowerCase() === String(e.email).toLowerCase()) delete edits[id];
      }
      this.store.saveEmailEdits(edits);
      const kept = associates.filter((x) => edits[x.transporterId]).length;
      const keptNote = kept ? ` Kept ${kept === 1 ? '1 email address' : `${kept} email addresses`} you changed in the app.` : '';
      return { kind, message: `Imported ${associates.length} associates from ${fileName}.${keptNote}`, warnings };
    }

    if (kind === 'routes') {
      const { routes, warnings } = parseRoutes(await readTable(filePath, buffer));
      if (!routes.length) throw new Error(`No routes were found in ${fileName}.`);
      // A routes file that shares no route codes with the open run's PDF belongs to a different day.
      if (this.run.sheets.length && !routes.some((r) => this.run.sheets.some((s) => s.routeCode === r.routeCode))) {
        this.run = this.emptyRun();
      }
      this.run.routes = routes;
      this.run.routesFile = { fileName, importedAt, warnings };
      this.pruneDecisions();
      this.persist();
      return { kind, message: `Imported ${routes.length} routes from ${fileName}.`, warnings };
    }

    if (kind === 'pdf') {
      const { sheets, pageErrors, pageCount } = await parseRouteSheetPdf(buffer);
      if (!sheets.length) throw new Error(`No route sheets were found in ${fileName}.`);
      const dupes = sheets.map((s) => s.routeCode).filter((c, i, a) => a.indexOf(c) !== i);
      const warnings = pageErrors.map((e) => e.message);
      if (dupes.length) warnings.push(`Route code(s) ${[...new Set(dupes)].join(', ')} appear on more than one page; only the first page is used.`);
      const unique = sheets.filter((s, i) => sheets.findIndex((x) => x.routeCode === s.routeCode) === i);

      const id = runIdFor(unique[0]);
      if (this.run.id !== id) {
        // Opening a PDF for a different day/cycle: continue that saved run if it exists,
        // carrying over a routes file imported into an unsaved draft.
        const existing = this.store.hasRun(id) ? this.store.loadRun(id) : null;
        const draft = this.run.id === DRAFT_ID ? this.run : null;
        if (draft && draft.routesFile) this.store.deleteRun(DRAFT_ID);
        this.run = existing || { ...this.emptyRun(), id };
        if (draft && draft.routesFile) {
          this.run.routes = draft.routes;
          this.run.routesFile = draft.routesFile;
        }
      }
      Object.assign(this.run, { station: unique[0].station, date: unique[0].date, cycle: unique[0].cycle, dateLabel: unique[0].dateLabel });
      this.run.sheets = unique;
      this.run.pdf = { fileName, importedAt, pageCount, warnings };
      this.store.saveRunPdf(id, buffer);
      this.pruneDecisions();
      this.persist();
      const failed = unique.filter((s) => !s.check.ok).length;
      return { kind, message: `Read ${unique.length} route sheets from ${fileName}${failed ? ` — ${failed} did not pass the number check` : ' — all numbers check out'}.`, warnings };
    }
    throw new Error(`Unknown import kind ${kind}`);
  }

  /**
   * Looks in a folder (the computer's Downloads folder) for the day's files and imports the newest
   * one of each kind, so nobody has to pick or drag them. Files are recognised by what is inside
   * them, not by their name: the route sheet PDF from Slack has no fixed name, and Cortex names
   * its exports "Routes_….xlsx" and "AssociateData….csv" with extra bits that change.
   *
   * Only files saved today are used for the PDF and the Routes file, so yesterday's never slip in.
   * The one exception is a PDF with today's date in its name: it is tried first, and still counts
   * when it was downloaded a day or two early. A PDF named with another day's date is skipped.
   * The Routes file follows the same rules with the date in its own name.
   * Associate Data is taken when it was saved today, or at any age when none is loaded yet.
   * A file is left alone when the one already loaded was imported after it was saved.
   *
   * A kind that can't be found never stops the others: it is only listed under `missing`
   * (the screen words a missing Associate Data file gently when a driver list is already loaded).
   * `kinds` limits the search to some kinds (one "Auto find" button per file). Asking for the
   * Associate Data on its own takes the newest one of any age that is newer than what is loaded.
   *
   * @param {string} dir
   * @param {{kinds?: string[], now?: Date}} [options]
   * @returns {Promise<{folder:string, imported:object[], already:string[], missing:string[], otherDayPdf:?string, otherDayRoutes:?string}>}
   */
  async importFromFolder(dir, { kinds: only, now = new Date() } = {}) {
    const kinds = ['pdf', 'routes', 'associates'].filter((k) => !only || only.includes(k));
    const all = kinds.length === 3;
    let names;
    try {
      names = fs.readdirSync(dir);
    } catch {
      throw new Error(`Can't open the Downloads folder (${dir}). Use Import… or drag the files in instead.`);
    }
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const files = [];
    for (const name of names) {
      const ext = path.extname(name).toLowerCase();
      if (!['.pdf', '.xlsx', '.csv'].includes(ext) || name.startsWith('~$')) continue;
      try {
        const full = path.join(dir, name);
        const st = fs.statSync(full);
        if (!st.isFile() || !st.size || st.size > AUTO_FIND_MAX_BYTES) continue;
        // A download's "created" time is when it landed here, even if the browser kept an older "modified" time.
        files.push({ full, name, ext, time: Math.max(st.mtimeMs, st.birthtimeMs || 0) });
      } catch { /* vanished or unreadable: skip it */ }
    }
    // Downloading the same file again adds " (1)", " (2)"… to its name. Among such copies the highest
    // number is the latest, so it goes first; everything else is ordered by when it was downloaded.
    const groupTime = new Map();
    for (const f of files) {
      const m = /^(.*?)(?: \((\d+)\))?(\.[^.]+)$/.exec(f.name);
      f.copy = m[2] ? Number(m[2]) : 0;
      f.group = `${m[1]}${m[3]}`.toLowerCase();
      groupTime.set(f.group, Math.max(groupTime.get(f.group) || 0, f.time));
    }
    const newestFirst = (a, b) => groupTime.get(b.group) - groupTime.get(a.group) || a.group.localeCompare(b.group) || b.copy - a.copy || b.time - a.time;
    files.sort(newestFirst);

    const associates = this.store.getAssociates();
    const loadedAt = {
      pdf: this.run.pdf ? Date.parse(this.run.pdf.importedAt) : 0,
      routes: this.run.routesFile ? Date.parse(this.run.routesFile.importedAt) : 0,
      associates: associates ? Date.parse(associates.importedAt) : 0,
    };
    const since = { pdf: dayStart, routes: dayStart, associates: associates && all ? dayStart : 0 };
    const found = {};
    const tried = { '.pdf': 0, '.xlsx': 0, '.csv': 0 };
    const read = (f) => { try { return fs.readFileSync(f.full); } catch { return null; } };
    /** Settles one kind with this file: imports it, or notes that it is already loaded. False when it is not that kind of file. */
    const take = async (kind, f, buffer) => {
      // The very file loaded last time is never "newer". Comparing clock times alone is not enough:
      // the disk's clock (the file's time) can run a few milliseconds ahead of the app's clock (the
      // time it was loaded), mostly on Windows, which made the same file load twice.
      const last = this.autoFound && this.autoFound[kind];
      const sameFile = last && loadedAt[kind] && last.full === f.full && last.time === f.time && f.time - loadedAt[kind] < 5000;
      if (sameFile || Math.floor(f.time) <= loadedAt[kind]) { found[kind] = { already: true }; return true; }
      try {
        found[kind] = { ...(await this.importFile(f.full, buffer, kind)), fileName: f.name };
        this.autoFound = { ...this.autoFound, [kind]: { full: f.full, time: f.time } };
        return true;
      } catch {
        return false;
      }
    };

    // PDFs first, like a drop, so the Routes file lands in the same run.
    // The PDF shared on Slack is named like "ETDT - DHO8 - 12-20-2026 - CYCLE_1.pdf". One with today's
    // date in its name goes first, and counts even if it was downloaded the evening before.
    const pad2 = (n) => String(n).padStart(2, '0');
    const todayInName = `${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}-${now.getFullYear()}`;
    const pdfRank = (f) => {
      const date = (f.name.match(/(?<!\d)\d{1,2}-\d{1,2}-\d{4}(?!\d)/) || [])[0];
      if (!date) return 1;
      return date.split('-').map((x, i) => (i < 2 ? pad2(x) : x)).join('-') === todayInName ? 0 : 2;
    };
    const ranked = files.filter((f) => f.ext === '.pdf').map((f) => ({ f, rank: pdfRank(f) }));
    // A PDF named for another day is never used, even if it was downloaded today. It is only mentioned.
    const otherDay = ranked.find((x) => x.rank === 2 && x.f.time >= dayStart);
    const pdfs = ranked
      .filter((x) => x.rank < 2 && (x.rank === 0 ? x.f.time >= dayStart - AUTO_FIND_EARLY_MS : x.f.time >= dayStart))
      .sort((a, b) => a.rank - b.rank || newestFirst(a.f, b.f))
      .map((x) => x.f);

    // The Routes file works the same way: Cortex names it like "Routes_DHO8_2026-12-20_12_55 (CST).xlsx".
    // One named for today goes first, one named for another day is skipped, and among equals the one
    // for the PDF's station wins. Worked out after the PDF step, so the PDF just loaded counts.
    const isoToday = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
    let otherDayRoutes = null;
    const routesFiles = () => {
      const station = this.run.pdf && this.run.station ? String(this.run.station).toUpperCase() : null;
      const list = files.filter((f) => f.ext !== '.pdf').map((f) => {
        const info = routesFileNameInfo(f.name);
        return { f, rank: !info ? 1 : info.date === isoToday ? 0 : 2, sameStation: !!(info && station && info.station === station) };
      });
      otherDayRoutes = list.find((x) => x.rank === 2 && x.f.time >= dayStart) || null;
      return list
        .filter((x) => x.rank < 2 && (x.rank === 0 ? x.f.time >= dayStart - AUTO_FIND_EARLY_MS : x.f.time >= dayStart))
        .sort((a, b) => a.rank - b.rank || b.sameStation - a.sameStation || newestFirst(a.f, b.f))
        .map((x) => x.f);
    };

    for (const kind of kinds) {
      for (const f of kind === 'pdf' ? pdfs : kind === 'routes' ? routesFiles() : files) {
        if (found[kind]) break;
        if (kind === 'associates' && f.time < since[kind]) continue;
        if (kind === 'pdf' ? f.ext !== '.pdf' : f.ext === '.pdf') continue;
        if (kind === 'associates' && f.ext !== '.csv') continue;
        if (f.used || tried[f.ext] >= AUTO_FIND_MAX_TRIES) continue;
        const buffer = read(f);
        if (!buffer) continue;
        if (f.ext === '.csv') {
          const isKind = await detectKind(f.full, buffer).then((k) => k === kind, () => false);
          if (!isKind) continue;
        }
        tried[f.ext]++;
        if (await take(kind, f, buffer)) f.used = true;
      }
    }

    return {
      folder: dir,
      imported: kinds.filter((k) => found[k] && !found[k].already).map((k) => found[k]),
      already: kinds.filter((k) => found[k] && found[k].already),
      missing: kinds.filter((k) => !found[k]),
      otherDayPdf: kinds.includes('pdf') && !found.pdf && otherDay ? otherDay.f.name : null,
      otherDayRoutes: kinds.includes('routes') && !found.routes && otherDayRoutes ? otherDayRoutes.f.name : null,
    };
  }

  /** Drops decisions that no longer make sense after a re-import (e.g. a chosen driver left the route). */
  pruneDecisions() {
    const listed = new Map(this.run.routes.map((r) => [r.routeCode, r.drivers.map((d) => d.transporterId)]));
    for (const [code, d] of Object.entries(this.run.decisions)) {
      if (d.manual || d.skipped) continue;
      const ids = listed.get(code) || [];
      if (!(d.recipients || []).every((id) => ids.includes(id))) delete this.run.decisions[code];
    }
  }

  setDecision(routeCode, decision) {
    if (decision) this.run.decisions[routeCode] = { ...decision, at: new Date().toISOString() };
    else delete this.run.decisions[routeCode];
    this.persist();
  }

  acceptSuggestions() {
    let n = 0;
    for (const r of this.distribution().routes) {
      if (r.state === STATES.NEEDS_DECISION && r.suggestion) {
        this.run.decisions[r.routeCode] = { recipients: [r.suggestion], viaSuggestion: true, at: new Date().toISOString() };
        n++;
      }
    }
    this.persist();
    return n;
  }

  markSent(routeCode, how) {
    if (how) {
      this.run.sent[routeCode] = { how, at: new Date().toISOString(), ...this.sentDetails(routeCode) };
      if (this.run.failed) delete this.run.failed[routeCode];
    } else delete this.run.sent[routeCode];
    this.persist();
  }

  /** Who a route went to and which pad it showed, kept with its sent mark so History can show it later. */
  sentDetails(routeCode, route = this.routeResult(routeCode)) {
    const sheet = this.sheet(routeCode);
    return { names: route ? route.recipients.map((p) => p.name) : [], pad: (sheet && sheet.pad) || null };
  }

  /** A summary of what happened in a saved run, for the History page. */
  runSummary(id) {
    const run = id === this.run.id ? this.run : this.store.loadRun(id);
    if (!run) throw new Error('That run could not be found.');
    return summarizeRun(run, distribute({ sheets: run.sheets, routes: run.routes, associates: this.associates(), decisions: run.decisions, wavePads: run.wavePads || {} }));
  }

  loadRun(id) {
    const run = this.store.loadRun(id);
    if (!run) throw new Error('That run could not be found.');
    this.run = run;
    this.store.setSettings({ lastRunId: id });
  }

  newRun() {
    this.run = this.emptyRun();
    this.store.setSettings({ lastRunId: null });
  }

  deleteRun(id) {
    this.store.deleteRun(id);
    if (this.run.id === id) this.newRun();
  }

  // ---------- clearing earlier days ----------

  /** Saved runs from before `today` (YYYY-MM-DD, local). */
  previousRuns(today = localToday()) {
    return this.store.listRuns().filter((r) => runDay(r) < today);
  }

  /**
   * Called when the app opens and when the date changes while it is open. The first time on a
   * new day, returns how many runs from earlier days could be cleared (so the app can ask);
   * otherwise, or when there is nothing to clear, returns 0.
   */
  newDayCheck(today = localToday()) {
    if (this.store.getSettings().lastDayCheck === today) return { previousRuns: 0 };
    this.store.setSettings({ lastDayCheck: today });
    return { previousRuns: this.previousRuns(today).length };
  }

  /** Deletes every saved run from before today. The Associate Data and settings are kept. */
  clearPreviousRuns(today = localToday()) {
    if (this.sending) throw new Error('Wait for the emails to finish sending before clearing earlier runs.');
    const old = this.previousRuns(today);
    for (const r of old) this.store.deleteRun(r.id);
    if (old.some((r) => r.id === this.run.id)) this.newRun();
    return old.length;
  }

  // ---------- output folder ----------

  /** Moves the saved runs to `dir` and keeps saving them there. */
  setOutputDir(dir) {
    if (this.sending) throw new Error('Wait for the emails to finish sending before changing the output folder.');
    return this.store.setOutputDir(dir);
  }

  /** The parsed route sheet page, with the pad chosen for its wave time (shown on the email). */
  sheet(routeCode) {
    const s = this.run.sheets.find((x) => x.routeCode === routeCode);
    return s ? { ...s, pad: this.padFor(s.waveTime) } : null;
  }

  routeResult(routeCode) {
    return this.distribution().routes.find((r) => r.routeCode === routeCode) || null;
  }

  preview(routeCode) {
    const sheet = this.sheet(routeCode);
    const route = this.routeResult(routeCode);
    if (!sheet) return { route, sheet: null, html: null, subject: null };
    const recipient = route && route.recipients[0];
    return { route, sheet, html: renderEmailHtml(sheet, recipient), subject: subjectFor(sheet) };
  }

  async emailFor(routeCode) {
    const sheet = this.sheet(routeCode);
    const route = this.routeResult(routeCode);
    if (!sheet) throw new Error(`${routeCode} has no route sheet page.`);
    const recipients = route && route.state === STATES.READY ? route.recipients : [];
    return { route, recipients, ...(await buildRouteEmail(sheet, recipients, this.store.readRunPdf(this.run.id))) };
  }

  async sheetPdf(routeCode) {
    const sheet = this.sheet(routeCode);
    const pdf = this.store.readRunPdf(this.run.id);
    if (!sheet || !pdf) throw new Error('The original route sheet PDF for this run is not available.');
    return extractPages(pdf, sheet.pageNumbers || [sheet.pageNumber]);
  }

  // ---------- what's new ----------

  /**
   * Release notes to show once, the first time a new version opens. A fresh install shows none.
   * Versions before 1.1.1 didn't record which version was last opened, so saved data with no
   * record means this is an update from one of those, and everything after 1.0.0 is new.
   */
  whatsNewOnStart(appVersion) {
    const settings = this.store.getSettings();
    const seen = settings.lastSeenVersion;
    let notes = [];
    if (seen) {
      if (compareVersions(appVersion, seen) > 0) notes = notesBetween(seen, appVersion);
    } else if (Object.keys(settings).length || this.store.getAssociates() || this.store.listRuns().length) {
      notes = notesBetween('1.0.0', appVersion);
    }
    if (seen !== appVersion) this.store.setSettings({ lastSeenVersion: appVersion });
    return notes;
  }

  // ---------- sending email ----------

  emailConfig() {
    return mailer.normalizeSettings(this.store.getSettings().email);
  }

  /** The saved App Password, decrypted. "" if none is saved or it can't be decrypted (e.g. settings copied from another PC). */
  emailPassword() {
    const blob = this.store.getSettings().emailPassword;
    if (!blob || !this.secrets) return '';
    try {
      return this.secrets.decrypt(blob) || '';
    } catch {
      return '';
    }
  }

  // Two ways to send: 'google' (signed in with Google, sent through the Gmail API) and 'smtp'
  // (an App Password). Google wins whenever this PC has a Google sign-in, even one that has
  // expired: the app then asks the person to sign in again rather than quietly sending from a
  // different address. Signing out goes back to the App Password.

  /** True when this build has a Google client ID, so "Sign in with Google" can be offered. */
  googleAvailable() {
    return !!this.google;
  }

  /** The Google account signed in on this PC: { email, expired } or null. */
  googleAccount() {
    const a = this.store.getSettings().googleAccount;
    if (!this.googleAvailable() || !a || !a.email) return null;
    return { email: a.email, expired: !!a.expired || !this.googleRefreshToken() };
  }

  /** The saved Google refresh token, decrypted. "" if none is saved or it can't be decrypted (e.g. settings copied from another PC). */
  googleRefreshToken() {
    const blob = this.store.getSettings().googleRefreshToken;
    if (!blob || !this.secrets) return '';
    try {
      return this.secrets.decrypt(blob) || '';
    } catch {
      return '';
    }
  }

  /** 'google' or 'smtp': how route sheets are sent right now. */
  emailMethod() {
    return this.googleAccount() ? 'google' : 'smtp';
  }

  /** The address drivers see as the sender. */
  emailSender() {
    const account = this.googleAccount();
    return account ? account.email : this.emailConfig().fromAddress;
  }

  /** The saved settings with the From address of whichever way of sending is in use. */
  activeEmailConfig() {
    return { ...this.emailConfig(), fromAddress: this.emailSender() };
  }

  /** null when email is ready to use, otherwise what still needs setting up. */
  emailProblem() {
    const config = this.emailConfig();
    const account = this.googleAccount();
    if (account) {
      if (account.expired) return googleAuth.SIGN_IN_AGAIN;
      if (config.bcc && !mailer.isEmail(config.bcc)) return `The BCC address "${config.bcc}" is not a valid email address.`;
      return null;
    }
    const password = this.emailPassword();
    if (this.googleAvailable() && !config.fromAddress && !password) return 'You have not signed in with Google yet.';
    return mailer.validateConfig(config, password);
  }

  // ---------- email must be set up before first use ----------

  /** True until email has been set up once on this computer. The app shows only the set-up screen until then. */
  emailSetupRequired() {
    return !this.store.getSettings().emailSetupDone;
  }

  /** Email is set up: let the person into the app. They chose their way of sending just now, so the offer to switch is not shown. */
  finishEmailSetup() {
    this.store.setSettings({ emailSetupDone: true, googleOfferSeen: true });
  }

  /** For a computer that can't store a password or sign-in at all: lets the person in without email. */
  skipEmailSetup() {
    if (this.secrets && this.secrets.available()) throw new Error('Set up your email first. Sign in with Google or use an App Password.');
    this.finishEmailSetup();
    return true;
  }

  /**
   * The App Password way on the set-up screen: saves the address and password, then signs in to
   * the mail server to prove they work. A password that is refused is not kept, so the set-up
   * screen stays until one works.
   */
  async checkEmailSetup(input = {}) {
    const fromAddress = String(input.fromAddress || '').trim();
    const password = String(input.password || '').trim();
    if (!mailer.isEmail(fromAddress)) throw new Error('Type the Gmail address you want to send from.');
    if (!password) throw new Error('Paste the 16-letter App Password from Google.');
    this.saveEmailSettings({ ...this.emailConfig(), fromAddress, password });
    try {
      const problem = this.emailProblem();
      if (problem) throw new Error(problem);
      const session = await mailer.openSession(this.emailConfig(), this.emailPassword(), this.createTransport);
      session.close();
    } catch (err) {
      this.store.setSettings({ emailPassword: '' });
      throw err;
    }
    this.finishEmailSetup();
    return this.emailSettings();
  }

  /**
   * The one-time offer, for people who already send with an App Password, to switch to Sign in
   * with Google. Returns { sender } the first time it applies and null ever after.
   */
  googleOffer() {
    const settings = this.store.getSettings();
    if (settings.googleOfferSeen || this.emailSetupRequired()) return null;
    if (!this.googleAvailable() || this.emailMethod() !== 'smtp' || this.emailProblem()) return null;
    this.store.setSettings({ googleOfferSeen: true });
    return { sender: this.emailSender() };
  }

  /**
   * Asks us to add a Gmail address to the people who may use Sign in with Google while Google is
   * still approving it. The request goes to the app's website, which emails it to support.
   */
  async requestGoogleAccess(email, appVersion = '') {
    const address = String(email || '').trim();
    if (!mailer.isEmail(address)) throw new Error('Type the Gmail address you want to sign in with.');
    const cantSend = `The request could not be sent. Email ${SUPPORT_EMAIL} with your Gmail address and we will add you.`;
    let res;
    try {
      res = await this.fetch(ACCESS_REQUEST_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: address, appVersion: String(appVersion || '') }),
      });
    } catch {
      throw new Error(`${cantSend} (Check your internet connection.)`);
    }
    if (!res.ok) throw new Error(cantSend);
    const request = { email: address, at: new Date().toISOString() };
    this.store.setSettings({ googleAccessRequest: request });
    return request;
  }

  emailSettings() {
    const account = this.googleAccount();
    const canStore = !!(this.secrets && this.secrets.available());
    return {
      ...this.emailConfig(),
      hasPassword: !!this.emailPassword(),
      canStorePassword: canStore,
      problem: this.emailProblem(),
      method: this.emailMethod(),
      sender: this.emailSender(),
      google: {
        available: this.googleAvailable(),
        signedIn: !!account,
        email: account ? account.email : '',
        expired: !!(account && account.expired),
        privacyUrl: privacyPolicyUrl(),
        accessRequest: this.store.getSettings().googleAccessRequest || null,
      },
      supportEmail: SUPPORT_EMAIL,
    };
  }

  /**
   * Opens the web browser for Google sign-in and waits for the person to finish. The refresh
   * token is saved encrypted, like the App Password. Returns the email settings, or null if the
   * person cancelled.
   */
  async googleSignIn() {
    if (!this.googleAvailable()) throw new Error('Sign in with Google is not available in this copy of the app. Use an App Password instead.');
    if (!this.openBrowser) throw new Error('Sign in with Google needs a web browser, and none is available here.');
    if (!this.secrets || !this.secrets.available()) throw new Error("This computer can't store a Google sign-in securely, so Sign in with Google can't be used here.");
    if (this.sending) throw new Error('Wait for the emails to finish sending before signing in.');
    if (this.googleSignInAbort) throw new Error('Google sign-in is already open in your web browser. Finish it there, or click Cancel first.');
    const abort = new AbortController();
    this.googleSignInAbort = abort;
    try {
      const before = this.googleAccount();
      const oldToken = this.googleRefreshToken();
      const r = await googleAuth.signIn({ ...this.google, openBrowser: this.openBrowser, fetch: this.fetch, signal: abort.signal });
      this.store.setSettings({ googleAccount: { email: r.email }, googleRefreshToken: this.secrets.encrypt(r.refreshToken) });
      this.googleAccess = { token: r.accessToken, expiresAt: r.expiresAt };
      this.finishEmailSetup();
      // Switching to a different Google account: the old account should forget the app. (Not done for
      // the same account, where revoking the old sign-in would also end the new one.)
      if (oldToken && before && before.email.toLowerCase() !== r.email.toLowerCase()) await googleAuth.revokeToken({ token: oldToken, fetch: this.fetch });
      return this.emailSettings();
    } catch (err) {
      if (err && err.code === 'CANCELLED') return null;
      throw err;
    } finally {
      this.googleSignInAbort = null;
    }
  }

  /** Stops a sign-in that is waiting on the web browser. */
  cancelGoogleSignIn() {
    if (this.googleSignInAbort) this.googleSignInAbort.abort();
    return true;
  }

  /** Signs out: asks Google to forget the app's access (best effort) and deletes the sign-in from this PC. */
  async googleSignOut() {
    if (this.sending) throw new Error('Wait for the emails to finish sending before signing out.');
    const token = this.googleRefreshToken() || (this.googleAccess && this.googleAccess.token) || '';
    // Delete locally first, so the PC is signed out even if Google can't be reached.
    this.store.setSettings({ googleAccount: null, googleRefreshToken: '' });
    this.googleAccess = null;
    if (token) await googleAuth.revokeToken({ token, fetch: this.fetch });
    return this.emailSettings();
  }

  /**
   * A Google access token that is good for at least another minute, refreshed when needed.
   * If Google no longer accepts the saved sign-in, it is removed and the person is told to sign in again.
   */
  async googleAccessToken({ force = false } = {}) {
    const account = this.googleAccount();
    if (!account || account.expired) throw Object.assign(new Error(googleAuth.SIGN_IN_AGAIN), { plain: true });
    if (!force && this.googleAccess && this.googleAccess.expiresAt - Date.now() > 60000) return this.googleAccess.token;
    this.googleAccess = null;
    try {
      const r = await googleAuth.refreshAccessToken({ ...this.google, refreshToken: this.googleRefreshToken(), fetch: this.fetch });
      this.googleAccess = { token: r.accessToken, expiresAt: r.expiresAt };
      return r.accessToken;
    } catch (err) {
      if (err && err.code === 'SIGN_IN_AGAIN') {
        this.store.setSettings({ googleAccount: { email: account.email, expired: true }, googleRefreshToken: '' });
      }
      throw err;
    }
  }

  /** Opens a sending session ({ send, close }) for whichever way of sending is in use. Throws plain words if it can't. */
  async openEmailSession() {
    if (this.emailMethod() === 'google') {
      return gmailApi.openSession({ getAccessToken: (o) => this.googleAccessToken(o), fetch: this.fetch });
    }
    return mailer.openSession(this.emailConfig(), this.emailPassword(), this.createTransport);
  }

  /** Saves the email settings. `password` replaces the saved App Password when given; `clearPassword` removes it. */
  saveEmailSettings(input = {}) {
    const email = mailer.normalizeSettings(input);
    this.store.setSettings({ email });
    if (input.clearPassword) {
      this.store.setSettings({ emailPassword: '' });
    } else if (input.password && input.password.trim()) {
      if (!this.secrets || !this.secrets.available()) throw new Error("The other settings were saved, but this computer can't store the App Password securely, so the password was not saved.");
      // Gmail shows App Passwords in groups of four ("abcd efgh ijkl mnop"); the spaces are not part of it.
      const pass = /(^|\.)(gmail|googlemail)\.com$/i.test(email.smtpHost) ? input.password.replace(/\s+/g, '') : input.password.trim();
      this.store.setSettings({ emailPassword: this.secrets.encrypt(pass) });
    }
    return this.emailSettings();
  }

  /** Why this route can't be emailed right now, or null if it can. */
  sendProblem(route) {
    if (!route) return 'That route is not in this run.';
    if (route.state !== STATES.READY) return route.headline || 'This route sheet is not ready to send.';
    if (!route.recipients.length) return 'Nobody is chosen to receive this route sheet.';
    const noEmail = route.recipients.filter((p) => !p.email);
    if (noEmail.length) return `No email address on file for ${noEmail.map((p) => p.name).join(' & ')}.`;
    const bad = route.recipients.find((p) => !mailer.isEmail(p.email));
    if (bad) return `"${bad.email}" (${bad.name}) is not a valid email address.`;
    return null;
  }

  /**
   * What "Email all" is about to send, grouped by wave, with the pad each wave's emails will show.
   * Shown to the user before sending so a pad typed in the wrong box is caught in time.
   */
  sendPlan(codes = this.unsentRoutes()) {
    const routes = this.distribution().routes;
    const byCode = new Map(routes.map((r) => [r.routeCode, r]));
    const waves = new Map();
    for (const code of codes) {
      const r = byCode.get(code);
      const waveTime = (r && r.sheet && r.sheet.waveTime) || null;
      const key = waveTime || '';
      if (!waves.has(key)) waves.set(key, { waveTime, pad: waveTime ? this.padFor(waveTime) : null, routes: [] });
      waves.get(key).routes.push(code);
    }
    const ready = routes.filter((r) => r.state === STATES.READY);
    const list = [...waves.values()].sort((a, b) => waveSortKey(a.waveTime).localeCompare(waveSortKey(b.waveTime)));
    // The same pad typed for two waves is allowed, but it is the usual sign of a typo, so it is pointed out.
    const padCount = new Map();
    for (const w of list) if (w.pad) padCount.set(w.pad, (padCount.get(w.pad) || 0) + 1);
    for (const w of list) w.sharedPad = !!w.pad && padCount.get(w.pad) > 1;
    return {
      total: codes.length,
      waves: list,
      missingPads: list.filter((w) => !w.pad).reduce((n, w) => n + w.routes.length, 0),
      alreadySent: ready.filter((r) => this.run.sent[r.routeCode]).length,
      cantSend: ready.filter((r) => !this.run.sent[r.routeCode] && this.sendProblem(r)).length,
      fromAddress: this.emailConfig().fromAddress,
      routesMismatch: routesMismatch(this.run),
    };
  }

  /** Routes "Email all" would send: ready, with an email address, and not already marked sent. */
  unsentRoutes() {
    return this.distribution().routes.filter((r) => !this.run.sent[r.routeCode] && !this.sendProblem(r)).map((r) => r.routeCode);
  }

  /**
   * Emails each route sheet to its driver(s) over one signed-in connection (Gmail API when signed
   * in with Google, otherwise SMTP). Throws before sending anything if email isn't set up or the login fails. Each success is saved as sent right away.
   * @returns {Promise<{sent:string[], failed:{routeCode:string,error:string}[], skipped:{routeCode:string,reason:string}[]}>}
   */
  async emailRoutes(routeCodes, onProgress = () => {}) {
    if (this.sending) throw new Error('Route sheets are already being sent. Wait for that to finish.');
    const config = this.activeEmailConfig();
    const problem = this.emailProblem();
    if (problem === googleAuth.SIGN_IN_AGAIN) throw new Error(problem);
    if (problem) throw new Error(`Email isn't set up yet: ${problem} Open Email settings to finish setting it up.`);

    this.sending = true;
    // Lets queueRoutes wait for the list of emails while they are still being put together.
    let listReady;
    this.sendListReady = new Promise((resolve) => { listReady = resolve; });
    // Sent marks go to the run the emails came from, even if another run is opened meanwhile.
    const run = this.run;
    const result = { sent: [], failed: [], skipped: [] };
    let session = null;
    try {
      const pdf = this.store.readRunPdf(run.id);
      /** One email, ready to go: `{ job }`, or `{ skip }` with the reason it cannot be sent. */
      const build = async (code) => {
        const route = this.routeResult(code);
        const why = this.sendProblem(route);
        if (why) return { skip: { routeCode: code, reason: why } };
        const e = await buildRouteEmail(this.sheet(code), route.recipients, pdf);
        return {
          job: {
            routeCode: code,
            names: route.recipients.map((p) => p.name),
            to: route.recipients.map((p) => p.email),
            details: this.sentDetails(code, route),
            message: mailer.buildMessage(config, {
              to: route.recipients.map((p) => ({ name: p.name, address: p.email })),
              subject: e.subject,
              html: e.html,
              text: e.text,
              attachments: e.pdf ? [{ filename: e.pdfName, content: e.pdf, contentType: 'application/pdf' }] : [],
            }),
          },
        };
      };
      const jobs = [];
      for (const code of routeCodes) {
        const b = await build(code);
        if (b.job) jobs.push(b.job);
        else result.skipped.push(b.skip);
      }
      if (!jobs.length) return result;

      // Routes that get fixed while these go out join the end of `jobs` (see queueRoutes).
      const queue = { jobs, build, run, onProgress, result, done: 0 };
      this.sendQueue = queue;
      listReady();
      const brief = (j) => ({ routeCode: j.routeCode, names: j.names });
      // `routes` lets the "Email all" window list every email before the first one goes out.
      onProgress({ done: 0, total: jobs.length, routes: jobs.map(brief) });
      session = await this.openEmailSession();
      for (let i = 0; i < jobs.length; i++) {
        const job = jobs[i];
        onProgress({ done: i, total: jobs.length, routeCode: job.routeCode, sending: true });
        const r = await session.send(job.message);
        if (r.ok) {
          run.sent[job.routeCode] = { how: 'emailed', at: new Date().toISOString(), to: job.to, ...job.details };
          if (run.failed) delete run.failed[job.routeCode];
          result.sent.push(job.routeCode);
        } else {
          // Kept so the run's summary on History can show which emails did not go out, and why.
          run.failed = { ...run.failed, [job.routeCode]: { at: new Date().toISOString(), to: job.to, error: r.error } };
          result.failed.push({ routeCode: job.routeCode, error: r.error });
        }
        this.store.saveRun(run);
        queue.done = i + 1;
        onProgress({ done: i + 1, total: jobs.length, routeCode: job.routeCode, ok: r.ok, error: r.ok ? null : r.error });
      }
      return result;
    } finally {
      this.sendQueue = null;
      listReady();
      if (session) session.close();
      this.sending = false;
    }
  }

  /**
   * Adds routes to the emails that are going out right now, so a route fixed while "Email all" is
   * running is sent in the same go. Returns null when nothing is being sent (or the last email has
   * already gone); the caller then sends them the normal way with emailRoutes.
   * @returns {Promise<{queued:string[], skipped:{routeCode:string,reason:string}[]}|null>}
   */
  async queueRoutes(routeCodes) {
    // A send that has only just started is still getting its emails ready: wait for its list.
    if (this.sending && !this.sendQueue) await this.sendListReady;
    const q = this.sendQueue;
    if (!q || q.run !== this.run) return null;
    const jobs = [];
    const skipped = [];
    for (const code of routeCodes) {
      if (q.jobs.some((j) => j.routeCode === code)) continue;
      const b = await q.build(code);
      if (b.job) jobs.push(b.job);
      else skipped.push(b.skip);
    }
    if (this.sendQueue !== q) return null;
    q.jobs.push(...jobs);
    q.result.skipped.push(...skipped);
    if (jobs.length) q.onProgress({ done: q.done, total: q.jobs.length, added: jobs.map((j) => ({ routeCode: j.routeCode, names: j.names })) });
    return { queued: jobs.map((j) => j.routeCode), skipped };
  }

  /** Sends a short test message (no attachment) to confirm the login works. */
  async sendTestEmail(to) {
    const config = this.activeEmailConfig();
    const problem = this.emailProblem();
    if (problem) throw new Error(problem);
    const address = String(to || config.fromAddress).trim();
    if (!mailer.isEmail(address)) throw new Error(`"${address}" is not a valid email address.`);
    const session = await this.openEmailSession();
    try {
      const r = await session.send(mailer.buildTestMessage(config, address));
      if (!r.ok) throw new Error(r.error);
      return address;
    } finally {
      session.close();
    }
  }

  /** Writes drafts, single-page PDFs and a summary into `<dir>/<run label>/`. Returns the folder. */
  async exportAll(dir) {
    const dist = this.distribution();
    const folder = path.join(dir, safeFileName(runLabel(this.run).replace(/·/g, '-')) || 'Route sheets');
    const drafts = path.join(folder, 'Email drafts');
    const pdfs = path.join(folder, 'Route sheet PDFs');
    fs.mkdirSync(drafts, { recursive: true });
    fs.mkdirSync(pdfs, { recursive: true });
    let written = 0;
    for (const r of dist.routes) {
      if (!r.hasSheet) continue;
      const e = await this.emailFor(r.routeCode);
      const who = r.state === STATES.READY ? r.recipients.map((p) => p.name).join(' & ') : 'UNASSIGNED';
      const base = safeFileName(`${r.routeCode} - ${who}`);
      if (e.pdf) fs.writeFileSync(path.join(pdfs, `${base}.pdf`), e.pdf);
      if (r.state === STATES.READY) {
        fs.writeFileSync(path.join(drafts, `${base}.eml`), e.eml);
        written++;
      }
    }
    fs.writeFileSync(path.join(folder, 'Distribution summary.html'), renderSummaryHtml(this.run, dist));
    fs.writeFileSync(path.join(folder, 'Distribution summary.csv'), renderSummaryCsv(dist));
    return { folder, drafts: written };
  }
}

const STATE_LABEL = {
  ready: 'Ready to send',
  'needs-decision': 'Needs your decision',
  exception: 'No exact match',
  'no-sheet': 'No route sheet',
  skipped: 'Not sending',
};

const SENT_HOW = { emailed: 'Emailed', copied: 'Copied', draft: 'Email draft opened', 'mail-app': 'Mail app opened', manual: 'Marked as sent' };

/**
 * What happened in a run: each wave with its pad and routes, what was sent (and how, when, to whom,
 * with which pad), what failed or was not sent, and pages or routes that had a problem.
 * Names come from the sent mark when it has them; older marks fall back to today's matching.
 */
function summarizeRun(run, dist) {
  const sent = run.sent || {};
  const failed = run.failed || {};
  const pads = run.wavePads || {};
  const routes = dist.routes.map((r) => {
    const s = sent[r.routeCode];
    const f = !s && failed[r.routeCode];
    const out = {
      routeCode: r.routeCode,
      waveTime: (r.sheet && r.sheet.waveTime) || null,
      staging: (r.sheet && r.sheet.staging) || null,
      names: s && s.names && s.names.length ? s.names : r.recipients.map((p) => p.name),
      result: s ? 'sent' : f ? 'failed' : 'not-sent',
    };
    if (s) Object.assign(out, { how: SENT_HOW[s.how] || 'Sent', at: s.at, to: s.to || [], padSent: s.pad === undefined ? undefined : s.pad });
    else if (f) Object.assign(out, { at: f.at, to: f.to || [], error: f.error });
    else out.reason = r.state === STATES.READY ? (r.recipients.some((p) => !p.email) ? 'No email on file' : 'Ready, but not sent') : STATE_LABEL[r.state];
    return out;
  });
  const waveKey = (w) => {
    const m = String(w || '').match(/(\d+):(\d+)\s*([AP])M/i);
    if (!m) return `99${w || ''}`;
    const h = (Number(m[1]) % 12) + (m[3].toUpperCase() === 'P' ? 12 : 0);
    return `${String(h).padStart(2, '0')}:${m[2]}`;
  };
  const waveTimes = [...new Set(routes.map((r) => r.waveTime))].sort((a, b) => waveKey(a).localeCompare(waveKey(b)));
  const waves = waveTimes.map((w) => ({
    waveTime: w,
    pad: (w && pads[w]) || null,
    routes: routes.filter((r) => r.waveTime === w).sort((a, b) => a.routeCode.localeCompare(b.routeCode, undefined, { numeric: true })),
  }));
  const problems = [
    ...((run.pdf && run.pdf.warnings) || []),
    ...run.sheets.filter((s) => s.check && !s.check.ok).map((s) => `${s.routeCode}: the app couldn't read the tables on its page.`),
    ...dist.routes.filter((r) => r.state === STATES.NO_SHEET).map((r) => `${r.routeCode} is on the Routes file but has no page in the PDF.`),
    ...dist.routes.filter((r) => r.hasSheet && !r.onRoutesFile && run.routes.length > 0).map((r) => `${r.routeCode} has a page in the PDF but is not on the Routes file.`),
    ...waves.filter((w) => w.waveTime && !w.pad).map((w) => `No pad was typed for the ${w.waveTime} wave.`),
    ...routes.filter((r) => r.padSent !== undefined && r.padSent !== (pads[r.waveTime] || null)).map((r) => `${r.routeCode} was sent with ${r.padSent ? `pad ${r.padSent}` : 'no pad'}, but the ${r.waveTime} wave's pad is now ${pads[r.waveTime] || 'blank'}.`),
  ];
  const count = (k) => routes.filter((r) => r.result === k).length;
  return {
    id: run.id,
    label: runLabel(run),
    pdf: run.pdf ? { fileName: run.pdf.fileName, importedAt: run.pdf.importedAt, pages: run.pdf.pageCount } : null,
    routesFile: run.routesFile ? { fileName: run.routesFile.fileName, importedAt: run.routesFile.importedAt } : null,
    counts: { routes: routes.length, emailed: routes.filter((r) => r.how === 'Emailed').length, sentOther: routes.filter((r) => r.result === 'sent' && r.how !== 'Emailed').length, failed: count('failed'), notSent: count('not-sent') },
    waves,
    notReceiving: dist.people.notReceiving.map((p) => ({ name: p.name, reason: p.routes.map((x) => x.reason).join('; ') })),
    problems,
  };
}

function renderSummaryHtml(run, dist) {
  const row = (cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;
  const routes = dist.routes.map((r) => row([
    `<b>${esc(r.routeCode)}</b>`,
    esc(r.sheet?.staging || '—'),
    esc(r.sheet?.waveTime || '—'),
    esc(r.sheet?.pad || '—'),
    esc(r.sheet?.totalPackages ?? '—'),
    esc(r.listed.map((c) => `${c.rosterName || c.routesName} (${c.transporterId || 'no ID'})`).join(', ') || '—'),
    esc(r.recipients.map((p) => `${p.name}${p.email ? ` <${p.email}>` : ' (no email)'}`).join(', ') || '—'),
    `<span class="s ${r.state}">${STATE_LABEL[r.state]}</span>`,
    esc(r.state === 'ready' ? r.issues.filter((i) => i.level !== 'info').map((i) => i.text).join('; ') : r.headline),
  ])).join('');
  const missing = dist.people.notReceiving.map((p) => row([esc(p.name), esc(p.transporterId || '—'), esc(p.routes.map((x) => x.routeCode).join(', ')), esc(p.routes.map((x) => x.reason).join('; '))])).join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Distribution summary</title><style>
body{font-family:Segoe UI,Arial,sans-serif;color:#1b2430;margin:24px}table{border-collapse:collapse;width:100%;margin:8px 0 24px}
td,th{border-bottom:1px solid #e3e7ec;padding:6px 8px;text-align:left;font-size:13px;vertical-align:top}th{background:#f3f5f8}
.s{padding:2px 8px;border-radius:10px;font-size:12px;white-space:nowrap}.ready{background:#e3f4e8;color:#1d6b35}.needs-decision{background:#fff2d6;color:#7a5100}
.exception,.no-sheet{background:#fde4e2;color:#9b1c14}.skipped{background:#eceff3;color:#505a66}</style></head><body>
<h1>Route sheet distribution — ${esc(runLabel(run))}</h1>
<p>${dist.counts.ready} ready · ${dist.counts['needs-decision']} need a decision · ${dist.counts.exception} no exact match · ${dist.counts['no-sheet']} no route sheet · ${dist.counts.skipped} not sending</p>
<h2>People who will not get a route sheet (${dist.people.notReceiving.length})</h2>
${missing ? `<table><tr><th>Name</th><th>Transporter ID</th><th>Route(s)</th><th>Why</th></tr>${missing}</table>` : '<p>Everyone listed on the routes file gets a route sheet.</p>'}
<h2>All routes</h2>
<table><tr><th>Route</th><th>Staging</th><th>Wave</th><th>Pad</th><th>Pkgs</th><th>Listed on routes file</th><th>Sending to</th><th>Status</th><th>Notes</th></tr>${routes}</table>
</body></html>`;
}

function renderSummaryCsv(dist) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['Route', 'Staging', 'Wave', 'Pad', 'Total Packages', 'Listed Transporter IDs', 'Recipient', 'Recipient Transporter ID', 'Recipient Email', 'Status', 'Reason'].map(q).join(',')];
  for (const r of dist.routes) {
    lines.push([r.routeCode, r.sheet?.staging, r.sheet?.waveTime, r.sheet?.pad, r.sheet?.totalPackages, r.listed.map((c) => c.transporterId).join(' | '),
      r.recipients.map((p) => p.name).join(' | '), r.recipients.map((p) => p.transporterId).join(' | '), r.recipients.map((p) => p.email).join(' | '),
      STATE_LABEL[r.state], r.headline].map(q).join(','));
  }
  return lines.join('\r\n');
}

module.exports = { Service, runIdFor, runLabel, detectKind, routesFileNameInfo, routesMismatch, renderSummaryHtml, summarizeRun, addMonth, STATE_LABEL, DRAFT_ID };
