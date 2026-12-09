// @ts-check
/**
 * @file Connection to Supabase for sign-in and role: loads the Supabase library, creates the one
 * client, and wraps the few auth calls the gate needs.
 *
 * Owns: the Supabase client instance, the library version and its integrity hash.
 * Must not: build UI (gate.js does) or decide access (the database does, through RLS and
 * `my_role`). Never sees a service_role key; only the public anon key from site/config.js.
 * Depends on: auth-rules.js, the browser, and the network (jsDelivr for the library, the
 * Supabase project for everything else).
 *
 * The library is loaded only when a backend is configured, so local-only mode keeps working
 * offline exactly as before (CLAUDE.md hard rule 5).
 */

import { parseRole } from '../auth-rules.js';

/** Exact version, pinned (SPEC.md section 6). Change together with SUPABASE_JS_INTEGRITY and package.json. */
const SUPABASE_JS_VERSION = '2.120.0';

/**
 * Subresource Integrity hash of dist/umd/supabase.js for SUPABASE_JS_VERSION. The browser refuses
 * the file if the CDN ever serves different bytes. Recompute when upgrading:
 * `openssl dgst -sha384 -binary node_modules/@supabase/supabase-js/dist/umd/supabase.js | openssl base64 -A`
 */
const SUPABASE_JS_INTEGRITY = 'sha384-52qrr4g2otI6DO3GY9aVkrMvpcIQmZsUFXzMF3SqV/x7cWDxfdXmNBaNj1lio1MV';

export const SUPABASE_JS_URL = `https://cdn.jsdelivr.net/npm/@supabase/supabase-js@${SUPABASE_JS_VERSION}/dist/umd/supabase.js`;

/** @typedef {import('@supabase/supabase-js').SupabaseClient} SupabaseClient */
/** @typedef {import('@supabase/supabase-js').Session} Session */
/** @typedef {import('../auth-rules.js').BackendConfig} BackendConfig */
/** @typedef {import('../auth-rules.js').Role} Role */

/** @type {SupabaseClient|null} */
let client = null;

/**
 * Add the Supabase library as a classic script (it defines `window.supabase`).
 *
 * @returns {Promise<void>} Resolves when loaded.
 * @throws {Error} When the script cannot be loaded or fails its integrity check.
 * Side effects: adds a script element to the page head.
 */
function loadLibrary() {
  if (window.supabase) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SUPABASE_JS_URL;
    script.integrity = SUPABASE_JS_INTEGRITY;
    script.crossOrigin = 'anonymous';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Could not load ' + SUPABASE_JS_URL));
    document.head.append(script);
  });
}

/**
 * Create the client once. PKCE flow: the provider sends back a one-time `?code=` that the library
 * exchanges for a session (SPEC.md section 2).
 *
 * @param {BackendConfig} config Project URL and anon key.
 * @returns {Promise<SupabaseClient>} The client.
 * @throws {Error} When the library cannot be loaded.
 */
export async function connect(config) {
  if (client) return client;
  await loadLibrary();
  const library = /** @type {NonNullable<Window['supabase']>} */ (window.supabase);
  client = library.createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true, autoRefreshToken: true },
  });
  return client;
}

/**
 * The connected client. Only valid after `connect` resolved.
 *
 * @returns {SupabaseClient} The client.
 * @throws {Error} When called before `connect`.
 */
export function getClient() {
  if (!client) throw new Error('Supabase client used before connect()');
  return client;
}

/**
 * Give a database error the HTTP status of its answer. supabase-js puts the status next to the
 * error, not on it, and the Hebrew messages (error-rules.js) need it to tell a paused project or
 * a used-up quota from a refusal.
 *
 * @template {object} E
 * @param {E} error The `error` of a supabase-js answer.
 * @param {number} status The `status` of the same answer (0 when no answer came).
 * @returns {E & {status: number}} The same error object, with `status` set.
 */
export function requestError(error, status) {
  const own = /** @type {{status?: unknown}} */ (error).status;
  return Object.assign(error, { status: typeof own === 'number' && own ? own : status });
}

/**
 * The current session, after the library finished reading any `?code=` from the address bar.
 *
 * @returns {Promise<Session|null>} The session, or null when signed out.
 * @throws {Error} On a failed code exchange.
 */
export async function currentSession() {
  const { data, error } = await getClient().auth.getSession();
  if (error) throw error;
  return data.session;
}

/**
 * Ask the database which screen this user may see.
 *
 * @returns {Promise<Role>} admin, viewer or none.
 * @throws {Error} When the request fails (network, or the migration is missing).
 */
export async function fetchRole() {
  const { data, error, status } = await getClient().rpc('my_role');
  if (error) throw requestError(error, status);
  return parseRole(data);
}

/**
 * Start Google sign-in. The browser leaves the page and comes back to it with `?code=`.
 *
 * @returns {Promise<void>} Resolves just before the page navigates away.
 * @throws {Error} When the request cannot start.
 */
export async function signInWithGoogle() {
  const redirectTo = location.origin + location.pathname;
  const { error } = await getClient().auth.signInWithOAuth({ provider: 'google', options: { redirectTo } });
  if (error) throw error;
}

/**
 * Email a one-time code. Creates the auth user on first use; that gives no access by itself.
 *
 * @param {string} email Normalized email.
 * @returns {Promise<void>} Resolves when the mail was accepted for sending.
 * @throws {import('@supabase/supabase-js').AuthError} On rate limits or a refused address.
 */
export async function sendEmailCode(email) {
  const { error } = await getClient().auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
  if (error) throw error;
}

/**
 * Sign in with the code from the email.
 *
 * @param {string} email The same email the code was sent to.
 * @param {string} code Digits only.
 * @returns {Promise<Session|null>} The new session.
 * @throws {import('@supabase/supabase-js').AuthError} When the code is wrong or expired.
 */
export async function verifyEmailCode(email, code) {
  const { data, error } = await getClient().auth.verifyOtp({ email, token: code, type: 'email' });
  if (error) throw error;
  return data.session;
}

/**
 * Sign out on this device.
 *
 * @returns {Promise<void>} Resolves when the local session is gone (even if the server call fails).
 */
export async function signOut() {
  await getClient().auth.signOut({ scope: 'local' });
}
