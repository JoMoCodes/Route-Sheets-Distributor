'use strict';
// When the app's own code began to run, for the record of how long the app takes to open.
const launch = { codeStart: Date.now(), windowMade: null, recorded: false };
const electron = require('electron');
const { app, BrowserWindow, ipcMain, dialog, clipboard, shell, nativeTheme, safeStorage } = electron;
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('./core/store');
const { Service } = require('./core/service');
const { loadGoogleConfig } = require('./core/googleConfig');
const { safeFileName } = require('./core/exporter');
const { notesBetween } = require('./core/releaseNotes');
const { TEXT_SIZES, normalizeDisplay, zoomFor, stepTextSize, frostedSupported, frostedActive } = require('./core/display');
const launchLog = require('./core/launchLog');
const licenses = require('./core/licenses');
const updater = require('./updater');

let win;
let store;
let service;

function createWindow() {
  const settings = store.getSettings();
  nativeTheme.themeSource = settings.theme === 'light' ? 'light' : 'dark';
  win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    title: 'Route Sheet Distributor',
    backgroundColor: plainBackground(settings.theme),
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (!launch.windowMade) launch.windowMade = Date.now();
  applyWindowLook(display());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // Links never open inside the app window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  // Keep the saved text size across reloads, and turn Ctrl + / Ctrl - / Ctrl 0 and Ctrl + mouse
  // wheel into the same text size steps the app shows, so the choice is remembered.
  win.webContents.on('did-finish-load', () => win.webContents.setZoomFactor(zoomFor(display().textSize)));
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt) return;
    const step = { '=': 1, '+': 1, '-': -1, _: -1, 0: 0 }[input.key];
    if (step === undefined) return;
    e.preventDefault();
    setDisplay({ textSize: step === 0 ? 'normal' : stepTextSize(display().textSize, step) });
  });
  win.webContents.on('zoom-changed', (_e, direction) => {
    setDisplay({ textSize: stepTextSize(display().textSize, direction === 'in' ? 1 : -1) });
  });
}

const display = () => normalizeDisplay(store.getSettings());
const plainBackground = (theme) => (theme === 'light' ? '#f4f6f9' : '#0f1319');
const canFrost = () => frostedSupported(process.platform, os.release());
/** What the app window needs to know: the saved choices, plus whether the frosted look can and does show. */
const displayInfo = (d = display()) => ({ ...d, frostedAvailable: canFrost(), frostedOn: frostedActive(d, canFrost()) });

/**
 * Turns the frosted window background (Windows 11 "Acrylic") on or off. Turning it on makes the
 * window background see-through; turning it off puts the plain color back. Windows picks the
 * dark or light frosted look from the app's dark/light mode.
 */
function applyWindowLook(d) {
  if (!win || win.isDestroyed() || !canFrost()) return;
  if (frostedActive(d, true)) {
    win.setBackgroundMaterial('acrylic');
  } else {
    win.setBackgroundMaterial('none');
    win.setBackgroundColor(plainBackground(d.theme));
  }
}

/** Saves text size / contrast / theme / frosted look, applies it, and tells the app window. */
function setDisplay(patch) {
  const next = normalizeDisplay({ ...display(), ...patch });
  store.setSettings(next);
  nativeTheme.themeSource = next.theme;
  if (win && !win.isDestroyed()) {
    applyWindowLook(next);
    win.webContents.setZoomFactor(zoomFor(next.textSize));
    win.webContents.send('display-changed', displayInfo(next));
  }
  return displayInfo(next);
}

const tmpDir = () => {
  const d = path.join(os.tmpdir(), 'route-sheet-distributor');
  fs.mkdirSync(d, { recursive: true });
  return d;
};

/** Puts the route sheet on the clipboard as rich HTML (keeps table formatting when pasted) plus plain text. */
async function copyRich(html, text) {
  if (electron.ClipboardItem) {
    // Electron 44+: async, W3C-style clipboard.
    await clipboard.write([new electron.ClipboardItem({ 'text/html': html, 'text/plain': text })]);
  } else {
    clipboard.write({ html, text });
  }
}

