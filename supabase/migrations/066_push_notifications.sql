-- 066_push_notifications: Web Push backend (v123). Shared with the later native iOS APNs build.
-- Secrets: VAPID keypair + push hook secret live only in Supabase Vault; the kallus-push Edge Function reads them
-- through the service_role-only RPC public.push_config(). Nothing secret is stored in this file.

-- 1. subscriptions (web today, apns later) -----------------------------------------------------------
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  platform text not null default 'web' check (platform in ('web', 'apns')),
  endpoint text,
  p256dh text,
  auth text,
  apns_token text,
  apns_env text check (apns_env is null or apns_env in ('production', 'sandbox')),
  ua text,
  fail_count integer not null default 0,
  last_ok_at timestamptz,
  last_fail_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint push_subscriptions_shape check (
    (platform = 'web' and endpoint is not null and p256dh is not null and auth is not null and apns_token is null
       and endpoint ~ '^https://' and length(endpoint) <= 2048 and length(p256dh) between 80 and 100 and length(auth) between 16 and 64)
    or (platform = 'apns' and apns_token is not null and endpoint is null and length(apns_token) between 32 and 256)
  )
);
create unique index if not exists push_subscriptions_endpoint_key on public.push_subscriptions (endpoint) where endpoint is not null;
create unique index if not exists push_subscriptions_apns_token_key on public.push_subscriptions (apns_token) where apns_token is not null;
create index if not exists push_subscriptions_user_id_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from public, anon, authenticated;
grant select, delete on public.push_subscriptions to authenticated;
grant select, insert, update, delete on public.push_subscriptions to service_role;

drop policy if exists push_subscriptions_select_own on public.push_subscriptions;
create policy push_subscriptions_select_own on public.push_subscriptions for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists push_subscriptions_delete_own on public.push_subscriptions;
create policy push_subscriptions_delete_own on public.push_subscriptions for delete to authenticated
  using ((select auth.uid()) = user_id);

-- 2. preference ---------------------------------------------------------------------------------------
alter table public.notification_prefs add column if not exists push_enabled boolean not null default true;

-- 3. user RPCs ----------------------------------------------------------------------------------------
create or replace function public.push_subscribe(p_endpoint text, p_p256dh text, p_auth text, p_ua text default null)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  if p_endpoint is null or p_endpoint !~ '^https://' or length(p_endpoint) > 2048
     or p_p256dh is null or length(p_p256dh) not between 80 and 100
     or p_auth is null or length(p_auth) not between 16 and 64 then
    raise exception 'Invalid push subscription' using errcode = '22023';
  end if;
  insert into notification_prefs (user_id) values (me) on conflict (user_id) do nothing;
  insert into push_subscriptions as s (user_id, platform, endpoint, p256dh, auth, ua)
    values (me, 'web', p_endpoint, p_p256dh, p_auth, left(p_ua, 300))
  on conflict (endpoint) where endpoint is not null do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, ua = excluded.ua,
        fail_count = 0, updated_at = now();
  return true;
end $$;

