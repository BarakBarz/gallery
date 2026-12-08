// Unit tests for site/src/error-rules.js (error classification, Hebrew messages, storage quota).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  HEAVY_VISIT_BYTES,
  checkStorageRoom,
  classifyCloudError,
  cloudErrorMessage,
  quotaWarnings,
  saveErrorText,
  viewerErrorText,
} from '../../site/src/error-rules.js';

const MB = 1024 * 1024;
const GB = 1024 * MB;

test('a device without internet is offline, whatever the error says', () => {
  assert.equal(classifyCloudError({ status: 402 }, false), 'offline');
  assert.equal(classifyCloudError(new TypeError('Failed to fetch'), false), 'offline');
});

test('no answer at all while online means the server is unreachable or asleep', () => {
  assert.equal(classifyCloudError(new TypeError('Failed to fetch')), 'unavailable');
  assert.equal(classifyCloudError(new TypeError('Load failed')), 'unavailable');
  // postgrest-js turns a failed fetch into an error with status 0 and this message.
  assert.equal(classifyCloudError({ message: 'TypeError: Failed to fetch', status: 0 }), 'unavailable');
  assert.equal(classifyCloudError({ message: 'FetchError: socket hang up' }), 'unavailable');
});

test('server errors and a paused project are unavailable', () => {
  assert.equal(classifyCloudError({ message: 'boom', status: 500 }), 'unavailable');
  assert.equal(classifyCloudError({ status: 503 }), 'unavailable');
  assert.equal(classifyCloudError({ status: 540, message: 'Project paused' }), 'unavailable');
});

test('a restricted project (free quota exceeded) is quota', () => {
  assert.equal(classifyCloudError({ status: 402 }), 'quota');
  assert.equal(
    classifyCloudError({ message: 'Service for this project is restricted due to: exceed_egress_quota' }),
    'quota',
  );
  assert.equal(classifyCloudError(Object.assign(new Error('Download failed (402)'), { status: 402 })), 'quota');
});

test('one file too large', () => {
  assert.equal(
    classifyCloudError({ statusCode: '413', message: 'The object exceeded the maximum allowed size' }),
    'too_large',
  );
  assert.equal(classifyCloudError({ status: 400, statusCode: '413', error: 'Payload too large' }), 'too_large');
});

test('an expired sign-in is session', () => {
  assert.equal(classifyCloudError({ status: 401, message: 'JWT expired' }), 'session');
  assert.equal(classifyCloudError({ code: 'PGRST301', message: 'JWT expired' }), 'session');
  assert.equal(classifyCloudError({ message: 'Invalid Refresh Token: Refresh Token Not Found' }), 'session');
});

test('refusals by the database are denied', () => {
  assert.equal(
    classifyCloudError({ code: '42501', message: 'permission denied for table gallery', status: 403 }),
    'denied',
  );
  // Storage answers 400 with the real status as text in statusCode.
  assert.equal(
    classifyCloudError({ status: 400, statusCode: '403', message: 'new row violates row-level security policy' }),
    'denied',
  );
});

test('rate limits are busy', () => {
  assert.equal(classifyCloudError({ status: 429 }), 'busy');
  assert.equal(classifyCloudError({ message: 'email rate limit exceeded' }), 'busy');
});

test('anything else is unknown, including odd values', () => {
  assert.equal(classifyCloudError({ status: 400, message: 'bad request' }), 'unknown');
  assert.equal(classifyCloudError(null), 'unknown');
  assert.equal(classifyCloudError(undefined), 'unknown');
  assert.equal(classifyCloudError('weird'), 'unknown');
});

test('messages are Hebrew, and only the owner is sent to the Supabase dashboard', () => {
  const kinds = /** @type {const} */ ([
    'offline',
    'unavailable',
    'quota',
    'too_large',
    'session',
    'denied',
    'busy',
    'unknown',
  ]);
  for (const kind of kinds) {
    for (const audience of /** @type {const} */ (['admin', 'viewer', 'anyone'])) {
      const text = cloudErrorMessage(kind, audience);
      assert.match(text, /[א-ת]/, `${kind}/${audience}`);
      if (audience !== 'admin') assert.doesNotMatch(text, /Restore|Usage|לוח הבקרה/, `${kind}/${audience}`);
    }
  }
  assert.match(cloudErrorMessage('unavailable', 'admin'), /Restore/);
  assert.match(cloudErrorMessage('quota', 'admin'), /Usage/);
  assert.equal(cloudErrorMessage('offline'), cloudErrorMessage('offline', 'viewer'));
});

test('short marks for saves and for viewers', () => {
  assert.match(saveErrorText('offline'), /אין חיבור/);
  assert.match(saveErrorText('quota'), /המכסה/);
  assert.match(saveErrorText('unknown'), /מנסה שוב/);
  assert.match(viewerErrorText('offline', true), /העותק שבמכשיר/);
  assert.match(viewerErrorText('offline', false), /אין חיבור/);
  assert.match(viewerErrorText('unavailable', true), /לא עונה.*העותק/);
  assert.match(viewerErrorText('quota', false), /מכסה/);
});

test('an upload that would pass the free storage is refused; close to it, a warning', () => {
  assert.deepEqual(checkStorageRoom(100 * MB, 10 * MB, GB), { ok: true, message: '' });
  const near = checkStorageRoom(800 * MB, 30 * MB, GB);
  assert.equal(near.ok, true);
  assert.match(near.message, /כמעט מלא \(81%/);
  const over = checkStorageRoom(1000 * MB, 30 * MB, GB);
  assert.equal(over.ok, false);
  assert.match(over.message, /אין מספיק מקום/);
  // Exactly at the limit still fits.
  assert.equal(checkStorageRoom(GB - MB, MB, GB).ok, true);
});

test('settings warnings for a full storage and a heavy first visit', () => {
  assert.deepEqual(quotaWarnings(10 * MB, 10 * MB, GB), []);
  assert.equal(quotaWarnings(900 * MB, 10 * MB, GB).length, 1);
  assert.match(quotaWarnings(1100 * MB, 10 * MB, GB)[0], /יותר מהמקום החינמי/);
  const heavy = quotaWarnings(10 * MB, HEAVY_VISIT_BYTES + 1, GB);
  assert.equal(heavy.length, 1);
  assert.match(heavy[0], /ביקור ראשון כבד/);
});
