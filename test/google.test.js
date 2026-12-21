'use strict';
// Sign in with Google and sending through the Gmail API. Google is faked: the "browser" is a
// function that calls the app's one-time local address, and fetch is a stub. Nothing leaves the machine.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const googleAuth = require('../src/core/googleAuth');
const gmailApi = require('../src/core/gmailApi');
const mailer = require('../src/core/mailer');
const { loadGoogleConfig, privacyPolicyUrl } = require('../src/core/googleConfig');
const { Store } = require('../src/core/store');
const { Service } = require('../src/core/service');
const { ASSOCIATES_CSV, ROUTES_CSV, buildRouteSheetPdf } = require('./fixtures');

const CLIENT = { clientId: 'test-client.apps.googleusercontent.com', clientSecret: 'test-secret' };

const fakeSecrets = {
  available: () => true,
  encrypt: (s) => `enc:${Buffer.from(s).toString('base64')}`,
  decrypt: (b) => {
    if (!b.startsWith('enc:')) throw new Error('not ours');
    return Buffer.from(b.slice(4), 'base64').toString();
  },
};

const reply = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
const idToken = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
const form = (body) => Object.fromEntries(new URLSearchParams(body));

/**
 * A stand-in for Google. Records every request; `on` overrides what an address answers.
 * By default: sign-in gives refresh token "rt-1", refreshing gives "at-2", "at-3"…, and Gmail accepts every email.
 */
function fakeGoogle(on = {}) {
  const calls = [];
  let refreshes = 1;
  const fetchFn = async (url, options = {}) => {
    const call = { url: String(url), options, form: typeof options.body === 'string' ? form(options.body) : null };
    calls.push(call);
    if (call.url === googleAuth.TOKEN_URL) {
      if (on.token) return on.token(call);
      if (call.form.grant_type === 'authorization_code') {
        return reply(200, { access_token: 'at-1', expires_in: 3599, refresh_token: 'rt-1', scope: googleAuth.SCOPES.join(' '), id_token: idToken({ email: 'dispatch@gmail.com' }) });
      }
      return reply(200, { access_token: `at-${++refreshes}`, expires_in: 3599 });
    }
    if (call.url === googleAuth.REVOKE_URL) return on.revoke ? on.revoke(call) : reply(200, {});
    if (call.url === gmailApi.SEND_URL) return on.send ? on.send(call) : reply(200, { id: 'm1' });
    throw new Error(`unexpected request to ${call.url}`);
  };
  const to = (url) => calls.filter((c) => c.url === url);
  return { fetch: fetchFn, calls, tokenCalls: () => to(googleAuth.TOKEN_URL), revokeCalls: () => to(googleAuth.REVOKE_URL), sendCalls: () => to(gmailApi.SEND_URL) };
}

/** A pretend web browser: "visits" Google's page by going straight back to the app, as Google would after Allow. */
function fakeBrowser(answer = (auth) => ({ code: 'the-code', state: auth.searchParams.get('state') })) {
  const browser = { opened: [], pages: [] };
  browser.open = async (url) => {
    const auth = new URL(url);
    browser.opened.push(auth);
    const params = answer(auth);
    if (!params) return; // the person never finishes
    const back = new URL(auth.searchParams.get('redirect_uri'));
    for (const [k, v] of Object.entries(params)) back.searchParams.set(k, v);
    const res = await fetch(back); // loopback only
    browser.pages.push({ status: res.status, html: await res.text() });
  };
  return browser;
}

