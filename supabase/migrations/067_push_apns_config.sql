-- 067_push_apns_config (v124): native iOS APNs support for kallus-push.
-- NOT APPLIED YET. Apply after Preston provides the APNs .p8 key + Key ID.
-- 066 already created push_subscriptions.apns_token / apns_env, push_register_apns(p_token, p_env),
-- and push_targets() returning apns_env; push_gone/push_fail/push_ok already match apns_token too.
-- This migration adds: APNs secrets in push_config(), explicit *_apns service RPCs, and push_unregister_apns()
-- for toggle-off / sign-out from the native app.
-- Secrets: the APNs .p8 and Key ID are stored ONLY in Supabase Vault (push_apns_key, push_apns_key_id).
-- Nothing secret is stored in this file.

-- 1. Vault placeholders (created only if missing; real values are set afterwards with vault.update_secret) -----
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'push_apns_key') then
    perform vault.create_secret('<APNS_P8_PEM>', 'push_apns_key', 'Kallus APNs auth key (.p8, PKCS#8 PEM)');
  end if;
  if not exists (select 1 from vault.secrets where name = 'push_apns_key_id') then
    perform vault.create_secret('<APNS_KEY_ID>', 'push_apns_key_id', 'Kallus APNs auth key ID (10 chars)');
  end if;
end $$;

-- 2. push_config(): add APNs fields (service_role only, unchanged grants) ------------------------------------
create or replace function public.push_config()
returns jsonb language sql security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'hook', (select decrypted_secret from vault.decrypted_secrets where name = 'push_hook_secret'),
    'vapid_private', (select decrypted_secret from vault.decrypted_secrets where name = 'push_vapid_private'),
    'vapid_public', (select decrypted_secret from vault.decrypted_secrets where name = 'push_vapid_public'),
    'vapid_subject', 'mailto:support@kallus.app',
    'apns_key', (select decrypted_secret from vault.decrypted_secrets where name = 'push_apns_key'),
    'apns_key_id', (select decrypted_secret from vault.decrypted_secrets where name = 'push_apns_key_id'),
    'apns_team_id', '25Q6XCN5YL',
    'apns_bundle_id', 'com.kallus.app')
$$;
revoke execute on function public.push_config() from public, anon, authenticated;
grant execute on function public.push_config() to service_role;

-- 3. service_role-only APNs delivery bookkeeping -------------------------------------------------------------
create or replace function public.push_gone_apns(p_token text)
returns void language sql security definer set search_path = public, pg_temp as $$
  delete from push_subscriptions where platform = 'apns' and apns_token = lower(btrim(coalesce(p_token, '')))
$$;

create or replace function public.push_fail_apns(p_token text)
returns void language sql security definer set search_path = public, pg_temp as $$
  update push_subscriptions set fail_count = fail_count + 1, last_fail_at = now()
    where platform = 'apns' and apns_token = lower(btrim(coalesce(p_token, '')));
  delete from push_subscriptions
    where platform = 'apns' and apns_token = lower(btrim(coalesce(p_token, ''))) and fail_count >= 10;
$$;

create or replace function public.push_ok_apns(p_token text)
returns void language sql security definer set search_path = public, pg_temp as $$
  update push_subscriptions set fail_count = 0, last_ok_at = now()
    where platform = 'apns' and apns_token = lower(btrim(coalesce(p_token, '')))
$$;

revoke execute on function public.push_gone_apns(text) from public, anon, authenticated;
revoke execute on function public.push_fail_apns(text) from public, anon, authenticated;
revoke execute on function public.push_ok_apns(text) from public, anon, authenticated;
grant execute on function public.push_gone_apns(text) to service_role;
grant execute on function public.push_fail_apns(text) to service_role;
grant execute on function public.push_ok_apns(text) to service_role;

-- 4. user RPC: remove this device's APNs token (toggle off / sign out) ---------------------------------------
create or replace function public.push_unregister_apns(p_token text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  delete from push_subscriptions
    where platform = 'apns' and user_id = me and apns_token = lower(btrim(coalesce(p_token, '')));
  return true;
end $$;
revoke execute on function public.push_unregister_apns(text) from public, anon;
grant execute on function public.push_unregister_apns(text) to authenticated, service_role;
