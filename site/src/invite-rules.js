// @ts-check
/**
 * @file Pure rules for invite links (SPEC.md section 3): make a token, hash it, build the link,
 * read it back from the address bar, and turn database answers into Hebrew text.
 *
 * Owns: the token format (32 random bytes, base64url), the `#invite=` fragment, invite status
 * rules for the admin's list, and the Hebrew messages for a failed redemption.
 * Must not: touch the DOM, the network or storage. It uses only Web Crypto, which browsers and
 * Node both have, so it is unit tested (tests/unit/invite-rules.test.js).
 * Must not decide access either: the database function `redeem_invite_status` does.
 * Depends on: nothing (global `crypto`).
 */

/** Random bytes in a token: 256 bits, as CLAUDE.md requires. */
export const INVITE_TOKEN_BYTES = 32;
/** Bounds and default of "how many people may use this link" (the database checks 1 to 100 too). */
export const MIN_INVITE_USES = 1;
export const MAX_INVITE_USES = 100;
export const DEFAULT_INVITE_USES = 5;
/** How long a link works, hours. The database sets it (0004_invites.sql); shown to the admin. */
export const INVITE_LIFETIME_HOURS = 24;
/** Longest label the admin can type; plenty for "סבא וסבתא". */
export const MAX_INVITE_LABEL_CHARS = 60;
/** sessionStorage key that keeps a token through the sign-in round trip (Google leaves the page). */
export const PENDING_INVITE_KEY = 'gallery-invite';

/** A token is base64url; shorter than 20 is never one of ours (the database refuses those too). */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,200}$/;

/**
 * @typedef {object} InviteRow What the admin's list reads from `public.invites` (never the hash).
 * @property {string} id Invite id.
 * @property {string|null} label Optional name the admin gave it.
 * @property {string} created_at ISO time.
 * @property {string} expires_at ISO time.
 * @property {number} max_uses How many people may use it.
 * @property {number} uses How many did.
 * @property {boolean} revoked True when the admin cancelled it.
 */

/**
 * @typedef {object} ViewerRow What the admin's list reads from `public.viewers`.
 * @property {string} email Lower-case email.
 * @property {string|null} added_via Invite that admitted them.
 * @property {string} created_at ISO time of the first approval.
 * @property {boolean} revoked True when the admin removed them.
 */

/** @typedef {'active'|'expired'|'full'|'revoked'} InviteState */
/** @typedef {'ok'|'expired'|'full'|'revoked'|'invalid'|'no_email'} RedeemReason What `redeem_invite_status` answers. */

/** Hebrew name of each invite state, for the admin's list. */
export const INVITE_STATE_TEXT = /** @type {Record<InviteState, string>} */ ({
  active: 'פעיל',
  expired: 'פג תוקף',
  full: 'מלא',
  revoked: 'בוטל',
});

/** Hebrew message for each failed redemption (SPEC.md section 3, step 5). */
const REDEEM_TEXT = /** @type {Record<Exclude<RedeemReason, 'ok'>, string>} */ ({
  expired: 'קישור ההזמנה פג תוקף (הוא עובד 24 שעות). בקשו קישור חדש.',
  full: 'כבר השתמשו בקישור ההזמנה הזה מספר הפעמים המרבי. בקשו קישור חדש.',
  revoked: 'קישור ההזמנה בוטל. בקשו קישור חדש.',
  invalid: 'קישור ההזמנה לא תקין. בדקו שהעתקתם אותו במלואו, או בקשו קישור חדש.',
  no_email: 'לחשבון הזה אין כתובת מייל מאומתת. התחברו עם Google או עם קוד למייל.',
});

/**
 * Encode bytes as base64url without padding (safe in a URL fragment, no escaping needed).
 *
 * @param {Uint8Array} bytes Bytes.
 * @returns {string} base64url text.
 */
export function toBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * A new invite token: 32 random bytes from the system's secure generator, as base64url (43 characters).
 *
 * @returns {string} The token. Shown once in the link; only its hash is stored.
 */
export function makeInviteToken() {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(INVITE_TOKEN_BYTES)));
}

