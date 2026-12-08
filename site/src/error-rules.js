// @ts-check
/**
 * @file Pure rules that turn a failed cloud request into a plain Hebrew message (Phase 5): what
 * went wrong (no internet, server asleep or down, free quota used up, file too large, sign-in
 * expired, no permission, too many requests) and what the reader can do about it. Also the
 * storage quota warnings shown to the owner before an upload.
 *
 * Owns: error classification and the wording of error and quota messages. No network, no DOM,
 * so it is unit tested (tests/unit/error-rules.test.js).
 * Must not: decide access or retry anything; callers keep their own retry logic.
 * Depends on: nothing.
 *
 * The errors come from supabase-js (PostgrestError, StorageApiError, AuthError), from `fetch`
 * (TypeError on a network failure) or from our own code (an Error with a `status`). Their shapes
 * differ, so only `status`, `statusCode`, `code`, `name`, `error` and `message` are read, all optional.
 */

/**
 * @typedef {'offline'|'unavailable'|'quota'|'too_large'|'session'|'denied'|'busy'|'unknown'} CloudErrorKind
 * offline: this device has no internet. unavailable: the server did not answer or answered 5xx
 * (also a paused free project). quota: Supabase restricts the project because a free quota was
 * exceeded (HTTP 402). too_large: one file over a limit. session: the sign-in expired.
 * denied: the database refused (RLS or grants). busy: rate limited. unknown: anything else.
 */

/**
 * @typedef {'admin'|'viewer'|'anyone'} Audience Who reads the message. Only the owner (admin) can
 * fix server-side problems, so only they get the Supabase dashboard advice; 'anyone' is the
 * sign-in gate, before the role is known.
 */

/** Share of the free storage at which the owner is warned (CLAUDE.md hard rule 4: 1 GB). */
export const STORAGE_WARN_SHARE = 0.8;
/** A new visitor downloading more than this is worth a warning, bytes (5 GB / 50 visits). */
export const HEAVY_VISIT_BYTES = 100 * 1024 * 1024;

/**
 * Classify a failed cloud request.
 *
 * @param {unknown} err The thrown value or the `error` of a supabase-js answer.
 * @param {boolean} [online] `navigator.onLine`; false means this device itself is offline.
 * @returns {CloudErrorKind} What went wrong.
 */
export function classifyCloudError(err, online = true) {
  if (!online) return 'offline';
  const e =
    /** @type {{status?: unknown, statusCode?: unknown, code?: unknown, message?: unknown, name?: unknown, error?: unknown}} */ (
      err && typeof err === 'object' ? err : {}
    );
  // Storage errors answer HTTP 400 and carry the real status as text in `statusCode`; read both.
  const statuses = [Number(e.status) || 0, Number(e.statusCode) || 0];
  /**
   * Whether either status matches.
   *
   * @param {(value: number) => boolean} test Condition on one status.
   * @returns {boolean} True when one matches.
   */
  const statusIs = (test) => statuses.some(test);
  const code = String(e.code || '');
  const text = [e.name, e.error, e.message, typeof err === 'string' ? err : ''].filter(Boolean).join(' ');

  // Supabase answers 402 with "exceed_..._quota" violations once a free project is restricted.
  if (statusIs((value) => value === 402) || /exceed_\w*quota|quota exceeded|restricted/i.test(text)) return 'quota';
  if (
    statusIs((value) => value === 413) ||
    /EntityTooLarge|maximum allowed size|payload too large|too large/i.test(text)
  ) {
    return 'too_large';
  }
  // PGRST301/303: the API could not use the sign-in token (expired or malformed).
  if (
    statusIs((value) => value === 401) ||
    code === 'PGRST301' ||
    code === 'PGRST303' ||
    /jwt expired|invalid jwt|refresh token/i.test(text)
  ) {
    return 'session';
  }
  if (
    statusIs((value) => value === 403) ||
    code === '42501' ||
    /row-level security|permission denied|unauthorized/i.test(text)
  ) {
    return 'denied';
  }
  if (statusIs((value) => value === 429) || /rate limit|too many requests|SlowDown/i.test(text)) return 'busy';
  // 540 is what a paused Supabase project answers; 5xx is a server or gateway problem.
  if (statusIs((value) => value >= 500) || /paused/i.test(text)) return 'unavailable';
  // fetch rejects with a TypeError ("Failed to fetch", "Load failed", "NetworkError ...") when no
  // answer came at all. The device is online, so the server is unreachable (or asleep).
  if (/failed to fetch|fetcherror|load failed|networkerror|network request failed|fetch failed/i.test(text)) {
    return 'unavailable';
  }
  return 'unknown';
}

