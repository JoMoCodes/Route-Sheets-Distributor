'use strict';
// Where the app's Google sign-in details come from. Nothing secret is written in the code:
//   1. the environment variables GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET (development), then
//   2. google-oauth.config.json next to package.json. That file is git-ignored; the GitHub build
//      writes it from repository secrets so it ends up inside the installed app.
// See google-oauth.config.example.json and the README. With no client ID the app still works:
// "Sign in with Google" is simply not offered and the App Password way is used.
//
// About the "client secret": Google gives one to every "Desktop app" client and its token
// service asks for it, but Google does not treat it as confidential for installed apps (anyone
// can read it out of an installed program). PKCE is what protects the sign-in. It is still kept
// out of the repository so it never shows up in the public source or its history.

const fs = require('fs');
const path = require('path');

const CONFIG_FILE = path.join(__dirname, '..', '..', 'google-oauth.config.json');

// PLACEHOLDER: the website is not decided yet. Put the real privacy policy address here; the
// Email settings page shows the link only once this no longer says YOUR-DOMAIN.
const PRIVACY_POLICY_URL = 'https://YOUR-DOMAIN/privacy';

// While Google is still approving Sign in with Google, only Gmail addresses we have added can use
// it. The set-up screen's "Ask to be added" button posts the address here; the website emails it
// to support (see website/api/request-access.js).
const ACCESS_REQUEST_URL = 'https://routesheets.deliverytrainer.com/api/request-access';
const SUPPORT_EMAIL = 'support@deliverytrainer.com';

const isPlaceholder = (v) => !v || /^YOUR[-_]/.test(v) || v.includes('YOUR-DOMAIN');
const clean = (v) => (typeof v === 'string' && !isPlaceholder(v.trim()) ? v.trim() : '');

/** @returns {{clientId:string, clientSecret:string}} empty strings when not configured */
function loadGoogleConfig({ env = process.env, file = CONFIG_FILE } = {}) {
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8')) || {};
  } catch { /* no config file in this copy of the app */ }
  const clientId = clean(env.GOOGLE_OAUTH_CLIENT_ID) || clean(saved.clientId);
  const clientSecret = clean(env.GOOGLE_OAUTH_CLIENT_SECRET) || clean(saved.clientSecret);
  return { clientId, clientSecret: clientId ? clientSecret : '' };
}

/** The privacy policy link to show, or "" while it is still the placeholder. */
const privacyPolicyUrl = () => (isPlaceholder(PRIVACY_POLICY_URL) ? '' : PRIVACY_POLICY_URL);

module.exports = { CONFIG_FILE, PRIVACY_POLICY_URL, ACCESS_REQUEST_URL, SUPPORT_EMAIL, loadGoogleConfig, privacyPolicyUrl };
