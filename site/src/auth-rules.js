// @ts-check
/**
 * @file Pure rules for the sign-in and access gate: is a backend configured, is an email or a
 * one-time code well formed, which role string means what, and how to clean sign-in leftovers
 * out of the address bar.
 *
 * Owns: input checks and string rules. No network, no DOM, so it is unit tested
 * (tests/unit/auth-rules.test.js).
 * Must not: decide access. The database decides (RLS, `my_role`); these checks only give
 * friendlier messages before a request is sent.
 * Depends on: nothing.
 */

/**
 * @typedef {object} BackendConfig
 * @property {string} supabaseUrl Project URL, e.g. https://xxxx.supabase.co.
 * @property {string} supabaseAnonKey Public anon (publishable) key. Never the service_role key.
 */

/** @typedef {'admin'|'viewer'|'none'} Role What `my_role()` in the database answers. */

/** Shortest one-time code Supabase sends (6 by default; the project setting allows up to 10). */
const MIN_CODE_DIGITS = 6;
const MAX_CODE_DIGITS = 10;

/** Query parameters the sign-in provider adds on the way back; removed after they are read. */
const AUTH_QUERY_PARAMS = ['code', 'error', 'error_code', 'error_description', 'state'];

/**
 * Read the backend settings from `site/config.js`.
 *
 * @param {unknown} config The value of `window.GALLERY_CONFIG` (may be missing).
 * @returns {BackendConfig|null} Trimmed settings, or null for local-only mode (missing or empty values).
 */
export function readBackendConfig(config) {
  if (!config || typeof config !== 'object') return null;
  const { supabaseUrl, supabaseAnonKey } = /** @type {Record<string, unknown>} */ (config);
  if (typeof supabaseUrl !== 'string' || typeof supabaseAnonKey !== 'string') return null;
  const url = supabaseUrl.trim().replace(/\/+$/, '');
  const key = supabaseAnonKey.trim();
  if (!url || !key) return null;
  return { supabaseUrl: url, supabaseAnonKey: key };
}

/**
 * Normalize an email the way the database compares it (trimmed, lower case).
 *
 * @param {string} email What the user typed.
 * @returns {string} Normalized email.
 */
export function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

/**
 * Loose check that an email can receive a code. The mail server has the final word.
 *
 * @param {string} email Normalized email.
 * @returns {boolean} True when it looks like name@domain.tld.
 */
export function isPlausibleEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

/**
 * Keep only the digits of a typed or pasted code (people paste "123 456" or "123-456").
 *
 * @param {string} code What the user typed.
 * @returns {string} Digits only.
 */
export function normalizeCode(code) {
  return code.replace(/\D/g, '');
}

/**
 * Whether a normalized code has a length Supabase can have sent.
 *
 * @param {string} code Digits only.
 * @returns {boolean} True when worth sending to the server.
 */
export function isPlausibleCode(code) {
  return code.length >= MIN_CODE_DIGITS && code.length <= MAX_CODE_DIGITS;
}

/**
 * Turn the answer of `my_role()` into a role. Anything unexpected counts as no access.
 *
 * @param {unknown} value RPC result.
 * @returns {Role} The role.
 */
export function parseRole(value) {
  return value === 'admin' || value === 'viewer' ? value : 'none';
}

/**
 * Read a sign-in error the provider put in the address bar after a failed redirect.
 *
 * @param {string} href Current page URL.
 * @returns {string|null} The provider's error description, or null when there is none.
 */
export function authErrorFromUrl(href) {
  const url = new URL(href);
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  return (
    url.searchParams.get('error_description') ||
    url.searchParams.get('error') ||
    hash.get('error_description') ||
    hash.get('error') ||
    null
  );
}

/**
 * The page URL without sign-in leftovers (the one-time `code` and any error), so a reload or a
 * shared link never carries them. Other query parameters and the fragment are kept, because the
 * fragment may hold an invite token that is read later (SPEC.md section 3).
 *
 * @param {string} href Current page URL.
 * @returns {string} Cleaned URL, or the same URL when there was nothing to remove.
 */
export function urlWithoutAuthParams(href) {
  const url = new URL(href);
  for (const name of AUTH_QUERY_PARAMS) url.searchParams.delete(name);
  if (/^#(error|access_token)=/.test(url.hash)) url.hash = '';
  return url.toString();
}

/**
 * Hebrew message for a failed sign-in request, chosen by the error's HTTP status and code.
 *
 * @param {{status?: number, code?: string}|null|undefined} error Error from the auth library.
 * @returns {string} A message for the user.
 */
export function authErrorMessage(error) {
  const status = error?.status;
  const code = error?.code || '';
  if (status === 429 || code.startsWith('over_')) return 'נשלחו יותר מדי בקשות. חכו כמה דקות ונסו שוב.';
  if (code === 'otp_expired' || code === 'otp_disabled' || status === 403) {
    return 'הקוד שגוי או שפג תוקפו. נסו שוב או בקשו קוד חדש.';
  }
  if (code === 'email_address_invalid' || code === 'validation_failed') return 'כתובת המייל לא נראית תקינה.';
  if (code === 'signup_disabled') return 'ההרשמה סגורה כרגע. פנו לבעל הגלריה.';
  return 'משהו השתבש. בדקו את החיבור לאינטרנט ונסו שוב.';
}
