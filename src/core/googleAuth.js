'use strict';
// "Sign in with Google" for a desktop app: opens the system web browser, waits for Google to
// send the person back to a one-time address on this computer (http://127.0.0.1:<port>), and
// swaps the code it gets for tokens. Uses PKCE and a `state` check. Independent of Electron so
// it can be tested with plain Node: the browser opener and fetch are passed in.
//
// The app asks only for permission to SEND mail, plus the signed-in address. It cannot read mail.
// Tokens are never logged; error messages built here never contain them.

const crypto = require('crypto');
const http = require('http');

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';

const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
// openid + userinfo.email are only there to learn which address signed in.
const SCOPES = [GMAIL_SEND_SCOPE, 'openid', 'https://www.googleapis.com/auth/userinfo.email'];

const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 30 * 1000;

const SIGN_IN_AGAIN = 'Your Google sign-in has expired or was removed. Open Email settings and click "Sign in with Google" again.';
const OFFLINE = 'Could not reach Google. Check the internet connection and try again.';

/** An Error with a `code` the caller can branch on; `message` is plain words and always safe to show (`plain`). */
function authError(code, message) {
  return Object.assign(new Error(message), { code, plain: true });
}

const base64url = (buf) => Buffer.from(buf).toString('base64url');

/** A PKCE pair: a random secret kept in the app, and its SHA-256 hash sent to Google first. */
function createPkce(randomBytes = crypto.randomBytes) {
  const verifier = base64url(randomBytes(32));
  const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge, method: 'S256' };
}

const createState = (randomBytes = crypto.randomBytes) => base64url(randomBytes(16));

/** The Google page to open in the browser. */
function buildAuthUrl({ clientId, redirectUri, challenge, state, loginHint }) {
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES.join(' '),
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    // Ask for a refresh token, so the person signs in once rather than every hour.
    access_type: 'offline',
    prompt: 'consent',
  });
  if (loginHint) q.set('login_hint', loginHint);
  return `${AUTH_URL}?${q}`;
}

/** The page the browser shows after Google sends the person back. Fixed text only; nothing from the request is echoed. */
function resultPage(ok) {
  const title = ok ? 'You are signed in' : 'Sign-in did not finish';
  const body = ok
    ? 'Route Sheet Distributor can now send route sheets from your Gmail. You can close this tab and go back to the app.'
    : 'Nothing was changed. You can close this tab, go back to Route Sheet Distributor, and try again.';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>body{font-family:Segoe UI,Roboto,Arial,sans-serif;background:#f3f5f8;color:#17202b;display:flex;min-height:100vh;margin:0;align-items:center;justify-content:center}
main{background:#fff;border:1px solid #dde2e9;border-radius:12px;padding:32px 36px;max-width:440px;text-align:center}
h1{font-size:22px;margin:0 0 10px}p{margin:0;line-height:1.5;color:#5d6877}</style></head>
<body><main><h1>${title}</h1><p>${body}</p></main></body></html>`;
}

/**
 * Listens on a free port on this computer only and resolves with what Google sent back.
 * Requests with the wrong `state` are refused and do not end the wait.
 * @returns {Promise<{redirectUri:string, result:Promise<{code?:string, denied?:boolean}>, close():void}>}
 */
function startLoopback(expectedState) {
  return new Promise((resolve, reject) => {
    let settle;
    const result = new Promise((res) => { settle = res; });
    const server = http.createServer((req, res) => {
      // `then` runs once the page has been handed to the browser, so closing the listener can't cut it off.
      const send = (status, html, then) => {
        res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' });
        res.end(html, then);
      };
      let url;
      try { url = new URL(req.url, 'http://127.0.0.1'); } catch { return send(400, resultPage(false)); }
      if (req.method !== 'GET' || url.pathname !== '/') return send(404, resultPage(false));
      const got = Buffer.from(url.searchParams.get('state') || '');
      const want = Buffer.from(expectedState);
      const same = got.length === want.length && crypto.timingSafeEqual(got, want);
      if (!same) return send(400, resultPage(false));
      const code = url.searchParams.get('code');
      if (code) return send(200, resultPage(true), () => settle({ code }));
      return send(200, resultPage(false), () => settle({ denied: true }));
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({
        redirectUri: `http://127.0.0.1:${server.address().port}`,
        result,
        close() {
          server.close();
          if (server.closeAllConnections) server.closeAllConnections();
        },
      });
    });
  });
}

