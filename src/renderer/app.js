'use strict';
/* global api */

// ---------- tiny DOM helper (all text goes through textContent; no HTML injection) ----------
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style') el.style.cssText = v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
const $ = (id) => document.getElementById(id);

// ---------- state ----------
let S = null;
const ui = { view: 'distribute', selected: null, sheetFilter: '', assocFilter: '', previewSeq: 0, sending: null, testing: false, googleBusy: false, emailSettings: null, emailDraft: null, releaseNotes: [], launchTimes: [], staleWarned: false, summaryId: null, summary: null, display: { theme: 'dark', textSize: 'normal', contrast: 'normal', frosted: false, frostedAvailable: false, frostedOn: false, textSizes: [] } };

// The "set up your email first" screen and the "ask to be added" box (see the section near Email settings).
ui.setup = { from: '', password: '', apOpen: false, checking: false, error: '', done: false, testing: false, tested: '' };
ui.access = { open: false, email: '', busy: false };

const STATE_INFO = {
  ready: { label: 'Ready to send', tone: 'green' },
  'needs-decision': { label: 'Needs your decision', tone: 'amber' },
  exception: { label: 'No exact match', tone: 'red' },
  'no-sheet': { label: 'No route sheet', tone: 'red' },
  skipped: { label: 'Not sending', tone: 'gray' },
};
const SENT_LABEL = { emailed: 'Emailed', copied: 'Copied', draft: 'Draft opened', 'mail-app': 'Mail app opened', manual: 'Marked sent' };

async function call(fn, ...args) {
  const r = await api[fn](...args);
  if (r && r.state) S = r.state;
  if (r && !r.ok) toast(r.error, 'error');
  render();
  return r || { ok: false };
}

/** Shows a message in the corner. `action` ({ label, run }) adds a button that also closes it. */
function toast(message, tone = '', details = [], action = null) {
  const t = h('div', { class: `toast ${tone}` }, message, details.length ? h('ul', {}, details.map((d) => h('li', {}, d))) : null,
    action ? h('div', { class: 'toast-action' }, h('button', { class: 'btn small', onclick: () => { t.remove(); action.run(); } }, action.label)) : null);
  $('toasts').append(t);
  setTimeout(() => t.remove(), action ? 15000 : tone === 'error' || details.length ? 9000 : 4500);
}

const badge = (text, tone) => h('span', { class: `badge ${tone}` }, text);
const stateBadge = (state) => badge(STATE_INFO[state].label, STATE_INFO[state].tone);
const statusBadge = (status) => (status ? badge(status, status === 'ACTIVE' ? 'green' : 'red') : badge('Not in associate data', 'red'));
const fmtDateTime = (iso) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
const firstName = (n) => String(n || '').split(/\s+/)[0];
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** True once the Associate Data import is a month old. */
const associatesStale = () => !!(S && S.associatesMeta && S.associatesMeta.refreshDueAt && Date.now() >= Date.parse(S.associatesMeta.refreshDueAt));
const daysSince = (iso) => Math.floor((Date.now() - Date.parse(iso)) / 86400000);
const byState = (state) => S.distribution.routes.filter((r) => r.state === state);

// ---------- layout ----------
function render() {
  if (!S) return;
  renderSetup();
  renderNav();
  $('runLabel').textContent = S.run.label;
  renderTopActions();
  const view = $('view');
  view.className = ui.view === 'sheets' ? 'flush' : '';
  const scroll = view.scrollTop;
  // A box the user is typing in (marked data-focus) keeps the cursor after the page is redrawn.
  const focused = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.focus : null;
  const typed = focused && 'value' in document.activeElement ? document.activeElement.value : null;
  view.replaceChildren(
    { distribute: viewDistribute, sheets: viewSheets, associates: viewAssociates, history: viewHistory, email: viewEmail, features: viewFeatures, help: viewHelp, about: viewAbout }[ui.view](),
  );
  if (ui.view !== 'sheets') view.scrollTop = scroll;
  if (focused) {
    const el = view.querySelector(`[data-focus="${CSS.escape(focused)}"]`);
    if (el) {
      if (typed !== null && focused.startsWith('pad:')) el.value = typed;
      el.focus();
      if (typeof el.setSelectionRange === 'function') el.setSelectionRange(el.value.length, el.value.length);
    }
  }
}

function go(view, selected) {
  ui.view = view;
  if (selected !== undefined) ui.selected = selected;
  $('view').scrollTop = 0;
  render();
}

function renderNav() {
  const c = S.distribution.counts;
  const attention = c['needs-decision'] + c.exception + c['no-sheet'];
  const items = [
    ['distribute', 'Distribute', attention || null, c.exception + c['no-sheet'] ? 'bad' : 'warn'],
    ['sheets', 'Route Sheets', c.ready || null, ''],
    ['associates', 'Associates', S.associatesMeta ? S.associatesMeta.count : null, ''],
    ['history', 'History', S.runs.length || null, ''],
    ['email', 'Email settings', S.email.problem ? 'Set up' : null, 'warn'],
    ['features', 'Features log', null, ''],
    ['help', 'How to use', null, ''],
    ['about', 'About', null, ''],
  ];
  $('nav').replaceChildren(...items.map(([id, label, count, tone]) =>
    h('button', { class: `nav-item ${ui.view === id ? 'active' : ''}`, onclick: () => (id === 'email' ? openEmailSettings() : id === 'about' ? openAbout() : go(id)) },
      h('span', {}, label), count != null ? h('span', { class: `nav-count ${id === 'distribute' || id === 'email' ? tone : ''}` }, count) : null)));
}

function renderTopActions() {
  const c = S.distribution.counts;
  $('topActions').replaceChildren(
    h('button', { class: 'btn', onclick: () => call('newRun').then(() => go('distribute')) }, 'New run'),
    h('button', {
      class: 'btn',
      disabled: !c.ready,
      title: 'Save an Outlook email draft and a PDF for every route that is ready, plus a summary report',
      onclick: async () => {
        const r = await call('exportAll');
        if (r.ok && r.result) toast(`Saved ${r.result.drafts} email drafts, the PDFs, and a summary to ${r.result.folder}`, 'ok');
      },
    }, `Export all (${c.ready})`),
    h('button', {
      class: 'btn',
      disabled: sendWin && !sendWin.settled ? false : !!ui.sending || !S.email.unsent,
      title: S.email.problem
        ? 'Set up email in Email settings to send route sheets straight from the app'
        : 'Email every ready route sheet that is not marked as sent yet, each to its own driver',
      // While "Email all" is running, the button brings its window back if it was hidden.
      onclick: sendWin && !sendWin.settled ? () => { if (!sendWin.dialog.isConnected) showModal(sendWin.dialog); } : emailAll,
    }, ui.sending ? `Sending ${ui.sending.done} of ${ui.sending.total}…` : `Email all (${S.email.unsent})`),
    // One click for the whole morning: load today's files, then go straight on to "Email all".
    h('button', {
      class: 'btn primary',
      disabled: !!finding || !!ui.sending,
      title: 'Looks in your Downloads folder for today\'s files, loads them, then asks for the pads and emails every ready route sheet',
      onclick: findAndEmailAll,
    }, finding === 'send' ? 'Looking in Downloads…' : 'Auto find and email all'),
  );
}

// ---------- sending email ----------
function reportSend(res) {
  const n = res.sent.length;
  const details = [
    ...res.failed.map((f) => `${f.routeCode} not sent: ${f.error}`),
    ...res.skipped.map((x) => `${x.routeCode} skipped: ${x.reason}`),
  ];
  const msg = `Emailed ${n} route sheet${n === 1 ? '' : 's'}${res.failed.length ? `. ${res.failed.length} could not be sent` : ''}.`;
  toast(msg, res.failed.length ? 'error' : 'ok', details);
}

function needsEmailSetup() {
  if (!S.email.problem) return false;
  toast(`Set up email first: ${S.email.problem}`, 'error');
  openEmailSettings();
  return true;
}

async function emailAll() {
  if (needsEmailSetup()) return;
  const p = await api.sendPlan();
  if (!p.ok) return toast(p.error, 'error');
  showPadCheck(p.result, () => runSend(showSendProgress(), api.emailAll(true), true));
}

// ---------- the "Email all" window ----------
// Opens when "Email all" starts and shows every email going out, one by one. It can be hidden
// while the emails keep sending; the top button brings it back.
let sendWin = null;

