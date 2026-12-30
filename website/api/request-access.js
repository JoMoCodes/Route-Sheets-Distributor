'use strict';
// "Ask to be added": app versions 1.5.9 to 1.5.14 have this button, from when only Gmail addresses
// on our Google test list could use Sign in with Google. The Google app was published on
// Dec 23 2026, so nobody needs adding any more, and the button is gone from 1.5.15. This stays so
// the button in those older copies still works: they post { email, appVersion } here, and this
// emails the request to support through Resend. Nothing is stored. It can be deleted once nobody
// runs a version older than 1.5.15.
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
    'They are on an older version of the app. Sign in with Google is open to everyone now, so there is nothing to add.',
    'Reply to this email to tell them they can sign in now. If Google says it "hasn\'t verified this app",',
    'they click Advanced, then Go to Route Sheet Distributor.',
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
