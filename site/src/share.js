// @ts-check
/**
 * @file The admin's Share screen (SPEC.md section 3, steps 1, 2 and 8): create an invite link,
 * show it once with copy and share buttons, list the links with their state and a revoke
 * button, and list the viewers with a remove button.
 *
 * Owns: the `#share` panel and the one link just created (kept only while the panel is open).
 * Must not: decide access. Hiding this screen from viewers is for tidiness; RLS lets only an
 * admin read or change invites and viewers. Must never store or log a token: only its hash
 * leaves the browser.
 * Depends on: invite-rules.js, error-rules.js, storage/cloud-invites.js, panels.js, dom.js.
 */

import { button, byId, el } from './dom.js';
import { classifyCloudError, cloudErrorMessage } from './error-rules.js';
import {
  DEFAULT_INVITE_USES,
  INVITE_LIFETIME_HOURS,
  INVITE_STATE_TEXT,
  MAX_INVITE_LABEL_CHARS,
  MAX_INVITE_USES,
  MIN_INVITE_USES,
  clampMaxUses,
  cleanLabel,
  formatShortDateTime,
  hashInviteToken,
  inviteLink,
  inviteState,
  makeInviteToken,
} from './invite-rules.js';
import { closePanels } from './panels.js';
import { createInvite, listInvites, listViewers, removeViewer, revokeInvite } from './storage/cloud-invites.js';

/** @typedef {import('./invite-rules.js').InviteRow} InviteRow */
/** @typedef {import('./invite-rules.js').ViewerRow} ViewerRow */

/** The link created in this opening of the panel. Forgotten on close: it cannot be shown again. */
let freshLink = '';
/** @type {InviteRow[]} */
let invites = [];
/** @type {ViewerRow[]} */
let viewers = [];
let loadError = '';
let busy = false;

/**
 * Open the Share panel and load the lists.
 *
 * @returns {Promise<void>} Resolves when the lists are shown.
 * Side effects: closes the other panels, shows `#share`.
 */
export async function openShare() {
  closePanels();
  freshLink = '';
  byId('share').classList.add('on');
  render();
  await reload();
}

/**
 * Close the panel and forget the link that was just shown.
 *
 * @returns {void}
 */
export function closeShare() {
  freshLink = '';
  const panel = byId('share');
  panel.classList.remove('on');
  panel.replaceChildren();
}

/**
 * Read both lists again and redraw.
 *
 * @returns {Promise<void>} Resolves when drawn.
 */
async function reload() {
  try {
    [invites, viewers] = await Promise.all([listInvites(), listViewers()]);
    loadError = '';
  } catch (err) {
    console.warn('Share lists not loaded', err);
    loadError = `הרשימות לא נטענו. ${reasonText(err)}`;
  }
  render();
}

/**
 * Why a request failed, for the owner (error-rules.js).
 *
 * @param {unknown} err The error.
 * @returns {string} Hebrew message.
 */
function reasonText(err) {
  return cloudErrorMessage(classifyCloudError(err, navigator.onLine !== false), 'admin');
}

/**
 * Run an action with the buttons disabled, then reload the lists. Shows a message on failure.
 *
 * @param {() => Promise<void>} action The action.
 * @param {string} failText Hebrew message when it fails.
 * @returns {Promise<void>} Resolves when done.
 */
async function act(action, failText) {
  if (busy) return;
  busy = true;
  render();
  try {
    await action();
  } catch (err) {
    console.warn('Share action failed', err);
    alert(`${failText} ${reasonText(err)}`);
  }
  busy = false;
  await reload();
}

/**
 * Create a link: a new random token, its hash stored in the database, the link shown once.
 *
 * @param {string} labelText What the admin typed as a label.
 * @param {string} maxUsesText What the admin typed as "how many people".
 * @returns {Promise<void>} Resolves when shown.
 */
async function create(labelText, maxUsesText) {
  await act(async () => {
    const token = makeInviteToken();
    await createInvite({
      tokenHash: await hashInviteToken(token),
      label: cleanLabel(labelText),
      maxUses: clampMaxUses(maxUsesText),
    });
    freshLink = inviteLink(location.href, token);
  }, 'הקישור לא נוצר.');
}

/**
 * Copy the fresh link to the clipboard, or select it so the admin can copy by hand.
 *
 * @param {HTMLInputElement} field The read-only field holding the link.
 * @param {HTMLElement} copyButton The button, to confirm with its text.
 * @returns {Promise<void>} Resolves when copied.
 */
async function copyLink(field, copyButton) {
  try {
    await navigator.clipboard.writeText(field.value);
    copyButton.textContent = '✓ הועתק';
  } catch {
    // Older browsers or no permission: select the text so a long press or Ctrl+C copies it.
    field.focus();
    field.select();
    copyButton.textContent = 'סמנו והעתיקו';
  }
}

/**
 * The box with the link just created: shown once, with copy and (on phones) share buttons.
 *
 * @returns {HTMLElement} The box.
 */
function freshLinkBox() {
  const field = /** @type {HTMLInputElement} */ (
    el('input', { id: 'share-link', attrs: { readonly: true, dir: 'ltr' }, props: { value: freshLink } })
  );
  const copyButton = el('button', { id: 'share-copy', className: 'gate-primary', text: '📋 העתקה' });
  copyButton.addEventListener('click', () => copyLink(field, copyButton));
  const canShare = typeof navigator.share === 'function';
  return el('div', { className: 'share-fresh' }, [
    el('p', { text: 'הקישור מוכן. שלחו אותו למי שהזמנתם:' }),
    field,
    el('div', { className: 'row' }, [
      copyButton,
      canShare &&
        button('📤 שליחה', () =>
          navigator.share({ title: 'הזמנה לגלריה', url: freshLink }).catch(() => {
            // The admin closed the share sheet; nothing to do.
          }),
        ),
    ]),
    el('p', {
      className: 'm',
      text: `הקישור מוצג רק עכשיו ולא יוצג שוב. הוא עובד ${INVITE_LIFETIME_HOURS} שעות. אפשר ליצור קישורים נוספים בכל זמן.`,
    }),
  ]);
}