/**
 * Wraps a handler so errors come back to the renderer as { error } instead of rejecting.
 * Every answer carries the app's fresh state, which means reading the saved data again.
 */
function handle(channel, fn, { withState = true } = {}) {
  ipcMain.handle(channel, async (_e, ...args) => {
    const state = () => (withState ? { state: service.state() } : {});
    try {
      const result = await fn(...args);
      return { ok: true, result, ...state() };
    } catch (err) {
      console.error(channel, err);
      return { ok: false, error: err.message || String(err), ...state() };
    }
  });
}

/** For questions that neither change nor show the saved data, so there is no need to read it again. */
const handleLight = (channel, fn) => handle(channel, fn, { withState: false });

/**
 * What the About page shows: the license notices of the open-source parts inside this copy of
 * the app. Read from the app's own files the first time the page is opened, then remembered.
 */
let aboutInfo = null;
function about() {
  if (!aboutInfo) {
    const engine = licenses.engineNotices(path.dirname(process.execPath));
    aboutInfo = {
      version: app.getVersion(),
      electronVersion: process.versions.electron,
      chromiumVersion: process.versions.chrome,
      electronText: engine.electronText,
      chromiumFile: engine.chromiumFile,
      packages: licenses.collectNotices(app.getAppPath()),
    };
  }
  return { ...aboutInfo, chromiumFile: undefined, hasChromiumNotices: !!aboutInfo.chromiumFile };
}

/** Notes how long this launch took, once, when the window says its first screen is drawn. */
function recordLaunch() {
  if (launch.recorded) return;
  launch.recorded = true;
  let processStart = null;
  try { processStart = process.getCreationTime(); } catch { /* not known on this system */ }
  launchLog.record(store.dir, { processStart, codeStart: launch.codeStart, windowMade: launch.windowMade, screenDrawn: Date.now() }, app.getVersion());
}

