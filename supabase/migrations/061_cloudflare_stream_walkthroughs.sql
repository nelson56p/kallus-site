-- 061_cloudflare_stream_walkthroughs
-- 3-minute (180 s) jobsite walkthroughs on Cloudflare Stream, alongside the existing 15-second Supabase clips.
-- Backwards compatible: every existing row gets video_provider = 'supabase' and keeps the old rules unchanged.
-- Reversible: see the ROLLBACK notes at the end of this file.

-- 1) Stream upload ledger: one row per direct-creator upload, owned by the member who asked for it.
create table if not exists public.stream_uploads (
  uid text primary key check (uid ~ '^[a-f0-9]{32}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'ready', 'error', 'deleted')),
  duration numeric check (duration is null or duration > 0),
  width integer check (width is null or width > 0),
  height integer check (height is null or height > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists stream_uploads_user_created_idx on public.stream_uploads (user_id, created_at desc);
alter table public.stream_uploads enable row level security;
revoke all on public.stream_uploads from anon, authenticated;
grant select on public.stream_uploads to authenticated;
drop policy if exists stream_uploads_owner_read on public.stream_uploads;
create policy stream_uploads_owner_read on public.stream_uploads for select to authenticated
  using ((select auth.uid()) = user_id);

-- 2) New video columns.
alter table public.posts
  add column if not exists video_provider text not null default 'supabase',
  add column if not exists stream_uid text,
  add column if not exists stream_status text,
  add column if not exists video_width integer,
  add column if not exists video_height integer;
alter table public.work_entries
  add column if not exists video_provider text not null default 'supabase',
  add column if not exists stream_uid text,
  add column if not exists stream_status text,
  add column if not exists video_width integer,
  add column if not exists video_height integer;

-- Members may set provider + uid on insert (column-level grants; posts already has table-level grants, harmless to repeat).
grant insert (video_provider, stream_uid), update (video_provider, stream_uid) on public.posts to authenticated;
grant insert (video_provider, stream_uid), update (video_provider, stream_uid) on public.work_entries to authenticated;
-- stream_status, video_width and video_height are written only by the trigger / sync function below.

create index if not exists posts_stream_uid_idx on public.posts (stream_uid) where stream_uid is not null;
create index if not exists work_entries_stream_uid_idx on public.work_entries (stream_uid) where stream_uid is not null;

alter table public.posts drop constraint if exists posts_video_provider_ok;
alter table public.posts add constraint posts_video_provider_ok check (
  video_provider in ('supabase', 'stream')
  and (video_provider = 'stream') = (stream_uid is not null)
  and (stream_uid is null or stream_uid ~ '^[a-f0-9]{32}$')
  and (stream_status is null or stream_status in ('pending', 'ready', 'error'))
);
alter table public.work_entries drop constraint if exists work_entries_video_provider_ok;
alter table public.work_entries add constraint work_entries_video_provider_ok check (
  video_provider in ('supabase', 'stream')
  and (video_provider = 'stream') = (stream_uid is not null)
  and (stream_uid is null or stream_uid ~ '^[a-f0-9]{32}$')
  and (stream_status is null or stream_status in ('pending', 'ready', 'error'))
);

-- 3) Media checks: supabase clips unchanged (<= 15.5 s, stored file); stream walkthroughs up to 180.5 s.
alter table public.posts drop constraint if exists posts_media_ok;
alter table public.posts add constraint posts_media_ok check (
  (media_type = 'photo' and video_path is null and video_duration is null and stream_uid is null)
  or (media_type = 'video' and video_provider = 'supabase' and video_path is not null
      and video_duration > 0 and video_duration <= 15.5 and cardinality(photo_paths) >= 1)
  or (media_type = 'video' and video_provider = 'stream' and video_path is null and stream_uid is not null
      and video_duration > 0 and video_duration <= 180.5 and cardinality(photo_paths) >= 1)
);
alter table public.work_entries drop constraint if exists work_entries_media_ok;
alter table public.work_entries add constraint work_entries_media_ok check (
  (media_type = 'photo' and video_path is null and video_duration is null and stream_uid is null)
  or (media_type = 'video' and video_provider = 'supabase' and video_path is not null
      and video_duration > 0 and video_duration <= 15.5)
  or (media_type = 'video' and video_provider = 'stream' and video_path is null and stream_uid is not null
      and video_duration > 0 and video_duration <= 180.5 and cardinality(photo_paths) >= 1)
);

-- 4) clip_guard: supabase branch is the previous function body; stream branch checks ownership + readiness.
create or replace function private.clip_guard()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare who uuid; sz bigint; mt text; su public.stream_uploads;
begin
  who := (to_jsonb(new) ->> case when tg_table_name = 'posts' then 'author_id' else 'worker_id' end)::uuid;
  if coalesce(new.video_provider, 'supabase') = 'stream' then
    if new.stream_uid is null then raise exception 'Walkthrough upload is missing'; end if;
    new.media_type := 'video';
    new.video_path := null;
    if tg_op = 'UPDATE' and new.stream_uid is not distinct from old.stream_uid and new.video_provider is not distinct from old.video_provider
       and new.video_duration is not distinct from old.video_duration then return new; end if;
    select * into su from public.stream_uploads s where s.uid = new.stream_uid;
    if not found or su.user_id <> who then raise exception 'That walkthrough isn''t one of your uploads' using errcode = '42501'; end if;
    if su.status = 'deleted' then raise exception 'That walkthrough was removed'; end if;
    if su.status = 'error' then raise exception 'That walkthrough couldn''t be processed. Try uploading it again.'; end if;
    if su.status <> 'ready' then raise exception 'Your walkthrough is still processing. Try again in a moment.'; end if;
    if su.duration is not null then new.video_duration := round(su.duration::numeric, 1); end if;
    if new.video_duration is null or new.video_duration <= 0 then raise exception 'Walkthrough length is missing'; end if;
    if new.video_duration > 180.5 then raise exception 'Walkthroughs can be up to 3 minutes'; end if;
    if coalesce(cardinality(new.photo_paths), 0) < 1 then raise exception 'A walkthrough needs its poster frame'; end if;
    new.stream_status := 'ready';
    new.video_width := su.width;
    new.video_height := su.height;
    if tg_table_name = 'posts' and tg_op = 'INSERT'
       and (select count(*) from posts p where p.author_id = who and p.media_type = 'video' and p.created_at > now() - interval '24 hours') >= 20 then
      raise exception 'That''s a lot of clips today. Try again tomorrow.';
    end if;
    return new;
  end if;

  -- Supabase clips (unchanged rules from before 061).
  new.stream_uid := null;
  new.stream_status := null;
  if new.video_path is null then new.media_type := 'photo'; new.video_duration := null; return new; end if;
  new.media_type := 'video';
  if tg_op = 'UPDATE' and new.video_path is not distinct from old.video_path and new.video_duration is not distinct from old.video_duration then return new; end if;
  if new.video_path !~ ('^' || who::text || '/clips/[0-9a-f-]{36}\.(mp4|webm|mov)$') then raise exception 'Clips must be uploaded to your own folder'; end if;
  if new.video_duration is null or new.video_duration <= 0 or new.video_duration > 15.5 then raise exception 'Clips can be up to 15 seconds'; end if;
  if coalesce(cardinality(new.photo_paths), 0) < 1 then raise exception 'A clip needs its poster frame'; end if;
  select (o.metadata->>'size')::bigint, o.metadata->>'mimetype' into sz, mt from storage.objects o where o.bucket_id = 'post-clips' and o.name = new.video_path;
  if not found then raise exception 'Upload the clip first'; end if;
  if coalesce(sz, 0) > 10485760 then raise exception 'Clips can be up to 10 MB'; end if;
  if coalesce(mt, '') !~ '^video/(mp4|webm|quicktime)' then raise exception 'That clip format isn''t supported'; end if;
  if tg_table_name = 'posts' and tg_op = 'INSERT'
     and (select count(*) from posts p where p.author_id = who and p.media_type = 'video' and p.created_at > now() - interval '24 hours') >= 20 then
    raise exception 'That''s a lot of clips today. Try again tomorrow.';
  end if;
  return new;
