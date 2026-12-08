// @ts-check
/**
 * @file Cloud adapter for invites and viewers (Phase 4): create, list and revoke invite links,
 * list and remove viewers, and redeem a token.
 *
 * Owns: every Supabase call about `public.invites`, `public.viewers` and `redeem_invite_status`.
 * Must not: build UI, keep state, or decide access. RLS lets only an admin read or change
 * invites and viewers; anyone else simply gets no rows or an error (docs/SECURITY.md).
 * Never sends or reads a token in a URL: the token goes only in the body of the redeem request.
 * Depends on: storage/cloud-auth.js (the client), invite-rules.js, the network.
 */

import { parseRedeemReason } from '../invite-rules.js';
import { getClient, requestError } from './cloud-auth.js';

/** @typedef {import('../invite-rules.js').InviteRow} InviteRow */
/** @typedef {import('../invite-rules.js').ViewerRow} ViewerRow */
/** @typedef {import('../invite-rules.js').RedeemReason} RedeemReason */

/** Columns the admin's list needs. Never `token_hash`: the app has no use for it after creating. */
const INVITE_COLUMNS = 'id, label, created_at, expires_at, max_uses, uses, revoked';

/**
 * Store a new invite. Only the hash is sent; the database sets the 24-hour expiry itself.
 *
 * @param {{tokenHash: string, label: string|null, maxUses: number}} invite Hash, label and limit.
 * @returns {Promise<InviteRow>} The stored invite.
 * @throws {Error} On a network or permission error.
 */
export async function createInvite(invite) {
  const { data, error, status } = await getClient()
    .from('invites')
    .insert({ token_hash: invite.tokenHash, label: invite.label, max_uses: invite.maxUses })
    .select(INVITE_COLUMNS)
    .single();
  if (error) throw requestError(error, status);
  return /** @type {InviteRow} */ (data);
}

/**
 * Every invite, newest first.
 *
 * @returns {Promise<InviteRow[]>} Rows.
 * @throws {Error} On a network or permission error.
 */
export async function listInvites() {
  const { data, error, status } = await getClient()
    .from('invites')
    .select(INVITE_COLUMNS)
    .order('created_at', { ascending: false });
  if (error) throw requestError(error, status);
  return /** @type {InviteRow[]} */ (data || []);
}

/**
 * Cancel an invite. People already admitted by it stay viewers.
 *
 * @param {string} id Invite id.
 * @returns {Promise<void>} Resolves when stored.
 * @throws {Error} On a network or permission error.
 */
export async function revokeInvite(id) {
  const { error, status } = await getClient().from('invites').update({ revoked: true }).eq('id', id);
  if (error) throw requestError(error, status);
}

/**
 * Every viewer, removed ones included, newest first.
 *
 * @returns {Promise<ViewerRow[]>} Rows.
 * @throws {Error} On a network or permission error.
 */
export async function listViewers() {
  const { data, error, status } = await getClient()
    .from('viewers')
    .select('email, added_via, created_at, revoked')
    .order('created_at', { ascending: false });
  if (error) throw requestError(error, status);
  return /** @type {ViewerRow[]} */ (data || []);
}

/**
 * Remove a viewer. The row stays with `revoked = true`, so only a new link lets them back in
 * (SPEC.md section 3, step 8). Takes effect at their next database request.
 *
 * @param {string} email Lower-case email.
 * @returns {Promise<void>} Resolves when stored.
 * @throws {Error} On a network or permission error.
 */
export async function removeViewer(email) {
  const { error, status } = await getClient().from('viewers').update({ revoked: true }).eq('email', email);
  if (error) throw requestError(error, status);
}

/**
 * Redeem an invite token for the signed-in user (POST body, never the URL).
 *
 * @param {string} token The token from the link.
 * @returns {Promise<RedeemReason>} 'ok', or why it was refused.
 * @throws {Error} On a network error (the token is kept, so the visitor can try again).
 */
export async function redeemInvite(token) {
  const { data, error, status } = await getClient().rpc('redeem_invite_status', { p_token: token });
  if (error) throw requestError(error, status);
  return parseRedeemReason(data);
}
