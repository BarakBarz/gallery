-- Virtual Gallery: what Phase 4 (invites and viewers) needs from the database.
--
-- 1. redeem_invite_status(token): the same redemption as redeem_invite, but it answers WHY a token
--    was refused ('expired', 'full', 'revoked', 'invalid'), so the app can show the right Hebrew
--    message (SPEC.md section 3, step 5). redeem_invite keeps its signature and its true/false
--    answer; it now calls the new function, so both always follow one rule.
-- 2. invites.expires_at defaults to now() + 24 hours, taken from the database clock. The app does
--    not send it, so a wrong clock on the owner's phone cannot make a link live longer or shorter.
--
-- Access is unchanged: both functions are callable by signed-in users only, and the tables keep
-- their RLS policies from 0001_init.sql (admin only for invites and viewers).

alter table public.invites alter column expires_at set default now() + interval '24 hours';

-- Redeem an invite token for the signed-in user's verified email and say how it went.
-- 'ok': the caller is (now) an approved viewer. Any other answer changes nothing.
create or replace function public.redeem_invite_status(p_token text)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_email text := lower(coalesce((select auth.jwt()) ->> 'email', ''));
  v_inv   public.invites%rowtype;
begin
  if v_email = '' then
    return 'no_email';
  end if;
  -- Real tokens are 43 characters (32 random bytes in base64url); anything short is not one.
  if p_token is null or length(p_token) < 20 then
    return 'invalid';
  end if;

  -- for update: two people redeeming the last use at the same moment cannot both get it.
  select * into v_inv
  from public.invites
  where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
  for update;

  if not found then
    return 'invalid';
  end if;
  if v_inv.revoked then
    return 'revoked';
  end if;
  if v_inv.expires_at < now() then
    return 'expired';
  end if;

  -- Already approved: nothing to consume.
  if exists (select 1 from public.viewers where email = v_email and not revoked) then
    return 'ok';
  end if;

  if v_inv.uses >= v_inv.max_uses then
    return 'full';
  end if;

  insert into public.viewers (email, added_via)
  values (v_email, v_inv.id)
  on conflict (email) do update set revoked = false, added_via = excluded.added_via;

  update public.invites set uses = uses + 1 where id = v_inv.id;
  return 'ok';
end;
$$;

-- Same signature and answer as in 0001_init.sql; one rule, kept in redeem_invite_status.
create or replace function public.redeem_invite(p_token text)
returns boolean
language sql security definer
set search_path = ''
as $$
  select public.redeem_invite_status(p_token) = 'ok'
$$;

revoke all on function public.redeem_invite_status(text) from public, anon;
grant execute on function public.redeem_invite_status(text) to authenticated;

comment on function public.redeem_invite_status(text) is 'Turns a valid invite token into viewer access for the caller''s verified email and answers ok, expired, full, revoked, invalid or no_email. Only ok changes anything. Does not consume a use for someone already approved; a removed viewer is restored by a new valid token.';
comment on function public.redeem_invite(text) is 'True when redeem_invite_status answers ok. Kept for callers of the first version; same rule.';
comment on column public.invites.expires_at is 'When the link stops working. Defaults to 24 hours after creation, by the database clock.';