end $function$
;

-- 5) RPCs. Registration/sync run as the signed-in member (the worker forwards the member's own token).
create or replace function public.stream_register_upload(p_uid text)
 returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_uid is null or p_uid !~ '^[a-f0-9]{32}$' then raise exception 'Bad upload id'; end if;
  if (select count(*) from public.stream_uploads s where s.user_id = me and s.created_at > now() - interval '24 hours') >= 30 then
    raise exception 'That''s a lot of walkthrough uploads today. Try again tomorrow.';
  end if;
  insert into public.stream_uploads (uid, user_id) values (p_uid, me);
  return jsonb_build_object('uid', p_uid, 'status', 'pending');
end $function$;

create or replace function public.stream_sync_upload(p_uid text, p_status text, p_duration numeric default null, p_width integer default null, p_height integer default null)
 returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare me uuid := (select auth.uid()); su public.stream_uploads;
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_status not in ('pending', 'ready', 'error') then raise exception 'Bad status'; end if;
  select * into su from public.stream_uploads s where s.uid = p_uid and s.user_id = me for update;
  if not found then raise exception 'Upload not found' using errcode = '42501'; end if;
  if su.status = 'deleted' then return jsonb_build_object('uid', p_uid, 'status', 'deleted'); end if;
  update public.stream_uploads set
    status = case when su.status = 'ready' then 'ready' else p_status end,   -- ready never goes back
    duration = coalesce(case when p_duration > 0 then round(p_duration, 2) end, duration),
    width = coalesce(case when p_width > 0 then p_width end, width),
    height = coalesce(case when p_height > 0 then p_height end, height),
    updated_at = now()
  where uid = p_uid returning * into su;
  if su.status = 'ready' then
    update public.posts set stream_status = 'ready',
      video_duration = case when su.duration > 0 and su.duration <= 180.5 then round(su.duration::numeric, 1) else video_duration end,
      video_width = coalesce(su.width, video_width), video_height = coalesce(su.height, video_height)
    where stream_uid = p_uid and author_id = me;
    update public.work_entries set stream_status = 'ready',
      video_duration = case when su.duration > 0 and su.duration <= 180.5 then round(su.duration::numeric, 1) else video_duration end,
      video_width = coalesce(su.width, video_width), video_height = coalesce(su.height, video_height)
    where stream_uid = p_uid and worker_id = me;
  end if;
  return jsonb_build_object('uid', su.uid, 'status', su.status, 'duration', su.duration, 'width', su.width, 'height', su.height);
end $function$;

-- Visibility for playback: same privacy as public.media_visible for post-clips (hidden posts, crew-only posts).
-- Unattached uploads (still in compose) are visible to their owner only.
create or replace function public.stream_visible(p_uid text)
 returns boolean language sql stable security definer set search_path to ''
as $function$
  select p_uid ~ '^[a-f0-9]{32}$' and (
    exists (select 1 from public.posts p where p.stream_uid = p_uid and not p.hidden and private.crew_post_ok(p.crew_id, p.author_id))
    or exists (select 1 from public.work_entries w left join public.posts p on p.id = w.post_id
                where w.stream_uid = p_uid and not coalesce(p.hidden, false) and (p.id is null or private.crew_post_ok(p.crew_id, p.author_id)))
    or exists (select 1 from public.stream_uploads s where s.uid = p_uid and s.user_id = (select auth.uid()) and s.status <> 'deleted'
                and not exists (select 1 from public.posts p where p.stream_uid = p_uid)
                and not exists (select 1 from public.work_entries w where w.stream_uid = p_uid))
  )
$function$;

-- Owner/admin access to a walkthrough that isn't publicly visible (hidden post, crew-only).
create or replace function public.stream_owner_access(p_uid text)
 returns boolean language sql stable security definer set search_path to ''
as $function$
  select (select auth.uid()) is not null and p_uid ~ '^[a-f0-9]{32}$' and (
    exists (select 1 from public.stream_uploads s where s.uid = p_uid and s.user_id = (select auth.uid()))
    or exists (select 1 from private.admins a where a.user_id = (select auth.uid()))
  )
$function$;

-- Can the caller delete this Stream video? Owner, and only when no post/work entry still uses it (or admin).
create or replace function public.stream_delete_check(p_uid text)
 returns boolean language sql stable security definer set search_path to ''
as $function$
  select (select auth.uid()) is not null and p_uid ~ '^[a-f0-9]{32}$' and (
    exists (select 1 from public.stream_uploads s where s.uid = p_uid and s.user_id = (select auth.uid()))
    or exists (select 1 from private.admins a where a.user_id = (select auth.uid()))
  ) and not exists (select 1 from public.posts p where p.stream_uid = p_uid)
    and not exists (select 1 from public.work_entries w where w.stream_uid = p_uid)
$function$;

create or replace function public.stream_mark_deleted(p_uid text)
 returns void language plpgsql security definer set search_path to ''
as $function$
begin
  if not public.stream_delete_check(p_uid) then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.stream_uploads set status = 'deleted', updated_at = now() where uid = p_uid;
end $function$;

-- The caller's own Stream videos (account deletion cleanup).
create or replace function public.stream_my_uids()
 returns setof text language sql stable security definer set search_path to ''
as $function$
  select s.uid from public.stream_uploads s where s.user_id = (select auth.uid()) and s.status <> 'deleted'
$function$;

revoke all on function public.stream_register_upload(text) from public, anon;
revoke all on function public.stream_sync_upload(text, text, numeric, integer, integer) from public, anon;
revoke all on function public.stream_owner_access(text) from public, anon;
revoke all on function public.stream_delete_check(text) from public, anon;
revoke all on function public.stream_mark_deleted(text) from public, anon;
revoke all on function public.stream_my_uids() from public, anon;
revoke all on function public.stream_visible(text) from public;
grant execute on function public.stream_register_upload(text) to authenticated;
grant execute on function public.stream_sync_upload(text, text, numeric, integer, integer) to authenticated;
grant execute on function public.stream_owner_access(text) to authenticated;
grant execute on function public.stream_delete_check(text) to authenticated;
grant execute on function public.stream_mark_deleted(text) to authenticated;
grant execute on function public.stream_my_uids() to authenticated;
grant execute on function public.stream_visible(text) to anon, authenticated;

-- 6) Expose the new columns on the feed view (appended at the end; security_invoker kept).
create or replace view public.v_post_cards with (security_invoker = true) as
 SELECT p.id,
    p.author_id,
    p.category,
    p.body,
    p.tags,
    p.photo_paths,
    p.trade,
    p.city,
    p.region,
    p.lat,
    p.lng,
    p.crew_id,
    p.hour_entry_id,
    p.hidden,
    p.created_at,
    a.display_name AS author_name,
    a.handle AS author_handle,
    a.title AS author_title,
    a.color AS author_color,
    a.identity_verified AS author_identity_verified,
    passport_badge(a.id) AS author_verified,
    c.name AS crew_name,
    c.emoji AS crew_emoji,
    (( SELECT count(*) AS count
           FROM post_likes l
          WHERE l.post_id = p.id))::integer AS like_count,
    (( SELECT count(*) AS count
           FROM post_comments m
          WHERE m.post_id = p.id))::integer AS comment_count,
    p.backed_hours AS hour_entry_hours,
    p.backed_by AS hour_entry_confirmed_by,
    p.backed_date AS hour_entry_date,
    a.avatar_url AS author_avatar_url,
    p.media_type,
    p.video_path,
    p.video_duration,
    p.company_id,
    co.name AS company_name,
    co.slug AS company_slug,
    co.logo_url AS company_logo_url,
    COALESCE(co.verified, false) AS company_verified,
    co.trade AS company_trade,
    p.video_provider,
    p.stream_uid,
    p.stream_status,
    p.video_width,
    p.video_height
   FROM posts p
     JOIN profiles a ON a.id = p.author_id
     LEFT JOIN crews c ON c.id = p.crew_id
     LEFT JOIN companies co ON co.id = p.company_id
  WHERE (NOT p.hidden OR p.author_id = (( SELECT auth.uid() AS uid))) AND NOT (p.author_id = ANY ((( SELECT private.blocked_ids() AS blocked_ids))::uuid[]));

-- ROLLBACK (manual, only if no stream rows exist):
--   drop view public.v_post_cards; recreate it without the 5 appended columns (see 059 definition);
--   alter table public.posts drop constraint posts_media_ok; restore the 15.5 s definition (same for work_entries);
--   restore private.clip_guard() from its pre-061 definition;
--   alter table public.posts / work_entries drop constraint *_video_provider_ok, drop columns video_provider, stream_uid, stream_status, video_width, video_height;
--   drop functions public.stream_*; drop table public.stream_uploads;