/**
 * Hex SHA-256 of the token text, exactly as `redeem_invite_status` computes it in the database.
 *
 * @param {string} token The token.
 * @returns {Promise<string>} 64 lower-case hex characters.
 */
export async function hashInviteToken(token) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Whether a string can be one of our tokens.
 *
 * @param {unknown} token Candidate.
 * @returns {boolean} True for 20 to 200 base64url characters.
 */
export function isPlausibleToken(token) {
  return typeof token === 'string' && TOKEN_PATTERN.test(token);
}

/**
 * The link to share: the gallery page with the token in the fragment. A fragment never reaches
 * any server (not GitHub Pages, not Supabase), so the token stays out of every log.
 *
 * @param {string} pageHref Current page URL.
 * @param {string} token The token.
 * @returns {string} `https://<pages-url>/#invite=<token>`.
 */
export function inviteLink(pageHref, token) {
  const url = new URL(pageHref);
  url.search = '';
  url.hash = 'invite=' + token;
  return url.toString();
}

/**
 * Read an invite token from the address bar and give the address without it.
 *
 * @param {string} href Current page URL.
 * @returns {{token: string|null, cleanHref: string}} The token (null when there is none or it is
 *   malformed) and the URL with the `#invite=` fragment removed (unchanged when there was none).
 */
export function readInviteFragment(href) {
  const url = new URL(href);
  const match = /^#invite=([^&]*)/.exec(url.hash);
  if (!match) return { token: null, cleanHref: href };
  url.hash = '';
  // new URL keeps a bare '#' after clearing; drop it so the address looks untouched.
  const cleanHref = url.toString().replace(/#$/, '');
  return { token: isPlausibleToken(match[1]) ? match[1] : null, cleanHref };
}

/**
 * Turn what the admin typed into a valid "how many people" number.
 *
 * @param {unknown} value Input value.
 * @returns {number} Whole number from 1 to 100; 5 when empty or not a number.
 */
export function clampMaxUses(value) {
  const number = Math.round(Number(value));
  if (value === '' || value === null || value === undefined || !Number.isFinite(number)) return DEFAULT_INVITE_USES;
  return Math.min(MAX_INVITE_USES, Math.max(MIN_INVITE_USES, number));
}

/**
 * Clean the label the admin typed: trimmed, inner runs of space collapsed, at most 60 characters.
 *
 * @param {unknown} value Input value.
 * @returns {string|null} The label, or null when empty.
 */
export function cleanLabel(value) {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_INVITE_LABEL_CHARS);
  return text || null;
}

/**
 * Where an invite stands, for the admin's list. Same order of rules as the database.
 *
 * @param {InviteRow} invite The invite.
 * @param {number} nowMs Current time, milliseconds since 1970.
 * @returns {InviteState} Its state.
 */
export function inviteState(invite, nowMs) {
  if (invite.revoked) return 'revoked';
  if (Date.parse(invite.expires_at) < nowMs) return 'expired';
  if (invite.uses >= invite.max_uses) return 'full';
  return 'active';
}

/**
 * Turn the answer of `redeem_invite_status` into a reason. Anything unexpected counts as invalid.
 *
 * @param {unknown} value RPC result.
 * @returns {RedeemReason} The reason.
 */
export function parseRedeemReason(value) {
  const known = ['ok', 'expired', 'full', 'revoked', 'invalid', 'no_email'];
  return /** @type {RedeemReason} */ (typeof value === 'string' && known.includes(value) ? value : 'invalid');
}

/**
 * Hebrew message for a refused invite.
 *
 * @param {Exclude<RedeemReason, 'ok'>} reason Why it was refused.
 * @returns {string} Message for the visitor.
 */
export function redeemMessage(reason) {
  return REDEEM_TEXT[reason] || REDEEM_TEXT.invalid;
}

/**
 * Short date and time in Hebrew for the admin's lists, e.g. "8.12, 14:05".
 *
 * @param {string} iso ISO time.
 * @returns {string} Local date and time.
 */
export function formatShortDateTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  return `${date.getDate()}.${date.getMonth() + 1}, ${time}`;
}