create or replace function public.push_unsubscribe(p_endpoint text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  delete from push_subscriptions where endpoint = p_endpoint and user_id = me;
  return true;
end $$;

create or replace function public.set_push_enabled(p_on boolean)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  insert into notification_prefs as n (user_id, push_enabled, updated_at) values (me, coalesce(p_on, true), now())
    on conflict (user_id) do update set push_enabled = excluded.push_enabled, updated_at = now();
  return coalesce(p_on, true);
end $$;

create or replace function public.push_get_prefs()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  return jsonb_build_object(
    'push_enabled', coalesce((select push_enabled from notification_prefs where user_id = me), true),
    'devices', (select count(*) from push_subscriptions where user_id = me));
end $$;

create or replace function public.push_register_apns(p_token text, p_env text default 'production')
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare me uuid := auth.uid(); t text := lower(btrim(coalesce(p_token, '')));
begin
  if me is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  if t !~ '^[0-9a-f]{32,256}$' or coalesce(p_env, 'production') not in ('production', 'sandbox') then
    raise exception 'Invalid device token' using errcode = '22023';
  end if;
  insert into notification_prefs (user_id) values (me) on conflict (user_id) do nothing;
  insert into push_subscriptions as s (user_id, platform, apns_token, apns_env)
    values (me, 'apns', t, coalesce(p_env, 'production'))
  on conflict (apns_token) where apns_token is not null do update
    set user_id = excluded.user_id, apns_env = excluded.apns_env, fail_count = 0, updated_at = now();
  return true;
end $$;

revoke execute on function public.push_subscribe(text, text, text, text) from public, anon;
revoke execute on function public.push_unsubscribe(text) from public, anon;
revoke execute on function public.set_push_enabled(boolean) from public, anon;
revoke execute on function public.push_get_prefs() from public, anon;
revoke execute on function public.push_register_apns(text, text) from public, anon;
grant execute on function public.push_subscribe(text, text, text, text) to authenticated, service_role;
grant execute on function public.push_unsubscribe(text) to authenticated, service_role;
grant execute on function public.set_push_enabled(boolean) to authenticated, service_role;
grant execute on function public.push_get_prefs() to authenticated, service_role;
grant execute on function public.push_register_apns(text, text) to authenticated, service_role;

-- 4. service_role-only RPCs ---------------------------------------------------------------------------
create or replace function public.push_targets(p_user uuid)
returns table (id uuid, platform text, endpoint text, p256dh text, auth text, apns_token text, apns_env text)
language sql security definer set search_path = public, pg_temp as $$
  select s.id, s.platform, s.endpoint, s.p256dh, s.auth, s.apns_token, s.apns_env
  from push_subscriptions s
  where s.user_id = p_user
    and coalesce((select n.push_enabled from notification_prefs n where n.user_id = p_user), true)
    and not private.is_suspended(p_user)
$$;

create or replace function public.push_gone(p_endpoint text)
returns void language sql security definer set search_path = public, pg_temp as $$
  delete from push_subscriptions where endpoint = p_endpoint or apns_token = p_endpoint
$$;

create or replace function public.push_fail(p_endpoint text)
returns void language sql security definer set search_path = public, pg_temp as $$
  update push_subscriptions set fail_count = fail_count + 1, last_fail_at = now() where endpoint = p_endpoint or apns_token = p_endpoint;
  delete from push_subscriptions where (endpoint = p_endpoint or apns_token = p_endpoint) and fail_count >= 10;
$$;

create or replace function public.push_ok(p_endpoint text)
returns void language sql security definer set search_path = public, pg_temp as $$
  update push_subscriptions set fail_count = 0, last_ok_at = now() where endpoint = p_endpoint or apns_token = p_endpoint
$$;

revoke execute on function public.push_targets(uuid) from public, anon, authenticated;
revoke execute on function public.push_gone(text) from public, anon, authenticated;
revoke execute on function public.push_fail(text) from public, anon, authenticated;
revoke execute on function public.push_ok(text) from public, anon, authenticated;
grant execute on function public.push_targets(uuid) to service_role;
grant execute on function public.push_gone(text) to service_role;
grant execute on function public.push_fail(text) to service_role;
grant execute on function public.push_ok(text) to service_role;

-- 5. secrets in Vault ---------------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'push_hook_secret') then
    perform vault.create_secret('<HOOK>', 'push_hook_secret', 'Kallus push hook key (x-push-key) for kallus-push');
  end if;
  if not exists (select 1 from vault.secrets where name = 'push_vapid_private') then
    perform vault.create_secret('<PRIV>', 'push_vapid_private', 'Kallus Web Push VAPID private key');
  end if;
  if not exists (select 1 from vault.secrets where name = 'push_vapid_public') then
    perform vault.create_secret('<PUB>', 'push_vapid_public', 'Kallus Web Push VAPID public key');
  end if;
end $$;

create or replace function public.push_config()
returns jsonb language sql security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'hook', (select decrypted_secret from vault.decrypted_secrets where name = 'push_hook_secret'),
    'vapid_private', (select decrypted_secret from vault.decrypted_secrets where name = 'push_vapid_private'),
    'vapid_public', (select decrypted_secret from vault.decrypted_secrets where name = 'push_vapid_public'),
    'vapid_subject', 'mailto:support@kallus.app')
$$;
revoke execute on function public.push_config() from public, anon, authenticated;
grant execute on function public.push_config() to service_role;