/** POSTs a form to Google and returns { status, body }. Network trouble becomes a plain-words error. */
async function postForm(fetchFn, url, fields) {
  let res;
  try {
    res = await fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams(fields).toString(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw authError('OFFLINE', OFFLINE);
  }
  let body = {};
  try { body = await res.json(); } catch { /* an empty or non-JSON reply */ }
  return { status: res.status, body: body || {} };
}

/** Explains a failed token request without ever including a token, code or secret. */
function tokenError({ status, body }) {
  const err = String(body.error || '');
  if (err === 'invalid_grant') return authError('SIGN_IN_AGAIN', SIGN_IN_AGAIN);
  if (err === 'invalid_client' || err === 'unauthorized_client' || (err === 'invalid_request' && /client_secret/i.test(String(body.error_description || '')))) {
    return authError('NOT_CONFIGURED', 'Sign in with Google is not set up correctly in this copy of the app. Use an App Password for now and tell whoever looks after the app.');
  }
  if (status >= 500) return authError('GOOGLE_DOWN', 'Google is having trouble right now. Wait a minute and try again.');
  return authError('TOKEN_FAILED', `Google would not finish the sign-in (${err || `error ${status}`}). Try again.`);
}

const clientFields = ({ clientId, clientSecret }) => (clientSecret ? { client_id: clientId, client_secret: clientSecret } : { client_id: clientId });

/** The email address inside Google's ID token. It came straight from Google over HTTPS, so it is only read, not verified. */
function emailFromIdToken(idToken) {
  try {
    const claims = JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString('utf8'));
    return typeof claims.email === 'string' ? claims.email : '';
  } catch {
    return '';
  }
}

async function exchangeCode({ clientId, clientSecret, code, verifier, redirectUri, fetch: fetchFn = fetch, now = Date.now }) {
  const r = await postForm(fetchFn, TOKEN_URL, {
    ...clientFields({ clientId, clientSecret }),
    code,
    code_verifier: verifier,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
  });
  if (r.status !== 200 || !r.body.access_token) throw tokenError(r);
  return {
    accessToken: r.body.access_token,
    expiresAt: now() + (Number(r.body.expires_in) || 3600) * 1000,
    refreshToken: r.body.refresh_token || '',
    scopes: String(r.body.scope || '').split(/\s+/).filter(Boolean),
    email: emailFromIdToken(r.body.id_token),
  };
}

/** A fresh access token from the saved refresh token. Throws code SIGN_IN_AGAIN when Google no longer accepts it. */
async function refreshAccessToken({ clientId, clientSecret, refreshToken, fetch: fetchFn = fetch, now = Date.now }) {
  const r = await postForm(fetchFn, TOKEN_URL, {
    ...clientFields({ clientId, clientSecret }),
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });
  if (r.status !== 200 || !r.body.access_token) throw tokenError(r);
  return { accessToken: r.body.access_token, expiresAt: now() + (Number(r.body.expires_in) || 3600) * 1000 };
}

/** Tells Google to forget this app's access. Best effort: returns false instead of throwing. */
async function revokeToken({ token, fetch: fetchFn = fetch }) {
  if (!token) return false;
  try {
    const r = await postForm(fetchFn, REVOKE_URL, { token });
    return r.status === 200;
  } catch {
    return false;
  }
}

