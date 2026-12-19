'use strict';
// Sends route sheet emails through the Gmail API (users.messages.send) for people who signed in
// with Google. The "send only" permission the app asks for does not allow SMTP, so the finished
// email (built by nodemailer, the same as for SMTP) is uploaded to Gmail over HTTPS instead.
// Independent of Electron; fetch and the access-token source are passed in.

// The "media upload" address takes the raw email as the request body (up to 35 MB), so PDF
// attachments are not wrapped in JSON and base64'd a second time.
const SEND_URL = 'https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media';
const SEND_TIMEOUT_MS = 120 * 1000;

const { SIGN_IN_AGAIN } = require('./googleAuth');

/** Turns a nodemailer message (see mailer.buildMessage) into the raw bytes of an email, Bcc line included. */
async function buildRaw(message) {
  const transport = require('nodemailer').createTransport({ streamTransport: true, buffer: true, newline: 'windows' });
  const info = await transport.sendMail(message);
  return info.message;
}

/** The request that sends one raw email. Split out so tests can check it without a network. */
function buildSendRequest(raw, accessToken) {
  return {
    url: SEND_URL,
    options: {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'message/rfc822', Accept: 'application/json' },
      body: raw,
    },
  };
}

/** Turns Gmail API and network failures into guidance a non-technical user can act on. */
function describeError(err) {
  if (err && err.plain) return err.message;
  const status = err && err.status;
  const reason = String((err && err.reason) || '');
  const msg = String((err && err.message) || err || 'Unknown error');
  if (status === 401) return SIGN_IN_AGAIN;
  if (status === 429 || /rateLimitExceeded|dailyLimitExceeded|quotaExceeded|limitExceeded/i.test(reason) || /sending limit|rate limit|quota/i.test(msg)) {
    return 'Gmail says this account hit its sending limit for now (about 500 emails a day). Try again later, or send the rest with "Export all".';
  }
  if (status === 403 && (/insufficient/i.test(reason) || /insufficient|scope/i.test(msg))) {
    return 'Google has not allowed the app to send email from this account. Open Email settings, sign out, then sign in with Google again and tick the box that lets the app send email.';
  }
  if (status === 403) return `Google would not let this account send the email: ${msg} If this is a work or school account, its administrator may need to allow the app.`;
  if (status === 400 && /recipient|invalid to|address/i.test(msg)) return `Gmail refused the address: ${msg}`;
  if (status === 413) return 'This email is too big for Gmail to send.';
  if (status >= 500) return 'Gmail is having trouble right now. Wait a minute and try again.';
  if (status) return `Gmail could not send the email: ${msg}`;
  // No HTTP status means the request never got an answer.
  return 'Could not reach Gmail. Check the internet connection and try again.';
}

async function readError(res) {
  let body = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  const e = (body && body.error) || {};
  const first = (Array.isArray(e.errors) && e.errors[0]) || {};
  return { status: res.status, reason: first.reason || e.status || '', message: typeof e === 'string' ? e : e.message || `Error ${res.status}` };
}

/**
 * A signed-in sending session with the same shape as mailer.openSession: send() per email, then
 * close(). Throws (plain words) before anything is sent if Google no longer accepts the sign-in.
 * @param {{getAccessToken:(o?:{force?:boolean})=>Promise<string>, fetch?:Function}} o
 */
async function openSession({ getAccessToken, fetch: fetchFn = fetch }) {
  // Getting a token first checks the sign-in still works, so a batch stops before it starts.
  await getAccessToken();

  const post = async (raw, force) => {
    const token = await getAccessToken({ force });
    const req = buildSendRequest(raw, token);
    return fetchFn(req.url, { ...req.options, signal: AbortSignal.timeout(SEND_TIMEOUT_MS) });
  };

  return {
    async send(message) {
      try {
        const raw = await buildRaw(message);
        let res = await post(raw, false);
        // An access token can be turned off early; ask for a new one once before giving up.
        if (res.status === 401) res = await post(raw, true);
        if (res.status >= 200 && res.status < 300) return { ok: true };
        return { ok: false, error: describeError(await readError(res)) };
      } catch (err) {
        return { ok: false, error: describeError(err) };
      }
    },
    close() { /* nothing stays open between emails */ },
  };
}

module.exports = { SEND_URL, buildRaw, buildSendRequest, describeError, openSession };