function svg(viewBox, ...paths) {
  const NS = 'http://www.w3.org/2000/svg';
  const el = document.createElementNS(NS, 'svg');
  el.setAttribute('viewBox', viewBox);
  el.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', d);
    el.append(p);
  }
  return el;
}
const ICON = {
  sheet: () => svg('0 0 24 24', 'M6 3h8l4 4v14H6z', 'M14 3v4h4', 'M9 12h6M9 15h6M9 18h4'),
  envelope: () => svg('0 0 24 24', 'M3 6h18v12H3z', 'M3 7l9 7 9-7'),
  inbox: () => svg('0 0 24 24', 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M4 21c0-4 3.6-6 8-6s8 2 8 6'),
  check: () => svg('0 0 24 24', 'M5 12.5l4.5 4.5L19 7.5'),
  cross: () => svg('0 0 24 24', 'M7 7l10 10M17 7L7 17'),
};

function showSendProgress() {
  const w = { rows: new Map(), needs: new Map(), busy: 0, settled: false, error: null };
  w.arrived = h('span', { class: 'send-arrived' }, '0');
  w.to = h('div', { class: 'send-end' }, h('div', { class: 'send-end-icon' }, ICON.inbox(), w.arrived), 'Drivers');
  w.hero = h('div', { class: 'send-hero waiting' },
    h('div', { class: 'send-end' }, h('div', { class: 'send-end-icon' }, ICON.sheet()), 'Route sheets'),
    h('div', { class: 'send-track' }),
    w.to);
  w.banner = h('div', { class: 'send-hero done', hidden: true });
  w.title = h('h2', { id: 'sendTitle' }, 'Sending route sheets');
  w.count = h('div', { class: 'send-count', role: 'status' }, 'Getting the emails ready…');
  w.fill = h('div', { class: 'send-bar-fill' });
  w.list = h('div', { class: 'send-list' });
  w.needsHead = h('div', { class: 'send-needs-head' });
  w.needsList = h('div', { class: 'send-needs-list' });
  w.needsBox = h('div', { class: 'send-needs' }, w.needsHead,
    h('div', { class: 'send-needs-sub' }, 'Pick who gets each one. It is sent right away, while the others keep going.'),
    w.needsList);
  w.note = h('span', { class: 'muted send-note' });
  w.button = h('button', { class: 'btn', onclick: closeModal }, 'Hide');
  // Routes the app could not match by itself can be fixed right here while the rest go out.
  for (const r of S.distribution.routes) {
    if (!r.hasSheet || (r.state !== 'needs-decision' && r.state !== 'exception')) continue;
    const el = sendNeedRow(w, r);
    w.needs.set(r.routeCode, el);
    w.needsList.append(el);
  }
  w.dialog = h('div', { class: 'modal panel send-win', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sendTitle' },
    w.title, w.hero, w.banner,
    h('div', {}, w.count, h('div', { class: 'send-bar' }, w.fill)),
    h('div', { class: 'modal-body' }, w.needsBox, w.list),
    h('div', { class: 'toolbar', style: 'justify-content:space-between' }, w.note, w.button));
  refreshSendWindow(w);
  sendWin = w;
  showModal(w.dialog);
  return w;
}

/** One route that is waiting on the user, with a button for each driver it could go to. */
function sendNeedRow(w, r) {
  const pad = r.sheet && r.sheet.pad;
  const choose = (decision) => resolveInSendWindow(w, r.routeCode, decision);
  const options = r.listed.filter((c) => c.valid).map((c) => {
    const suggested = r.suggestion === c.transporterId;
    return h('button', {
      class: suggested ? 'btn primary small' : 'btn small',
      title: suggested ? `Suggested: ${r.suggestionReason}` : c.email || 'No email address on file',
      onclick: () => choose({ recipients: [c.transporterId] }),
    }, `${suggested ? '★ ' : ''}Send to ${firstName(c.rosterName || c.routesName)}`);
  });
  return h('div', { class: 'send-need' },
    h('div', { class: 'send-who' },
      h('span', { class: 'send-code' }, r.routeCode),
      h('span', { class: 'send-names' }, r.headline),
      h('div', { class: 'send-need-wave' }, r.sheet && r.sheet.waveTime ? `${r.sheet.waveTime} · ${pad ? `Pad ${pad}` : 'No pad typed'}` : 'No wave time')),
    h('div', { class: 'send-need-actions' },
      options.length ? options : h('button', { class: 'btn small', onclick: () => { closeModal(); ui.selected = r.routeCode; go('distribute'); } }, 'Pick someone…'),
      h('button', { class: 'btn small', onclick: () => choose({ skipped: true }) }, "Don't send")));
}

async function resolveInSendWindow(w, routeCode, decision) {
  const el = w.needs.get(routeCode);
  for (const b of el.querySelectorAll('button')) b.disabled = true;
  const d = await api.setDecision(routeCode, decision);
  if (d.state) S = d.state;
  render();
  if (!d.ok) {
    for (const b of el.querySelectorAll('button')) b.disabled = false;
    return toast(d.error, 'error');
  }
  w.needs.delete(routeCode);
  el.remove();
  if (!decision.skipped) return runSend(w, api.emailMore([routeCode]), false);
  refreshSendWindow(w);
  if (!w.busy) settleSend(w);
}

/** Follows one send to its end. Several can overlap: the first batch, plus routes fixed meanwhile. */
async function runSend(w, promise, first) {
  w.busy++;
  const r = (await promise) || { ok: false, error: 'Nothing was sent.' };
  if (r.state) S = r.state;
  w.busy--;
  if (!r.ok && first) w.error = r.error;
  else if (!r.ok) toast(r.error, 'error');
  for (const x of (r.ok && r.result && r.result.skipped) || []) {
    const row = addSendRow(w, { routeCode: x.routeCode, names: [] });
    setSendRow(row, 'failed', 'Skipped', x.reason);
  }
  if (!w.busy) {
    ui.sending = null;
    settleSend(w);
  }
  render();
}

function addSendRow(w, r) {
  let row = w.rows.get(r.routeCode);
  if (!row) {
    row = { status: h('span', { class: 'send-status' }), detail: h('div', { class: 'send-detail', hidden: true }) };
    row.el = h('div', { class: 'send-row' },
      h('div', { class: 'send-who' }, h('span', { class: 'send-code' }, r.routeCode), h('span', { class: 'send-names' }, r.names.join(', ')), row.detail),
      row.status);
    w.rows.set(r.routeCode, row);
    w.list.append(row.el);
  }
  setSendRow(row, 'waiting', 'Waiting');
  return row;
}

function setSendRow(row, tone, label, detail) {
  row.tone = tone;
  row.el.className = `send-row ${tone}`;
  const mark = tone === 'sending' ? h('span', { class: 'send-spinner' }) : tone === 'sent' ? ICON.check() : tone === 'failed' ? ICON.cross() : null;
  row.status.replaceChildren(...[mark, label].filter(Boolean));
  row.detail.textContent = detail || '';
  row.detail.hidden = !detail;
}

const sendCounts = (w) => {
  const tones = [...w.rows.values()].map((r) => r.tone);
  const count = (t) => tones.filter((x) => x === t).length;
  return { total: tones.length, sent: count('sent'), failed: count('failed'), needs: w.needs.size };
};

/** Brings the counter, the bar and the "Waiting on you" heading in line with the rows. */
function refreshSendWindow(w) {
  const c = sendCounts(w);
  if (c.total) w.count.textContent = `${c.sent + c.failed} of ${c.total} sent`;
  w.fill.style.width = `${c.total ? Math.round(((c.sent + c.failed) / c.total) * 100) : 0}%`;
  w.needsBox.hidden = !c.needs;
  w.needsHead.textContent = `Waiting on you (${c.needs})`;
  if (!w.settled) w.note.textContent = 'You can hide this window. The emails keep sending.';
}

function updateSendProgress(w, p) {
  if (p.routes || p.added) {
    // More emails joined after a pause: back from the result to the moving picture.
    w.settled = false;
    w.banner.hidden = true;
    w.hero.hidden = false;
    w.hero.classList.remove('waiting');
    w.title.textContent = 'Sending route sheets';
    w.fill.classList.remove('warn', 'ok');
    w.button.textContent = 'Hide';
    w.button.className = 'btn';
    for (const r of p.routes || p.added) addSendRow(w, r);
  }
  const row = w.rows.get(p.routeCode);
  if (row && p.sending) {
    setSendRow(row, 'sending', 'Sending…');
    row.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  } else if (row && p.ok) {
    setSendRow(row, 'sent', 'Sent');
    const sent = sendCounts(w).sent;
    // One envelope flies from the route sheets to the drivers for every email that goes out.
    const fly = h('div', { class: 'send-fly' }, ICON.envelope());
    const land = () => {
      fly.remove();
      w.arrived.textContent = String(sent);
      w.to.classList.remove('bump');
      void w.to.offsetWidth; // restarts the little bounce
      w.to.classList.add('bump');
    };
    fly.addEventListener('animationend', land);
    w.hero.append(fly);
    // With motion turned off there is no flight to wait for.
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) land();
  } else if (row && p.ok === false) {
    setSendRow(row, 'failed', 'Not sent', p.error);
  }
  refreshSendWindow(w);
}

/** Nothing is going out any more: show how it went, and what still waits on the user. */
function settleSend(w) {
  const c = sendCounts(w);
  const summary = `${plural(c.sent, 'route sheet')} emailed${c.failed ? `. ${c.failed} could not be sent` : ''}${c.needs ? `. ${c.needs} still ${c.needs === 1 ? 'needs' : 'need'} you` : ''}.`;
  // Window was hidden: say how it went in the corner instead.
  if (!w.dialog.isConnected) {
    if (sendWin === w) sendWin = null;
    const details = [...w.rows].filter(([, r]) => r.tone === 'failed').map(([code, r]) => `${code}: ${r.detail.textContent}`);
    return toast(w.error && !c.total ? w.error : summary, w.error || c.failed ? 'error' : 'ok', details);
  }
  w.settled = true;
  const nothing = !!w.error && !c.total;
  const tone = nothing ? 'failed' : c.failed || c.needs ? 'warn' : 'ok';
  w.title.textContent = nothing ? 'The emails could not be sent' : c.failed ? 'Some emails did not go out' : c.needs ? 'Sent everything that was ready' : 'All sent';
  w.hero.hidden = true;
  w.banner.hidden = false;
  w.banner.className = `send-hero done ${tone}`;
  w.banner.replaceChildren(
    h('div', { class: 'send-done-mark' }, tone === 'ok' ? ICON.check() : tone === 'warn' ? '!' : ICON.cross()),
    h('div', { class: 'send-done-text' }, nothing ? w.error : summary));
  if (nothing) w.count.textContent = 'Nothing was sent';
  w.fill.classList.toggle('ok', tone === 'ok');
  w.fill.classList.toggle('warn', tone !== 'ok');
  // The ones that need attention go to the top so they are not missed in a long list.
  w.list.prepend(...[...w.rows.values()].filter((r) => r.tone === 'failed').map((r) => r.el));
  w.list.scrollTop = 0;
  w.note.textContent = c.failed ? 'Fix the ones in red, then click Email all again to send just those.'
    : c.needs ? 'Pick who gets the ones above, or close this and do it later.' : '';
  w.button.textContent = 'Done';
  w.button.className = c.needs ? 'btn' : 'btn primary';
  if (!c.needs) w.button.focus();
}

/**
 * Before "Email all" sends anything, lists every wave with a box for the pad its emails will show,
 * so a missing pad is typed right here and a pad in the wrong box is caught before drivers get it.
 * The main button stays off until every wave has a pad; "Send without pads" is the way around it.
 * A pad typed for more than one wave is called out in amber.
 */
function showPadCheck(plan, send) {
  if (!plan.total) return toast(plan.alreadySent ? 'Every route sheet that is ready is already marked as sent.' : 'No route sheets are ready to email.', 'warn');
  const left = [
    plan.alreadySent ? `${plan.alreadySent} already marked as sent` : null,
    plan.cantSend ? `${plan.cantSend} with no usable email address` : null,
  ].filter(Boolean);
  const saved = new Map(plan.waves.map((w) => [w, w.pad || '']));
  const typed = (w) => (w.input ? w.input.value.replace(/\s+/g, ' ').trim() : '');
  /** Keeps what was typed, so it is there on the Distribute page too, even if this window is closed. */
  const save = async (w) => {
    const value = typed(w);
    if (!w.input || value === saved.get(w)) return true;
    saved.set(w, value);
    const r = await api.setWavePad(w.waveTime, value);
    if (r.state) S = r.state;
    if (!r.ok) toast(r.error, 'error');
    render();
    return r.ok;
  };
  const title = h('h2', { id: 'padCheckTitle' });
  const intro = h('p', { style: 'margin:0' });
  const warn = h('div', { class: 'callout warn' });
  const without = h('button', { class: 'btn' }, 'Send without pads');
  const go2 = h('button', { class: 'btn primary' });
  const start = async () => {
    for (const w of plan.waves) if (!(await save(w))) return;
    closeModal();
    send();
  };
  without.addEventListener('click', start);
  go2.addEventListener('click', start);
  const refresh = () => {
    const pads = plan.waves.filter((w) => w.input).map(typed);
    const missing = plan.waves.filter((w) => w.input && !typed(w));
    const noWave = plan.waves.filter((w) => !w.input).reduce((n, w) => n + w.routes.length, 0);
    const shared = [...new Set(pads.filter((p, i) => p && pads.indexOf(p) !== i))];
    for (const w of plan.waves) {
      if (!w.input) continue;
      const dup = shared.includes(typed(w));
      w.input.className = `pad-input pad-check-input ${typed(w) ? 'set' : 'missing'}`;
      w.row.className = dup ? 'pad-check-warn' : '';
    }
    title.textContent = missing.length ? 'Type the pads before sending' : 'Check the pads before sending';
    intro.textContent = missing.length
      ? 'Every driver in a wave sees the same pad on their email. Type the pad for each wave here.'
      : 'Every driver in a wave sees the same pad on their email. Make sure each wave has the pad you meant.';
    const lines = [
      plan.routesMismatch ? h('span', {}, h('b', {}, `${plan.routesMismatch.message} `), plan.routesMismatch.detail) : null,
      missing.length === pads.length && pads.length ? 'No pads typed yet. Type a pad for each wave to send.'
        : missing.length ? `${plural(missing.length, 'wave')} still ${missing.length === 1 ? 'needs' : 'need'} a pad.` : null,
      noWave ? `${plural(noWave, 'route sheet')} with no wave time will go out with no pad.` : null,
      shared.length ? `Pad ${shared.join(', ')} is typed for more than one wave. Check that's right.` : null,
    ].filter(Boolean);
    warn.hidden = !lines.length;
    warn.replaceChildren(h('div', {}, lines.map((l) => h('div', {}, l))));
    without.hidden = !missing.length;
    go2.disabled = !!missing.length;
    go2.textContent = missing.length ? 'Type the pads to send' : `Pads are right, send ${plural(plan.total, 'email')}`;
  };
  const row = (w) => {
    if (w.waveTime) {
      w.input = h('input', { type: 'text', maxLength: 10, placeholder: '?', value: w.pad || '', 'aria-label': `Pad for the ${w.waveTime} wave`,
        oninput: refresh,
        onchange: () => save(w),
        onkeydown: (e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault(); // or the same key press would also press the button it lands on
          const next = plan.waves.find((x) => x.input && !typed(x));
          if (next) next.input.focus(); else go2.focus();
        } });
    }
    w.row = h('tr', {},
      h('td', { class: 'pad-check-wave' }, w.waveTime || 'No wave time'),
      h('td', {}, w.input || h('span', { class: 'pad-check-none' }, 'No pad')),
      h('td', { class: 'muted' }, plural(w.routes.length, 'route'), h('div', { class: 'pad-check-routes' }, w.routes.join(', '))));
    return w.row;
  };
  const dialog = h('div', { class: 'modal panel pad-check', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'padCheckTitle' },
    title,
    h('div', { class: 'modal-body' },
      intro,
      h('table', { class: 'data pad-check-table' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Wave'), h('th', {}, 'Pad #'), h('th', {}, 'Route sheets'))),
        h('tbody', {}, plan.waves.map(row))),
      warn,
      h('p', { class: 'muted', style: 'margin:0' }, `Each driver gets their own email from ${plan.fromAddress} with their route sheet and its PDF page.`
        + (left.length ? ` Left out: ${left.join(', ')}.` : ''))),
    h('div', { class: 'toolbar', style: 'justify-content:flex-end' }, without, go2));
  refresh();
  showModal(dialog);
  // Start in the first empty box, so the pads can be typed straight away.
  const first = plan.waves.find((w) => w.input && !typed(w));
  if (first) first.input.focus();
}

async function sendOne(routeCode) {
  if (needsEmailSetup()) return;
  const r = await call('sendEmail', routeCode);
  ui.sending = null;
  render();
  if (r.ok && r.result) {
    const to = S.run.sent[routeCode] && S.run.sent[routeCode].to;
    const r2 = S.distribution.routes.find((x) => x.routeCode === routeCode);
    const pad = r2 && r2.sheet && r2.sheet.pad;
    toast(`Emailed ${routeCode}${to && to.length ? ` to ${to.join(', ')}` : ''}${pad ? ` with Pad ${pad}` : ' with no pad'}.`, pad ? 'ok' : 'warn');
  }
}

// ---------- Distribute ----------
function viewDistribute() {
  const d = S.distribution;
  const c = d.counts;
  const hasData = S.run.sheetCount || S.run.routesFile;
  const root = h('div', {}, importCards());

  if (!hasData) {
    root.append(h('div', { class: 'panel empty section' },
      h('h2', {}, 'Start a run'),
      h('p', {}, '1. Import the Associate Data CSV (only needed when your roster changes).'),
      h('p', {}, '2. Import the route sheet PDF and the Routes export (.xlsx) for the day.'),
      h('p', { class: 'faint' }, 'Already downloaded them today? Click "Auto find all" above. You can also drag all the files onto this window at once.'),
      h('p', {}, 'New here? ', h('button', { class: 'link', onclick: () => go('help') }, 'Read How to use'), ' for step-by-step help.')));
    return root;
  }

  const mm = S.run.routesMismatch;
  if (mm) {
    root.append(h('div', { class: 'callout bad section', role: 'alert' }, h('div', {}, h('b', {}, `${mm.message} `), mm.detail),
      h('div', { class: 'toolbar', style: 'flex:none' }, h('button', { class: 'btn', disabled: !!finding, onclick: () => findFiles('routes') }, 'Auto find'), h('button', { class: 'btn', onclick: () => doImport('routes') }, 'Replace…'))));
  }

  root.append(h('div', { class: 'grid stats' },
    stat(c.ready, 'Ready to send', 'green'),
    stat(c['needs-decision'], 'Need your decision', c['needs-decision'] ? 'amber' : 'gray'),
    stat(c.exception, 'No exact match', c.exception ? 'red' : 'gray'),
    stat(c['no-sheet'], 'Missing from the PDF', c['no-sheet'] ? 'red' : 'gray'),
    stat(d.people.notReceiving.length, 'People not getting a sheet', d.people.notReceiving.length ? 'amber' : 'gray')));

  if (!S.associatesMeta) {
    root.append(h('div', { class: 'callout warn section' }, h('div', {}, h('b', {}, 'Import the Associate Data CSV. '), 'Without it no Transporter ID can be matched, so nothing is ready to send.'),
      h('button', { class: 'btn', onclick: () => doImport('associates') }, 'Import Associate Data')));
  }

  root.append(wavePadsSection());

  const decisions = byState('needs-decision');
  if (decisions.length) {
    const withSuggestion = decisions.filter((r) => r.suggestion).length;
    root.append(section(
      `Choose who gets these route sheets (${decisions.length})`,
      'These routes list more than one Transporter ID. Only the driver you pick gets the sheet.',
      withSuggestion ? h('button', { class: 'btn', onclick: async () => { const r = await call('acceptSuggestions'); if (r.ok) toast(`Applied ${r.result} suggestion${r.result === 1 ? '' : 's'}. You can still change any of them below.`, 'ok'); } }, `Accept all ${withSuggestion} suggestions`) : null,
      h('div', { class: 'grid decisions' }, decisions.map(decisionCard))));
  }

  const exceptions = byState('exception');
  if (exceptions.length) {
    root.append(section(
      `No exact match (${exceptions.length})`,
      'These route sheets have no driver the app can confirm. Choose who should get each one, or don\'t send it.',
      null,
      h('div', { class: 'grid decisions' }, exceptions.map(exceptionCard))));
  }

  const noSheet = byState('no-sheet');
  if (noSheet.length) {
    root.append(section(`On the routes file but missing from the PDF (${noSheet.length})`, 'There is no route sheet to send for these routes. Get the missing pages and import the PDF again.', null,
      h('div', { class: 'panel table-wrap' }, h('table', { class: 'data' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Route'), h('th', {}, 'Listed driver(s)'), h('th', {}, 'Why'))),
        h('tbody', {}, noSheet.map((r) => h('tr', {},
          h('td', {}, h('b', {}, r.routeCode)),
          h('td', {}, r.listed.map((c) => h('div', {}, c.rosterName || c.routesName, ' ', h('span', { class: 'mono faint' }, c.transporterId)))),
          h('td', {}, r.headline))))))));
  }

  root.append(section(
    `People who won't get a route sheet (${d.people.notReceiving.length})`,
    'Everyone named on the routes file who is not receiving any route sheet right now, and why.',
    null,
    d.people.notReceiving.length
      ? h('div', { class: 'panel table-wrap' }, h('table', { class: 'data' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Transporter ID'), h('th', {}, 'Associate data'), h('th', {}, 'Route'), h('th', {}, 'Why'))),
        h('tbody', {}, d.people.notReceiving.flatMap((p) => p.routes.map((x, i) => h('tr', {},
          h('td', {}, i === 0 ? h('b', {}, p.name) : ''),
          h('td', { class: 'mono' }, i === 0 ? p.transporterId || '—' : ''),
          h('td', {}, i === 0 ? statusBadge(p.inRoster ? p.status : null) : ''),
          h('td', {}, h('button', { class: 'link', onclick: () => jumpTo(x.routeCode) }, x.routeCode)),
          h('td', {}, x.reason)))))))
      : h('div', { class: 'callout ok' }, 'Everyone listed on the routes file is getting a route sheet.')));

  if (d.people.multiple.length) {
    root.append(section('Getting more than one route sheet', 'Check these are intended.', null,
      h('div', { class: 'panel table-wrap' }, h('table', { class: 'data' },
        h('tbody', {}, d.people.multiple.map((p) => h('tr', {}, h('td', {}, h('b', {}, p.name)), h('td', { class: 'mono' }, p.transporterId), h('td', {}, p.routes.join(', ')))))))));
  }

  root.append(section('All routes', 'Click a route to open its route sheet.', null, allRoutesTable()));
  return root;
}

/**
 * One box per wave time on the route sheets, with a place to type the pad it loads at. The pad
 * goes on every route sheet email for that wave, so it sits near the top of Distribute.
 */
function wavePadsSection() {
  const waves = S.distribution.waves;
  if (!waves.length) return null;
  const missing = waves.filter((w) => !w.pad).length;
  const save = (w, el) => {
    const value = el.value.trim();
    if (value === (w.pad || '')) return;
    call('setWavePad', w.waveTime, value).then((r) => {
      if (!r.ok) return;
      toast(r.result ? `${w.waveTime} wave is now Pad ${r.result}. ${plural(w.routes, 'route sheet')} will show it.` : `${w.waveTime} wave has no pad now.`, r.result ? 'ok' : 'warn');
    });
  };
  const summary = h('div', { class: 'pad-summary' }, h('span', { class: 'pad-summary-label' }, 'Drivers will see:'),
    waves.map((w) => h('span', { class: `pad-chip ${w.pad ? '' : 'none'}` }, `${w.waveTime} → `, h('b', {}, w.pad ? `Pad ${w.pad}` : 'no pad'))));
  return section(
    'Pad for each wave',
    'Type the pad number next to each wave time. It shows in a blue box on every route sheet for that wave, so drivers know where to load.',
    missing ? badge(`${plural(missing, 'wave')} without a pad`, 'amber') : badge('Every wave has a pad', 'green'),
    h('div', { class: 'panel waves' }, summary, waves.map((w) => h('label', { class: `wave ${w.pad ? 'set' : ''}` },
      h('div', {},
        h('div', { class: 'wave-time' }, w.waveTime),
        h('div', { class: 'wave-routes' }, plural(w.routes, 'route'))),
      h('div', { class: 'pad-field' },
        h('span', { class: 'pad-label' }, 'Pad #'),
        h('input', {
          class: 'input pad-input', value: w.pad || '', placeholder: '?', maxLength: 10, autocomplete: 'off',
          'data-focus': `pad:${w.waveTime}`, 'aria-label': `Pad for the ${w.waveTime} wave`,
          // Saved when the box is left (or Enter is pressed), so a pad is never saved into the wrong wave.
          onblur: (e) => save(w, e.target),
          onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
        }))))));
}

function jumpTo(routeCode) {
  const r = S.distribution.routes.find((x) => x.routeCode === routeCode);
  if (r && r.hasSheet) go('sheets', routeCode);
}

function stat(n, label, tone) {
  return h('div', { class: `panel stat ${tone}` }, h('div', { class: 'n' }, n), h('div', { class: 'l' }, label));
}

function section(title, sub, action, body) {
  return h('div', { class: 'section' },
    h('div', { class: 'section-head' }, h('div', {}, h('h2', {}, title), sub ? h('p', {}, sub) : null), action),
    body);
}

function importCards() {
  const a = S.associatesMeta;
  const pdf = S.run.pdf;
  const rf = S.run.routesFile;
  const multi = S.distribution.routes.filter((r) => r.listed.length > 1).length;
  const stale = associatesStale();
  const card = (title, ok, file, detail, warnings, kind, old = false) => h('div', { class: `panel import-card ${old ? 'stale' : ''}` },
    h('div', { class: 'title' }, h('span', { class: 'title-text' }, title, helpButton(kind, title)), old ? badge('Over a month old', 'amber') : ok ? badge('Loaded', 'green') : badge('Not loaded', 'gray')),
    h('div', { class: 'file' }, file || 'No file yet'),
    detail ? h('div', { class: 'detail' }, detail) : null,
    old ? h('div', { class: 'stale-note' }, `Last imported ${plural(daysSince(a.importedAt), 'day')} ago. Import the latest Associate Data so new drivers, status changes and email addresses are up to date.`) : null,
    warnings && warnings.length ? h('ul', { class: 'issues' }, warnings.map((w) => h('li', { class: 'warn' }, w))) : null,
    h('div', { class: 'card-actions' }, h('button', { class: ok && !old ? 'btn small' : 'btn primary small', onclick: () => doImport(kind) }, old ? 'Import new…' : ok ? 'Replace…' : 'Import…'),
      h('button', { class: 'btn small', disabled: !!finding, title: `Looks in your Downloads folder for the ${title} and loads it`, onclick: () => findFiles(kind) }, finding === kind ? 'Looking…' : 'Auto find')));

  return h('div', {},
    h('div', { class: 'grid imports' },
      card('Associate Data', !!a, a && `${a.fileName} · ${fmtDateTime(a.importedAt)}`,
        a && `${a.count} associates · ${a.active} active · ${a.inactive} inactive${a.missingEmail ? ` · ${a.missingEmail} without email` : ''}`, a && a.warnings, 'associates', stale),
      card('Route Sheet PDF', !!pdf, pdf && `${pdf.fileName} · ${fmtDateTime(pdf.importedAt)}`,
        pdf && (S.run.checkFailures.length
          ? h('span', { style: 'color:var(--red)' }, `${S.run.sheetCount} sheets · ${S.run.checkFailures.length} failed the number check (${S.run.checkFailures.join(', ')})`)
          : h('span', {}, `${S.run.sheetCount} route sheets · `, h('span', { style: 'color:var(--green)' }, 'every sheet\'s numbers add up'))), pdf && pdf.warnings, 'pdf'),
      card('Routes File', !!rf, rf && `${rf.fileName} · ${fmtDateTime(rf.importedAt)}`,
        rf && `${S.distribution.routes.filter((r) => r.onRoutesFile).length} routes${multi ? ` · ${multi} with more than one Transporter ID` : ''}`, rf && rf.warnings, 'routes')),
    h('div', { class: 'find-files' },
      h('button', { class: 'btn primary', disabled: !!finding, title: 'Looks in your Downloads folder for the files you downloaded today and loads them', onclick: () => findFiles() }, finding === 'all' ? 'Looking in Downloads…' : 'Auto find all'),
      h('span', { class: 'faint' }, 'Looks in your Downloads folder for the files you downloaded today and loads them. "Auto find" on a box finds just that file. You can still click Import… or drag and drop the files onto this window.')));
}

const KIND_NAME = { pdf: 'Route Sheet PDF', routes: 'Routes File', associates: 'Associate Data' };
let finding = null; // 'all' or the kind being looked for

/**
 * Loads today's files from Downloads, then carries on to the pads and the emails if anything is
 * ready. If drivers on the routes have no email, the question about a newer Associate Data file
 * comes first, and the pads and emails follow once it is answered.
 */
async function findAndEmailAll() {
  if (finding || ui.sending) return;
  const found = await findFiles(null, 'send');
  const next = () => {
    if (S.email.unsent) return emailAll();
    toast('No route sheets are ready to email yet. Check the messages above, then click "Email all" when they are.', 'warn');
  };
  if (found && !found.imported.some((x) => x.kind === 'associates')) showMissingEmails(next);
  else next();
}

/** Loads files straight from the Downloads folder (all of them, or one kind) and says what it found. */
async function findFiles(kind, label) {
  if (finding) return null;
  finding = label || kind || 'all';
  render();
  let r;
  try {
    r = await api.importDownloads(kind || null);
  } catch (err) {
    r = { ok: false, error: String((err && err.message) || err) };
  }
  finding = null;
  if (r && r.state) S = r.state;
  render();
  if (!r || !r.ok) { toast((r && r.error) || 'Could not look in the Downloads folder.', 'error'); return null; }
  const { imported, already, missing, otherDayPdf, otherDayRoutes } = r.result;
  const skippedFile = { pdf: otherDayPdf, routes: otherDayRoutes };
  for (const x of imported) toast(x.message, 'ok', x.warnings || []);
  // One message for each file that was not found, always with the same reminder of what to do next
  // and a button that opens the "where to get it" steps for that file.
  const a = S.associatesMeta;
  for (const k of missing) {
    // No new Associate Data is not a problem when a driver list is already loaded: say so gently.
    const stillUsing = k === 'associates' && a;
    const message = stillUsing
      ? `Could not find a new Associate Data file in your Downloads folder. Still using the one from ${fmtDateTime(a.importedAt)}.`
      : `Could not find the ${KIND_NAME[k]}${k === 'associates' ? '' : ' from today'} in your Downloads folder.`;
    toast(message, stillUsing || imported.length ? '' : 'error', [
      skippedFile[k] ? `Skipped "${skippedFile[k]}" because its name has another day's date. To use it anyway, click Import….` : null,
      'Download it first, then click "Auto find" again.',
      'Saved it somewhere else? Click Import… or drag it onto this window.',
    ].filter(Boolean), { label: 'Show me where to get it', run: () => showImportHelp(k, KIND_NAME[k]) });
  }
  // After finding everything: if drivers on today's routes have no email in the driver list, and no
  // new Associate Data came in just now, ask whether to load a newer one before carrying on.
  // ("Auto find and email all" asks the same question itself, so the emails can follow the answer.)
  if (!kind && !label && !imported.some((x) => x.kind === 'associates')) showMissingEmails();
  if (!imported.length && !missing.length && already.length) {
    toast(kind ? `Nothing new in your Downloads folder. The newest ${KIND_NAME[kind]} is already loaded.` : 'Nothing new in your Downloads folder. Your files are already loaded.');
  }
  return r.result;
}

/**
 * Drivers the Routes file puts on a route that has a route sheet, but who can't be emailed: they
 * are not in the Associate Data, or they are in it with no email address. One entry per driver.
 */
let afterDropInModal = null; // set while a question that waits for a dropped file is open

function driversWithoutEmail() {
  const byDriver = new Map();
  for (const r of S.distribution.routes) {
    if (!r.sheet) continue;
    for (const c of r.listed) {
      if (c.found && c.email) continue;
      if (!c.transporterId && !c.routesName) continue;
      const key = c.transporterId || `name:${c.routesName}`;
      if (!byDriver.has(key)) byDriver.set(key, { name: c.rosterName || c.routesName || c.transporterId, transporterId: c.transporterId, inList: !!c.found, routes: [] });
      byDriver.get(key).routes.push(r.routeCode);
    }
  }
  return [...byDriver.values()];
}

/**
 * Asks whether to load a newer Associate Data file when drivers on today's routes have no email in
 * the loaded one. `onContinue` runs when the person carries on with the list they have, or when no
 * driver is affected (so it can sit in front of another step, like emailing everyone). Returns
 * true when the question was shown.
 */
function showMissingEmails(onContinue = () => {}) {
  const a = S.associatesMeta;
  const drivers = a ? driversWithoutEmail() : [];
  if (!drivers.length) { onContinue(); return false; }
  // The question stays open until a new driver list is really loaded, so nobody loses their place.
  const before = a.importedAt;
  const loaded = () => {
    if (!document.querySelector('.missing-emails')) { afterDropInModal = null; return; } // the question was closed some other way
    if (!S.associatesMeta || S.associatesMeta.importedAt === before) return; // nothing new was loaded
    afterDropInModal = null;
    closeModal();
    const left = driversWithoutEmail();
    if (left.length) toast(`The new Associate Data still has no email for ${plural(left.length, 'driver')}: ${left.map((d) => d.name).join(', ')}.`, 'warn', ['Add the email on the route with "Add email", or send that sheet another way.']);
    else toast('Every driver on today\'s routes now has an email address.', 'ok');
    onContinue();
  };
  // Messages in the corner sit behind this question, so a miss is also said right here.
  const note = h('div', { class: 'callout warn', hidden: true });
  const load = async (how, missText) => {
    note.hidden = true;
    await how();
    loaded();
    if (document.querySelector('.missing-emails') && missText) { note.textContent = missText; note.hidden = false; }
  };
  afterDropInModal = loaded; // a file dropped on the window while this is open counts too
  showModal(h('div', { class: 'modal panel missing-emails', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'missingEmailsTitle' },
    h('h2', { id: 'missingEmailsTitle' }, drivers.length === 1 ? '1 driver has no email address' : `${drivers.length} drivers have no email address`),
    h('div', { class: 'modal-body' },
      h('p', { style: 'margin:0' }, `These drivers are on today's routes, but your driver list from ${fmtDateTime(a.importedAt)} has no email for them. A newer Associate Data file may have it.`),
      h('table', { class: 'data' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Driver'), h('th', {}, 'Route'), h('th', {}, 'What\'s wrong'))),
        h('tbody', {}, drivers.map((d) => h('tr', {},
          h('td', {}, d.name, d.transporterId ? h('div', { class: 'mono faint' }, d.transporterId) : null),
          h('td', {}, d.routes.join(', ')),
          h('td', {}, d.inList ? 'In your driver list, but with no email' : 'Not in your driver list'))))),
      h('p', { class: 'muted', style: 'margin:0' }, 'Do you want to load a new Associate Data file first, or carry on without one? If you carry on, these drivers won\'t be emailed until you add an email for them.'),
      h('div', { class: 'drop-here' }, 'Drop a new Associate Data file here, or use a button below.'),
      note),
    h('div', { class: 'toolbar', style: 'justify-content:flex-end' },
      h('button', { class: 'btn', onclick: () => { afterDropInModal = null; closeModal(); onContinue(); } }, 'Continue without'),
      h('button', { class: 'btn', onclick: () => load(() => doImport('associates')) }, 'Import…'),
      h('button', { class: 'btn primary', onclick: () => load(() => findFiles('associates'), 'No new Associate Data file was found in your Downloads folder. Download it from Cortex, then click the button again.') }, 'Auto find new Associate Data'))));
  return true;
}

// Where to download each file. Each step is text or a mix of text and { text, href } links, with an
// optional screenshot (from renderer/help) showing what to click.
const CORTEX = { text: 'Cortex', href: 'https://logistics.amazon.com/dspconsolev2' };
const IMPORT_HELP = {
  associates: [
    { text: ['Go to ', CORTEX, '.'] },
    { text: 'Open the Administration menu at the top and click Associates.', img: 'cortex-administration-menu.png' },
    { text: 'Click the My associates tab, then click the download button on the right.', img: 'cortex-my-associates-tab.png' },
    { text: 'Import the downloaded file here.' },
  ],
  routes: [
    { text: ['Go to ', CORTEX, '.'] },
    { text: 'Open the Operations menu at the top and click Delivery.', img: 'cortex-operations-menu.png' },
    { text: 'Stay on the Routes tab and click the download button on the right.', img: 'cortex-routes-tab.png' },
    { text: 'Import the downloaded file here.' },
  ],
  pdf: [
    { text: ['Go to ', { text: 'Slack', href: 'https://slack.com/' }, '.'] },
    { text: 'Navigate to your "escalations" chatroom and download the PDF for your Route Sheets.', img: 'slack-download-pdf.png' },
  ],
};

const helpButton = (kind, title) => h('button', { class: 'help-btn', type: 'button', title: `Where do I get the ${title}?`, 'aria-label': `Where do I get the ${title}?`, onclick: () => showImportHelp(kind, title) }, '?');

function showImportHelp(kind, title) {
  const part = (p) => (typeof p === 'string' ? p : h('a', { href: p.href, target: '_blank', rel: 'noopener' }, p.text));
  showModal(h('div', { class: 'modal panel help-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'importHelpTitle' },
    h('h2', { id: 'importHelpTitle' }, `Where to get the ${title}`),
    h('div', { class: 'modal-body' }, h('ol', { class: 'help-steps' }, IMPORT_HELP[kind].map((step) => h('li', {},
      h('div', {}, [].concat(step.text).map(part)),
      step.img ? h('img', { class: 'help-shot', src: `help/${step.img}`, alt: '' }) : null)))),
    h('div', { class: 'toolbar', style: 'justify-content:flex-end' },
      h('button', { class: 'btn', onclick: () => { closeModal(); doImport(kind); } }, 'Import…'),
      h('button', { class: 'btn primary', onclick: closeModal }, 'Got it'))));
}

async function doImport(kind) {
  const r = await call('import', kind);
  if (r.ok && r.result) toast(r.result.message, 'ok', r.result.warnings || []);
}

function routeMeta(r) {
  const s = r.sheet;
  if (!s) return 'No route sheet page';
  return [s.staging, s.waveTime, s.pad && `Pad ${s.pad}`, `${s.totalPackages} pkgs`, s.serviceType].filter(Boolean).join(' · ');
}

function candidateOption(r, c, { allowPick = true } = {}) {
  const name = c.rosterName || c.routesName || '(no name)';
  const suggested = r.suggestion && r.suggestion === c.transporterId;
  const why = [];
  if (suggested) why.push(h('div', { class: 'why good' }, `★ Suggested: ${r.suggestionReason}`));
  if (c.otherRoutes.length) why.push(h('div', { class: 'why warn' }, `Also listed on ${c.otherRoutes.join(', ')}`));
  if (c.problem) why.push(h('div', { class: 'why bad' }, c.problem));
  if (c.nameMismatch) why.push(h('div', { class: 'why warn' }, `Routes file name "${c.routesName}" doesn't match this ID's associate "${c.rosterName}"`));

  let action = null;
  if (allowPick) {
    if (c.valid) action = h('button', { class: suggested ? 'btn primary small' : 'btn small', onclick: () => call('setDecision', r.routeCode, { recipients: [c.transporterId] }) }, `Send to ${firstName(name)}`);
    else if (c.found) action = h('button', { class: 'btn small danger', title: 'This associate is not ACTIVE', onclick: () => call('setDecision', r.routeCode, { recipients: [c.transporterId], override: true }) }, 'Send anyway');
    else action = h('span', { class: 'faint', style: 'font-size:12px' }, "Can't send — not in associate data");
  }
  return h('div', { class: `option ${suggested ? 'suggested' : ''} ${c.valid ? '' : 'invalid'}` },
    h('div', {},
      h('div', { class: 'who' }, name),
      h('div', { class: 'sub' },
        h('span', { class: 'mono' }, c.transporterId || 'no Transporter ID'),
        c.found ? statusBadge(c.status) : statusBadge(null),
        c.found ? (c.email ? h('span', {}, c.email) : h('span', { style: 'color:var(--amber)' }, 'no email on file')) : null,
        c.routesName && c.rosterName && c.routesName !== c.rosterName ? h('span', { class: 'faint' }, `routes file: "${c.routesName}"`) : null),
      why),
    action);
}

function assignControl(r) {
  const select = h('select', {}, h('option', { value: '' }, 'Choose who should get it…'),
    h('optgroup', { label: 'Active associates' }, S.associates.filter((a) => a.status === 'ACTIVE').map((a) => h('option', { value: a.transporterId }, `${a.name} — ${a.transporterId}${a.email ? '' : ' (no email)'}`))),
    h('optgroup', { label: 'Inactive associates' }, S.associates.filter((a) => a.status !== 'ACTIVE').map((a) => h('option', { value: a.transporterId }, `${a.name} — ${a.transporterId} (${a.status})`))));
  return h('div', { class: 'assign' }, select,
    h('button', { class: 'btn small', onclick: () => { if (!select.value) return toast('Pick someone from the list first.', 'error'); call('setDecision', r.routeCode, { recipients: [select.value], manual: true }); } }, 'Assign'));
}

function decisionCard(r) {
  const valid = r.listed.filter((c) => c.valid);
  return h('div', { class: 'panel decision' },
    h('div', { class: 'decision-head' },
      h('div', {}, h('div', { class: 'route-code' }, r.routeCode), h('div', { class: 'route-meta' }, routeMeta(r))),
      badge(`${r.listed.length} Transporter IDs`, 'amber')),
    h('div', { class: 'question' }, 'Who should get this route sheet?'),
    r.listed.map((c) => candidateOption(r, c)),
    r.issues.filter((i) => i.level === 'info').length ? h('ul', { class: 'issues' }, r.issues.filter((i) => i.level === 'info').map((i) => h('li', { class: i.level }, i.text))) : null,
    h('div', { class: 'decision-foot' },
      valid.length > 1 ? h('button', { class: 'btn small', onclick: () => call('setDecision', r.routeCode, { recipients: valid.map((c) => c.transporterId) }) }, `Send to all ${valid.length}`) : null,
      h('button', { class: 'btn small', onclick: () => call('setDecision', r.routeCode, { skipped: true }) }, "Don't send"),
      h('button', { class: 'link', style: 'margin-left:auto', onclick: () => go('sheets', r.routeCode) }, 'Preview sheet')),
    h('details', {}, h('summary', { class: 'faint', style: 'cursor:pointer;font-size:13px' }, 'Send to someone else'), h('div', { style: 'margin-top:8px' }, assignControl(r))));
}

function exceptionCard(r) {
  return h('div', { class: 'panel decision exception' },
    h('div', { class: 'decision-head' },
      h('div', {}, h('div', { class: 'route-code' }, r.routeCode), h('div', { class: 'route-meta' }, routeMeta(r))),
      badge('No exact match', 'red')),
    h('div', { style: 'color:var(--red);font-weight:600' }, r.headline),
    h('ul', { class: 'issues' }, r.issues.map((i) => h('li', { class: i.level }, i.text))),
    r.listed.length ? h('div', {}, h('div', { class: 'question', style: 'margin-bottom:8px' }, 'Listed on the routes file'), r.listed.map((c) => candidateOption(r, c, { allowPick: r.sheet && r.sheet.checkOk }))) : null,
    h('div', { class: 'question' }, 'Who should get it?'),
    assignControl(r),
    h('div', { class: 'decision-foot' },
      h('button', { class: 'btn small', onclick: () => call('setDecision', r.routeCode, { skipped: true }) }, "Don't send"),
      h('button', { class: 'link', onclick: () => call('viewOriginal', r.routeCode) }, 'View original PDF page'),
      h('button', { class: 'link', style: 'margin-left:auto', onclick: () => go('sheets', r.routeCode) }, 'Preview sheet')));
}

function allRoutesTable() {
  const routes = S.distribution.routes;
  if (!routes.length) return h('div', { class: 'panel empty' }, 'No routes yet.');
  return h('div', { class: 'panel table-wrap' }, h('table', { class: 'data' },
    h('thead', {}, h('tr', {},
      h('th', {}, 'Route'), h('th', {}, 'Staging'), h('th', {}, 'Wave'), h('th', { class: 'num' }, 'Bags'), h('th', { class: 'num' }, 'Pkgs'),
      h('th', {}, 'On routes file'), h('th', {}, 'Sending to'), h('th', {}, 'Status'), h('th', {}, ''))),
    h('tbody', {}, routes.map((r) => h('tr', { class: r.hasSheet ? 'clickable' : '', onclick: () => jumpTo(r.routeCode) },
      h('td', {}, h('b', {}, r.routeCode)),
      h('td', {}, r.sheet ? r.sheet.staging : '—'),
      h('td', { style: 'white-space:nowrap' }, r.sheet ? r.sheet.waveTime : '—', r.sheet && r.sheet.pad ? h('div', { class: 'pad-tag' }, `Pad ${r.sheet.pad}`) : null),
      h('td', { class: 'num' }, r.sheet ? r.sheet.bagCount : '—'),
      h('td', { class: 'num' }, r.sheet ? r.sheet.totalPackages : '—'),
      h('td', {}, r.listed.length ? r.listed.map((c) => h('div', {}, c.rosterName || c.routesName, ' ', h('span', { class: 'mono faint' }, c.transporterId))) : h('span', { class: 'faint' }, 'Not on routes file')),
      h('td', {}, r.recipients.length ? r.recipients.map((p) => h('div', {}, p.name, p.email ? null : h('span', { style: 'color:var(--amber)' }, ' · no email'))) : h('span', { class: 'faint' }, '—')),
      h('td', {}, stateBadge(r.state), r.source === 'decision' ? h('div', { class: 'faint', style: 'font-size:12px;margin-top:3px' }, 'your choice') : null),
      h('td', {}, r.source === 'decision' ? h('button', { class: 'link', onclick: (e) => { e.stopPropagation(); call('setDecision', r.routeCode, null); } }, 'Change') : null))))));
}

// ---------- Route sheets ----------
function viewSheets() {
  const routes = S.distribution.routes.filter((r) => r.hasSheet);
  if (!routes.length) return h('div', { class: 'empty', style: 'padding:80px' }, 'Import a route sheet PDF on the Distribute page to see route sheets here.');
  if (!ui.selected || !routes.some((r) => r.routeCode === ui.selected)) {
    ui.selected = (routes.find((r) => r.state === 'ready') || routes[0]).routeCode;
  }
  const q = ui.sheetFilter.toLowerCase();
  const matches = (r) => !q || [r.routeCode, r.sheet.staging, ...r.recipients.map((p) => p.name), ...r.listed.map((c) => `${c.rosterName} ${c.routesName} ${c.transporterId}`)].join(' ').toLowerCase().includes(q);
  const groups = [
    ['Ready to send', routes.filter((r) => r.state === 'ready')],
    ['Waiting on you', routes.filter((r) => r.state === 'needs-decision' || r.state === 'exception')],
    ['Not sending', routes.filter((r) => r.state === 'skipped')],
  ];

  const search = h('input', { class: 'search', placeholder: 'Search route, staging, or driver', value: ui.sheetFilter, oninput: (e) => { ui.sheetFilter = e.target.value; const pos = e.target.selectionStart; render(); const s = document.querySelector('.sheet-list .search'); s.focus(); s.setSelectionRange(pos, pos); } });
  const list = h('div', { class: 'sheet-list' }, search,
    h('div', { class: 'sheet-items' }, groups.map(([label, rs]) => {
      const shown = rs.filter(matches);
      if (!shown.length) return null;
      return [h('div', { class: 'group-label' }, `${label} (${shown.length})`), shown.map(sheetListItem)];
    })));

  return h('div', { class: 'sheets' }, list, sheetDetail(routes.find((r) => r.routeCode === ui.selected)));
}

function sheetListItem(r) {
  const sent = S.run.sent[r.routeCode];
  let right = null;
  if (r.state === 'ready') right = sent ? badge(`✓ ${SENT_LABEL[sent.how] || 'Sent'}`, 'blue') : r.recipients.some((p) => !p.email) ? badge('No email', 'amber') : null;
  else right = stateBadge(r.state);
  return h('button', { class: `sheet-item ${ui.selected === r.routeCode ? 'active' : ''}`, onclick: () => { ui.selected = r.routeCode; render(); } },
    h('div', {}, h('span', { class: 'code' }, r.routeCode), h('span', { class: 'staging' }, r.sheet.staging)),
    h('div', {}, right),
    h('div', { class: 'to' }, r.recipients.length ? `→ ${r.recipients.map((p) => p.name).join(' & ')}` : r.headline));
}

function sheetDetail(r) {
  const ready = r.state === 'ready';
  const sent = S.run.sent[r.routeCode];
  const noEmail = ready && r.recipients.some((p) => !p.email);
  const s = r.sheet;

  const frame = h('iframe', { class: 'preview-frame', sandbox: 'allow-same-origin', title: 'Email preview' });
  frame.addEventListener('load', () => {
    try { frame.style.height = `${frame.contentDocument.documentElement.scrollHeight + 4}px`; } catch { /* ignore */ }
  });
  const seq = ++ui.previewSeq;
  api.preview(r.routeCode).then((res) => {
    if (seq !== ui.previewSeq || !res.ok || !res.result.html) return;
    frame.srcdoc = res.result.html;
  });

  const act = (label, fn, opts = {}) => h('button', { class: `btn small ${opts.primary ? 'primary' : ''}`, disabled: opts.disabled, title: opts.title, onclick: fn }, label);
  const needReady = { disabled: !ready, title: ready ? undefined : 'Choose who gets this route sheet on the Distribute page first' };

  const recipient = ready
    ? h('div', { class: 'recipient' },
      h('div', { class: 'eyebrow' }, 'Send to'),
      r.recipients.map((p) => h('div', {}, h('span', { class: 'name' }, p.name), ' ', h('span', { class: 'mono faint' }, p.transporterId), ' ',
        p.email ? h('span', { class: 'muted' }, p.email) : badge('No email on file', 'amber'))))
    : h('div', { class: 'recipient' }, h('div', { class: 'eyebrow' }, 'Send to'), h('div', { style: 'color:var(--amber);font-weight:600' }, r.headline),
      h('button', { class: 'link', style: 'text-align:left', onclick: () => go('distribute') }, 'Resolve on the Distribute page →'));

  const head = h('div', { class: 'detail-head' },
    h('div', { class: 'detail-title' },
      h('div', {}, h('div', { class: 'route-code', style: 'font-size:26px' }, r.routeCode, ' ', h('span', { class: 'muted', style: 'font-weight:500' }, s.staging),
        s.pad ? h('span', { class: 'pad-badge' }, `Pad ${s.pad}`) : null),
        h('div', { class: 'route-meta' }, [s.station, s.dateLabel, s.cycle, s.waveTime].filter(Boolean).join(' · '))),
      recipient),
    h('div', { class: 'toolbar' },
      act(ui.sending ? 'Sending…' : 'Send email', () => sendOne(r.routeCode), {
        disabled: !ready || noEmail || !!ui.sending,
        primary: ready && !noEmail && !S.email.problem,
        title: !ready ? needReady.title : noEmail ? 'No email address is on file for this driver'
          : S.email.problem ? 'Set up email in Email settings first' : `Sends this route sheet with its PDF page from ${S.email.fromAddress}`,
      }),
      act('Copy for email', async () => { const x = await call('copyEmail', r.routeCode); if (x.ok) toast('Copied. Paste into a new email (Ctrl+V). The tables keep their formatting.', 'ok'); }, { ...needReady, primary: ready && (noEmail || !!S.email.problem) }),
      act('Open email draft', () => call('openDraft', r.routeCode), { ...needReady, title: ready ? 'Opens a ready-to-send draft in Outlook with the PDF page attached' : needReady.title }),
      act('Copy + open mail app', async () => { const x = await call('openMailApp', r.routeCode); if (x.ok) toast('Your mail app is opening with the address and subject. Paste the copied sheet into the body.', 'ok'); }, needReady),
      act('Save PDF page', async () => { const x = await call('savePdf', r.routeCode); if (x.ok && x.result) toast(`Saved ${x.result}`, 'ok'); }),
      act('View original page', () => call('viewOriginal', r.routeCode)),
      h('span', { style: 'flex:1' }),
      ready ? (sent
        ? h('span', { class: 'toolbar' }, badge(`✓ ${SENT_LABEL[sent.how] || 'Sent'} ${fmtDateTime(sent.at)}`, 'blue'), h('button', { class: 'link', onclick: () => call('markSent', r.routeCode, null) }, 'Undo'))
        : act('Mark as sent', () => call('markSent', r.routeCode, 'manual'))) : null),
    noEmail ? h('div', { class: 'callout warn' }, h('div', {}, 'No email address is on file for this driver. Add it here, or use "Copy for email" and send it another way.'),
      r.recipients.filter((p) => !p.email).map((p) => h('button', { class: 'btn small', onclick: () => openEditEmail(p.transporterId) }, r.recipients.length > 1 ? `Add email for ${firstName(p.name)}` : 'Add email'))) : null,
    ready && !noEmail && S.email.problem ? h('div', { class: 'callout' }, h('div', {}, 'To send route sheets straight from the app, set up email once.'), h('button', { class: 'btn small', onclick: openEmailSettings }, 'Set up email')) : null);

  const check = s.checkOk
    ? h('div', { style: 'color:var(--green);font-size:13px' }, `✓ Verified: ${s.bagCount} bags, ${s.overflowCount} overflow packages, ${s.totalPackages} total all add up`)
    : h('ul', { class: 'issues' }, s.checkProblems.map((p) => h('li', { class: 'error' }, p)));
  const fact = (k, v) => h('div', { class: 'fact' }, h('span', { class: 'k' }, k), h('span', { class: 'v' }, v ?? '—'));
  const side = h('div', { class: 'grid' },
    h('div', { class: 'panel facts' },
      h('div', { class: 'question' }, 'Route sheet'),
      fact('Route', r.routeCode), fact('Staging', s.staging), fact('Wave', s.waveTime),
      fact('Pad #', s.pad || (s.waveTime ? h('button', { class: 'link', onclick: () => go('distribute') }, 'Set on Distribute') : null)), fact('Date', s.dateLabel),
      fact('Service type', s.serviceType), fact('Bags', s.bagCount), fact('Overflow packages', s.overflowCount),
      fact('Total packages', s.totalPackages), fact('Commercial packages', s.commercialPackages), fact((s.pageNumbers || []).length > 1 ? 'PDF pages' : 'PDF page', (s.pageNumbers || [s.pageNumber]).join(', ')), check),
    h('div', { class: 'panel facts' },
      h('div', { class: 'question' }, 'Transporter ID match'),
      r.listed.length ? r.listed.map((c) => h('div', {},
        h('div', { style: 'font-weight:600' }, c.rosterName || c.routesName || '(no name)'),
        h('div', { class: 'sub', style: 'display:flex;gap:8px;align-items:center;margin-top:2px' }, h('span', { class: 'mono muted' }, c.transporterId || 'no ID'), statusBadge(c.found ? c.status : null)))) : h('div', { class: 'faint' }, 'Not on the routes file'),
      r.issues.length ? h('ul', { class: 'issues' }, r.issues.map((i) => h('li', { class: i.level }, i.text))) : h('div', { style: 'color:var(--green);font-size:13px' }, '✓ Exact match, nothing to review')));

  return h('div', { class: 'sheet-detail' }, head,
    h('div', { class: 'detail-body' }, h('div', {}, h('div', { class: 'preview-label' }, 'Email preview: exactly what the driver will see'), frame), side));
}

// ---------- Associates ----------
function viewAssociates() {
  const a = S.associatesMeta;
  const routesById = new Map();
  for (const r of S.distribution.routes) for (const c of r.listed) {
    if (!routesById.has(c.transporterId)) routesById.set(c.transporterId, []);
    routesById.get(c.transporterId).push(r.routeCode);
  }
  const q = ui.assocFilter.toLowerCase();
  const rows = S.associates.filter((x) => !q || `${x.name} ${x.transporterId} ${x.email} ${x.status}`.toLowerCase().includes(q));
  const today = new Date();
  const expired = (d) => { const t = new Date(d); return !Number.isNaN(t.getTime()) && t < today; };

  const search = h('input', { class: 'search', placeholder: 'Search name, Transporter ID, email', value: ui.assocFilter, oninput: (e) => { ui.assocFilter = e.target.value; const pos = e.target.selectionStart; render(); const s = document.querySelector('#view .search'); s.focus(); s.setSelectionRange(pos, pos); } });
  return h('div', {},
    h('div', { class: 'section-head' },
      h('div', {}, h('h2', {}, 'Associate Data'), h('p', {}, a ? `${a.fileName} · imported ${fmtDateTime(a.importedAt)} · ${a.count} associates (${a.active} active, ${a.inactive} inactive)${a.missingEmail ? ` · ${a.missingEmail} without email` : ''}${a.editedEmail ? ` · ${a.editedEmail} email${a.editedEmail === 1 ? '' : 's'} changed in the app` : ''}` : 'Not imported yet. Route sheets are matched to associates by exact Transporter ID.')),
      h('div', { class: 'toolbar' }, search, h('button', { class: 'btn primary', onclick: () => doImport('associates') }, a ? 'Import new Associate Data' : 'Import Associate Data'))),
    a && a.warnings.length ? h('ul', { class: 'issues', style: 'margin-bottom:12px' }, a.warnings.map((w) => h('li', { class: 'warn' }, w))) : null,
    h('div', { class: 'panel table-wrap' }, rows.length ? h('table', { class: 'data' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Transporter ID'), h('th', {}, 'Status'), h('th', {}, 'Email'), h('th', {}, 'Phone'), h('th', {}, 'ID expiration'), h('th', {}, 'Qualifications'), h('th', {}, 'On this run'))),
      h('tbody', {}, rows.map((x) => h('tr', {},
        h('td', {}, h('b', {}, x.name), x.position ? h('div', { class: 'faint', style: 'font-size:12px' }, x.position) : null),
        h('td', { class: 'mono' }, x.transporterId),
        h('td', {}, statusBadge(x.status)),
        h('td', {}, h('div', { class: 'email-cell' },
          x.email || h('span', { style: 'color:var(--amber)' }, 'none'),
          x.emailEdited ? h('span', { class: 'badge blue', title: `Changed in this app. The imported file says: ${x.importedEmail || 'no email'}` }, 'Changed') : null,
          h('button', { class: 'link', onclick: () => openEditEmail(x.transporterId) }, x.email ? 'Change' : 'Add'))),
        h('td', {}, x.workPhone || x.personalPhone || h('span', { class: 'faint' }, '—')),
        h('td', { style: expired(x.idExpiration) ? 'color:var(--red)' : '' }, x.idExpiration || '—', expired(x.idExpiration) ? ' (expired)' : ''),
        h('td', { class: 'muted', style: 'font-size:12.5px;max-width:260px' }, x.qualifications),
        h('td', {}, (routesById.get(x.transporterId) || []).map((code) => h('button', { class: 'link', style: 'margin-right:6px', onclick: () => jumpTo(code) }, code))))))) : h('div', { class: 'empty' }, a ? 'No associates match your search.' : 'Import the Associate Data CSV to get started.')));
}

/** Opens the "Change email" window for one associate. */
function openEditEmail(transporterId) {
  const x = S.associates.find((p) => p.transporterId === transporterId);
  if (!x) return toast(`Transporter ID ${transporterId} is not in the Associate Data.`, 'error');
  const error = h('div', { class: 'field-error', role: 'alert' });
  const input = h('input', { class: 'input', type: 'email', value: x.email || '', placeholder: 'name@example.com', spellcheck: false,
    onkeydown: (e) => { if (e.key === 'Enter') save(); }, oninput: () => { error.textContent = ''; } });
  const done = (r, message) => {
    if (!r.ok) { error.textContent = r.error; input.focus(); return; }
    S = r.state;
    closeModal();
    render();
    toast(message, 'ok');
  };
  async function save() {
    done(await api.setAssociateEmail(transporterId, input.value), `Saved. Route sheets for ${firstName(x.name)} now go to ${input.value.trim()}.`);
  }
  async function useImported() {
    done(await api.resetAssociateEmail(transporterId), `${firstName(x.name)} is back to the email from the Associate Data file.`);
  }
  showModal(h('div', { class: 'modal panel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'editEmailTitle' },
    h('h2', { id: 'editEmailTitle' }, `${x.email ? 'Change' : 'Add'} email for ${x.name}`),
    h('div', { class: 'modal-body' },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Email address'), input, error),
      h('div', { class: 'field-hint' }, 'This address is kept when you import new Associate Data. To change it for good, also update it in Cortex.'),
      x.emailEdited ? h('div', { class: 'field-hint' }, `The Associate Data file says: ${x.importedEmail || 'no email'}. `,
        h('button', { class: 'link', onclick: useImported }, 'Use that one instead')) : null),
    h('div', { class: 'toolbar', style: 'justify-content:flex-end' },
      h('button', { class: 'btn', onclick: closeModal }, 'Cancel'),
      h('button', { class: 'btn primary', onclick: save }, 'Save'))));
  input.focus();
  input.select();
}

// ---------- History ----------
async function changeOutputFolder() {
  const r = await call('changeOutputFolder');
  if (r.ok && r.result) toast(`Output folder changed to ${r.result.dir}.${r.result.moved ? ` Moved ${plural(r.result.moved, 'saved run')} there.` : ''}`, 'ok');
}

function viewHistory() {
  const o = S.output;
  return h('div', {},
    h('div', { class: 'section-head' }, h('div', {}, h('h2', {}, 'Saved runs'), h('p', {}, 'Every route sheet PDF you import is saved here with your decisions, so you can reopen or resend it later.')),
      h('div', { class: 'toolbar' },
        h('button', { class: 'btn', onclick: () => call('openOutputFolder') }, 'Open output folder'),
        h('button', { class: 'btn', title: 'Choose where saved runs are kept. The runs already saved move to the new folder.', onclick: changeOutputFolder }, 'Change output folder…'))),
    h('div', { class: 'output-path' }, h('span', { class: 'faint' }, o.isDefault ? 'Output folder (default): ' : 'Output folder: '), h('span', { class: 'mono' }, o.dir)),
    o.problem ? h('div', { class: 'callout warn', style: 'margin-bottom:12px' }, h('div', {}, o.problem), h('button', { class: 'btn small', onclick: changeOutputFolder }, 'Choose another folder')) : null,
    h('div', { class: 'panel table-wrap' }, S.runs.length ? h('table', { class: 'data' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Run'), h('th', { class: 'num' }, 'Route sheets'), h('th', { class: 'num' }, 'Routes'), h('th', {}, 'Last changed'), h('th', {}, ''))),
      h('tbody', {}, S.runs.map((r) => [h('tr', {},
        h('td', {}, h('b', {}, r.label), r.id === S.run.id ? h('span', { style: 'margin-left:8px' }, badge('Open', 'blue')) : null),
        h('td', { class: 'num' }, r.sheets),
        h('td', { class: 'num' }, r.routes),
        h('td', {}, fmtDateTime(r.updatedAt)),
        h('td', { class: 'toolbar', style: 'justify-content:flex-end' },
          h('button', { class: 'btn small', 'aria-expanded': String(ui.summaryId === r.id), onclick: () => toggleSummary(r.id) }, ui.summaryId === r.id ? 'Hide summary' : 'Summary'),
          h('button', { class: 'btn small', disabled: r.id === S.run.id, onclick: () => call('loadRun', r.id).then(() => go('distribute')) }, 'Open'),
          h('button', { class: 'btn small danger', onclick: () => call('deleteRun', r.id) }, 'Delete'))),
      ui.summaryId === r.id ? h('tr', { class: 'summary-row' }, h('td', { colSpan: 5 }, runSummaryView(ui.summary))) : null]))) : h('div', { class: 'empty' }, 'No saved runs yet.')));
}

/** Opens (or closes) the summary under a saved run. It is fetched fresh each time it opens. */
async function toggleSummary(id) {
  if (ui.summaryId === id) {
    ui.summaryId = null;
    ui.summary = null;
    return render();
  }
  ui.summaryId = id;
  ui.summary = null;
  render();
  const r = await call('runSummary', id);
  if (ui.summaryId !== id) return;
  if (r.ok) ui.summary = r.result;
  else ui.summaryId = null;
  render();
}

const fmtTime = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '');

function runSummaryView(sum) {
  if (!sum) return h('div', { class: 'run-summary muted' }, 'Loading summary…');
  const c = sum.counts;
  const stat = (n, label, tone) => h('div', { class: `sum-stat ${tone}` }, h('div', { class: 'n' }, n), h('div', { class: 'l' }, label));
  const files = [
    sum.pdf ? `Route sheet PDF: ${sum.pdf.fileName} (${plural(sum.pdf.pages || 0, 'page')}), imported ${fmtDateTime(sum.pdf.importedAt)}` : 'No route sheet PDF',
    sum.routesFile ? `Routes file: ${sum.routesFile.fileName}, imported ${fmtDateTime(sum.routesFile.importedAt)}` : 'No Routes file',
  ];
  const result = (r) => {
    if (r.result === 'sent') return h('div', {}, badge(`✓ ${r.how} ${fmtTime(r.at)}`, 'green'), r.to.length ? h('div', { class: 'faint sum-sub' }, r.to.join(', ')) : null);
    if (r.result === 'failed') return h('div', {}, badge(`Didn't send ${fmtTime(r.at)}`, 'red'), h('div', { class: 'sum-sub', style: 'color:var(--red)' }, r.error));
    return badge(`Not sent: ${r.reason}`, 'gray');
  };
  const padCell = (r, wavePad) => {
    if (r.result !== 'sent' || r.padSent === undefined) return h('span', { class: 'faint' }, '—');
    const wrong = (r.padSent || null) !== (wavePad || null);
    return h('span', { class: wrong ? 'pad-sent wrong' : 'pad-sent' }, r.padSent ? `Pad ${r.padSent}` : 'No pad');
  };
  return h('div', { class: 'run-summary' },
    h('div', { class: 'sum-stats' },
      stat(c.emailed, 'Emailed', 'green'),
      stat(c.sentOther, 'Sent another way', 'blue'),
      stat(c.failed, "Didn't send", c.failed ? 'red' : 'gray'),
      stat(c.notSent, 'Not sent', 'gray')),
    h('ul', { class: 'sum-files faint' }, files.map((f) => h('li', {}, f))),
    sum.problems.length ? h('div', { class: 'sum-problems' }, h('b', {}, 'Things to know'), h('ul', { class: 'issues' }, sum.problems.map((p) => h('li', { class: 'warn' }, p)))) : null,
    sum.waves.map((w) => h('div', { class: 'sum-wave' },
      h('div', { class: 'sum-wave-head' },
        h('span', { class: 'wave-time' }, w.waveTime || 'No wave time'),
        w.waveTime ? h('span', { class: w.pad ? 'pad-badge' : 'badge amber' }, w.pad ? `Pad ${w.pad}` : 'No pad typed') : null,
        h('span', { class: 'faint' }, plural(w.routes.length, 'route'))),
      h('table', { class: 'data sum-table' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Route'), h('th', {}, 'Staging'), h('th', {}, 'Driver'), h('th', {}, 'Pad on email'), h('th', {}, 'What happened'))),
        h('tbody', {}, w.routes.map((r) => h('tr', {},
          h('td', {}, h('b', {}, r.routeCode)),
          h('td', {}, r.staging || '—'),
          h('td', {}, r.names.join(' & ') || h('span', { class: 'faint' }, 'Nobody')),
          h('td', {}, padCell(r, w.pad)),
          h('td', {}, result(r)))))))),
    sum.notReceiving.length ? h('div', { class: 'sum-problems' }, h('b', {}, `People who didn't get a route sheet (${sum.notReceiving.length})`),
      h('ul', { class: 'issues' }, sum.notReceiving.map((p) => h('li', { class: 'info' }, `${p.name}: ${p.reason}`)))) : null);
}

// ---------- Features log ----------
function viewFeatures() {
  const notes = ui.releaseNotes;
  return h('div', { class: 'features-view' },
    h('div', { class: 'section-head' }, h('div', {}, h('h2', {}, 'Features log'), h('p', {}, 'What changed in each version of the app, newest first.'))),
    launchTimesPanel(),
    notes.length
      ? notes.map((n) => h('div', { class: 'panel release-card' },
        h('div', { class: 'release-head' }, h('h3', {}, `Version ${n.version}`), n.version === appVersion ? badge('Installed', 'blue') : null),
        h('ul', {}, n.items.map((i) => h('li', {}, i)))))
      : h('div', { class: 'panel empty' }, 'No changes to show.'));
}

const fmtSecs = (ms) => (ms == null ? '–' : `${(ms / 1000).toFixed(1)} s`);

/** How long the app took to open the last few times, split into three parts, to explain slow launches. */
function launchTimesPanel() {
  const list = ui.launchTimes.slice(0, 10);
  if (!list.length) return null;
  return h('div', { class: 'panel release-card' },
    h('div', { class: 'release-head' }, h('h3', {}, 'How fast the app opens'),
      h('button', { class: 'btn small', style: 'margin-left:auto', onclick: async () => {
        const r = await api.copyLaunchTimes();
        toast(r.ok ? 'Copied. Paste it into a message to share it.' : r.error, r.ok ? 'ok' : 'error');
      } }, 'Copy')),
    h('p', { class: 'muted', style: 'margin:6px 0 10px' }, 'The last times you opened the app, newest first. If the app feels slow to open, click Copy and send this to whoever looks after the app.'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
      h('thead', {}, h('tr', {}, ['Opened', 'Total', 'Windows starting the app', 'App getting ready', 'Showing the screen'].map((t) => h('th', {}, t)))),
      h('tbody', {}, list.map((e) => h('tr', {},
        h('td', {}, fmtDateTime(e.at), e.newVersion ? h('div', { class: 'faint', style: 'font-size:12px;margin-top:3px' }, `First time opening ${e.version}`) : null),
        h('td', {}, h('b', {}, fmtSecs(e.total))),
        h('td', {}, fmtSecs(e.before)),
        h('td', {}, fmtSecs(e.setup)),
        h('td', {}, fmtSecs(e.screen))))))));
}

// ---------- How to use ----------
// Text parts: a string, { b } for bold, { href, text } for a web link, or { go, text } for a link to
// another page of the app. Keep this plain and short: people read it while they work (see CLAUDE.md).
const REPO_URL = 'https://github.com/JoMoCodes/Route-Sheets-Distributor';
const QA_URL = `${REPO_URL}/discussions/categories/q-a`;
const DISCUSSIONS_URL = `${REPO_URL}/discussions`;

const HELP = {
  firstTime: [
    ['Open ', { go: 'distribute', text: 'Distribute' }, ' in the left menu.'],
    ['On the ', { b: 'Associate Data' }, ' box, click ', { b: 'Import…' }, ' and pick your driver list. Click the ', { b: '?' }, ' on the box to see where to download it.'],
    ['The app asks you to set up email the first time you open it. To change it later, open ', { go: 'email', text: 'Email settings' }, ' and click ', { b: 'Sign in with Google' }, '. Pick your Gmail account in the web browser and click Allow.'],
    ['Click ', { b: 'Send test email' }, ' to check it works. Look in your inbox (and spam folder).'],
    ['You only do this once. Import the driver list again when someone new starts or an email changes.'],
  ],
  everyDay: [
    ['Download today\'s ', { b: 'route sheet PDF' }, ' (from Slack) and ', { b: 'Routes file' }, ' (from Cortex). The ', { b: '?' }, ' on each box shows you where.'],
    ['Open ', { go: 'distribute', text: 'Distribute' }, '. Click ', { b: 'Import…' }, ' on ', { b: 'Route Sheet PDF' }, ' and pick the PDF.'],
    ['Click ', { b: 'Import…' }, ' on ', { b: 'Routes File' }, ' and pick the Routes file. (Or drag both files onto the window at once.)'],
    ['Faster way: click ', { b: 'Auto find all' }, '. The app looks in your Downloads folder and loads the files you downloaded today. ', { b: 'Auto find' }, ' on a box finds just that file.'],
    ['In ', { b: 'Pad for each wave' }, ', type the pad number next to each wave time. It goes on every route sheet for that wave.'],
    ['Look at the colored boxes at the top. Green is good. Yellow and red need you.'],
    ['Go down the page and make a choice for every yellow and red route. See ', { b: 'Making choices' }, ' below.'],
    ['Check ', { b: 'People who won\'t get a route sheet' }, '. Make sure nobody is left out by mistake.'],
    ['Click ', { b: 'Email all' }, ' at the top right to send every ready sheet. Or open ', { go: 'sheets', text: 'Route Sheets' }, ' and send them one at a time.'],
    ['That\'s it. The app saves your work by itself.'],
  ],
  colors: [
    [{ badge: 'Ready to send', tone: 'green' }, ' The app found exactly one driver. Nothing to do.'],
    [{ badge: 'Needs your decision', tone: 'amber' }, ' More than one driver is listed for this route. Pick who gets it.'],
    [{ badge: 'No exact match', tone: 'red' }, ' The app couldn\'t find the right driver. Pick someone, or don\'t send it.'],
    [{ badge: 'No route sheet', tone: 'red' }, ' The route is on the Routes file, but there\'s no page for it in the PDF.'],
    [{ badge: 'Not sending', tone: 'gray' }, ' You chose not to send it.'],
    [{ badge: '✓ Emailed', tone: 'blue' }, ' You already sent, copied or opened this one.'],
  ],
  choices: [
    [{ b: 'Send to [name]' }, ': that person gets the route sheet.'],
    [{ b: '★ Suggested' }, ': the app\'s best guess. ', { b: 'Accept all suggestions' }, ' picks every guess in one click.'],
    [{ b: 'Send anyway' }, ': the person is on your list but not marked ACTIVE. Only use it if you\'re sure.'],
    [{ b: 'Send to someone else' }, ' or ', { b: 'Assign' }, ': pick anyone from the drop-down list, then click ', { b: 'Assign' }, '.'],
    [{ b: 'Don\'t send' }, ': skip this route today.'],
    ['Changed your mind? In ', { b: 'All routes' }, ' at the bottom of Distribute, click ', { b: 'Change' }, ' next to the route.'],
  ],
  sending: [
    [{ b: 'Send email' }, ': sends it to the driver right now, with the PDF page attached. Needs Email settings.'],
    [{ b: 'Copy for email' }, ': copies the sheet. Paste it into any email with Ctrl + V.'],
    [{ b: 'Open email draft' }, ': opens a ready-to-go email in Outlook. You just click Send.'],
    [{ b: 'Copy + open mail app' }, ': copies the sheet and opens your email app. Paste it in.'],
    [{ b: 'Save PDF page' }, ': saves only this driver\'s page as a PDF.'],
    [{ b: 'View original page' }, ': shows the page from the original PDF, to double-check.'],
    [{ b: 'Mark as sent' }, ': puts a ✓ on it if you sent it some other way, like a text message.'],
  ],
  problems: [
    {
      q: 'Nothing is ready to send, or everything is red',
      a: [
        ['Check the ', { b: 'Associate Data' }, ' box on Distribute says ', { b: 'Loaded' }, '. If not, import it.'],
        ['If it says ', { b: 'Over a month old' }, ', download a fresh one from Cortex and import it.'],
        ['Make sure you picked today\'s files, not yesterday\'s.'],
      ],
    },
    {
      q: 'A driver shows "Not in associate data" or "INACTIVE"',
      a: [
        ['They\'re probably new, or their status changed. Download a fresh Associate Data from Cortex and import it.'],
        ['Still wrong? In Cortex, check they are Active and their Transporter ID is right.'],
        ['Need to send it today anyway? Use ', { b: 'Send anyway' }, ' or pick them with ', { b: 'Assign' }, '.'],
      ],
    },
    {
      q: 'A driver has "No email on file"',
      a: [
        ['Click ', { b: 'Add email' }, ' on the route, or ', { b: 'Add' }, ' next to their name on the ', { b: 'Associates' }, ' page, and type it in.'],
        ['Also add it in Cortex, so the next Associate Data you download has it too.'],
        ['For today, use ', { b: 'Copy for email' }, ' and send it yourself, then click ', { b: 'Mark as sent' }, '.'],
      ],
    },
    {
      q: 'A route is "Missing from the PDF"',
      a: [
        ['The PDF has no page for that route. Download the PDF again, or ask for the missing page.'],
        ['Import the new PDF. Your choices so far are kept.'],
      ],
    },
    {
      q: 'A sheet "failed the number check"',
      a: [
        ['The bags and packages on that page don\'t add up, so the app won\'t send it on its own.'],
        ['Click ', { b: 'View original page' }, ' and compare. The PDF may be cut off. Download it again and re-import.'],
      ],
    },
    {
      q: 'Emails won\'t send',
      a: [
        ['Open ', { go: 'email', text: 'Email settings' }, '. A yellow box tells you what\'s missing.'],
        ['If it says to sign in again, click ', { b: 'Sign in with Google' }, ' there. Google sometimes ends a sign-in by itself.'],
        ['Click ', { b: 'Send test email' }, ' to check it works.'],
        ['Using an App Password instead? It must be the 16-letter Gmail ', { b: 'App Password' }, ', not your normal Gmail password. If the test fails, make a new one and paste it in.'],
        ['Check the computer is online.'],
        ['Gmail only lets you send about 500 emails a day.'],
      ],
    },
    {
      q: 'I sent a sheet to the wrong person',
      a: [
        ['An email can\'t be unsent. Let that driver know to ignore it.'],
        ['On Distribute, in ', { b: 'All routes' }, ', click ', { b: 'Change' }, ' and pick the right person. Then send it again.'],
      ],
    },
    {
      q: 'I imported the wrong file',
      a: [
        ['Just import the right one. It replaces the wrong one.'],
        ['Or click ', { b: 'New run' }, ' at the top right to start over.'],
      ],
    },
    {
      q: 'I can\'t find yesterday\'s work',
      a: [
        ['Open ', { go: 'history', text: 'History' }, ' and click ', { b: 'Open' }, ' next to that day.'],
        ['If you clicked ', { b: 'Clear' }, ' when the app asked about earlier runs, they\'re gone.'],
      ],
    },
    {
      q: 'Everything is too small or hard to read',
      a: [['Use ', { b: 'Make the app easier to see' }, ' at the top of this page.']],
    },
  ],
  asking: [
    ['Say what you clicked, what you expected, and what happened instead.'],
    ['Add a picture of the screen. Press the Windows key + Shift + S, drag over the screen, then paste it with Ctrl + V.'],
    ['Say which version you have. It\'s at the bottom-left of the app (Version {v}).'],
    [{ b: 'Never post driver names, emails, phone numbers or route sheets.' }, ' Anyone on the internet can see these pages.'],
    ['You need a free GitHub account to post.'],
  ],
};

function helpText(parts) {
  return [].concat(parts).map((p) => {
    if (typeof p === 'string') return p.replace('{v}', appVersion || '…');
    if (p.b) return h('b', {}, p.b);
    if (p.badge) return badge(p.badge, p.tone);
    if (p.href) return h('a', { href: p.href, target: '_blank', rel: 'noopener' }, p.text);
    if (p.go) return h('button', { class: 'link', onclick: () => (p.go === 'email' ? openEmailSettings() : go(p.go)) }, p.text);
    return '';
  });
}

const helpList = (items, ordered = false) => h(ordered ? 'ol' : 'ul', { class: 'help-list' }, items.map((i) => h('li', {}, helpText(i))));

function viewHelp() {
  const d = ui.display;
  const choice = (label, current, options, key) => h('div', { class: 'display-row' },
    h('div', { class: 'field-label' }, label),
    h('div', { class: 'segmented', role: 'group', 'aria-label': label }, options.map(([id, text]) =>
      h('button', { class: `btn ${current === id ? 'primary' : ''}`, 'aria-pressed': String(current === id), onclick: () => setDisplay({ [key]: id }) }, text))));

  const sections = [
    ['see', 'Make the app easier to see', h('div', { class: 'panel help-card' },
      choice('Text size', d.textSize, d.textSizes.map((t) => [t.id, t.label]), 'textSize'),
      choice('Colors', d.theme, [['dark', 'Dark'], ['light', 'Light']], 'theme'),
      choice('Contrast', d.contrast, [['normal', 'Normal'], ['high', 'High contrast']], 'contrast'),
      h('div', { class: 'display-row' },
        h('div', { class: 'field-label' }, 'Look'),
        h('div', { class: 'segmented', role: 'group', 'aria-label': 'Look' }, [[false, 'Plain'], [true, 'Frosted']].map(([on, text]) =>
          h('button', { class: `btn ${d.frosted === on ? 'primary' : ''}`, 'aria-pressed': String(d.frosted === on), onclick: () => setFrosted(on) }, text)))),
      helpList([
        ['Changes happen right away, and the app remembers them.'],
        [{ b: 'High contrast' }, ' makes gray text and borders darker (or brighter in Dark), so they\'re easier to read.'],
        [{ b: 'Light' }, ' colors are often easier to read in a bright room.'],
        [{ b: 'Frosted' }, ' makes the window see-through, so you see a blur of what is behind it. The boxes stay solid so they are easy to read. It works in Dark and Light, and needs Windows 11. The ', { b: 'Change Appearance' }, ' button at the bottom-left does the same thing.'],
        ['Shortcut: hold ', { b: 'Ctrl' }, ' and press ', { b: '+' }, ' to make everything bigger, or ', { b: '−' }, ' to make it smaller. ', { b: 'Ctrl' }, ' and ', { b: '0' }, ' goes back to normal.'],
        ['You can also hold ', { b: 'Ctrl' }, ' and roll the mouse wheel.'],
        ['The ', { b: 'A−' }, ' and ', { b: 'A+' }, ' buttons at the bottom-left work on every page.'],
        ['Things look squished at a big size? Make the window fill the screen: double-click the bar at the very top of the window.'],
      ]))],
    ['first', 'Before your first day', h('div', { class: 'panel help-card' }, helpList(HELP.firstTime, true))],
    ['daily', 'Every day, step by step', h('div', { class: 'panel help-card' }, helpList(HELP.everyDay, true))],
    ['colors', 'What the colors mean', h('div', { class: 'panel help-card' }, helpList(HELP.colors))],
    ['choices', 'Making choices', h('div', { class: 'panel help-card' },
      h('p', { class: 'muted' }, 'These buttons are on the Distribute page, on each yellow or red route.'), helpList(HELP.choices))],
    ['sending', 'Ways to send a route sheet', h('div', { class: 'panel help-card' },
      h('p', { class: 'muted' }, 'Open Route Sheets and click a route on the left. You\'ll see exactly what the driver gets, and these buttons.'), helpList(HELP.sending))],
    ['problems', 'If something goes wrong', h('div', { class: 'help-problems' }, HELP.problems.map((p) =>
      h('details', { class: 'panel help-problem' }, h('summary', {}, p.q), helpList(p.a))))],
    ['stuck', 'Still stuck?', h('div', { class: 'panel help-card' },
      h('p', {}, 'Ask on the app\'s help forum. Someone will answer, and the answer stays there for the next person with the same problem.'),
      h('div', { class: 'toolbar' },
        h('a', { class: 'btn primary', href: QA_URL, target: '_blank', rel: 'noopener' }, 'Ask a question'),
        h('a', { class: 'btn', href: DISCUSSIONS_URL, target: '_blank', rel: 'noopener' }, 'See all discussions')),
      helpList([
        [{ b: 'Ask a question' }, ' is for "how do I…" and "this isn\'t working". Search it first, your question may already be answered.'],
        [{ b: 'See all discussions' }, ' is for ideas, tips and news about the app.'],
      ]),
      h('div', { class: 'field-label', style: 'margin-top:4px' }, 'When you ask, please:'),
      helpList(HELP.asking))],
  ];

  return h('div', { class: 'help-view' },
    h('div', { class: 'section-head' }, h('div', {}, h('h2', {}, 'How to use'), h('p', {}, 'Everything you need to send route sheets, and what to do when something goes wrong.'))),
    h('div', { class: 'help-jump' }, h('span', { class: 'muted' }, 'Jump to:'),
      sections.map(([id, title]) => h('button', { class: 'btn small', onclick: () => $(`help-${id}`).scrollIntoView({ behavior: 'smooth', block: 'start' }) }, title))),
    sections.map(([id, title, body]) => h('div', { class: 'section', id: `help-${id}` }, h('h2', { class: 'help-title' }, title), body)));
}

// ---------- About ----------
// Says who the app is not connected to, and shows the license notices of the open-source
// parts inside it. The notices are read from the app's own files the first time the page opens.
ui.about = null;

async function openAbout() {
  go('about');
  if (ui.about) return;
  const r = await api.about();
  if (r.ok) ui.about = r.result;
  else toast(r.error || 'The license list could not be read.', 'error');
  if (ui.view === 'about') render();
}

async function openChromiumNotices() {
  const r = await api.openChromiumNotices();
  if (!r.ok) toast(r.error, 'error');
}

function licenseCard(title, sub, text, extra) {
  return h('details', { class: 'panel help-problem license-item' },
    h('summary', {}, title, sub ? h('span', { class: 'license-kind' }, sub) : null),
    text ? h('pre', { class: 'license-text' }, text) : null,
    extra || null);
}

function viewAbout() {
  const a = ui.about;
  const pkgs = a ? a.packages : [];
  const noFile = (p) => h('p', { class: 'muted' },
    `This part does not come with a license file. It says its license is ${p.license || 'not stated'}`,
    p.author ? `, and that it was made by ${p.author}.` : '.',
    p.homepage ? [' ', h('a', { href: p.homepage, target: '_blank', rel: 'noopener' }, 'See its web page')] : null);

  return h('div', { class: 'help-view about-view' },
    h('div', { class: 'section-head' }, h('div', {}, h('h2', {}, 'About'),
      h('p', {}, `Route Sheet Distributor${appVersion ? `, version ${appVersion}` : ''}.`))),
    h('div', { class: 'section' }, h('h2', { class: 'help-title' }, 'Not connected to Amazon, Slack or Google'),
      h('div', { class: 'panel help-card' },
        h('p', {}, 'Route Sheet Distributor is its own app. It is not made by, paid for by, or approved by Amazon, Slack or Google.'),
        helpList([
          ['The app works with files you download from Amazon\'s Cortex website and from Slack. It does not connect to Amazon or Slack, and it does not sign in to them.'],
          ['If you use ', { b: 'Sign in with Google' }, ', the app sends your emails through your own Gmail. That is the only thing it does with Google.'],
          ['Amazon, Cortex, Slack, Google, Gmail and Windows are names and trademarks that belong to their own companies. The app uses the names only to tell you where your files come from and how your email is sent.'],
          ['The pictures of Cortex and Slack on the ', { go: 'help', text: 'How to use' }, ' page are there only to show you where to click.'],
        ]))),
    h('div', { class: 'section' }, h('h2', { class: 'help-title' }, 'Open-source licenses'),
      h('div', { class: 'panel help-card' },
        h('p', {}, 'The app is built with free building blocks that other people wrote and shared. They let anyone use them, as long as their license notice is kept with the app. Here they are.'),
        h('p', { class: 'muted' }, a ? `${plural(pkgs.length + 2, 'part')}. Click one to read its license.` : 'Reading the list…')),
      a ? h('div', { class: 'help-problems license-list' },
        licenseCard('Electron', `${a.electronVersion ? `${a.electronVersion} · ` : ''}MIT`, a.electronText,
          a.electronText ? null : h('p', { class: 'muted' }, 'Electron is the frame the app runs in. Its license is MIT. ',
            h('a', { href: 'https://github.com/electron/electron/blob/main/LICENSE', target: '_blank', rel: 'noopener' }, 'Read it on the web'))),
        licenseCard('Chromium', `${a.chromiumVersion ? `${a.chromiumVersion} · ` : ''}BSD and others`, '',
          [h('p', {}, 'Chromium is the part that draws the app\'s screens. It is made of many smaller parts, and their notices fill one very long page.'),
            a.hasChromiumNotices
              ? h('div', { class: 'toolbar' }, h('button', { class: 'btn', onclick: openChromiumNotices }, 'Open the Chromium notices'))
              : h('p', { class: 'muted' }, 'That page is in the folder where the app is installed, in a file called LICENSES.chromium.html.')]),
        pkgs.map((p) => licenseCard(p.name, `${p.version ? `${p.version} · ` : ''}${p.license || 'License not stated'}`, p.text, p.text ? null : noFile(p)))) : null),
    h('div', { class: 'section' }, h('h2', { class: 'help-title' }, 'This app\'s own license'),
      h('div', { class: 'panel help-card' },
        h('p', {}, 'Route Sheet Distributor is shared under the MIT license. ',
          h('a', { href: `${REPO_URL}/blob/main/LICENSE`, target: '_blank', rel: 'noopener' }, 'Read it on the web')))));
}

// ---------- Email settings ----------
async function openEmailSettings() {
  const r = await api.emailSettings();
  if (r.ok) {
    ui.emailSettings = r.result;
    ui.emailDraft = { ...r.result, password: '', testTo: (ui.emailDraft && ui.emailDraft.testTo) || '' };
  } else {
    toast(r.error, 'error');
  }
  go('email');
}

async function saveEmail(extra = {}, { quiet = false } = {}) {
  const d = ui.emailDraft;
  const r = await call('saveEmailSettings', { ...d, ...extra });
  if (r.ok) {
    ui.emailSettings = r.result;
    ui.emailDraft = { ...r.result, password: '', testTo: d.testTo };
    render();
    if (!quiet) toast(r.result.problem ? `Saved. Still needed: ${r.result.problem}` : 'Email settings saved. You can send route sheets now.', r.result.problem ? '' : 'ok');
  }
  return r;
}

async function sendTest() {
  const saved = await saveEmail({}, { quiet: true });
  if (!saved.ok) return;
  if (saved.result.problem) return toast(saved.result.problem, 'error');
  ui.testing = true;
  render();
  const r = await call('testEmail', ui.emailDraft.testTo || '');
  ui.testing = false;
  render();
  if (r.ok) toast(`Settings saved and a test email was sent to ${r.result}. Check that inbox (and its spam folder).`, 'ok');
}

/** Takes in the result of signing in or out without losing what is typed in the other boxes. */
function applyGoogleResult(settings) {
  ui.emailSettings = settings;
  if (ui.emailDraft) Object.assign(ui.emailDraft, { google: settings.google, method: settings.method, sender: settings.sender, problem: settings.problem });
}

async function googleSignIn() {
  if (ui.googleBusy) return;
  const settingUp = setupActive();
  ui.googleBusy = 'in';
  render();
  const r = await call('googleSignIn');
  ui.googleBusy = false;
  if (r.ok && r.result) {
    applyGoogleResult(r.result);
    if (settingUp) ui.setup.done = true;
    else toast(`Signed in as ${r.result.google.email}. Route sheets will be sent from that address. Click "Send test email" to check it works.`, 'ok');
  }
  render();
}

async function googleSignOut() {
  if (ui.googleBusy) return;
  ui.googleBusy = 'out';
  render();
  const r = await call('googleSignOut');
  ui.googleBusy = false;
  if (r.ok && r.result) {
    applyGoogleResult(r.result);
    toast(r.result.problem ? 'Signed out of Google on this computer.' : `Signed out of Google. Route sheets are now sent from ${r.result.sender} with the App Password.`, 'ok');
  }
  render();
}

// ---------- set up email first ----------
// Until email is set up once on this computer, the app shows only this screen. People who already
// had email working never see it.

/** True while the set-up screen covers the app: email is not set up yet, or the "Email is set up" page is still showing. */
const setupActive = () => !!(S && S.email.setupRequired) || ui.setup.done;

async function ensureEmailSettings() {
  if (ui.emailSettings) return true;
  const r = await api.emailSettings();
  if (r.ok) ui.emailSettings = r.result;
  return r.ok;
}

function renderSetup() {
  const on = setupActive();
  const box = $('setup');
  // The app behind the screen can't be clicked or reached with the Tab key.
  document.querySelector('.sidebar').inert = on;
  document.querySelector('main').inert = on;
  box.hidden = !on;
  if (!on) return box.replaceChildren();
  if (!ui.emailSettings) {
    box.replaceChildren(setupBrand(), h('div', { class: 'panel setup-card' }, 'Loading…'));
    if (!ui.setup.loading) {
      ui.setup.loading = true;
      ensureEmailSettings().then((ok) => { ui.setup.loading = false; if (ok) render(); });
    }
    return;
  }
  const scroll = box.scrollTop;
  const focused = document.activeElement && box.contains(document.activeElement) ? document.activeElement.dataset.setup : null;
  box.replaceChildren(setupBrand(), ui.setup.done ? setupDoneCard() : setupCard(),
    h('div', { class: 'setup-foot' }, ui.setup.done ? 'You can change this later in Email settings.' : 'You only do this once on this computer. You can change it later in Email settings.'));
  box.scrollTop = scroll;
  const again = focused && box.querySelector(`[data-setup="${focused}"]`);
  if (again) again.focus();
}

const setupBrand = () => h('div', { class: 'setup-brand' },
  h('div', { class: 'brand-mark' }, 'RS'),
  h('div', {}, h('div', { class: 'brand-name' }, 'Route Sheet'), h('div', { class: 'brand-sub' }, 'Distributor')));

function setupCard() {
  const s = ui.emailSettings;
  const st = ui.setup;
  const g = s.google;

  const google = !g.available ? null : h('div', { class: 'setup-google' },
    ui.googleBusy === 'in'
      ? [
        h('div', { class: 'field-label' }, 'Finish signing in in your web browser'),
        h('div', { class: 'field-hint' }, 'A Google page has opened in your web browser. Pick the Gmail account to send from and click Allow. Then come back here.'),
        h('div', {}, h('button', { class: 'btn small', onclick: () => api.cancelGoogleSignIn() }, 'Cancel')),
      ]
      : [
        h('div', { class: 'field-label' }, 'The easy way'),
        h('div', {}, googleButton()),
        h('div', { class: 'field-hint' }, 'Opens Google in your web browser. Pick the Gmail account to send from and click Allow. The app can only send email. It cannot read your mail.'),
      ],
    accessRequestBox());

  const appPassword = h('div', { class: 'form' },
    h('ol', { class: 'steps' },
      h('li', {}, 'Turn on 2-Step Verification in your Google Account, under Security.'),
      h('li', {}, 'Open ', h('a', { href: 'https://myaccount.google.com/apppasswords', target: '_blank' }, 'myaccount.google.com/apppasswords'), ', type a name like "Route Sheets" and click Create.'),
      h('li', {}, 'Copy the 16-letter password Google shows and paste it below.')),
    h('label', { class: 'field' },
      h('span', { class: 'field-label' }, 'Gmail address to send from'),
      h('input', { class: 'input', type: 'email', placeholder: 'dispatch@gmail.com', value: st.from, 'data-setup': 'from', oninput: (e) => { st.from = e.target.value; } })),
    h('label', { class: 'field' },
      h('span', { class: 'field-label' }, 'App Password'),
      h('input', { class: 'input', type: 'password', autocomplete: 'off', placeholder: 'abcd efgh ijkl mnop', value: st.password, 'data-setup': 'password',
        oninput: (e) => { st.password = e.target.value; }, onkeydown: (e) => { if (e.key === 'Enter') checkSetup(); } }),
      h('span', { class: 'field-hint' }, 'The 16-letter App Password from Google, not your normal password.')),
    st.error ? h('div', { class: 'field-error' }, st.error) : null,
    h('div', {}, h('button', { class: 'btn primary', disabled: st.checking, 'data-setup': 'check', onclick: checkSetup }, st.checking ? 'Checking with Gmail…' : 'Check and continue')),
    h('div', { class: 'field-hint' }, 'The app checks the password with Gmail before it lets you in.'));

  // With no Google sign-in in this copy of the app, the App Password is the only way, so it is not folded away.
  let alt;
  if (g.available) {
    alt = h('details', { class: 'setup-alt', open: st.apOpen }, h('summary', {}, 'Use a Gmail App Password instead'), appPassword);
    alt.addEventListener('toggle', () => { st.apOpen = alt.open; });
  } else {
    alt = h('div', { class: 'setup-alt' }, h('div', { class: 'field-label' }, 'Use a Gmail App Password'), appPassword);
  }

  return h('div', { class: 'panel setup-card' },
    h('div', { class: 'setup-step' }, 'Welcome · One thing first'),
    h('h2', {}, 'Set up your email'),
    h('p', { class: 'muted' }, 'The app emails each driver their route sheet from your own Gmail. Set that up now, then you can start using the app.'),
    google,
    google ? h('div', { class: 'setup-or' }, 'or') : null,
    alt,
    s.canStorePassword ? null : h('div', { class: 'callout warn' },
      h('div', {}, "This computer can't keep a password or sign-in safe, so email can't be set up here. You can still use the app and copy each route sheet into your own email."),
      h('button', { class: 'btn small', onclick: () => call('skipEmailSetup') }, 'Continue without email')));
}

async function checkSetup() {
  const st = ui.setup;
  if (st.checking) return;
  st.checking = true;
  st.error = '';
  render();
  const r = await api.checkEmailSetup({ fromAddress: st.from, password: st.password });
  st.checking = false;
  if (r.state) S = r.state;
  if (r.ok) {
    ui.emailSettings = r.result;
    ui.emailDraft = null;
    st.password = '';
    st.done = true;
  } else {
    st.error = r.error;
  }
  render();
}

function setupDoneCard() {
  const s = ui.emailSettings;
  const st = ui.setup;
  return h('div', { class: 'panel setup-card' },
    h('div', { class: 'done-mark' }, '✓'),
    h('h2', {}, 'Email is set up'),
    h('p', { class: 'muted' }, 'Route sheets will be sent from ', h('b', { class: 'setup-sender' }, s.sender), s.method === 'google' ? ' using your Google sign-in.' : ' using the App Password.'),
    h('div', { class: 'callout ok' },
      h('div', {}, st.tested ? `A test email was sent to ${st.tested}. Check that inbox, and its spam folder.` : 'Want to be sure? Send yourself a test email.'),
      h('button', { class: 'btn small', disabled: st.testing, onclick: async () => {
        st.testing = true;
        render();
        const r = await call('testEmail', '');
        st.testing = false;
        if (r.ok) st.tested = r.result;
        render();
      } }, st.testing ? 'Sending…' : st.tested ? 'Send another' : 'Send test email')),
    h('div', { class: 'setup-actions' },
      h('button', { class: 'btn primary big', 'data-setup': 'start', onclick: () => { st.done = false; render(); } }, 'Start using the app')));
}

/**
 * "Not an approved user yet?" While Google is still approving Sign in with Google, only Gmail
 * addresses we have added can use it. This sends us the address to add. It redraws itself, so it
 * also works inside a pop-up.
 */
function accessRequestBox() {
  const a = ui.access;
  const box = h('div', { class: 'access-box' });
  const send = async () => {
    if (a.busy) return;
    a.busy = true;
    draw();
    const r = await api.requestGoogleAccess(a.email);
    a.busy = false;
    if (r.ok) {
      if (ui.emailSettings) ui.emailSettings.google.accessRequest = r.result;
      a.open = false;
      a.email = '';
    } else {
      toast(r.error, 'error');
    }
    draw();
  };
  function draw() {
    const sent = ui.emailSettings && ui.emailSettings.google.accessRequest;
    const kids = [h('div', {}, h('b', {}, 'Not an approved user yet? '), 'Google sign-in is new, so for now it only works for people we have added. Ask us and we will add your Gmail address.')];
    if (a.open) {
      const input = h('input', { class: 'input', type: 'email', placeholder: 'your.address@gmail.com', value: a.email, disabled: a.busy,
        oninput: (e) => { a.email = e.target.value; }, onkeydown: (e) => { if (e.key === 'Enter') send(); } });
      kids.push(
        h('div', { class: 'access-row' }, input, h('button', { class: 'btn primary', disabled: a.busy, onclick: send }, a.busy ? 'Sending…' : 'Send request')),
        h('div', { class: 'field-hint' }, 'Type the Gmail address you want to send route sheets from. We will email you there when you are added. Until then, you can use the App Password way.'));
      setTimeout(() => { if (!a.busy && document.contains(input) && document.activeElement !== input && !a.email) input.focus(); });
    } else if (sent) {
      kids.push(h('div', { class: 'access-sent' }, h('b', {}, '✓ Request sent'), ` for ${sent.email}. We will email you there when you are added. Until then, you can use the App Password way. `,
        h('button', { class: 'link', onclick: () => { a.open = true; draw(); } }, 'Ask for a different address')));
    } else {
      kids.push(h('div', {}, h('button', { class: 'btn', onclick: () => { a.open = true; draw(); } }, 'Ask to be added')));
    }
    box.replaceChildren(...kids);
  }
  draw();
  return box;
}

/** Once, for people who already send with an App Password: offers Sign in with Google. Keeping what they have is fine. */
async function checkGoogleOffer() {
  if (setupActive()) return;
  const r = await api.googleOffer();
  if (!r.ok || !r.result) return;
  if (!(await ensureEmailSettings())) return;
  showModal(h('div', { class: 'modal panel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'googleOfferTitle' },
    h('h2', { id: 'googleOfferTitle' }, 'A simpler way to send emails'),
    h('div', { class: 'modal-body' },
      h('p', { style: 'margin:0' }, 'You send route sheets from ', h('b', {}, r.result.sender), ' with an App Password. That keeps working, and you do not have to change anything.'),
      h('p', { class: 'muted', style: 'margin:0' }, 'If you like, you can switch to Sign in with Google. There is no password to make or paste. You can switch back any time in Email settings.'),
      accessRequestBox()),
    h('div', { class: 'toolbar', style: 'justify-content:flex-end' },
      h('button', { class: 'btn primary', onclick: closeModal }, 'Keep what I have'),
      googleButton('Sign in with Google', async () => { closeModal(); await openEmailSettings(); googleSignIn(); }))));
}

/** The "Sign in with Google" button, drawn to Google's guidelines: their "G" mark, their wording, light or dark. */
function googleButton(label = 'Sign in with Google', onclick = googleSignIn) {
  return h('button', { class: 'google-btn', type: 'button', onclick },
    h('img', { src: 'google-g.svg', alt: '', width: 18, height: 18 }), h('span', {}, label));
}

/** The Google part of Email settings: the sign-in button, who is signed in, or why it is not offered. */
function googleBox(s) {
  const g = s.google;
  if (!g.available) {
    return h('div', { class: 'google-box' },
      h('div', { class: 'field-label' }, 'Sign in with Google'),
      h('div', { class: 'field-hint' }, 'Not available in this copy of the app. Use a Gmail App Password below instead.'));
  }
  if (ui.googleBusy === 'in') {
    return h('div', { class: 'google-box' },
      h('div', { class: 'field-label' }, 'Finish signing in in your web browser'),
      h('div', { class: 'field-hint' }, 'A Google page has opened in your web browser. Pick the Gmail account to send from and click Allow. Then come back here.'),
      h('div', {}, h('button', { class: 'btn small', onclick: () => api.cancelGoogleSignIn() }, 'Cancel')));
  }
  if (g.signedIn) {
    return h('div', { class: 'google-box' },
      h('div', { class: 'google-who' },
        h('div', {}, h('span', { class: 'field-label' }, 'Signed in as '), h('b', {}, g.email)),
        h('button', { class: 'btn small', disabled: !!ui.googleBusy, onclick: googleSignOut }, ui.googleBusy === 'out' ? 'Signing out…' : 'Sign out')),
      g.expired
        ? h('div', { class: 'google-expired' },
          h('div', { class: 'field-hint' }, 'Google has ended this sign-in, so emails can\'t be sent until you sign in again.'),
          h('div', {}, googleButton()))
        : h('div', { class: 'field-hint' }, 'Route sheets are sent from this Gmail address. The app can only send email. It cannot read your mail.'));
  }
  return h('div', { class: 'google-box' },
    h('div', { class: 'field-label' }, 'Send from your Gmail'),
    h('div', {}, googleButton()),
    h('div', { class: 'field-hint' }, 'Opens Google in your web browser. Pick the Gmail account to send from and click Allow. The app can only send email. It cannot read your mail.'),
    !s.canStorePassword ? h('div', { class: 'field-hint' }, "This computer can't store a sign-in securely, so this may not work here.") : null,
    accessRequestBox(),
    g.privacyUrl ? h('div', { class: 'field-hint' }, h('a', { href: g.privacyUrl, target: '_blank' }, 'Privacy policy')) : null);
}

function viewEmail() {
  const s = ui.emailSettings;
  const d = ui.emailDraft;
  if (!s || !d) return h('div', { class: 'empty' }, 'Loading email settings…');
  const field = (key, label, hint, props = {}) => h('label', { class: 'field' },
    h('span', { class: 'field-label' }, label),
    h('input', { class: 'input', value: d[key] ?? '', oninput: (e) => { d[key] = e.target.value; }, ...props }),
    hint ? h('span', { class: 'field-hint' }, hint) : null);

  const g = s.google;
  const viaGoogle = s.method === 'google';
  const status = s.problem
    ? h('div', { class: 'callout warn' }, h('div', {}, h('b', {}, g.expired ? 'Sign in again. ' : 'Not set up yet. '), s.problem))
    : h('div', { class: 'callout ok' }, h('div', {}, h('b', {}, 'Email is set up. '),
      `Route sheets are sent from ${s.sender} ${viaGoogle ? 'using your Google sign-in' : 'using the App Password'}.`));

  // The App Password way is tucked away unless it is the one in use.
  const advanced = h('details', { open: !g.available || (!viaGoogle && (!!s.fromAddress || s.hasPassword)) },
    h('summary', { class: 'faint', style: 'cursor:pointer' }, 'Advanced: use an App Password instead'),
    h('div', { class: 'form', style: 'padding:12px 0 0' },
      viaGoogle ? h('div', { class: 'field-hint' }, 'Not used while you are signed in with Google. If you sign out, the app goes back to these.') : null,
      s.canStorePassword ? null : h('div', { class: 'callout warn' }, "This computer can't store passwords securely, so an App Password can't be saved here."),
      field('fromAddress', 'Gmail address to send from', 'Drivers see this as the sender. It must be the Google account that made the App Password.', { type: 'email', placeholder: 'dispatch@gmail.com' }),
      field('password', 'App Password', s.hasPassword
        ? 'Saved and encrypted. Leave this blank to keep it, or type a new one to replace it.'
        : 'The 16-letter App Password from Google (not your normal password).', { type: 'password', autocomplete: 'off', placeholder: s.hasPassword ? '•••• •••• •••• ••••' : 'abcd efgh ijkl mnop' }),
      s.hasPassword ? h('div', {}, h('button', { class: 'link', onclick: () => saveEmail({ password: '', clearPassword: true }) }, 'Remove saved App Password')) : null,
      field('smtpHost', 'Mail server (SMTP)', 'Gmail: smtp.gmail.com', { placeholder: 'smtp.gmail.com' }),
      field('smtpPort', 'Port', 'Gmail: 587. Use 465 only if your provider says so.', { type: 'number', min: 1, max: 65535 }),
      field('username', 'Login name (optional)', 'Leave blank to log in with the address above.', {})));
  // Opening or closing it by hand survives the page being redrawn.
  if (ui.emailAdvancedOpen != null) advanced.open = ui.emailAdvancedOpen;
  advanced.addEventListener('toggle', () => { ui.emailAdvancedOpen = advanced.open; });

  const appPasswordSteps = [
    h('ol', { class: 'steps' },
      h('li', {}, 'Sign in to the Gmail account you will send from.'),
      h('li', {}, 'Turn on 2-Step Verification: Google Account → Security.'),
      h('li', {}, 'Open ', h('a', { href: 'https://myaccount.google.com/apppasswords', target: '_blank' }, 'myaccount.google.com/apppasswords'), ', type a name like "Route Sheets" and click Create.'),
      h('li', {}, 'Copy the 16-letter password Google shows. Open "Advanced" on this page, paste it in, and click Save.')),
    h('div', { class: 'faint', style: 'font-size:12.5px' }, 'Already use the Weekly Performance App? You can use the same App Password, but you have to type it in here once.'),
  ];

  return h('div', { class: 'email-view' },
    h('div', { class: 'section-head' }, h('div', {},
      h('h2', {}, 'Email settings'),
      h('p', {}, g.available
        ? 'Send each driver their route sheet straight from the app, from your own Gmail. Sign in with Google once and you are done.'
        : 'Send each driver their route sheet straight from the app, using a Gmail account and a Gmail App Password.'))),
    status,
    h('div', { class: 'email-grid section' },
      h('div', { class: 'panel form' },
        googleBox(s),
        field('fromName', 'Sender name (optional)', 'Shown next to the address, for example "Dispatch – XYZ1".', { placeholder: 'Dispatch' }),
        field('bcc', 'Send me a copy (optional)', 'Every route sheet email is also BCC\'d to this address, so you have a record.', { type: 'email', placeholder: 'you@example.com' }),
        advanced,
        h('div', { class: 'toolbar', style: 'margin-top:4px' },
          h('button', { class: 'btn primary', onclick: () => saveEmail() }, 'Save'),
          h('span', { style: 'flex:1' }),
          h('input', { class: 'input', style: 'width:220px', type: 'email', placeholder: s.sender || 'Send test to…', value: d.testTo || '', oninput: (e) => { d.testTo = e.target.value; } }),
          h('button', { class: 'btn', disabled: ui.testing, onclick: sendTest }, ui.testing ? 'Sending test…' : 'Send test email'))),
      g.available
        ? h('div', { class: 'panel facts' },
          h('div', { class: 'question' }, 'Signing in with Google'),
          h('ol', { class: 'steps' },
            h('li', {}, 'Click "Sign in with Google". Google opens in your web browser.'),
            h('li', {}, 'Pick the Gmail account the route sheets should come from.'),
            h('li', {}, 'Google asks if the app may send email for you. Make sure that box is ticked and click Allow or Continue.'),
            h('li', {}, 'Come back here and click "Send test email".')),
          h('div', { class: 'faint', style: 'font-size:12.5px' }, 'The app never sees your Google password and cannot read your mail. The sign-in is encrypted and only works for your Windows account on this computer. Click Sign out to remove it. Gmail allows about 500 emails a day.'),
          h('div', { class: 'faint', style: 'font-size:12.5px' }, 'If you have both, the app sends with your Google sign-in. The App Password is only used when you are signed out.'),
          h('details', {},
            h('summary', { class: 'faint', style: 'cursor:pointer' }, 'The other way: a Gmail App Password'),
            h('div', { style: 'padding-top:10px; display:flex; flex-direction:column; gap:10px' }, appPasswordSteps)))
        : h('div', { class: 'panel facts' },
          h('div', { class: 'question' }, 'Getting a Gmail App Password'),
          appPasswordSteps,
          h('div', { class: 'faint', style: 'font-size:12.5px' }, 'The password is encrypted and only works for your Windows account on this computer. Gmail allows about 500 emails a day.'))));
}

// ---------- display (theme, text size, contrast), drag & drop, boot ----------
function applyDisplay(d) {
  ui.display = { ...ui.display, ...d };
  document.documentElement.dataset.theme = ui.display.theme;
  document.documentElement.dataset.contrast = ui.display.contrast;
  document.documentElement.dataset.frosted = ui.display.frostedOn ? 'on' : 'off';
  $('appearanceToggle').setAttribute('aria-pressed', String(ui.display.frosted));
  $('appearanceToggle').title = ui.display.frosted ? 'The frosted look is on. Click for the plain look.' : 'Click for the frosted look, where you see a blur of what is behind the window.';
  $('themeToggle').textContent = ui.display.theme === 'dark' ? '☀  Light mode' : '☾  Dark mode';
  renderTextSizeBox();
}

/** Saves a display change; the main process applies it and sends it back via onDisplayChanged. */
async function setDisplay(patch) {
  applyDisplay(patch);
  const r = await api.setDisplay(patch);
  if (r.ok) applyDisplay(r.result);
  if (S && ui.view === 'help') render();
}

/** Turns the frosted look on or off, and says so (or says why it can't show on this computer). */
async function setFrosted(on) {
  await setDisplay({ frosted: on });
  const d = ui.display;
  if (!on) toast('Plain look is on.');
  else if (!d.frostedAvailable) toast('The frosted look needs Windows 11. This computer keeps the plain look.', 'warn');
  else if (!d.frostedOn) toast('The frosted look stays off while High contrast is on. Turn off High contrast on the How to use page to see it.', 'warn');
  else toast('Frosted look is on. You now see a blur of what is behind the window.', 'ok');
}

const textSizeIndex = () => Math.max(0, ui.display.textSizes.findIndex((t) => t.id === ui.display.textSize));
function stepText(step) {
  const sizes = ui.display.textSizes;
  const next = sizes[Math.min(sizes.length - 1, Math.max(0, textSizeIndex() + step))];
  if (next) setDisplay({ textSize: next.id });
}

function renderTextSizeBox() {
  const sizes = ui.display.textSizes;
  if (!sizes.length) return;
  const i = textSizeIndex();
  $('textSizeBox').replaceChildren(
    h('button', { class: 'btn small', disabled: i === 0, title: 'Make the text smaller (Ctrl -)', 'aria-label': 'Make the text smaller', onclick: () => stepText(-1) }, 'A−'),
    h('button', { class: 'link text-size-label', title: 'More ways to make the app easier to see', onclick: () => go('help') }, `Text: ${sizes[i].label}`),
    h('button', { class: 'btn small', disabled: i === sizes.length - 1, title: 'Make the text bigger (Ctrl +)', 'aria-label': 'Make the text bigger', onclick: () => stepText(1) }, 'A+'));
}

$('themeToggle').addEventListener('click', () => setDisplay({ theme: ui.display.theme === 'dark' ? 'light' : 'dark' }));
$('appearanceToggle').addEventListener('click', () => setFrosted(!ui.display.frosted));
$('dataFolder').addEventListener('click', () => api.openDataFolder());

let dragDepth = 0;
document.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; $('dropOverlay').hidden = false; });
document.addEventListener('dragleave', (e) => { e.preventDefault(); if (--dragDepth <= 0) { dragDepth = 0; $('dropOverlay').hidden = true; } });
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('dropOverlay').hidden = true;
  const paths = [...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean);
  if (!paths.length) return;
  const r = await call('importPaths', paths);
  if (r.ok) for (const x of r.result) toast(x.message, 'ok', x.warnings || []);
  if (afterDropInModal) afterDropInModal();
});

// ---------- updates ----------
let appVersion = '';
function renderUpdate(u) {
  const box = $('updateBox');
  const line = (text) => h('div', {}, text);
  const kids = [];
  box.className = `update-box ${u.state === 'ready' ? 'ready' : ''}`;
  if (u.state === 'ready') {
    kids.push(h('div', { style: 'font-weight:600' }, `Version ${u.version} is ready`),
      h('button', { class: 'btn good small', onclick: () => api.installUpdate() }, 'Restart to update'));
  } else if (u.state === 'downloading') {
    kids.push(line(`Downloading ${u.version || 'update'}${u.percent != null ? ` · ${u.percent}%` : ''}…`));
  } else if (u.state === 'checking') {
    kids.push(line('Checking for updates…'));
  } else if (u.state === 'error') {
    kids.push(line(`Update check failed: ${u.message}`), h('button', { class: 'link', style: 'text-align:left', onclick: () => api.checkForUpdates() }, 'Try again'));
  } else if (u.state === 'current') {
    kids.push(line('Up to date'), h('button', { class: 'link', style: 'text-align:left', onclick: () => api.checkForUpdates() }, 'Check for updates'));
  } else if (u.state === 'unsupported') {
    box.title = u.message || '';
  }
  box.replaceChildren(...kids, h('div', { class: 'version' }, `Version ${appVersion} · `,
    h('button', { class: 'link', onclick: () => go('features') }, 'Features log')));
}

// ---------- dialogs ----------
// One dialog shows at a time; others wait their turn (e.g. What's new, then the new-day question).
const modalQueue = [];

function showModal(dialog) {
  if (!$('modal').hidden) return modalQueue.push(dialog);
  $('modal').replaceChildren(dialog);
  $('modal').hidden = false;
  const focus = dialog.querySelector('.btn.primary');
  if (focus) focus.focus();
}

function closeModal() {
  $('modal').hidden = true;
  $('modal').replaceChildren();
  if (modalQueue.length) showModal(modalQueue.shift());
}

function showWhatsNew(notes) {
  if (!notes || !notes.length) return;
  const setUpEmail = S && S.email && S.email.problem;
  showModal(h('div', { class: 'modal panel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'whatsNewTitle' },
    h('h2', { id: 'whatsNewTitle' }, `What's new in version ${notes[0].version}`),
    h('div', { class: 'modal-body' }, notes.map((n) => h('div', { class: 'release' },
      notes.length > 1 ? h('div', { class: 'eyebrow' }, `Version ${n.version}`) : null,
      h('ul', {}, n.items.map((i) => h('li', {}, i)))))),
    h('div', { class: 'toolbar', style: 'justify-content:flex-end' },
      h('button', { class: 'btn', onclick: () => { closeModal(); go('features'); } }, 'See older changes'),
      setUpEmail ? h('button', { class: 'btn', onclick: () => { closeModal(); openEmailSettings(); } }, 'Set up email') : null,
      h('button', { class: 'btn primary', onclick: closeModal }, 'Got it'))));
}

// ---------- new day & old Associate Data ----------
/** The first time the app is used on a new day, offers to clear the runs from earlier days. */
async function checkNewDay() {
  const r = await api.newDayCheck();
  const n = r.ok ? r.result.previousRuns : 0;
  if (!n) return;
  showModal(h('div', { class: 'modal panel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'newDayTitle' },
    h('h2', { id: 'newDayTitle' }, 'Clear earlier runs?'),
    h('div', { class: 'modal-body' },
      h('p', { style: 'margin:0' }, `It's a new day. You have ${plural(n, 'saved run')} from earlier days in History. Clear ${n === 1 ? 'it' : 'them'} to start the day fresh?`),
      h('p', { class: 'muted', style: 'margin:0' }, 'Their route sheets, decisions and sent marks are deleted from the output folder. Your Associate Data and settings are kept.')),
    h('div', { class: 'toolbar', style: 'justify-content:flex-end' },
      h('button', { class: 'btn', onclick: closeModal }, 'Keep them'),
      h('button', { class: 'btn primary', onclick: async () => {
        closeModal();
        const x = await call('clearPreviousRuns');
        if (x.ok) toast(`Cleared ${plural(x.result, 'earlier run')}. Your Associate Data is kept.`, 'ok');
      } }, `Clear ${plural(n, 'run')}`))));
}

/** Warns once per app session (and again after each re-import) when the Associate Data is a month old. */
function checkAssociatesAge() {
  if (!associatesStale()) {
    ui.staleWarned = false;
    return;
  }
  if (ui.staleWarned) return;
  ui.staleWarned = true;
  render();
  toast(`Your Associate Data was last imported ${plural(daysSince(S.associatesMeta.importedAt), 'day')} ago. Import the latest file so new drivers and email changes are included.`,
    'warn', [], { label: 'Import Associate Data', run: () => doImport('associates') });
}

let today = localDay();
setInterval(async () => {
  if (!S) return;
  if (localDay() !== today) {
    today = localDay();
    const r = await api.state();
    if (r.ok) { S = r.state; render(); }
    checkNewDay();
  }
  checkAssociatesAge();
}, 60 * 1000);

$('modal').addEventListener('click', (e) => { if (e.target === $('modal')) closeModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('modal').hidden) closeModal(); });
api.onUpdateStatus(renderUpdate);
api.onDisplayChanged((d) => { applyDisplay(d); if (S && ui.view === 'help') render(); });
api.onEmailProgress((p) => {
  ui.sending = p;
  if (S) renderTopActions();
  // A finished window that was closed is done with; a later single send must not wake it up.
  if (sendWin && sendWin.settled && !sendWin.dialog.isConnected) sendWin = null;
  if (sendWin) updateSendProgress(sendWin, p);
});

(async function boot() {
  const info = await api.appInfo();
  if (info.ok) { appVersion = info.result.version; renderUpdate(info.result.update); }
  const display = await api.display();
  applyDisplay(display.ok ? display.result : { theme: 'dark' });
  const r = await api.state();
  S = r.state;
  render();
  // Once the first screen has really been drawn, note how long opening the app took.
  requestAnimationFrame(() => setTimeout(async () => {
    await api.launchDone();
    const times = await api.launchTimes();
    if (times.ok) ui.launchTimes = times.result;
  }, 0));
  const notes = await api.releaseNotes();
  if (notes.ok) ui.releaseNotes = notes.result;
  const news = await api.whatsNewOnStart();
  if (news.ok) showWhatsNew(news.result);
  checkGoogleOffer();
  checkAssociatesAge();
  checkNewDay();
})();