async function fetchEmail(accessToken, fetchFn) {
  try {
    const res = await fetchFn(USERINFO_URL, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    const body = await res.json();
    return res.status === 200 && typeof body.email === 'string' ? body.email : '';
  } catch {
    return '';
  }
}

/**
 * Runs the whole sign-in: opens the browser, waits for the person to allow it, and returns the
 * tokens and the address that signed in. Rejects with code CANCELLED, TIMEOUT, DENIED,
 * NO_SEND_PERMISSION, OFFLINE or a token error.
 * @param {{clientId:string, clientSecret?:string, openBrowser:(url:string)=>any, fetch?:Function,
 *   signal?:AbortSignal, timeoutMs?:number, loginHint?:string, randomBytes?:Function, now?:Function}} o
 * @returns {Promise<{email:string, refreshToken:string, accessToken:string, expiresAt:number}>}
 */
async function signIn(o) {
  const fetchFn = o.fetch || fetch;
  if (!o.clientId) throw authError('NOT_CONFIGURED', 'Sign in with Google is not available in this copy of the app.');
  if (o.signal && o.signal.aborted) throw authError('CANCELLED', 'Sign-in was cancelled.');
  const pkce = createPkce(o.randomBytes);
  const state = createState(o.randomBytes);
  const loop = await startLoopback(state);
  let timer;
  let onAbort;
  try {
    const stopped = new Promise((_, reject) => {
      timer = setTimeout(() => reject(authError('TIMEOUT', 'Sign-in took too long, so it was stopped. Click "Sign in with Google" to try again.')), o.timeoutMs || SIGN_IN_TIMEOUT_MS);
      if (o.signal) {
        onAbort = () => reject(authError('CANCELLED', 'Sign-in was cancelled.'));
        o.signal.addEventListener('abort', onAbort, { once: true });
      }
    });
    stopped.catch(() => {}); // handled by the race below
    const authUrl = buildAuthUrl({ clientId: o.clientId, redirectUri: loop.redirectUri, challenge: pkce.challenge, state, loginHint: o.loginHint });
    const opened = Promise.resolve().then(() => o.openBrowser(authUrl)).catch(() => {
      throw authError('NO_BROWSER', 'The web browser could not be opened for Google sign-in. Check that this computer has a default web browser.');
    });
    await Promise.race([opened, stopped]);
    const back = await Promise.race([loop.result, stopped]);
    if (!back.code) throw authError('DENIED', 'Google sign-in was not finished. Nothing was changed.');

    const tokens = await exchangeCode({ clientId: o.clientId, clientSecret: o.clientSecret, code: back.code, verifier: pkce.verifier, redirectUri: loop.redirectUri, fetch: fetchFn, now: o.now });
    // Google lets people untick single permissions. Without "send email" the sign-in is no use.
    if (!tokens.scopes.includes(GMAIL_SEND_SCOPE)) {
      await revokeToken({ token: tokens.refreshToken || tokens.accessToken, fetch: fetchFn });
      throw authError('NO_SEND_PERMISSION', 'Google signed you in, but the app was not allowed to send email. Sign in again and tick the box that lets the app send email for you.');
    }
    if (!tokens.refreshToken) {
      await revokeToken({ token: tokens.accessToken, fetch: fetchFn });
      throw authError('TOKEN_FAILED', 'Google did not let the app stay signed in. Try "Sign in with Google" again.');
    }
    const email = tokens.email || await fetchEmail(tokens.accessToken, fetchFn);
    if (!email) {
      await revokeToken({ token: tokens.refreshToken, fetch: fetchFn });
      throw authError('TOKEN_FAILED', 'Google did not say which address signed in. Try "Sign in with Google" again.');
    }
    return { email, refreshToken: tokens.refreshToken, accessToken: tokens.accessToken, expiresAt: tokens.expiresAt };
  } finally {
    clearTimeout(timer);
    if (onAbort) o.signal.removeEventListener('abort', onAbort);
    loop.close();
  }
}

module.exports = {
  AUTH_URL, TOKEN_URL, REVOKE_URL, USERINFO_URL, SCOPES, GMAIL_SEND_SCOPE, SIGN_IN_AGAIN,
  createPkce, createState, buildAuthUrl, startLoopback, exchangeCode, refreshAccessToken, revokeToken, emailFromIdToken, signIn,
};
