-- 077_company_video_clips.sql
-- v152: video clips on Company pages (direct clip upload + automatic Duo Proof video sync).
-- Additive and idempotent. Existing photo rows are unchanged (company_photos is photo-only today).
-- Conventions follow posts / work_entries: video_path (post-clips bucket, <uid>/clips/<uuid>.<ext>),
-- video_provider ('supabase' default | 'stream'), stream_uid (32 hex), video_duration real.

alter table public.company_photos alter column photo_path drop not null;

alter table public.company_photos add column if not exists video_path text;
alter table public.company_photos add column if not exists video_provider text not null default 'supabase';
alter table public.company_photos add column if not exists stream_uid text;
alter table public.company_photos add column if not exists video_duration real;

-- photo_path may now be NULL (video-only rows); non-null values keep the existing path rule.
alter table public.company_photos drop constraint if exists company_photos_path_ok;
alter table public.company_photos add constraint company_photos_path_ok check (
  photo_path is null
  or photo_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(company/|work/)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
);

alter table public.company_photos drop constraint if exists company_photos_media_present;
alter table public.company_photos add constraint company_photos_media_present check (
  photo_path is not null or video_path is not null or stream_uid is not null
);

alter table public.company_photos drop constraint if exists company_photos_video_ok;
alter table public.company_photos add constraint company_photos_video_ok check (
  video_provider in ('supabase', 'stream')
  and ((video_provider = 'stream') = (stream_uid is not null))
  and (stream_uid is null or stream_uid ~ '^[a-f0-9]{32}$')
  and (video_path is null or (
        video_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/clips/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(mp4|webm|mov)$'
        and video_path !~ '\.\.'))
  and (video_path is null or stream_uid is null)
  and (
    (video_path is null and stream_uid is null and video_duration is null)
    or ((video_path is not null or stream_uid is not null) and video_duration is not null and video_duration > 0 and video_duration <= 180.5)
  )
);

create index if not exists company_photos_video_path_idx on public.company_photos (video_path) where video_path is not null;
create index if not exists company_photos_stream_uid_idx on public.company_photos (stream_uid) where stream_uid is not null;

-- Insert guard: photo ownership as before (only when a photo is present); clips and Stream uploads
-- must belong to the uploader and exist / be ready.
create or replace function private.company_photos_before()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare me uuid := (select auth.uid()); owner_txt text; su public.stream_uploads;
begin
  if tg_op = 'INSERT' then
    if me is not null then new.uploaded_by := me; end if;
    owner_txt := coalesce(me, new.uploaded_by)::text;
    if new.photo_path is not null then
      if split_part(new.photo_path, '/', 1) <> owner_txt then
        raise exception 'Upload the work photo from your own account' using errcode = '42501';
      end if;
      if not exists (select 1 from storage.objects o where o.bucket_id = 'post-photos' and o.name = new.photo_path) then
        raise exception 'That photo did not finish uploading. Try again.' using errcode = '22023';
      end if;
    end if;
    if new.video_path is not null then
      if new.video_path !~ ('^' || owner_txt || '/clips/[0-9a-f-]{36}\.(mp4|webm|mov)$') then
        raise exception 'Upload the clip from your own account' using errcode = '42501';
      end if;
      if not exists (select 1 from storage.objects o where o.bucket_id = 'post-clips' and o.name = new.video_path) then
        raise exception 'That clip did not finish uploading. Try again.' using errcode = '22023';
      end if;
    end if;
    if new.stream_uid is not null then
      select * into su from public.stream_uploads s where s.uid = new.stream_uid;
      if not found or su.user_id::text <> owner_txt then
        raise exception 'That video isn''t one of your uploads' using errcode = '42501';
      end if;
      if su.status <> 'ready' then
        raise exception 'Your video is still processing. Try again in a moment.' using errcode = '22023';
      end if;
    end if;
    if (select count(*) from public.company_photos p where p.company_id = new.company_id) >= 60 then
      raise exception 'A company page can show up to 60 work photos and clips' using errcode = '22023';
    end if;
  else
    new.id := old.id; new.company_id := old.company_id; new.photo_path := old.photo_path; new.uploaded_by := old.uploaded_by; new.created_at := old.created_at;
    new.video_path := old.video_path; new.video_provider := old.video_provider; new.stream_uid := old.stream_uid; new.video_duration := old.video_duration;
  end if;
  return new;
end $function$;

-- Private (Only me) guard: also block clips whose source post / work entry is Only me.
create or replace function private.company_photos_private_guard()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if (new.photo_path is not null and (
        exists (select 1 from public.posts p where p.photo_paths @> array[new.photo_path] and p.only_me)
     or exists (select 1 from public.work_entries w where w.photo_paths @> array[new.photo_path] and w.only_me)))
     or (new.video_path is not null and (
        exists (select 1 from public.posts p where p.video_path = new.video_path and p.only_me)
     or exists (select 1 from public.work_entries w where w.video_path = new.video_path and w.only_me)))
     or (new.stream_uid is not null and (
        exists (select 1 from public.posts p where p.stream_uid = new.stream_uid and p.only_me)
     or exists (select 1 from public.work_entries w where w.stream_uid = new.stream_uid and w.only_me)))
     or (new.post_id is not null and exists (select 1 from public.posts p where p.id = new.post_id and p.only_me)) then
    raise exception 'Private (Only me) work can’t be shown on a company page' using errcode = '42501';
  end if;
  return new;