test('Google sign-in: PKCE uses S256 and the Google page asks only to send mail and for the address', () => {
  const pkce = googleAuth.createPkce(() => Buffer.alloc(32, 7));
  assert.match(pkce.verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(pkce.challenge, crypto.createHash('sha256').update(pkce.verifier).digest('base64url'));
  assert.notEqual(googleAuth.createPkce().verifier, googleAuth.createPkce().verifier, 'a new secret every time');

  const url = new URL(googleAuth.buildAuthUrl({ clientId: 'cid', redirectUri: 'http://127.0.0.1:5555', challenge: pkce.challenge, state: 'st' }));
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  const q = Object.fromEntries(url.searchParams);
  assert.deepEqual(q, {
    client_id: 'cid', redirect_uri: 'http://127.0.0.1:5555', response_type: 'code',
    scope: 'https://www.googleapis.com/auth/gmail.send openid https://www.googleapis.com/auth/userinfo.email',
    code_challenge: pkce.challenge, code_challenge_method: 'S256', state: 'st', access_type: 'offline', prompt: 'consent',
  });
  assert.deepEqual(googleAuth.SCOPES, ['https://www.googleapis.com/auth/gmail.send', 'openid', 'https://www.googleapis.com/auth/userinfo.email']);
});

test('Google sign-in: opens the browser, takes the code on a local port, checks state, and swaps it for tokens', async () => {
  const google = fakeGoogle();
  const browser = fakeBrowser();
  const r = await googleAuth.signIn({ ...CLIENT, openBrowser: browser.open, fetch: google.fetch, now: () => 1000 });
  assert.deepEqual(r, { email: 'dispatch@gmail.com', refreshToken: 'rt-1', accessToken: 'at-1', expiresAt: 1000 + 3599000 });

  const auth = browser.opened[0];
  const redirect = auth.searchParams.get('redirect_uri');
  assert.match(redirect, /^http:\/\/127\.0\.0\.1:\d+$/, 'a random free port on this computer only');
  assert.equal(browser.pages[0].status, 200);
  assert.match(browser.pages[0].html, /You can close this tab/);

  const sent = google.tokenCalls()[0];
  assert.equal(sent.options.method, 'POST');
  assert.equal(sent.form.grant_type, 'authorization_code');
  assert.equal(sent.form.code, 'the-code');
  assert.equal(sent.form.client_id, CLIENT.clientId);
  assert.equal(sent.form.client_secret, CLIENT.clientSecret);
  assert.equal(sent.form.redirect_uri, redirect);
  assert.equal(crypto.createHash('sha256').update(sent.form.code_verifier).digest('base64url'), auth.searchParams.get('code_challenge'), 'the verifier matches the challenge Google saw');

  // The local address stops answering once sign-in is over.
  await assert.rejects(fetch(redirect));

  // A client with no secret simply leaves it out.
  const noSecret = fakeGoogle();
  await googleAuth.signIn({ clientId: 'cid', openBrowser: fakeBrowser().open, fetch: noSecret.fetch });
  assert.ok(!('client_secret' in noSecret.tokenCalls()[0].form));
});

test('Google sign-in: a wrong state is refused, and saying no, cancelling or waiting too long each stop cleanly', async () => {
  // Wrong state: refused, nothing is exchanged, and the wait goes on until the time limit.
  const google = fakeGoogle();
  const forged = fakeBrowser(() => ({ code: 'stolen', state: 'not-the-state' }));
  await assert.rejects(googleAuth.signIn({ ...CLIENT, openBrowser: forged.open, fetch: google.fetch, timeoutMs: 150 }), (e) => e.code === 'TIMEOUT' && /took too long/.test(e.message));
  assert.equal(forged.pages[0].status, 400);
  assert.equal(google.calls.length, 0);

  // The person clicks Cancel on Google's page.
  const denied = fakeBrowser((auth) => ({ error: 'access_denied', state: auth.searchParams.get('state') }));
  await assert.rejects(googleAuth.signIn({ ...CLIENT, openBrowser: denied.open, fetch: google.fetch }), (e) => e.code === 'DENIED');
  assert.match(denied.pages[0].html, /did not finish/);
  assert.ok(!denied.pages[0].html.includes('access_denied'), 'nothing from the web address is echoed onto the page');

  // The person clicks Cancel in the app.
  const abort = new AbortController();
  const waiting = googleAuth.signIn({ ...CLIENT, openBrowser: fakeBrowser(() => null).open, fetch: google.fetch, signal: abort.signal });
  setTimeout(() => abort.abort(), 20);
  await assert.rejects(waiting, (e) => e.code === 'CANCELLED');

  await assert.rejects(googleAuth.signIn({ clientId: '', openBrowser: () => {}, fetch: google.fetch }), (e) => e.code === 'NOT_CONFIGURED');
  assert.equal(google.calls.length, 0);
});

test('Google sign-in: without permission to send, or without a way to stay signed in, nothing is kept', async () => {
  const unticked = fakeGoogle({ token: () => reply(200, { access_token: 'at', expires_in: 3599, refresh_token: 'rt', scope: 'openid https://www.googleapis.com/auth/userinfo.email', id_token: idToken({ email: 'a@gmail.com' }) }) });
  await assert.rejects(googleAuth.signIn({ ...CLIENT, openBrowser: fakeBrowser().open, fetch: unticked.fetch }), (e) => e.code === 'NO_SEND_PERMISSION' && /tick the box/.test(e.message));
  assert.equal(unticked.revokeCalls()[0].form.token, 'rt', 'the useless sign-in is handed back to Google');

  const noRefresh = fakeGoogle({ token: () => reply(200, { access_token: 'at', expires_in: 3599, scope: googleAuth.SCOPES.join(' '), id_token: idToken({ email: 'a@gmail.com' }) }) });
  await assert.rejects(googleAuth.signIn({ ...CLIENT, openBrowser: fakeBrowser().open, fetch: noRefresh.fetch }), /stay signed in/);

  const badClient = fakeGoogle({ token: () => reply(400, { error: 'invalid_request', error_description: 'client_secret is missing.' }) });
  await assert.rejects(googleAuth.signIn({ ...CLIENT, openBrowser: fakeBrowser().open, fetch: badClient.fetch }), (e) => e.code === 'NOT_CONFIGURED');
});

test('Google tokens: refresh asks for a new access token; invalid_grant means sign in again; errors never show tokens', async () => {
  const google = fakeGoogle();
  const r = await googleAuth.refreshAccessToken({ ...CLIENT, refreshToken: 'rt-1', fetch: google.fetch, now: () => 0 });
  assert.deepEqual(r, { accessToken: 'at-2', expiresAt: 3599000 });
  assert.deepEqual(google.tokenCalls()[0].form, { client_id: CLIENT.clientId, client_secret: CLIENT.clientSecret, refresh_token: 'rt-1', grant_type: 'refresh_token' });

  const revoked = fakeGoogle({ token: () => reply(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }) });
  await assert.rejects(googleAuth.refreshAccessToken({ ...CLIENT, refreshToken: 'rt-secret-value', fetch: revoked.fetch }), (e) => {
    assert.equal(e.code, 'SIGN_IN_AGAIN');
    assert.match(e.message, /Sign in with Google/);
    assert.ok(!e.message.includes('rt-secret-value'));
    return true;
  });

  const offline = async () => { throw new TypeError('fetch failed'); };
  await assert.rejects(googleAuth.refreshAccessToken({ ...CLIENT, refreshToken: 'rt', fetch: offline }), (e) => e.code === 'OFFLINE' && /internet/.test(e.message));
  await assert.rejects(googleAuth.refreshAccessToken({ ...CLIENT, refreshToken: 'rt', fetch: async () => reply(503, {}) }), /having trouble/);

  assert.equal(await googleAuth.revokeToken({ token: 'rt-1', fetch: google.fetch }), true);
  assert.equal(google.revokeCalls()[0].form.token, 'rt-1');
  assert.equal(await googleAuth.revokeToken({ token: 'rt-1', fetch: offline }), false, 'sign-out never fails because Google is unreachable');
});