/**
 * The form that creates a link.
 *
 * @returns {HTMLElement} The form.
 */
function createForm() {
  const labelInput = /** @type {HTMLInputElement} */ (
    el('input', {
      id: 'share-label',
      attrs: { maxlength: MAX_INVITE_LABEL_CHARS, placeholder: 'למי? למשל: סבא וסבתא' },
    })
  );
  const usesInput = /** @type {HTMLInputElement} */ (
    el('input', {
      id: 'share-uses',
      attrs: { type: 'number', min: MIN_INVITE_USES, max: MAX_INVITE_USES, step: 1, inputmode: 'numeric' },
      props: { value: String(DEFAULT_INVITE_USES) },
    })
  );
  const form = el('form', { className: 'share-form', attrs: { novalidate: true } }, [
    el('label', {}, ['שם לקישור (לא חובה) ', labelInput]),
    el('label', {}, ['כמה אנשים יכולים להיכנס בו ', usesInput]),
    el('button', {
      id: 'share-create',
      className: 'gate-primary',
      text: '🔗 יצירת קישור הזמנה',
      attrs: { type: 'submit', disabled: busy },
    }),
  ]);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    create(labelInput.value, usesInput.value);
  });
  return form;
}

/**
 * The list of links, newest first, each with its state and a revoke button while active.
 *
 * @returns {HTMLElement} The list.
 */
function invitesList() {
  if (!invites.length) return el('p', { className: 'm', text: 'עדיין לא נוצרו קישורים.' });
  const now = Date.now();
  return el(
    'div',
    { id: 'share-invites' },
    invites.map((invite) => {
      const stateNow = inviteState(invite, now);
      return el('div', { className: 'share-row', attrs: { 'data-state': stateNow } }, [
        el('div', {}, [
          el('b', { text: invite.label || 'ללא שם' }),
          el('span', { className: 'share-state', text: ' · ' + INVITE_STATE_TEXT[stateNow] }),
          el('div', {
            className: 'm',
            text:
              `נוצר ${formatShortDateTime(invite.created_at)} · עד ${formatShortDateTime(invite.expires_at)} · ` +
              `נכנסו ${invite.uses} מתוך ${invite.max_uses}`,
          }),
        ]),
        stateNow === 'active' &&
          el('button', {
            text: 'ביטול',
            attrs: { disabled: busy },
            on: {
              click: () => {
                if (confirm(`לבטל את הקישור "${invite.label || 'ללא שם'}"? מי שכבר נכנס בו נשאר.`)) {
                  act(() => revokeInvite(invite.id), 'הקישור לא בוטל.');
                }
              },
            },
          }),
      ]);
    }),
  );
}

/**
 * The list of viewers, active first, each with how they came in and a remove button.
 *
 * @returns {HTMLElement} The list.
 */
function viewersList() {
  if (!viewers.length) return el('p', { className: 'm', text: 'עדיין אין צופים.' });
  const labelOf = new Map(invites.map((invite) => [invite.id, invite.label || 'ללא שם']));
  const sorted = [...viewers].sort((a, b) => Number(a.revoked) - Number(b.revoked));
  return el(
    'div',
    { id: 'share-viewers' },
    sorted.map((viewer) =>
      el('div', { className: 'share-row', attrs: { 'data-state': viewer.revoked ? 'revoked' : 'active' } }, [
        el('div', {}, [
          // An email is left-to-right text inside a right-to-left line; <bdi> keeps it readable.
          el('bdi', { text: viewer.email }),
          viewer.revoked && el('span', { className: 'share-state', text: ' · הוסר' }),
          el('div', {
            className: 'm',
            text:
              `מאז ${formatShortDateTime(viewer.created_at)}` +
              (viewer.added_via && labelOf.has(viewer.added_via) ? ` · דרך "${labelOf.get(viewer.added_via)}"` : ''),
          }),
        ]),
        !viewer.revoked &&
          el('button', {
            text: 'הסרה',
            attrs: { disabled: busy },
            on: {
              click: () => {
                if (confirm(`להסיר את ${viewer.email}? הגישה נחסמת מיד. כדי לחזור יצטרכו קישור הזמנה חדש.`)) {
                  act(() => removeViewer(viewer.email), 'הצופה לא הוסר.');
                }
              },
            },
          }),
      ]),
    ),
  );
}

/**
 * Draw the whole panel from the module's current data.
 *
 * @returns {void}
 * Side effects: replaces the children of `#share`.
 */
function render() {
  const panel = byId('share');
  if (!panel.classList.contains('on')) return;
  panel.replaceChildren(
    el('b', { text: '🔗 שיתוף הגלריה' }),
    el('p', {
      className: 'm',
      text: 'צרו קישור הזמנה ושלחו אותו. מי שנכנס בקישור ומתחבר עם Google או עם קוד למייל יוכל לצפות בגלריה, בלי לשנות דבר.',
    }),
    freshLink ? freshLinkBox() : createForm(),
    freshLink &&
      button('יצירת קישור נוסף', () => {
        freshLink = '';
        render();
      }),
    loadError && el('p', { className: 'gate-error', text: loadError }),
    el('h3', { text: 'קישורים' }),
    invitesList(),
    el('h3', { text: 'צופים' }),
    viewersList(),
    el('p', {}, [button('סגור', closeShare)]),
  );
}
