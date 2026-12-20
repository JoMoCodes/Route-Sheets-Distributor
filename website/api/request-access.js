'use strict';
// "Ask to be added": while Google is still approving Sign in with Google, only Gmail addresses
// on our test list can use it. The app's set-up screen posts { email, appVersion } here, and this
// emails the request to support through Resend. Nothing is stored.
//
// Vercel environment variables:
//   RESEND_API_KEY        required. Without it this answers 503 and the app tells the person to
//                         email support themselves.
//   ACCESS_REQUEST_TO     optional. Who gets the request (default support@deliverytrainer.com).
//   ACCESS_REQUEST_FROM   optional. The sender, on a domain verified in Resend.

const DEFAULT_TO = 'support@deliverytrainer.com';
const DEFAULT_FROM = 'Route Sheet Distributor <requests@deliverytrainer.com>';
const isEmail = (v) => typeof v === 'string' && v.length <= 254 && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(v);

/** The whole job, with the network and settings passed in so it can be tested. Returns { status, body }. */
async function handle({ method, body, env = process.env, fetch: fetchFn = fetch, now = () => new Date() }) {
  if (method !== 'POST') return { status: 405, body: { ok: false, error: 'Use POST.' } };
  let data = body;
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch { data = null; }
  }
  const email = data && typeof data.email === 'string' ? data.email.trim() : '';
  if (!isEmail(email)) return { status: 400, body: { ok: false, error: 'That is not a valid email address.' } };
  const appVersion = data && typeof data.appVersion === 'string' ? data.appVersion.replace(/[^0-9A-Za-z.+-]/g, '').slice(0, 20) : '';
  if (!env.RESEND_API_KEY) return { status: 503, body: { ok: false, error: 'Requests are not switched on yet.' } };

  const text = [
    'Someone asked to be added to Sign in with Google for Route Sheet Distributor.',
    '',
    `Gmail address: ${email}`,
    `Asked on: ${now().toISOString()}`,
    appVersion ? `App version: ${appVersion}` : null,
    '',
    'To add them: Google Cloud console > Google Auth Platform > Audience > Test users > Add users.',
    'Then reply to this email to tell them they can sign in.',
  ].filter((line) => line !== null).join('\n');

  let res;
  try {
    res = await fetchFn('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: env.ACCESS_REQUEST_FROM || DEFAULT_FROM,
        to: [env.ACCESS_REQUEST_TO || DEFAULT_TO],
        reply_to: email,
        subject: `Add me to Sign in with Google: ${email}`,
        text,
      }),
    });
  } catch {
    return { status: 502, body: { ok: false, error: 'The request could not be sent.' } };
  }
  if (!res.ok) return { status: 502, body: { ok: false, error: 'The request could not be sent.' } };
  return { status: 200, body: { ok: true } };
}

module.exports = async (req, res) => {
  const out = await handle({ method: req.method, body: req.body });
  res.status(out.status).json(out.body);
};
module.exports.handle = handle;
