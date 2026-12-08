// @ts-check
/**
 * @file The access gate shown before the gallery when a backend is configured: sign-in (Google
 * or an emailed one-time code), then one screen per role (SPEC.md sections 2 and 6).
 *
 * Owns: the `#gate` overlay and the account row in the settings panel (`#account`).
 * Must not: grant access. It only chooses a screen from what the database answers (`my_role`);
 * every read and write is still checked by RLS. Must not start the gallery itself: it resolves
 * a promise and main.js boots.
 * Depends on: auth-rules.js, storage/cloud-auth.js, storage/local.js, storage/file-cache.js, dom.js.
 *
 * Scope until Phase 4: an admin gets the full app, saving to the cloud (Phase 3); an approved
 * viewer sees a "coming soon" screen until viewer mode lands in Phase 4.
 * Signing out also deletes this device's cloud copies (files and gallery), so a shared device
 * keeps nothing. If the role check fails for lack of connection and this device holds the
 * admin's own offline copy, the gate offers to open that copy; every write still goes through
 * the database's rules once the connection is back.
 */

import {
  authErrorFromUrl,
  authErrorMessage,
  isPlausibleCode,
  isPlausibleEmail,
  normalizeCode,
  normalizeEmail,
  urlWithoutAuthParams,
} from './auth-rules.js';
import { byId, el } from './dom.js';
import {
  connect,
  currentSession,
  fetchRole,
  getClient,
  sendEmailCode,
  signInWithGoogle,
  signOut,
  verifyEmailCode,
} from './storage/cloud-auth.js';
import { clearFileCache } from './storage/file-cache.js';
import { clearOfflineCopy, loadOfflineCopy } from './storage/local.js';

/** @typedef {import('./auth-rules.js').BackendConfig} BackendConfig */
/** @typedef {{email: string}} Account Who is signed in, for the account row. */

const NO_ACCESS_TEXT = 'אין לך גישה. בקש קישור הזמנה.';
const NETWORK_ERROR_TEXT = 'אין חיבור לשרת של הגלריה. בדקו את האינטרנט ונסו שוב.';

/**
 * Sign out on this device and delete its cloud copies first.
 *
 * @returns {Promise<void>} Resolves when signed out.
 */
async function signOutAndForget() {
  await Promise.all([clearFileCache(), clearOfflineCopy()]);
  await signOut();
}

/**
 * Replace the gate's content with one card and show it.
 *
 * @param {Array<Node|string|null|false>} children Card content.
 * @returns {void}
 * Side effects: replaces the children of `#gate` and makes it visible.
 */
function showCard(children) {
  const gate = byId('gate');
  gate.replaceChildren(el('div', { className: 'gate-card' }, [el('h1', { text: 'הגלריה' }), ...children]));
  gate.hidden = false;
}

/**
 * A line of text inside the card.
 *
 * @param {string} text The text.
 * @param {string} [className] Extra class, e.g. 'gate-error'.
 * @returns {HTMLElement} A paragraph.
 */
function line(text, className) {
  return el('p', { text, className });
}

/**
 * The "signed in as" line with a sign-out button, for screens after sign-in.
 *
 * @param {string} email Signed-in email.
 * @param {() => void} afterSignOut What to show after signing out.
 * @returns {HTMLElement} The row.
 */
function signedInRow(email, afterSignOut) {
  return el('div', { className: 'gate-account' }, [
    el('span', { text: 'מחובר/ת בתור ' }),
    el('bdi', { text: email }),
    el('button', {
      text: 'יציאה',
      on: {
        click: async () => {
          await signOutAndForget();
          afterSignOut();
        },
      },
    }),
  ]);
}

/**
 * Loading screen.
 *
 * @param {string} text What is happening.
 * @returns {void}
 */
function showBusy(text) {
  showCard([line(text, 'gate-muted')]);
}

/**
 * Error screen with a retry button.
 *
 * @param {string} text Message for the user.
 * @param {() => void} retry What "try again" does.
 * @param {(() => void)|null} [openOffline] When given, a second button opens this device's saved copy.
 * @returns {void}
 */