end $function$;

-- Public media visibility: a clip stored on a company page is visible to anyone who can see the page,
-- unless its linked Duo Proof post was hidden or made Only me.
create or replace function public.media_visible(p_bucket text, p_name text)
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $function$
  select case
    when p_bucket = 'post-photos' then
         p_name ~ '^[0-9a-f-]{36}/avatar/[A-Za-z0-9._-]+$'
      or (p_name ~ '^[0-9a-f-]{36}/cover/[A-Za-z0-9._-]+$' and (
           exists (select 1 from public.profiles p where p.cover_url = p_name)
        or exists (select 1 from public.companies c where c.cover_url = p_name)
      ))
      or (p_name ~ '^[0-9a-f-]{36}/crew/[A-Za-z0-9._-]+$' and (
           exists (select 1 from public.crews c where c.avatar_url = p_name)
        or exists (select 1 from public.crews c where c.card_url = p_name)
      ))
      or (p_name ~ '^[0-9a-f-]{36}/company/[A-Za-z0-9._-]+$' and (
           exists (select 1 from public.companies c where c.logo_url = p_name)
        or exists (select 1 from public.companies c where c.card_url = p_name)
        or exists (select 1 from public.companies c where c.cover_url = p_name)
        or exists (select 1 from public.company_photos p where p.photo_path = p_name)
      ))
      or exists (select 1 from public.posts p where p.photo_paths @> array[p_name] and not p.hidden and private.crew_post_ok(p.crew_id, p.author_id)
                  and (not p.only_me or p.author_id = (select auth.uid())))
      or exists (select 1 from public.work_entries w left join public.posts p on p.id = w.post_id
                  where w.photo_paths @> array[p_name] and not coalesce(p.hidden, false) and (p.id is null or private.crew_post_ok(p.crew_id, p.author_id))
                    and (not w.only_me or w.worker_id = (select auth.uid())) and (p.id is null or not p.only_me or p.author_id = (select auth.uid())))
      or exists (select 1 from public.passport_tools t where t.photo_path = p_name and t.visible and private.tools_shown(t.user_id))
    when p_bucket = 'post-clips' then
         exists (select 1 from public.posts p where p.video_path = p_name and not p.hidden and private.crew_post_ok(p.crew_id, p.author_id)
                  and (not p.only_me or p.author_id = (select auth.uid())))
      or exists (select 1 from public.work_entries w left join public.posts p on p.id = w.post_id
                  where w.video_path = p_name and not coalesce(p.hidden, false) and (p.id is null or private.crew_post_ok(p.crew_id, p.author_id))
                    and (not w.only_me or w.worker_id = (select auth.uid())) and (p.id is null or not p.only_me or p.author_id = (select auth.uid())))
      or exists (select 1 from public.company_photos cp left join public.posts p on p.id = cp.post_id
                  where cp.video_path = p_name and not coalesce(p.hidden, false) and not coalesce(p.only_me, false))
    else false end
$function$;

create or replace function public.stream_visible(p_uid text)
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $function$
  select p_uid ~ '^[a-f0-9]{32}$' and (
    exists (select 1 from public.posts p where p.stream_uid = p_uid and not p.hidden and private.crew_post_ok(p.crew_id, p.author_id)
             and (not p.only_me or p.author_id = (select auth.uid())))
    or exists (select 1 from public.work_entries w left join public.posts p on p.id = w.post_id
                where w.stream_uid = p_uid and not coalesce(p.hidden, false) and (p.id is null or private.crew_post_ok(p.crew_id, p.author_id))
                  and (not w.only_me or w.worker_id = (select auth.uid())) and (p.id is null or not p.only_me or p.author_id = (select auth.uid())))
    or exists (select 1 from public.company_photos cp left join public.posts p on p.id = cp.post_id
                where cp.stream_uid = p_uid and not coalesce(p.hidden, false) and not coalesce(p.only_me, false))
    or exists (select 1 from public.stream_uploads s where s.uid = p_uid and s.user_id = (select auth.uid()) and s.status <> 'deleted'
                and not exists (select 1 from public.posts p where p.stream_uid = p_uid)
                and not exists (select 1 from public.work_entries w where w.stream_uid = p_uid))
  )
$function$;

-- Keep a Stream video while a company page still shows it.
create or replace function public.stream_delete_check(p_uid text)
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $function$
  select (select auth.uid()) is not null and p_uid ~ '^[a-f0-9]{32}$' and (
    exists (select 1 from public.stream_uploads s where s.uid = p_uid and s.user_id = (select auth.uid()))
    or exists (select 1 from private.admins a where a.user_id = (select auth.uid()))
  ) and not exists (select 1 from public.posts p where p.stream_uid = p_uid)
    and not exists (select 1 from public.work_entries w where w.stream_uid = p_uid)
    and not exists (select 1 from public.company_photos cp where cp.stream_uid = p_uid)
$function$;

-- company_photos uses column-level INSERT grants; new clip columns need the same grant (applied as 077b).
grant insert (video_path, video_provider, stream_uid, video_duration) on public.company_photos to authenticated;
