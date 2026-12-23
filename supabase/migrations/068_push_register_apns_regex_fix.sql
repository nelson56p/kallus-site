-- 068_push_register_apns_regex_fix (v124): Postgres regex bounds max out at 255, so the 066 check
-- t !~ '^[0-9a-f]{32,256}$' raised "invalid repetition count(s)" on every call and native iOS devices
-- could never register. Validate hex characters and length separately (32..256).
create or replace function public.push_register_apns(p_token text, p_env text default 'production'::text)
returns boolean
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare me uuid := auth.uid(); t text := lower(btrim(coalesce(p_token, '')));
begin
  if me is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  if t !~ '^[0-9a-f]+$' or length(t) < 32 or length(t) > 256 or coalesce(p_env, 'production') not in ('production', 'sandbox') then
    raise exception 'Invalid device token' using errcode = '22023';
  end if;
  insert into notification_prefs (user_id) values (me) on conflict (user_id) do nothing;
  insert into push_subscriptions as s (user_id, platform, apns_token, apns_env)
    values (me, 'apns', t, coalesce(p_env, 'production'))
  on conflict (apns_token) where apns_token is not null do update
    set user_id = excluded.user_id, apns_env = excluded.apns_env, fail_count = 0, updated_at = now();
  return true;
end $function$;
revoke execute on function public.push_register_apns(text, text) from public, anon;
grant execute on function public.push_register_apns(text, text) to authenticated, service_role;