/** Messages per kind and audience. A missing audience falls back to 'anyone'. */
const MESSAGES = /** @type {Record<CloudErrorKind, Partial<Record<Audience, string>> & {anyone: string}>} */ ({
  offline: { anyone: 'אין חיבור לאינטרנט. נסו שוב כשהחיבור יחזור.' },
  unavailable: {
    anyone:
      'השרת של הגלריה לא עונה. נסו שוב בעוד כמה דקות. אם זה נמשך, ספרו לבעל הגלריה (ייתכן שהשרת הושהה אחרי שבוע בלי שימוש).',
    admin:
      'השרת של הגלריה לא עונה. אם זה נמשך יותר מכמה דקות, ייתכן שהפרויקט ב-Supabase הושהה אחרי שבוע בלי שימוש: היכנסו ללוח הבקרה של Supabase, פתחו את הפרויקט ולחצו Restore.',
    viewer: 'השרת של הגלריה לא עונה כרגע. נסו שוב מאוחר יותר, ואם זה נמשך ספרו לבעל הגלריה.',
  },
  quota: {
    anyone: 'הגלריה הגיעה למכסה החינמית שלה החודש. נסו שוב מאוחר יותר, או ספרו לבעל הגלריה.',
    admin:
      'נגמרה המכסה החינמית של Supabase (מקום אחסון, או הורדות החודש). אפשר למחוק יצירות כבדות, או לחכות לתחילת החודש הבא. הפירוט בלוח הבקרה של Supabase, בעמוד Usage.',
  },
  too_large: { anyone: 'הקובץ גדול מהמותר.' },
  session: { anyone: 'פג תוקף הכניסה. צאו מהחשבון (⚙️, יציאה) והיכנסו שוב.' },
  denied: {
    anyone: 'אין הרשאה לפעולה הזאת.',
    admin: 'השרת סירב לפעולה. ייתכן שהחשבון הזה כבר לא מוגדר כמנהל, או שחסר עדכון למסד הנתונים.',
  },
  busy: { anyone: 'נשלחו יותר מדי בקשות בזמן קצר. חכו דקה ונסו שוב.' },
  unknown: { anyone: 'משהו השתבש. בדקו את החיבור לאינטרנט ונסו שוב.' },
});

/**
 * The Hebrew message for an error kind.
 *
 * @param {CloudErrorKind} kind From classifyCloudError.
 * @param {Audience} [audience] Who reads it.
 * @returns {string} A sentence or two: what happened and what to do.
 */
export function cloudErrorMessage(kind, audience = 'anyone') {
  const options = MESSAGES[kind] || MESSAGES.unknown;
  return options[audience] || options.anyone;
}

/**
 * Short text for the owner's `#sync` mark after a failed save. Saves are retried by themselves,
 * so the mark says why it is waiting; tapping it shows the full message.
 *
 * @param {CloudErrorKind} kind From classifyCloudError.
 * @returns {string} One short line.
 */
export function saveErrorText(kind) {
  switch (kind) {
    case 'offline':
      return '⚠ אין חיבור. השינויים נשמרים במכשיר';
    case 'unavailable':
      return '⚠ השרת לא עונה. מנסה שוב';
    case 'quota':
      return '⚠ המכסה החינמית נגמרה. לא נשמר';
    case 'session':
      return '⚠ פג תוקף הכניסה. לא נשמר';
    case 'denied':
      return '⚠ השרת סירב לשמור';
    default:
      return '⚠ לא נשמר, מנסה שוב';
  }
}

