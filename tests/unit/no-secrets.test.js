// SPEC.md section 9, check 7: no service_role key anywhere in the repository or the built site.
// The site is published as it is (no build step), so scanning every tracked file covers both.
// Looks for the key shapes Supabase issues, not for the word "service_role", which the docs use.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const ROOT = new URL('../../', import.meta.url);
/** A JWT: three base64url parts; Supabase's legacy keys are JWTs. */
const JWT_PATTERN = /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;
/** Supabase's newer secret keys. */
const SECRET_KEY_PATTERN = /sb_secret_[A-Za-z0-9_-]{8,}/g;

/**
 * Every file git tracks, plus new files not yet added (so the test also guards work in progress).
 *
 * @returns {string[]} Paths relative to the repository root.
 */
function repositoryFiles() {
  const output = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  return output.split('\0').filter(Boolean);
}

/**
 * The role inside a JWT's payload, or null when it is not readable.
 *
 * @param {string} jwt The token.
 * @returns {string|null} The `role` claim.
 */
function jwtRole(jwt) {
  try {
    const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
    return typeof payload.role === 'string' ? payload.role : null;
  } catch {
    return null;
  }
}

test('no service_role key or secret key in any file of the repository or the site', () => {
  /** @type {string[]} */
  const found = [];
  for (const path of repositoryFiles()) {
    let text;
    try {
      text = readFileSync(new URL(path, ROOT), 'utf8');
    } catch {
      continue; // deleted in the working tree
    }
    if (SECRET_KEY_PATTERN.test(text)) found.push(`${path}: sb_secret_ key`);
    SECRET_KEY_PATTERN.lastIndex = 0;
    for (const jwt of text.match(JWT_PATTERN) || []) {
      if (jwtRole(jwt) === 'service_role') found.push(`${path}: service_role JWT`);
    }
  }
  assert.deepEqual(found, []);
});

test('the site config key is empty, a publishable key, or an anon JWT', () => {
  const config = readFileSync(new URL('site/config.js', ROOT), 'utf8');
  const key = /supabaseAnonKey:\s*'([^']*)'/.exec(config);
  assert.ok(key, 'supabaseAnonKey not found in site/config.js');
  const value = key[1];
  assert.ok(
    value === '' || value.startsWith('sb_publishable_') || jwtRole(value) === 'anon',
    'site/config.js must hold only the public (anon or publishable) key',
  );
});
