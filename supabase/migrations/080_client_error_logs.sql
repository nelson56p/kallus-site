-- 080_client_error_logs.sql
-- Kallus v157: built-in crash / error logging (no third-party subprocessor).
--
--   * private.client_error_logs: sanitized client + worker errors. No user id, no IP, no query strings.
--     RLS enabled with NO policies; all privileges revoked from public/anon/authenticated, so the
--     table is unreachable through the Data API.
--   * public.log_client_error(...): insert path used ONLY by the Pages worker (_worker.js), which
--     calls it with the publishable key + the HIT_KEY Pages secret, exactly like public.log_hit().
--     The key is checked inside with private.hit_key_ok(); anon cannot insert without it.
--   * public.admin_recent_errors(p_limit): admin-only read (public.is_admin()), authenticated only.
--   * private.prune_old_client_errors(): deletes rows older than 30 days (also runs opportunistically
--     on ~1% of inserts).

create table if not exists private.client_error_logs (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  release     text not null,
  source      text not null,
  kind        text not null,
  message     text not null,
  stack       text,
  route       text,
  viewport    text,
  ua          text,
  fingerprint text not null,
  constraint client_error_logs_release_len     check (char_length(release) between 1 and 32),
  constraint client_error_logs_source_chk      check (source in ('client', 'worker')),
  constraint client_error_logs_kind_chk        check (kind in ('error', 'unhandledrejection', 'worker', 'boot')),
  constraint client_error_logs_message_len     check (char_length(message) between 1 and 500),
  constraint client_error_logs_stack_len       check (stack is null or char_length(stack) <= 2000),
  constraint client_error_logs_route_len       check (route is null or char_length(route) <= 200),
  constraint client_error_logs_viewport_len    check (viewport is null or char_length(viewport) <= 32),
  constraint client_error_logs_ua_len          check (ua is null or char_length(ua) <= 160),
  constraint client_error_logs_fingerprint_len check (char_length(fingerprint) between 1 and 64)
);

create index if not exists client_error_logs_created_idx on private.client_error_logs (created_at desc);
create index if not exists client_error_logs_fp_created_idx on private.client_error_logs (fingerprint, created_at desc);

alter table private.client_error_logs enable row level security;
revoke all on table private.client_error_logs from public, anon, authenticated;
revoke all on sequence private.client_error_logs_id_seq from public, anon, authenticated;

create or replace function private.prune_old_client_errors()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare n integer;
begin
  delete from private.client_error_logs where created_at < now() - interval '30 days';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function private.prune_old_client_errors() from public, anon, authenticated;

create or replace function public.log_client_error(
  p_key text, p_release text, p_source text, p_kind text, p_message text,
  p_stack text, p_route text, p_viewport text, p_ua text, p_fingerprint text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare recent integer;
begin
  if not private.hit_key_ok(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_source not in ('client', 'worker') or p_kind not in ('error', 'unhandledrejection', 'worker', 'boot') then return false; end if;
  if coalesce(btrim(p_message), '') = '' or coalesce(btrim(p_fingerprint), '') = '' then return false; end if;
  -- Global flood guard: at most 600 rows per rolling hour, whatever the source.
  select count(*) into recent from private.client_error_logs where created_at > now() - interval '1 hour';
  if recent >= 600 then return false; end if;
  insert into private.client_error_logs (release, source, kind, message, stack, route, viewport, ua, fingerprint)
  values (
    left(coalesce(nullif(btrim(p_release), ''), 'unknown'), 32),
    p_source, p_kind,
    left(btrim(p_message), 500),
    nullif(left(coalesce(p_stack, ''), 2000), ''),
    nullif(left(coalesce(p_route, ''), 200), ''),
    nullif(left(coalesce(p_viewport, ''), 32), ''),
    nullif(left(coalesce(p_ua, ''), 160), ''),
    left(btrim(p_fingerprint), 64));
  if random() < 0.01 then perform private.prune_old_client_errors(); end if;
  return true;
end $$;
revoke all on function public.log_client_error(text, text, text, text, text, text, text, text, text, text) from public, authenticated;
grant execute on function public.log_client_error(text, text, text, text, text, text, text, text, text, text) to anon;

create or replace function public.admin_recent_errors(p_limit integer default 50)
returns table (
  id bigint, created_at timestamptz, release text, source text, kind text, message text,
  stack text, route text, viewport text, ua text, fingerprint text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.is_admin()) then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  return query
    select e.id, e.created_at, e.release, e.source, e.kind, e.message, e.stack, e.route, e.viewport, e.ua, e.fingerprint
      from private.client_error_logs e
     order by e.created_at desc
     limit least(greatest(coalesce(p_limit, 50), 1), 500);
end $$;
revoke all on function public.admin_recent_errors(integer) from public, anon;
grant execute on function public.admin_recent_errors(integer) to authenticated;