/**
 * Short text for a viewer's `#sync` mark when the gallery could not be read.
 *
 * @param {CloudErrorKind} kind From classifyCloudError.
 * @param {boolean} hasDeviceCopy Whether this device's copy is on screen instead.
 * @returns {string} One short line.
 */
export function viewerErrorText(kind, hasDeviceCopy) {
  const shown = hasDeviceCopy ? '. מוצג העותק שבמכשיר' : '';
  switch (kind) {
    case 'offline':
      return hasDeviceCopy ? '⚠ אין חיבור. מוצג העותק שבמכשיר' : '⚠ אין חיבור לגלריה';
    case 'quota':
      return '⚠ הגלריה הגיעה למכסה החודשית' + shown;
    case 'session':
      return '⚠ פג תוקף הכניסה. צאו והיכנסו שוב';
    default:
      return '⚠ השרת של הגלריה לא עונה' + shown;
  }
}

/**
 * @typedef {object} StorageCheck
 * @property {boolean} ok False means the upload would go over the free storage: refuse it.
 * @property {string} message Hebrew text; empty when nothing needs saying.
 */

/**
 * Check an upload against the free storage before sending it. The server would refuse or
 * restrict the project only after the fact, so a clear message up front is kinder.
 *
 * @param {number} usedBytes What the works already take (files and thumbnails).
 * @param {number} addBytes What this upload adds (an estimate for images, which shrink first).
 * @param {number} limitBytes The free storage, bytes.
 * @returns {StorageCheck} Whether it fits, and a warning when it gets close.
 */
export function checkStorageRoom(usedBytes, addBytes, limitBytes) {
  const after = usedBytes + addBytes;
  if (after > limitBytes) {
    return {
      ok: false,
      message: `אין מספיק מקום בענן החינמי (תפוס ${percent(usedBytes, limitBytes)}). מחקו יצירות שלא צריך, או פשטו את הסריקות הכבדות.`,
    };
  }
  if (after > limitBytes * STORAGE_WARN_SHARE) {
    return { ok: true, message: `הענן החינמי כמעט מלא (${percent(after, limitBytes)} אחרי ההעלאה).` };
  }
  return { ok: true, message: '' };
}

/**
 * Warnings for the settings panel about the free plan's limits, empty when all is well.
 *
 * @param {number} usedBytes What the works take in storage.
 * @param {number} visitBytes What a new visitor downloads walking through every room.
 * @param {number} storageLimitBytes Free storage.
 * @returns {string[]} Hebrew warnings, most urgent first.
 */
export function quotaWarnings(usedBytes, visitBytes, storageLimitBytes) {
  /** @type {string[]} */
  const warnings = [];
  if (usedBytes > storageLimitBytes) {
    warnings.push('⚠ הקבצים תופסים יותר מהמקום החינמי. מחקו יצירות כבדות, אחרת Supabase עלול להגביל את הגלריה.');
  } else if (usedBytes > storageLimitBytes * STORAGE_WARN_SHARE) {
    warnings.push(`⚠ הענן החינמי כמעט מלא (${percent(usedBytes, storageLimitBytes)}).`);
  }
  if (visitBytes > HEAVY_VISIT_BYTES) {
    warnings.push('⚠ ביקור ראשון כבד. כל צופה חדש מוריד הרבה, וזה נספר במכסה החודשית. כדאי לפשט את הסריקות הכבדות.');
  }
  return warnings;
}

/**
 * A share as a whole percent, e.g. "83%".
 *
 * @param {number} part Bytes.
 * @param {number} whole Bytes, more than 0.
 * @returns {string} Percent text.
 */
function percent(part, whole) {
  return `${Math.round((part / whole) * 100)}%`;
}
