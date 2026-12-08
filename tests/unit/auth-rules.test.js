// Unit tests for site/src/auth-rules.js (backend config, sign-in input checks, roles, URL cleanup).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  authErrorFromUrl,
  authErrorMessage,
  isPlausibleCode,
  isPlausibleEmail,
  normalizeCode,
  normalizeEmail,
  parseRole,
  readBackendConfig,
  urlWithoutAuthParams,
} from '../../site/src/auth-rules.js';

test('missing or empty config means local-only mode', () => {
  assert.equal(readBackendConfig(undefined), null);
  assert.equal(readBackendConfig({ supabaseUrl: '', supabaseAnonKey: '' }), null);
  assert.equal(readBackendConfig({ supabaseUrl: 'https://x.supabase.co', supabaseAnonKey: '  ' }), null);
  assert.equal(readBackendConfig({ supabaseUrl: 'https://x.supabase.co' }), null);
});

test('a filled config is trimmed and loses a trailing slash', () => {
  assert.deepEqual(readBackendConfig({ supabaseUrl: ' https://x.supabase.co/ ', supabaseAnonKey: ' key ' }), {
    supabaseUrl: 'https://x.supabase.co',
    supabaseAnonKey: 'key',
  });
});

test('emails are compared lower-case, as in the database', () => {
  assert.equal(normalizeEmail('  Dana@Example.COM '), 'dana@example.com');
  assert.ok(isPlausibleEmail('dana@example.com'));
  assert.ok(!isPlausibleEmail('dana@example'));
  assert.ok(!isPlausibleEmail('dana example.com'));
  assert.ok(!isPlausibleEmail(''));
});

test('codes keep only digits and must have 6 to 10 of them', () => {
  assert.equal(normalizeCode(' 123-456 '), '123456');
  assert.ok(isPlausibleCode('123456'));
  assert.ok(isPlausibleCode('12345678'));
  assert.ok(!isPlausibleCode('12345'));
  assert.ok(!isPlausibleCode('12345678901'));
});

test('anything but admin or viewer means no access', () => {
  assert.equal(parseRole('admin'), 'admin');
  assert.equal(parseRole('viewer'), 'viewer');
  assert.equal(parseRole('none'), 'none');
  assert.equal(parseRole('ADMIN'), 'none');
  assert.equal(parseRole(null), 'none');
  assert.equal(parseRole({ role: 'admin' }), 'none');
});

test('sign-in leftovers are removed from the address, other parts kept', () => {
  assert.equal(
    urlWithoutAuthParams('https://a.github.io/gallery/?code=abc&x=1#invite=tok'),
    'https://a.github.io/gallery/?x=1#invite=tok',
  );
  assert.equal(urlWithoutAuthParams('https://a.github.io/gallery/?code=abc'), 'https://a.github.io/gallery/');
  assert.equal(
    urlWithoutAuthParams('https://a.github.io/gallery/#error=access_denied'),
    'https://a.github.io/gallery/',
  );
  assert.equal(urlWithoutAuthParams('https://a.github.io/gallery/'), 'https://a.github.io/gallery/');
});

test('a provider error in the address is found in the query or the fragment', () => {
  assert.equal(
    authErrorFromUrl('https://a.io/?error=access_denied&error_description=User+cancelled'),
    'User cancelled',
  );
  assert.equal(authErrorFromUrl('https://a.io/#error=server_error'), 'server_error');
  assert.equal(authErrorFromUrl('https://a.io/?code=abc'), null);
});

test('auth errors become Hebrew messages', () => {
  assert.match(authErrorMessage({ status: 429 }), /יותר מדי/);
  assert.match(authErrorMessage({ code: 'over_email_send_rate_limit' }), /יותר מדי/);
  assert.match(authErrorMessage({ code: 'otp_expired', status: 403 }), /הקוד שגוי/);
  assert.match(authErrorMessage({ code: 'email_address_invalid' }), /המייל/);
  assert.match(authErrorMessage(null), /משהו השתבש/);
});