function showError(text, retry, openOffline = null) {
  showCard([
    line(text, 'gate-error'),
    el('button', { text: 'נסו שוב', on: { click: retry } }),
    openOffline && el('button', { text: 'פתיחת העותק השמור במכשיר', id: 'gate-offline', on: { click: openOffline } }),
  ]);
}

/**
 * Sign-in screen: Google, or an email that gets a one-time code.
 *
 * @param {(account: Account) => void} onAdmin Called when an admin is signed in.
 * @param {string} [message] An error to show above the buttons (e.g. a failed Google return).
 * @returns {void}
 */
function showSignIn(onAdmin, message) {
  const error = line(message || '', 'gate-error');
  error.hidden = !message;
  /**
   * Show an error under the form.
   *
   * @param {string} text Message.
   * @returns {void}
   */
  const fail = (text) => {
    error.textContent = text;
    error.hidden = false;
  };

  const googleButton = el('button', { text: 'כניסה עם Google', className: 'gate-primary', id: 'gate-google' });
  googleButton.addEventListener('click', async () => {
    googleButton.setAttribute('disabled', '');
    googleButton.textContent = 'מעביר ל-Google…';
    try {
      await signInWithGoogle();
    } catch (err) {
      console.warn('Google sign-in did not start', err);
      googleButton.removeAttribute('disabled');
      googleButton.textContent = 'כניסה עם Google';
      fail(authErrorMessage(/** @type {any} */ (err)));
    }
  });

  const emailInput = el('input', {
    id: 'gate-email',
    attrs: { type: 'email', dir: 'ltr', autocomplete: 'email', placeholder: 'name@example.com', required: true },
  });
  const sendButton = el('button', { text: 'שלחו לי קוד', attrs: { type: 'submit' } });
  // novalidate: our Hebrew messages instead of the browser's own bubbles.
  const form = el('form', { className: 'gate-form', attrs: { novalidate: true } }, [
    el('label', { text: 'או קוד חד פעמי למייל:', attrs: { for: 'gate-email' } }),
    emailInput,
    sendButton,
  ]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = normalizeEmail(/** @type {HTMLInputElement} */ (emailInput).value);
    if (!isPlausibleEmail(email)) return fail('כתובת המייל לא נראית תקינה.');
    sendButton.setAttribute('disabled', '');
    try {
      await sendEmailCode(email);
      showCodeEntry(email, onAdmin);
    } catch (err) {
      console.warn('Email code not sent', err);
      sendButton.removeAttribute('disabled');
      fail(authErrorMessage(/** @type {any} */ (err)));
    }
  });

  showCard([line('גלריה פרטית. כדי להיכנס, התחברו עם Google או עם קוד שנשלח למייל.'), googleButton, form, error]);
}

/**
 * Code entry screen, after the email was sent.
 *
 * @param {string} email Where the code was sent.
 * @param {(account: Account) => void} onAdmin Called when an admin is signed in.
 * @returns {void}
 */
function showCodeEntry(email, onAdmin) {
  const error = line('', 'gate-error');
  error.hidden = true;
  const codeInput = el('input', {
    id: 'gate-code',
    attrs: { inputmode: 'numeric', autocomplete: 'one-time-code', dir: 'ltr', maxlength: 14, required: true },
  });
  const enterButton = el('button', { text: 'כניסה', className: 'gate-primary', attrs: { type: 'submit' } });
  const form = el('form', { className: 'gate-form', attrs: { novalidate: true } }, [codeInput, enterButton]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const code = normalizeCode(/** @type {HTMLInputElement} */ (codeInput).value);
    if (!isPlausibleCode(code)) {
      error.textContent = 'הקוד הוא 6 ספרות או יותר, כפי שהופיע במייל.';
      error.hidden = false;
      return;
    }
    enterButton.setAttribute('disabled', '');
    try {
      await verifyEmailCode(email, code);
      await showForRole(onAdmin);
    } catch (err) {
      console.warn('Code not accepted', err);
      enterButton.removeAttribute('disabled');
      error.textContent = authErrorMessage(/** @type {any} */ (err));
      error.hidden = false;
    }
  });
  showCard([
    el('p', {}, ['שלחנו קוד אל ', el('bdi', { text: email }), '. הקלידו אותו כאן:']),
    form,
    error,
    line('לא הגיע? בדקו בתיקיית הספאם.', 'gate-muted'),
    el('button', { text: 'מייל אחר או קוד חדש', className: 'gate-link', on: { click: () => showSignIn(onAdmin) } }),
  ]);
  /** @type {HTMLInputElement} */ (codeInput).focus();
}