test('Gmail API: the whole email, Bcc and PDF included, is uploaded as raw bytes with the access token', async () => {
  const config = mailer.normalizeSettings({ fromAddress: 'dispatch@gmail.com', fromName: 'Dispatch – XYZ1', bcc: 'boss@example.com' });
  const message = mailer.buildMessage(config, {
    to: [{ name: 'Alice Driver', address: 'alice@example.com' }], subject: 'CX101 route sheet', text: 'plain', html: '<b>rich</b>',
    attachments: [{ filename: 'CX101.pdf', content: Buffer.from('%PDF-1.7 pretend'), contentType: 'application/pdf' }],
  });
  const raw = await gmailApi.buildRaw(message);
  assert.ok(Buffer.isBuffer(raw));
  const text = raw.toString();
  assert.match(text, /^From: =\?UTF-8\?.*<dispatch@gmail\.com>\r\n/m);
  assert.match(text, /^To: Alice Driver <alice@example\.com>\r\n/m);
  assert.match(text, /^Bcc: boss@example\.com\r\n/m, 'Gmail reads the Bcc line to send the copy');
  assert.match(text, /^Subject: CX101 route sheet\r\n/m);
  assert.match(text, /Content-Type: application\/pdf; name=CX101\.pdf/);
  assert.ok(text.includes(Buffer.from('%PDF-1.7 pretend').toString('base64')));

  const req = gmailApi.buildSendRequest(raw, 'at-1');
  assert.equal(req.url, 'https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media');
  assert.equal(req.options.method, 'POST');
  assert.equal(req.options.headers.Authorization, 'Bearer at-1');
  assert.equal(req.options.headers['Content-Type'], 'message/rfc822');
  assert.equal(req.options.body, raw);
});

