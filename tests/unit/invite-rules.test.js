// Unit tests for site/src/invite-rules.js (tokens, hashes, the #invite= link, invite states, messages).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  DEFAULT_INVITE_USES,
  clampMaxUses,
  cleanLabel,
  hashInviteToken,
  inviteLink,
  inviteState,
  isPlausibleToken,
  makeInviteToken,
  parseRedeemReason,
  readInviteFragment,
  redeemMessage,
  toBase64Url,
} from '../../site/src/invite-rules.js';

test('a token is 32 random bytes in base64url: 43 URL-safe characters, never repeated', () => {
  const tokens = new Set();
  for (let i = 0; i < 200; i++) {
    const token = makeInviteToken();
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.ok(isPlausibleToken(token));
    tokens.add(token);
  }
  assert.equal(tokens.size, 200);
});

test('base64url encoding has no padding and no + or /', () => {
  assert.equal(toBase64Url(new Uint8Array([251, 255, 191])), '-_-_');
  assert.equal(toBase64Url(new Uint8Array([1])), 'AQ');
});

test('the hash matches what the database computes: hex SHA-256 of the token text', async () => {
  const token = 'check-token-valid-000000000000000000000';
  assert.equal(await hashInviteToken(token), createHash('sha256').update(token).digest('hex'));
  assert.match(await hashInviteToken(makeInviteToken()), /^[0-9a-f]{64}$/);
});

test('the link carries the token in the fragment only, without the page query', () => {
  const link = inviteLink('https://barakbarz.github.io/gallery/?x=1#old', 'TOKEN_abcdefghijklmnopqrstuv');
  assert.equal(link, 'https://barakbarz.github.io/gallery/#invite=TOKEN_abcdefghijklmnopqrstuv');
  assert.equal(new URL(link).search, '');
});

test('reading the fragment returns the token and the address without it', () => {
  const token = makeInviteToken();
  const read = readInviteFragment(`https://site.example/gallery/?a=1#invite=${token}`);
  assert.equal(read.token, token);
  assert.equal(read.cleanHref, 'https://site.example/gallery/?a=1');
});

test('a malformed invite fragment is removed but gives no token', () => {
  const read = readInviteFragment('https://site.example/#invite=short');
  assert.equal(read.token, null);
  assert.equal(read.cleanHref, 'https://site.example/');
  assert.equal(readInviteFragment('https://site.example/#invite=<script>alert(1)</script>xxxxxxxxxx').token, null);
});

test('other fragments and plain addresses are left alone', () => {
  assert.deepEqual(readInviteFragment('https://site.example/#something'), {
    token: null,
    cleanHref: 'https://site.example/#something',
  });
  assert.deepEqual(readInviteFragment('https://site.example/'), { token: null, cleanHref: 'https://site.example/' });
});

test('max people is a whole number from 1 to 100, 5 by default', () => {
  assert.equal(clampMaxUses(''), DEFAULT_INVITE_USES);
  assert.equal(clampMaxUses('abc'), DEFAULT_INVITE_USES);
  assert.equal(clampMaxUses(undefined), DEFAULT_INVITE_USES);
  assert.equal(clampMaxUses('0'), 1);
  assert.equal(clampMaxUses('-4'), 1);
  assert.equal(clampMaxUses('500'), 100);
  assert.equal(clampMaxUses('7.6'), 8);
  assert.equal(clampMaxUses(12), 12);
});

test('labels are trimmed, collapsed, capped at 60 characters, empty means none', () => {
  assert.equal(cleanLabel('  סבא   וסבתא '), 'סבא וסבתא');
  assert.equal(cleanLabel('   '), null);
  assert.equal(cleanLabel(undefined), null);
  assert.equal(cleanLabel('x'.repeat(80)).length, 60);
});

test('invite state follows the database order: revoked, expired, full, active', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  const base = {
    id: '1',
    label: null,
    created_at: '2026-12-08T10:00:00Z',
    expires_at: '2026-12-09T10:00:00Z',
    max_uses: 5,
    uses: 0,
    revoked: false,
  };
  assert.equal(inviteState(base, now), 'active');
  assert.equal(inviteState({ ...base, uses: 5 }, now), 'full');
  assert.equal(inviteState({ ...base, expires_at: '2026-12-08T11:00:00Z', uses: 5 }, now), 'expired');
  assert.equal(inviteState({ ...base, revoked: true, expires_at: '2026-12-08T11:00:00Z' }, now), 'revoked');
});

test('redeem answers: known reasons pass, anything else is invalid, each has a Hebrew message', () => {
  for (const reason of ['ok', 'expired', 'full', 'revoked', 'invalid', 'no_email']) {
    assert.equal(parseRedeemReason(reason), reason);
  }
  assert.equal(parseRedeemReason(true), 'invalid');
  assert.equal(parseRedeemReason('OK'), 'invalid');
  assert.equal(parseRedeemReason(null), 'invalid');
  for (const reason of /** @type {const} */ (['expired', 'full', 'revoked', 'invalid', 'no_email'])) {
    assert.match(redeemMessage(reason), /[֐-׿]/);
  }
  assert.notEqual(redeemMessage('expired'), redeemMessage('full'));
});