/**
 * Ask the database for this user's role and show the matching screen.
 *
 * @param {(account: Account) => void} onAdmin Called when an admin is signed in.
 * @returns {Promise<void>} Resolves when a screen is shown (or the admin was handed over).
 */
async function showForRole(onAdmin) {
  showBusy('בודק הרשאות…');
  const session = await currentSession().catch(() => null);
  if (!session) return showSignIn(onAdmin);
  const email = session.user.email || '';
  /**
   * Show the sign-in screen again after signing out.
   *
   * @returns {void}
   */
  const backToSignIn = () => showSignIn(onAdmin);
  let role;
  try {
    role = await fetchRole();
  } catch (err) {
    console.error('my_role failed', err);
    const copy = await loadOfflineCopy(email);
    /**
     * Open the admin's own copy on this device while the cloud cannot be reached.
     *
     * @returns {void}
     */
    const openOffline = () => {
      byId('gate').hidden = true;
      onAdmin({ email });
    };
    return showError(
      NETWORK_ERROR_TEXT,
      () => showForRole(onAdmin),
      copy && copy.role === 'admin' ? openOffline : null,
    );
  }
  if (role === 'admin') {
    byId('gate').hidden = true;
    onAdmin({ email });
  } else if (role === 'viewer') {
    showCard([
      line('הגישה שלך אושרה.'),
      line('תצוגת הצופים בגלריה תיפתח כאן בקרוב.', 'gate-muted'),
      signedInRow(email, backToSignIn),
    ]);
  } else {
    showCard([line(NO_ACCESS_TEXT, 'gate-error'), signedInRow(email, backToSignIn)]);
  }
}

/**
 * Run the gate until an admin is signed in.
 *
 * @param {BackendConfig} config Project URL and anon key.
 * @returns {Promise<Account>} Resolves only for an admin; other roles stay on their screen.
 * Side effects: shows `#gate`, may rewrite the address bar to drop sign-in leftovers.
 */
export function runGate(config) {
  return new Promise((resolve) => {
    /**
     * Connect and show the first screen.
     *
     * @returns {Promise<void>} Resolves when a screen is shown.
     */
    const start = async () => {
      showBusy('טוען…');
      const returnError = authErrorFromUrl(location.href);
      try {
        await connect(config);
        // Let the library exchange a `?code=` from Google before the address bar is cleaned.
        await currentSession();
      } catch (err) {
        console.error('Sign-in service unavailable', err);
        return showError(NETWORK_ERROR_TEXT, start);
      } finally {
        const clean = urlWithoutAuthParams(location.href);
        if (clean !== location.href) history.replaceState(history.state, '', clean);
      }
      if (returnError) {
        console.warn('Sign-in provider returned an error:', returnError);
        return showSignIn(resolve, 'הכניסה לא הושלמה. נסו שוב.');
      }
      await showForRole(resolve);
    };
    start();
  });
}

/**
 * Show who is signed in, with a sign-out button, in the settings panel (admin only).
 * Signing out anywhere, including in another tab, reloads the page back to the gate.
 *
 * @param {Account} account Signed-in admin.
 * @returns {void}
 * Side effects: fills `#account`, subscribes to auth changes.
 */
export function showAccount(account) {
  byId('account').replaceChildren(
    el('span', { text: 'מחובר/ת בתור ' }),
    el('bdi', { text: account.email }),
    el('button', { text: 'יציאה', id: 'sign-out', on: { click: () => signOutAndForget() } }),
  );
  getClient().auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') location.reload();
  });
}