test('Gmail API: a stale access token is refreshed once; limits, lost permission and no internet get plain words', async () => {
  const message = { from: 'a@gmail.com', to: 'b@example.com', subject: 's', text: 't' };
  const tokens = [];
  const getAccessToken = async (o = {}) => { tokens.push(!!o.force); return o.force ? 'fresh' : 'stale'; };

  const google = fakeGoogle({ send: (c) => (c.options.headers.Authorization === 'Bearer stale' ? reply(401, { error: { code: 401, message: 'Invalid Credentials' } }) : reply(200, { id: 'm' })) });
  const session = await gmailApi.openSession({ getAccessToken, fetch: google.fetch });
  assert.deepEqual(await session.send(message), { ok: true });
  assert.deepEqual(tokens, [false, false, true], 'checked once on opening, then retried once with a new token');
  assert.equal(google.sendCalls().length, 2);
  session.close();

  const failing = async (res) => (await gmailApi.openSession({ getAccessToken, fetch: fakeGoogle({ send: () => res }).fetch })).send(message);
  const limit = await failing(reply(429, { error: { code: 429, message: 'User-rate limit exceeded.', errors: [{ reason: 'rateLimitExceeded' }] } }));
  assert.equal(limit.ok, false);
  assert.match(limit.error, /sending limit/);
  assert.match((await failing(reply(403, { error: { code: 403, message: 'Daily Limit Exceeded', errors: [{ reason: 'dailyLimitExceeded' }] } }))).error, /sending limit/);
  assert.match((await failing(reply(403, { error: { code: 403, message: 'Request had insufficient authentication scopes.', errors: [{ reason: 'insufficientPermissions' }] } }))).error, /sign in with Google again/);
  assert.match((await failing(reply(401, { error: { code: 401, message: 'Invalid Credentials' } }))).error, /Sign in with Google/);
  assert.match((await failing(reply(400, { error: { code: 400, message: 'Invalid To header' } }))).error, /Invalid To header/);
  assert.match((await failing(reply(500, {}))).error, /having trouble/);

  const offline = await gmailApi.openSession({ getAccessToken, fetch: async () => { throw new TypeError('fetch failed'); } });
  assert.match((await offline.send(message)).error, /internet connection/);

  // A sign-in Google no longer accepts stops the batch before it starts.
  await assert.rejects(gmailApi.openSession({ getAccessToken: async () => { throw new Error(googleAuth.SIGN_IN_AGAIN); }, fetch: google.fetch }), /sign-in has expired/);
});