function registerIpc() {
  handle('state', () => null);

  handle('import', async (kind) => {
    const filters = {
      associates: [{ name: 'Associate Data', extensions: ['csv'] }],
      routes: [{ name: 'Routes export', extensions: ['xlsx', 'csv'] }],
      pdf: [{ name: 'Route sheet PDF', extensions: ['pdf'] }],
    }[kind];
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters });
    if (r.canceled || !r.filePaths[0]) return null;
    return service.importFile(r.filePaths[0], null, kind);
  });

  handle('importPaths', async (paths) => {
    // Import PDFs first so a routes file dropped alongside lands in the same run.
    const order = { '.pdf': 0, '.xlsx': 1, '.csv': 2 };
    const sorted = [...paths].sort((a, b) => (order[path.extname(a).toLowerCase()] ?? 3) - (order[path.extname(b).toLowerCase()] ?? 3));
    const results = [];
    for (const p of sorted) results.push(await service.importFile(p));
    return results;
  });

  handle('importDownloads', (kind) => service.importFromFolder(app.getPath('downloads'), { kinds: kind ? [kind] : undefined }));

  handle('setDecision', (routeCode, decision) => service.setDecision(routeCode, decision));
  handle('acceptSuggestions', () => service.acceptSuggestions());
  handle('setWavePad', (waveTime, pad) => service.setWavePad(waveTime, pad));
  handle('setAssociateEmail', (transporterId, email) => service.setAssociateEmail(transporterId, email));
  handle('resetAssociateEmail', (transporterId) => service.resetAssociateEmail(transporterId));
  handle('markSent', (routeCode, how) => service.markSent(routeCode, how));
  handle('loadRun', (id) => service.loadRun(id));
  handle('runSummary', (id) => service.runSummary(id));
  handle('newRun', () => service.newRun());
  handle('deleteRun', async (id) => {
    const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Delete', 'Cancel'], defaultId: 1, cancelId: 1, message: 'Delete this saved run?', detail: 'Its route sheets, decisions and sent marks will be removed from this computer.' });
    if (r.response !== 0) return false;
    service.deleteRun(id);
    return true;
  });

  handle('preview', (routeCode) => service.preview(routeCode));

  handle('copyEmail', async (routeCode) => {
    const e = await service.emailFor(routeCode);
    await copyRich(e.html, e.text);
    service.markSent(routeCode, 'copied');
    return { subject: e.subject, to: e.recipients.map((r) => r.email).filter(Boolean) };
  });

  handle('openDraft', async (routeCode) => {
    const e = await service.emailFor(routeCode);
    const file = path.join(tmpDir(), safeFileName(`${routeCode} route sheet.eml`));
    fs.writeFileSync(file, e.eml);
    const err = await shell.openPath(file);
    if (err) throw new Error(`Windows could not open the email draft: ${err}`);
    service.markSent(routeCode, 'draft');
    return true;
  });

  handle('openMailApp', async (routeCode) => {
    const e = await service.emailFor(routeCode);
    await copyRich(e.html, e.text);
    const to = e.recipients.map((r) => r.email).filter(Boolean).join(',');
    await shell.openExternal(`mailto:${encodeURIComponent(to).replace(/%2C/g, ',')}?subject=${encodeURIComponent(e.subject)}`);
    service.markSent(routeCode, 'mail-app');
    return true;
  });

  handle('savePdf', async (routeCode) => {
    const e = await service.emailFor(routeCode);
    const r = await dialog.showSaveDialog(win, { defaultPath: e.pdfName, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, await service.sheetPdf(routeCode));
    return r.filePath;
  });

  handle('viewOriginal', async (routeCode) => {
    const file = path.join(tmpDir(), safeFileName(`${routeCode} original page.pdf`));
    fs.writeFileSync(file, await service.sheetPdf(routeCode));
    const err = await shell.openPath(file);
    if (err) throw new Error(err);
    return true;
  });

  handle('exportAll', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Choose where to save the email drafts and PDFs', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    const out = await service.exportAll(r.filePaths[0]);
    shell.openPath(out.folder);
    return out;
  });

  handle('emailSettings', () => service.emailSettings());
  handle('saveEmailSettings', (input) => service.saveEmailSettings(input));
  handle('testEmail', (to) => service.sendTestEmail(to));
  // Sign in with Google happens in the person's own web browser; the app comes back to the front when it ends.
  handle('googleSignIn', async () => {
    try {
      return await service.googleSignIn();
    } finally {
      if (win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        win.focus();
      }
    }
  });
  handle('checkEmailSetup', (input) => service.checkEmailSetup(input));
  handle('skipEmailSetup', () => service.skipEmailSetup());
  handle('googleOffer', () => service.googleOffer());
  handle('requestGoogleAccess', (email) => service.requestGoogleAccess(email, app.getVersion()));
  handle('cancelGoogleSignIn', () => service.cancelGoogleSignIn());
  handle('googleSignOut', () => service.googleSignOut());

  const SENT_HOW = { emailed: 'Emailed', copied: 'Copied', draft: 'Draft opened', 'mail-app': 'Mail app opened', manual: 'Marked sent' };
  const progress = (p) => { if (win && !win.isDestroyed()) win.webContents.send('email-progress', p); };

  handle('sendEmail', async (routeCode) => {
    const sent = service.run.sent[routeCode];
    if (sent) {
      const r = await dialog.showMessageBox(win, {
        type: 'question', buttons: ['Send again', 'Cancel'], defaultId: 1, cancelId: 1,
        message: `${routeCode} is already marked as sent. Send it again?`,
        detail: `${SENT_HOW[sent.how] || 'Marked sent'} on ${new Date(sent.at).toLocaleString()}. The driver will get a second email.`,
      });
      if (r.response !== 0) return null;
    }
    const out = await service.emailRoutes([routeCode], progress);
    if (out.skipped.length) throw new Error(out.skipped[0].reason);
    if (out.failed.length) throw new Error(`${routeCode} was not sent: ${out.failed[0].error}`);
    return out;
  });

  handle('sendPlan', () => service.sendPlan());

  // `confirmed` is true when the user already said yes in the app's own "Check the pads" window.
  handle('emailAll', async (confirmed) => {
    const codes = service.unsentRoutes();
    if (confirmed && codes.length) return service.emailRoutes(codes, progress);
    const ready = service.distribution().routes.filter((r) => r.state === 'ready');
    const alreadySent = ready.filter((r) => service.run.sent[r.routeCode]).length;
    const cantSend = ready.filter((r) => !service.run.sent[r.routeCode] && service.sendProblem(r)).length;
    if (!codes.length) throw new Error(alreadySent ? 'Every route sheet that is ready is already marked as sent.' : 'No route sheets are ready to email.');
    const left = [
      alreadySent ? `${alreadySent} already marked as sent` : null,
      cantSend ? `${cantSend} with no usable email address` : null,
    ].filter(Boolean);
    const r = await dialog.showMessageBox(win, {
      type: 'question', buttons: [`Send ${codes.length} emails`, 'Cancel'], defaultId: 1, cancelId: 1,
      message: `Email ${codes.length} route sheet${codes.length === 1 ? '' : 's'} now?`,
      detail: `Each driver gets their own email from ${service.emailSender()} with their route sheet and its PDF page.`
        + (left.length ? `\n\nLeft out: ${left.join(', ')}.` : ''),
    });
    if (r.response !== 0) return null;
    return service.emailRoutes(codes, progress);
  });

  // Sends routes that were fixed in the "Email all" window: they join the emails going out now,
  // or start a new send when the last one has already gone.
  handle('emailMore', async (codes) => (await service.queueRoutes(codes)) || service.emailRoutes(codes, progress));

  handle('setTheme', (theme) => {
    store.setSettings({ theme });
    nativeTheme.themeSource = theme === 'light' ? 'light' : 'dark';
    return theme;
  });
  handleLight('getTheme', () => store.getSettings().theme || 'dark');
  handleLight('display', () => ({ ...displayInfo(), textSizes: TEXT_SIZES }));
  handle('setDisplay', (patch) => setDisplay(patch));
  handle('openDataFolder', () => shell.openPath(store.dir));
  handle('openOutputFolder', async () => {
    const err = await shell.openPath(store.runsDir);
    if (err) throw new Error(`Windows could not open the output folder: ${err}`);
    return store.runsDir;
  });
  handle('changeOutputFolder', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Choose the output folder for saved runs',
      defaultPath: store.runsDir,
      buttonLabel: 'Use this folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    return service.setOutputDir(r.filePaths[0]);
  });
  handleLight('newDayCheck', () => service.newDayCheck());
  handle('clearPreviousRuns', () => service.clearPreviousRuns());
  handleLight('whatsNewOnStart', () => service.whatsNewOnStart(app.getVersion()));
  handleLight('releaseNotes', () => notesBetween('0.0.0', app.getVersion()));
  handleLight('appInfo', () => ({ version: app.getVersion(), update: updater.getStatus() }));
  handleLight('launchDone', () => recordLaunch());
  handleLight('launchTimes', () => launchLog.read(store.dir));
  handleLight('copyLaunchTimes', () => clipboard.writeText(launchLog.asText(launchLog.read(store.dir))));
  handleLight('about', () => about());
  handleLight('openChromiumNotices', async () => {
    const file = about() && aboutInfo.chromiumFile;
    if (!file) throw new Error('The browser engine\'s license file is not in this copy of the app.');
    const problem = await shell.openPath(file);
    if (problem) throw new Error(`The license file could not be opened. ${problem}`);
  });
  handle('checkForUpdates', () => updater.check());
  handle('installUpdate', () => updater.install());
}

app.whenReady().then(() => {
  store = new Store(path.join(app.getPath('userData'), 'data'));
  // The email App Password and the Google sign-in are encrypted with Electron safeStorage (Windows
  // DPAPI, tied to this Windows user), so they are never written to settings.json in plain text.
  service = new Service(store, {
    secrets: {
      available: () => safeStorage.isEncryptionAvailable(),
      encrypt: (plain) => safeStorage.encryptString(plain).toString('base64'),
      decrypt: (blob) => safeStorage.decryptString(Buffer.from(blob, 'base64')),
    },
    // This build's Google client ID (empty when not configured; the app then offers only the App Password).
    google: loadGoogleConfig(),
    openBrowser: (url) => shell.openExternal(url),
  });
  registerIpc();
  createWindow();
  updater.init((status) => {
    if (win && !win.isDestroyed()) win.webContents.send('update-status', status);
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