-- 6. enqueue ------------------------------------------------------------------------------------------
create or replace function private.push_eligible(p_user uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select p_user is not null
    and coalesce((select n.push_enabled from notification_prefs n where n.user_id = p_user), true)
    and exists (select 1 from push_subscriptions s where s.user_id = p_user)
    and not private.is_suspended(p_user)
$$;

create or replace function private.enqueue_push(p jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_sec text; v_user uuid := (p ->> 'user_id')::uuid;
begin
  if not private.push_eligible(v_user) then return; end if;
  select s.decrypted_secret into v_sec from vault.decrypted_secrets s where s.name = 'push_hook_secret';
  if v_sec is null then return; end if;
  perform net.http_post(
    url := 'https://vkqntqdywdkfgtxuqvez.supabase.co/functions/v1/kallus-push',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-key', v_sec),
    body := p, timeout_milliseconds := 15000);
exception when others then
  null; -- never block the originating write
end $$;
revoke execute on function private.enqueue_push(jsonb) from public, anon, authenticated;
revoke execute on function private.push_eligible(uuid) from public, anon, authenticated;

-- 7. triggers -----------------------------------------------------------------------------------------
create or replace function private.push_on_notification()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_slug text; v_name text;
begin
  begin
    if new.kind in ('report_alert', 'report_urgent') then return null; end if;
    if new.kind in ('new_member', 'new_member_batch')
       and not coalesce((select n.new_members from notification_prefs n where n.user_id = new.user_id), true) then return null; end if;
    if new.actor_id is not null and (private.is_blocked(new.user_id, new.actor_id) or private.test_mismatch(new.user_id, new.actor_id)) then return null; end if;
    if not private.push_eligible(new.user_id) then return null; end if;
    if new.crew_id is not null then select c.slug, c.name into v_slug, v_name from crews c where c.id = new.crew_id; end if;
    perform private.enqueue_push(jsonb_build_object(
      'source', 'notification', 'user_id', new.user_id, 'id', new.id, 'kind', new.kind,
      'actor_id', new.actor_id,
      'actor_name', coalesce((select p.display_name from profiles p where p.id = new.actor_id), new.actor_name),
      'post_id', new.post_id, 'work_entry_id', new.work_entry_id, 'comment_id', new.comment_id,
      'crew_id', new.crew_id, 'crew_slug', v_slug, 'crew_name', v_name, 'snippet', new.snippet));
  exception when others then null;
  end;
  return null;
end $$;

create or replace function private.push_on_dm()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; v_sender text;
begin
  begin
    if new.deleted_at is not null then return null; end if;
    select p.display_name into v_sender from profiles p where p.id = new.sender_id;
    for r in
      select dp.user_id, dp.status from dm_participants dp
      where dp.conversation_id = new.conversation_id and dp.user_id <> new.sender_id
    loop
      if r.status = 'declined' then continue; end if;
      if private.is_blocked(r.user_id, new.sender_id) or private.test_mismatch(r.user_id, new.sender_id) then continue; end if;
      if not private.push_eligible(r.user_id) then continue; end if;
      perform private.enqueue_push(jsonb_build_object(
        'source', 'dm', 'user_id', r.user_id, 'id', new.id, 'conversation_id', new.conversation_id,
        'actor_id', new.sender_id, 'actor_name', v_sender, 'request', r.status = 'request',
        'snippet', case when new.body is not null then left(new.body, 140) when new.photo_path is not null then 'Sent a photo' else null end));
    end loop;
  exception when others then null;
  end;
  return null;
end $$;

create or replace function private.push_on_crew_message()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; v_sender text; v_crew text;
begin
  begin
    if new.deleted_at is not null then return null; end if;
    select p.display_name into v_sender from profiles p where p.id = new.sender_id;
    select c.name into v_crew from crews c where c.id = new.crew_id;
    for r in
      select m.user_id from crew_members m where m.crew_id = new.crew_id and m.user_id <> new.sender_id
    loop
      if exists (select 1 from crew_chat_prefs cp where cp.crew_id = new.crew_id and cp.user_id = r.user_id and cp.muted) then continue; end if;
      if exists (select 1 from crew_blocks cb where cb.crew_id = new.crew_id and cb.user_id = r.user_id) then continue; end if;
      if private.is_blocked(r.user_id, new.sender_id) or private.test_mismatch(r.user_id, new.sender_id) then continue; end if;
      if not private.push_eligible(r.user_id) then continue; end if;
      perform private.enqueue_push(jsonb_build_object(
        'source', 'crew', 'user_id', r.user_id, 'id', new.id, 'crew_id', new.crew_id, 'crew_name', v_crew,
        'actor_id', new.sender_id, 'actor_name', v_sender,
        'snippet', case when new.body is not null then left(new.body, 140) when new.photo_path is not null then 'Sent a photo' else null end));
    end loop;
  exception when others then null;
  end;
  return null;
end $$;

drop trigger if exists push_on_notification on public.notifications;
create trigger push_on_notification after insert on public.notifications for each row execute function private.push_on_notification();
drop trigger if exists push_on_dm on public.dm_messages;
create trigger push_on_dm after insert on public.dm_messages for each row execute function private.push_on_dm();
drop trigger if exists push_on_crew_message on public.crew_messages;
create trigger push_on_crew_message after insert on public.crew_messages for each row execute function private.push_on_crew_message();
revoke execute on function private.push_on_notification(), private.push_on_dm(), private.push_on_crew_message() from public, anon, authenticated;