test('Google config: comes from the environment or the local file, and placeholders count as not set up', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const file = path.join(dir, 'google-oauth.config.json');
    assert.deepEqual(loadGoogleConfig({ env: {}, file }), { clientId: '', clientSecret: '' }, 'no file, no button');
    fs.writeFileSync(file, JSON.stringify({ clientId: ' file-id ', clientSecret: 'file-secret' }));
    assert.deepEqual(loadGoogleConfig({ env: {}, file }), { clientId: 'file-id', clientSecret: 'file-secret' });
    assert.deepEqual(loadGoogleConfig({ env: { GOOGLE_OAUTH_CLIENT_ID: 'env-id', GOOGLE_OAUTH_CLIENT_SECRET: 'env-secret' }, file }), { clientId: 'env-id', clientSecret: 'env-secret' });
    const example = path.join(__dirname, '..', 'google-oauth.config.example.json');
    assert.deepEqual(loadGoogleConfig({ env: {}, file: example }), { clientId: '', clientSecret: '' }, 'the example file holds placeholders only');
    assert.equal(privacyPolicyUrl(), 'https://routesheets.deliverytrainer.com/privacy', 'the privacy link points at the live privacy policy');
    assert.match(fs.readFileSync(path.join(__dirname, '..', '.gitignore'), 'utf8'), /^google-oauth\.config\.json$/m);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- the service: which way of sending is used, and what is kept on the PC ----------

async function serviceWithRun(dir, options) {
  const files = { a: path.join(dir, 'AssociateData.csv'), r: path.join(dir, 'Routes.csv'), p: path.join(dir, 'sheets.pdf') };
  fs.writeFileSync(files.a, ASSOCIATES_CSV);
  fs.writeFileSync(files.r, ROUTES_CSV);
  fs.writeFileSync(files.p, await buildRouteSheetPdf());
  const store = new Store(path.join(dir, 'data'));
  const sv = new Service(store, { secrets: fakeSecrets, ...options });
  for (const f of [files.a, files.r, files.p]) await sv.importFile(f);
  return { sv, store };
}

/** A fake SMTP transport, to see when the App Password way is (and is not) used. */
function fakeSmtp() {
  const sent = [];
  return { sent, create: () => ({ verify: async () => true, sendMail: async (m) => { sent.push(m); }, close() {} }) };
}

test('Email method: without a client ID only the App Password is offered, and saved App Passwords keep working', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const smtp = fakeSmtp();
    const { sv } = await serviceWithRun(dir, { createTransport: smtp.create, google: { clientId: '' } });
    assert.equal(sv.emailSettings().google.available, false);
    assert.match(sv.emailProblem(), /From/);
    await assert.rejects(sv.googleSignIn(), /not available/);
    sv.saveEmailSettings({ fromAddress: 'old@gmail.com', password: 'abcd efgh ijkl mnop' });
    assert.equal(sv.emailMethod(), 'smtp');
    assert.equal(sv.state().email.fromAddress, 'old@gmail.com');
    assert.equal(await sv.sendTestEmail(), 'old@gmail.com');
    assert.equal(smtp.sent.length, 1);

    // A sign-in left over from a build that had Google is ignored by a build that does not.
    sv.store.setSettings({ googleAccount: { email: 'g@gmail.com' }, googleRefreshToken: fakeSecrets.encrypt('rt') });
    assert.equal(sv.emailMethod(), 'smtp');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Email method: signing in with Google stores the sign-in encrypted and sends through Gmail from that address', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const google = fakeGoogle();
    const smtp = fakeSmtp();
    const { sv, store } = await serviceWithRun(dir, { createTransport: smtp.create, google: CLIENT, openBrowser: fakeBrowser().open, fetch: google.fetch });
    assert.equal(sv.emailSettings().google.available, true);
    assert.match(sv.emailProblem(), /not signed in with Google/);
    await assert.rejects(sv.emailRoutes(['CX101']), /isn't set up/);

    // An existing App Password user: still SMTP until they choose to sign in.
    sv.saveEmailSettings({ fromAddress: 'old@gmail.com', fromName: 'Dispatch', password: 'pw', bcc: 'boss@example.com' });
    assert.equal(sv.emailMethod(), 'smtp');
    assert.equal(sv.emailProblem(), null);

    const settings = await sv.googleSignIn();
    assert.deepEqual(settings.google, { available: true, signedIn: true, email: 'dispatch@gmail.com', expired: false, privacyUrl: 'https://routesheets.deliverytrainer.com/privacy', accessRequest: null });
    assert.equal(settings.method, 'google', 'Google wins once signed in');
    assert.equal(settings.sender, 'dispatch@gmail.com');
    assert.equal(settings.problem, null);
    assert.equal(sv.state().email.fromAddress, 'dispatch@gmail.com');
    const raw = fs.readFileSync(path.join(dir, 'data', 'settings.json'), 'utf8');
    assert.ok(!raw.includes('rt-1') && !raw.includes('at-1'), 'no plain-text tokens in settings.json');
    assert.equal(fakeSecrets.decrypt(store.getSettings().googleRefreshToken), 'rt-1');
    assert.ok(!JSON.stringify(settings).includes('rt-1'), 'tokens are never sent to the screen');

    const codes = ['CX101'];
    const out = await sv.emailRoutes(codes);
    assert.deepEqual(out.sent, ['CX101']);
    assert.equal(smtp.sent.length, 0, 'the App Password is not used while signed in with Google');
    const send = google.sendCalls()[0];
    assert.equal(send.options.headers.Authorization, 'Bearer at-1', 'the token from signing in is reused, not refreshed');
    const email = send.options.body.toString();
    assert.match(email, /^From: Dispatch <dispatch@gmail\.com>\r\n/m, 'sent from the signed-in account, with the saved sender name');
    assert.match(email, /^To: Alice Marie Driver <alice@example\.com>\r\n/m);
    assert.match(email, /^Bcc: boss@example\.com\r\n/m);
    assert.match(email, /Content-Type: application\/pdf/);
    assert.equal(store.loadRun(sv.run.id).sent.CX101.how, 'emailed');

    assert.equal(await sv.sendTestEmail(), 'dispatch@gmail.com', 'the test email works with Google too');
    assert.match(google.sendCalls()[1].options.body.toString(), /Subject: Test email from Route Sheet Distributor/);

    // A new app start has no access token in memory: it asks Google for one with the saved sign-in.
    const again = new Service(store, { secrets: fakeSecrets, google: CLIENT, fetch: google.fetch });
    assert.equal(again.emailMethod(), 'google');
    assert.equal(await again.googleAccessToken(), 'at-2');
    assert.equal(await again.googleAccessToken(), 'at-2', 'kept in memory until it is nearly out of date');
    assert.equal(google.tokenCalls().filter((c) => c.form.grant_type === 'refresh_token').length, 1);
    assert.equal(google.tokenCalls().at(-1).form.refresh_token, 'rt-1');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Email method: when Google ends the sign-in the app says to sign in again and does not quietly switch; sign-out goes back to the App Password', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    let revoked = false;
    const google = fakeGoogle({
      token: (c) => (c.form.grant_type === 'refresh_token' && revoked
        ? reply(400, { error: 'invalid_grant' })
        : reply(200, { access_token: 'at-1', expires_in: 3599, refresh_token: 'rt-1', scope: googleAuth.SCOPES.join(' '), id_token: idToken({ email: 'dispatch@gmail.com' }) })),
    });
    const smtp = fakeSmtp();
    const { sv, store } = await serviceWithRun(dir, { createTransport: smtp.create, google: CLIENT, openBrowser: fakeBrowser().open, fetch: google.fetch });
    sv.saveEmailSettings({ fromAddress: 'old@gmail.com', password: 'pw' });
    await sv.googleSignIn();

    // Google revokes the sign-in (or it runs out after 7 days for an app still in testing).
    revoked = true;
    sv.googleAccess = null;
    await assert.rejects(sv.emailRoutes(['CX101']), /sign-in has expired or was removed/);
    assert.deepEqual(sv.run.sent, {});
    assert.equal(sv.sending, false);
    assert.equal(store.getSettings().googleRefreshToken, '', 'the dead sign-in is removed from the PC');
    const s = sv.emailSettings();
    assert.equal(s.method, 'google');
    assert.deepEqual([s.google.signedIn, s.google.expired, s.google.email], [true, true, 'dispatch@gmail.com']);
    assert.match(s.problem, /Sign in with Google/);
    await assert.rejects(sv.sendTestEmail(), /sign-in has expired/);
    assert.equal(smtp.sent.length, 0, 'never falls back to the other address without being asked');

    // Signing in again fixes it.
    revoked = false;
    assert.equal((await sv.googleSignIn()).problem, null);
    assert.deepEqual((await sv.emailRoutes(['CX101'])).sent, ['CX101']);

    // Sign out: Google is told, the PC forgets, and the App Password takes over.
    const out = await sv.googleSignOut();
    assert.equal(google.revokeCalls().at(-1).form.token, 'rt-1');
    assert.deepEqual([out.google.signedIn, out.method, out.sender, out.problem], [false, 'smtp', 'old@gmail.com', null]);
    assert.equal(store.getSettings().googleAccount, null);
    assert.equal(store.getSettings().googleRefreshToken, '');
    assert.equal(sv.googleAccess, null);
    assert.equal(await sv.sendTestEmail(), 'old@gmail.com');
    assert.equal(smtp.sent.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Email method: sign-in can be cancelled, needs secure storage, and sign-out works with no internet', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const google = fakeGoogle();
    const store = new Store(path.join(dir, 'data'));
    const waiting = new Service(store, { secrets: fakeSecrets, google: CLIENT, openBrowser: fakeBrowser(() => null).open, fetch: google.fetch });
    const pending = waiting.googleSignIn();
    await assert.rejects(waiting.googleSignIn(), /already open/);
    setTimeout(() => waiting.cancelGoogleSignIn(), 20);
    assert.equal(await pending, null, 'cancelling is not an error');
    assert.equal(waiting.emailSettings().google.signedIn, false);

    const insecure = new Service(store, { secrets: { ...fakeSecrets, available: () => false }, google: CLIENT, openBrowser: fakeBrowser().open, fetch: google.fetch });
    await assert.rejects(insecure.googleSignIn(), /securely/);
    assert.equal(google.calls.length, 0);

    const sv = new Service(store, { secrets: fakeSecrets, google: CLIENT, openBrowser: fakeBrowser().open, fetch: google.fetch });
    await sv.googleSignIn();
    sv.fetch = async () => { throw new TypeError('fetch failed'); };
    const out = await sv.googleSignOut();
    assert.equal(out.google.signedIn, false);
    assert.equal(store.getSettings().googleRefreshToken, '');

    // A sign-in copied from another PC can't be decrypted, so it counts as needing a new sign-in.
    store.setSettings({ googleAccount: { email: 'x@gmail.com' }, googleRefreshToken: 'from-another-pc' });
    assert.equal(sv.emailSettings().google.expired, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- email must be set up before first use ----------

const okTransport = () => ({ verify: async () => true, sendMail: async () => ({}), close() {} });
const badTransport = () => ({ verify: async () => { throw Object.assign(new Error('Invalid login'), { code: 'EAUTH' }); }, sendMail: async () => ({}), close() {} });

test('Email first: a new install is held at the set-up screen until Google sign-in works', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const store = new Store(path.join(dir, 'data'));
    const sv = new Service(store, { secrets: fakeSecrets, google: CLIENT, openBrowser: fakeBrowser().open, fetch: fakeGoogle().fetch });
    assert.equal(sv.state().email.setupRequired, true);
    assert.throws(() => sv.skipEmailSetup(), /Set up your email first/, 'no way around it on a normal computer');
    assert.equal(sv.googleOffer(), null);
    await sv.googleSignIn();
    assert.equal(sv.state().email.setupRequired, false);
    assert.equal(sv.googleOffer(), null, 'they just chose, so no offer to switch');
    // Signing out later does not lock the app again.
    await sv.googleSignOut();
    assert.equal(new Service(store, { secrets: fakeSecrets, google: CLIENT }).state().email.setupRequired, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Email first: the App Password way checks the password with the mail server and keeps only one that works', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const store = new Store(path.join(dir, 'data'));
    const bad = new Service(store, { secrets: fakeSecrets, google: CLIENT, createTransport: badTransport });
    await assert.rejects(bad.checkEmailSetup({ fromAddress: 'nope', password: 'abcd efgh ijkl mnop' }), /Gmail address/);
    await assert.rejects(bad.checkEmailSetup({ fromAddress: 'dispatch@gmail.com', password: '' }), /App Password/);
    await assert.rejects(bad.checkEmailSetup({ fromAddress: 'dispatch@gmail.com', password: 'abcd efgh ijkl mnop' }));
    assert.equal(bad.state().email.setupRequired, true);
    assert.equal(bad.emailPassword(), '', 'a refused password is not kept');
    // Still held after closing and reopening the app.
    assert.equal(new Service(store, { secrets: fakeSecrets, google: CLIENT }).state().email.setupRequired, true);

    const good = new Service(store, { secrets: fakeSecrets, google: CLIENT, createTransport: okTransport });
    const settings = await good.checkEmailSetup({ fromAddress: 'dispatch@gmail.com', password: 'abcd efgh ijkl mnop' });
    assert.equal(settings.problem, null);
    assert.equal(settings.sender, 'dispatch@gmail.com');
    assert.equal(good.emailPassword(), 'abcdefghijklmnop');
    assert.equal(good.state().email.setupRequired, false);
    assert.equal(good.googleOffer(), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Email first: people already set up skip the screen, and App Password users get the offer to switch once', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const store = new Store(path.join(dir, 'data'));
    store.setSettings({ email: { fromAddress: 'dispatch@gmail.com' }, emailPassword: fakeSecrets.encrypt('abcdefghijklmnop') });
    const sv = new Service(store, { secrets: fakeSecrets, google: CLIENT });
    assert.equal(sv.state().email.setupRequired, false);
    assert.deepEqual(sv.googleOffer(), { sender: 'dispatch@gmail.com' });
    assert.equal(sv.googleOffer(), null, 'only once');
    assert.equal(new Service(store, { secrets: fakeSecrets, google: CLIENT }).googleOffer(), null, 'not on the next start either');

    // No offer where Sign in with Google is not part of this copy of the app.
    const plain = new Store(path.join(dir, 'plain'));
    plain.setSettings({ email: { fromAddress: 'dispatch@gmail.com' }, emailPassword: fakeSecrets.encrypt('abcdefghijklmnop') });
    const noGoogle = new Service(plain, { secrets: fakeSecrets });
    assert.equal(noGoogle.state().email.setupRequired, false);
    assert.equal(noGoogle.googleOffer(), null);

    // A Google sign-in that ran out asks to sign in again; it does not bring the set-up screen back.
    const old = new Store(path.join(dir, 'old'));
    old.setSettings({ googleAccount: { email: 'dispatch@gmail.com', expired: true }, googleRefreshToken: '' });
    const expired = new Service(old, { secrets: fakeSecrets, google: CLIENT });
    assert.equal(expired.state().email.setupRequired, false);
    assert.equal(expired.emailProblem(), googleAuth.SIGN_IN_AGAIN);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Email first: a computer that cannot store a password lets the person in without email', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const sv = new Service(new Store(path.join(dir, 'data')), { secrets: { ...fakeSecrets, available: () => false }, google: CLIENT });
    assert.equal(sv.state().email.setupRequired, true);
    assert.equal(sv.skipEmailSetup(), true);
    assert.equal(sv.state().email.setupRequired, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Ask to be added: the app posts the Gmail address to the website and remembers the request', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsd-'));
  try {
    const calls = [];
    let answer = reply(200, { ok: true });
    const sv = new Service(new Store(path.join(dir, 'data')), { secrets: fakeSecrets, google: CLIENT, fetch: async (url, options) => { calls.push({ url, options }); if (answer instanceof Error) throw answer; return answer; } });
    await assert.rejects(sv.requestGoogleAccess('not an address'), /Gmail address/);
    assert.equal(calls.length, 0);

    const r = await sv.requestGoogleAccess(' dispatch@gmail.com ', '1.5.9');
    assert.equal(r.email, 'dispatch@gmail.com');
    assert.equal(calls[0].url, 'https://routesheets.deliverytrainer.com/api/request-access');
    assert.equal(calls[0].options.method, 'POST');
    assert.deepEqual(JSON.parse(calls[0].options.body), { email: 'dispatch@gmail.com', appVersion: '1.5.9' });
    assert.equal(sv.emailSettings().google.accessRequest.email, 'dispatch@gmail.com');

    answer = reply(503, { ok: false });
    await assert.rejects(sv.requestGoogleAccess('other@gmail.com'), /support@deliverytrainer\.com/);
    answer = new TypeError('fetch failed');
    await assert.rejects(sv.requestGoogleAccess('other@gmail.com'), /internet connection/);
    assert.equal(sv.emailSettings().google.accessRequest.email, 'dispatch@gmail.com', 'a failed request is not remembered');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Ask to be added: the website emails the request to support and refuses anything else', async () => {
  const { handle } = require('../website/api/request-access');
  const sent = [];
  const fetchFn = async (url, options) => { sent.push({ url, options }); return reply(200, { id: 'e1' }); };
  const env = { RESEND_API_KEY: 'key-1' };
  const now = () => new Date('2026-12-20T18:00:00Z');

  assert.equal((await handle({ method: 'GET', env, fetch: fetchFn })).status, 405);
  assert.equal((await handle({ method: 'POST', body: { email: 'nope' }, env, fetch: fetchFn })).status, 400);
  assert.equal((await handle({ method: 'POST', body: { email: 'a@b.com\nBcc: x@y.com' }, env, fetch: fetchFn })).status, 400);
  assert.equal((await handle({ method: 'POST', body: 'not json', env, fetch: fetchFn })).status, 400);
  assert.equal((await handle({ method: 'POST', body: { email: 'dispatch@gmail.com' }, env: {}, fetch: fetchFn })).status, 503);
  assert.equal(sent.length, 0);

  const ok = await handle({ method: 'POST', body: JSON.stringify({ email: 'dispatch@gmail.com', appVersion: '1.5.9<b>' }), env, fetch: fetchFn, now });
  assert.deepEqual(ok, { status: 200, body: { ok: true } });
  assert.equal(sent[0].url, 'https://api.resend.com/emails');
  assert.equal(sent[0].options.headers.Authorization, 'Bearer key-1');
  const mail = JSON.parse(sent[0].options.body);
  assert.deepEqual(mail.to, ['support@deliverytrainer.com']);
  assert.equal(mail.reply_to, 'dispatch@gmail.com');
  assert.match(mail.subject, /dispatch@gmail\.com/);
  assert.match(mail.text, /Gmail address: dispatch@gmail\.com/);
  assert.match(mail.text, /App version: 1\.5\.9b\n/);

  const down = await handle({ method: 'POST', body: { email: 'dispatch@gmail.com' }, env, fetch: async () => reply(500, {}) });
  assert.equal(down.status, 502);
});
