-- v113: "Only me · private Passport" visibility for posts and Passport work entries.
-- only_me = true  ->  visible ONLY to the owner (auth.uid() = author_id / worker_id).
-- Linked post <-> work entry pairs are kept in sync by triggers.

alter table public.posts add column if not exists only_me boolean not null default false;
alter table public.work_entries add column if not exists only_me boolean not null default false;
create index if not exists posts_only_me_idx on public.posts (author_id) where only_me;
create index if not exists work_entries_only_me_idx on public.work_entries (worker_id) where only_me;

-- Column-level grants on work_entries: owner may insert/select only_me (updates go through set_only_me).
grant insert (only_me) on public.work_entries to authenticated;
grant select (only_me) on public.work_entries to authenticated;

-- ---------- RLS ----------
alter policy posts_read on public.posts using (
  ((NOT hidden) OR (author_id = ( SELECT auth.uid() AS uid)))
  AND ((author_id = ( SELECT auth.uid() AS uid)) OR (NOT (EXISTS ( SELECT 1 FROM post_reports r WHERE ((r.post_id = posts.id) AND (r.reporter_id = ( SELECT auth.uid() AS uid)))))))
  AND ((crew_id IS NULL) OR private.crew_post_ok(crew_id, author_id))
  AND ((NOT only_me) OR (author_id = ( SELECT auth.uid() AS uid)))
);

alter policy work_entries_read on public.work_entries using (
  private.post_crew_ok(post_id)
  AND ((NOT only_me) OR (worker_id = ( SELECT auth.uid() AS uid)))
  AND (worker_id = ( SELECT auth.uid() AS uid) OR post_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.posts p WHERE p.id = work_entries.post_id AND p.only_me))
);

-- likes: cannot like a private post you cannot see
alter policy likes_insert on public.post_likes with check (
  (user_id = ( SELECT auth.uid() AS uid)) AND private.post_crew_ok(post_id)
  AND EXISTS (SELECT 1 FROM public.posts p WHERE p.id = post_likes.post_id)
);
alter policy likes_read on public.post_likes using (
  private.post_crew_ok(post_id) AND EXISTS (SELECT 1 FROM public.posts p WHERE p.id = post_likes.post_id)
);

-- ---------- view ----------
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
    p.video_height,
    p.only_me
   FROM posts p
     JOIN profiles a ON a.id = p.author_id
     LEFT JOIN crews c ON c.id = p.crew_id
     LEFT JOIN companies co ON co.id = p.company_id
  WHERE (NOT p.hidden OR p.author_id = (( SELECT auth.uid() AS uid))) AND NOT (p.author_id = ANY ((( SELECT private.blocked_ids() AS blocked_ids))::uuid[]));

-- ---------- sync ----------
create or replace function private.sync_only_me_post() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if pg_trigger_depth() > 1 then return null; end if;
  update public.work_entries w set only_me = new.only_me where w.post_id = new.id and w.only_me is distinct from new.only_me;
  if new.only_me then
    delete from public.company_photos cp where cp.post_id = new.id;
  end if;
  return null;
end $$;

create or replace function private.sync_only_me_work() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if pg_trigger_depth() > 1 then return null; end if;
  if new.post_id is not null then
    update public.posts p set only_me = new.only_me where p.id = new.post_id and p.only_me is distinct from new.only_me;
    if new.only_me then delete from public.company_photos cp where cp.post_id = new.post_id; end if;
  end if;
  return null;
end $$;

create or replace function private.work_inherit_only_me() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.post_id is not null and exists (select 1 from public.posts p where p.id = new.post_id and p.only_me) then
    new.only_me := true;
  end if;
  return new;
end $$;

create or replace function private.post_only_me_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- a private post is never attached to a company page
  if new.only_me then new.company_id := null; end if;
  return new;
end $$;

drop trigger if exists zz_only_me_guard on public.posts;
create trigger zz_only_me_guard before insert or update on public.posts for each row execute function private.post_only_me_guard();
drop trigger if exists zzz_only_me_sync on public.posts;
create trigger zzz_only_me_sync after update of only_me on public.posts for each row when (old.only_me is distinct from new.only_me) execute function private.sync_only_me_post();
drop trigger if exists zz_only_me_inherit on public.work_entries;
create trigger zz_only_me_inherit before insert on public.work_entries for each row execute function private.work_inherit_only_me();
drop trigger if exists zzz_only_me_sync on public.work_entries;
create trigger zzz_only_me_sync after update of only_me on public.work_entries for each row when (old.only_me is distinct from new.only_me) execute function private.sync_only_me_work();

-- company photos: never publish a photo that belongs to a private item
create or replace function private.company_photos_private_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.posts p where p.photo_paths @> array[new.photo_path] and p.only_me)
     or exists (select 1 from public.work_entries w where w.photo_paths @> array[new.photo_path] and w.only_me)
     or (new.post_id is not null and exists (select 1 from public.posts p where p.id = new.post_id and p.only_me)) then
    raise exception 'Private (Only me) work can’t be shown on a company page' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists company_photos_private_guard on public.company_photos;
create trigger company_photos_private_guard before insert or update on public.company_photos for each row execute function private.company_photos_private_guard();

-- ---------- owner toggle ----------
create or replace function public.set_only_me(p_only_me boolean, p_post uuid default null, p_work uuid default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); v_post uuid; v_work uuid;
begin
  if me is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  if p_only_me is null then raise exception 'Choose private or public' using errcode = '22023'; end if;
  if p_post is not null then
    select p.id into v_post from public.posts p where p.id = p_post and p.author_id = me;
    if v_post is null then raise exception 'Not found' using errcode = 'P0002'; end if;
    select w.id into v_work from public.work_entries w where w.post_id = v_post and w.worker_id = me limit 1;
  elsif p_work is not null then
    select w.id, w.post_id into v_work, v_post from public.work_entries w where w.id = p_work and w.worker_id = me;
    if v_work is null then raise exception 'Not found' using errcode = 'P0002'; end if;
    if v_post is not null and not exists (select 1 from public.posts p where p.id = v_post and p.author_id = me) then v_post := null; end if;
  else
    raise exception 'Nothing to change' using errcode = '22023';
  end if;
  if v_post is not null then update public.posts set only_me = p_only_me where id = v_post; end if;
  if v_work is not null then update public.work_entries set only_me = p_only_me where id = v_work; end if;
  -- keep any other entries linked to the same post in step
  if v_post is not null then update public.work_entries set only_me = p_only_me where post_id = v_post and only_me is distinct from p_only_me; end if;
  return p_only_me;
end $$;
revoke all on function public.set_only_me(boolean, uuid, uuid) from public, anon;
grant execute on function public.set_only_me(boolean, uuid, uuid) to authenticated;

-- ---------- visibility helpers ----------
create or replace function public.can_view_post(p_post uuid)
 returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.posts p
                  where p.id = p_post
                    and (not p.hidden or p.author_id = (select auth.uid()) or (select public.is_admin()))
                    and private.crew_post_ok(p.crew_id, p.author_id)
                    and (not p.only_me or p.author_id = (select auth.uid())))
$$;

create or replace function public.media_visible(p_bucket text, p_name text)
 returns boolean language sql stable security definer set search_path to '' as $$
  select case
    when p_bucket = 'post-photos' then
         p_name ~ '^[0-9a-f-]{36}/avatar/[A-Za-z0-9._-]+$'
      or (p_name ~ '^[0-9a-f-]{36}/crew/[A-Za-z0-9._-]+$' and (
           exists (select 1 from public.crews c where c.avatar_url = p_name)
        or exists (select 1 from public.crews c where c.card_url = p_name)
      ))
      or (p_name ~ '^[0-9a-f-]{36}/company/[A-Za-z0-9._-]+$' and (
           exists (select 1 from public.companies c where c.logo_url = p_name)
        or exists (select 1 from public.companies c where c.card_url = p_name)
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
    else false end
$$;

create or replace function public.stream_visible(p_uid text)
 returns boolean language sql stable security definer set search_path to '' as $$
  select p_uid ~ '^[a-f0-9]{32}$' and (
    exists (select 1 from public.posts p where p.stream_uid = p_uid and not p.hidden and private.crew_post_ok(p.crew_id, p.author_id)
             and (not p.only_me or p.author_id = (select auth.uid())))
    or exists (select 1 from public.work_entries w left join public.posts p on p.id = w.post_id
                where w.stream_uid = p_uid and not coalesce(p.hidden, false) and (p.id is null or private.crew_post_ok(p.crew_id, p.author_id))
                  and (not w.only_me or w.worker_id = (select auth.uid())) and (p.id is null or not p.only_me or p.author_id = (select auth.uid())))
    or exists (select 1 from public.stream_uploads s where s.uid = p_uid and s.user_id = (select auth.uid()) and s.status <> 'deleted'
                and not exists (select 1 from public.posts p where p.stream_uid = p_uid)
                and not exists (select 1 from public.work_entries w where w.stream_uid = p_uid))
  )
$$;

-- owner/admin fallback must not let an admin play someone else's private walkthrough
create or replace function public.stream_owner_access(p_uid text)
 returns boolean language sql stable security definer set search_path to '' as $$
  select (select auth.uid()) is not null and p_uid ~ '^[a-f0-9]{32}$' and (
    exists (select 1 from public.stream_uploads s where s.uid = p_uid and s.user_id = (select auth.uid()))
    or exists (select 1 from public.posts p where p.stream_uid = p_uid and p.author_id = (select auth.uid()))
    or exists (select 1 from public.work_entries w where w.stream_uid = p_uid and w.worker_id = (select auth.uid()))
    or ((select public.is_admin())
        and not exists (select 1 from public.posts p where p.stream_uid = p_uid and p.only_me)
        and not exists (select 1 from public.work_entries w where w.stream_uid = p_uid and w.only_me))
  )
$$;

-- shared Passport links / QR: never include private work
CREATE OR REPLACE FUNCTION public.get_shared_passport(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare g share_grants; p profiles; s record; f text[]; show_work boolean;
begin
  select * into g from share_grants where token = p_token;
  if not found then return jsonb_build_object('state', 'invalid'); end if;
  if g.revoked_at is not null then return jsonb_build_object('state', 'revoked'); end if;
  if g.expires_at is not null and g.expires_at < now() then return jsonb_build_object('state', 'expired'); end if;
  update share_grants set view_count = view_count + 1, last_viewed_at = now() where id = g.id;
  select * into p from profiles where id = g.worker_id;
  select * into s from passport_stats_raw(g.worker_id);
  f := g.fields;
  show_work := 'work' = any(f) or 'profile' = any(f);
  return jsonb_build_object('state', 'ok', 'label', g.label, 'fields', f, 'expiresAt', g.expires_at,
    'profile', case when 'profile' = any(f) or show_work then jsonb_build_object('displayName', p.display_name, 'title', p.title, 'trade', p.trade, 'city', p.city, 'region', p.region,
                 'color', p.color, 'avatarUrl', p.avatar_url, 'identityVerified', p.identity_verified, 'memberSince', p.created_at,
                 'badge', jsonb_build_object('verified', passport_badge(p.id), 'criteria', '[]'::jsonb)) end,
    'work', case when show_work then (
                 select jsonb_build_object(
                   'stats', jsonb_build_object('entries', count(*), 'trades', count(distinct w.trade), 'towns', count(distinct lower(w.town)),
                                               'vouched', count(*) filter (where w.vouched_by is not null), 'companyConfirmed', count(*) filter (where w.company_status = 'confirmed'), 'memberSince', p.created_at),
                   'entries', coalesce(jsonb_agg(jsonb_build_object(
                       'id', w.id, 'description', w.description, 'trade', w.trade, 'town', w.town, 'region', w.region,
                       'workDate', w.work_date, 'tags', w.tags, 'photos', w.photo_paths,
                       'crew', case when c.id is not null then jsonb_build_object('name', c.name, 'icon', c.icon, 'color', c.color) end,
                       'vouched', w.vouched_by is not null, 'vouchedName', w.vouched_name,
                       'company', case when w.company_name is not null then jsonb_build_object('name', coalesce(e.name, w.company_name), 'status', case when w.company_status = 'confirmed' then 'confirmed' end) end)
                     order by w.work_date desc, w.created_at desc) filter (where w.id is not null), '[]'::jsonb))
                   from (select * from work_entries we where we.worker_id = p.id and not we.only_me and private.post_crew_ok(we.post_id) order by work_date desc, created_at desc limit 60) w
                   left join crews c on c.id = w.crew_id
                   left join employers e on e.id = w.company_id) end,
    'contact', case when 'contact' = any(f) then (select jsonb_build_object('email', c.email, 'phone', c.phone) from profile_contacts c where c.user_id = p.id) end,
    'hours', case when 'confirmed_hours' = any(f) then jsonb_build_object('confirmedHours12m', s.confirmed_hours_12m, 'confirmedHoursTotal', s.confirmed_hours_total,
                 'reportedHours', s.reported_hours, 'pendingHours', s.pending_hours, 'foremen12m', s.foremen_12m, 'activeCreds', s.active_creds) end,
    'history', case when 'work_history' = any(f) then (select coalesce(jsonb_agg(jsonb_build_object(
                 'employerName', x.employer_name, 'role', x.role, 'city', x.city, 'startedOn', x.started_on, 'endedOn', x.ended_on,
                 'priorReportedHours', x.prior_reported_hours,
                 'confirmed', (select coalesce(sum(hours), 0) from hour_entries where engagement_id = x.id and status = 'confirmed'),
                 'logged', (select coalesce(sum(hours), 0) from hour_entries where engagement_id = x.id),
                 'foremen', (select coalesce(jsonb_agg(distinct confirmed_by_name), '[]') from hour_entries where engagement_id = x.id and status = 'confirmed'))
                 order by x.started_on desc), '[]') from engagements x where x.worker_id = p.id) end,
    'credentials', case when 'credentials' = any(f) then (select coalesce(jsonb_agg(jsonb_build_object('name', c.name, 'issuer', c.issuer, 'number', c.number, 'expiresOn', c.expires_on, 'kind', c.kind)), '[]')
                 from credentials c where c.worker_id = p.id) end);
end $function$;

CREATE OR REPLACE FUNCTION public.get_shared_highlights(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare g public.share_grants;
begin
  select * into g from public.share_grants where token = p_token;
  if not found or g.revoked_at is not null or (g.expires_at is not null and g.expires_at < now())
     or not ('work' = any(g.fields) or 'profile' = any(g.fields)) then return null; end if;
  return jsonb_build_object(
    'groups', coalesce((select jsonb_agg(jsonb_build_object('id', hg.id, 'name', hg.name, 'position', hg.position) order by hg.position, hg.created_at)
                 from public.highlight_groups hg where hg.user_id = g.worker_id), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'postId', p.id, 'groupId', h.group_id, 'position', h.position,
                 'body', left(p.body, 300), 'photos', to_jsonb(p.photo_paths), 'video', p.video_path is not null) order by h.position, h.created_at)
                 from public.passport_highlights h join public.posts p on p.id = h.post_id
                where h.user_id = g.worker_id and not p.hidden and not p.only_me and private.crew_post_ok(p.crew_id, p.author_id)), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.ai_examples(p_key text, p_user uuid, p_feature text, p_trade text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me_test boolean; out jsonb := '{}'::jsonb; f text; flds text[]; ex jsonb; v_trade text := nullif(lower(left(coalesce(p_trade, ''), 30)), '');
  note text; pass int; n_users int; n_disc int; n_all int; shorter numeric; longer numeric; punct numeric; med int; prim text;
begin
  if not private.hit_key_ok(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_feature not in ('fill', 'headline') or p_user is null then return '{}'::jsonb; end if;
  me_test := coalesce((select p.is_test from public.profiles p where p.id = p_user), false) or private.is_test_email((select u.email::text from auth.users u where u.id = p_user));
  flds := case p_feature when 'fill' then array['caption', 'passport_line'] else array['headline', 'bio'] end;
  prim := flds[1];
  foreach f in array flds loop
    with pool as (
      select e.user_id, e.final_text, e.decided_at, (e.trade is not distinct from v_trade) as same_trade,
             case f
               when 'caption' then (select count(*) from public.post_likes l join public.posts po on po.id = l.post_id where po.author_id = e.user_id and btrim(po.body) = e.final_text)
               when 'passport_line' then (select count(*) from public.post_likes l join public.work_entries w on w.post_id = l.post_id where w.worker_id = e.user_id and btrim(w.description) = e.final_text)
               else 0 end as likes
        from public.ai_events e
        join public.profiles au on au.id = e.user_id
       where e.field = f and e.is_test = me_test and e.outcome in ('as_is', 'edited') and e.similarity >= 0.75
         and e.decided_at > now() - interval '90 days'
         and char_length(e.final_text) between 12 and case f when 'bio' then 240 when 'headline' then 60 else 140 end
         and e.final_text !~* '(@|https?:|www\.|\.com\y|\d{5,}|\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}|#\s?\d{3,}|\ylic(ense|\.)?\y.*\d)'
         and not exists (select 1 from public.user_blocks b where (b.blocker_id = p_user and b.blocked_id = e.user_id) or (b.blocker_id = e.user_id and b.blocked_id = p_user))
         and (select count(*) from public.user_blocks b where b.blocked_id = e.user_id) < 3
         and case f
               when 'caption' then exists (select 1 from public.posts po where po.author_id = e.user_id and btrim(po.body) = e.final_text and not po.hidden and po.crew_id is null and not po.only_me
                                             and not exists (select 1 from public.post_reports r where r.post_id = po.id)) and private.vis_on(e.user_id, 'profile')
               when 'passport_line' then exists (select 1 from public.work_entries w where w.worker_id = e.user_id and btrim(w.description) = e.final_text and w.crew_id is null and not w.only_me
                                             and (w.post_id is null or exists (select 1 from public.posts po where po.id = w.post_id and not po.hidden)))
                                             and private.vis_on(e.user_id, 'work')
               when 'headline' then exists (select 1 from public.profiles pr where pr.id = e.user_id and btrim(pr.title) = e.final_text) and private.vis_on(e.user_id, 'profile')
               else exists (select 1 from public.profiles pr where pr.id = e.user_id and btrim(pr.bio) = e.final_text) and private.vis_on(e.user_id, 'profile')
             end
    ), one as (
      select distinct on (user_id) user_id, final_text, same_trade, likes, decided_at from pool order by user_id, same_trade desc, likes desc, decided_at desc
    ), pick as (
      select * from one
       where case when (select count(*) from one where same_trade) >= 3 then same_trade else true end
       order by same_trade desc, likes desc, decided_at desc limit 5
    )
    select coalesce(jsonb_agg(jsonb_build_object('t', final_text, 'same_trade', same_trade, 'likes', likes) order by same_trade desc, likes desc, decided_at desc), '[]'::jsonb) into ex from pick;
    out := out || jsonb_build_object(f, ex);
  end loop;

  -- Style note from how members edit the primary suggestion (caption / headline): fixed sentences only, never member text.
  -- Same trade if there is enough data (6 edits from 3 members), else all trades (8 edits from 3 members).
  for pass in 1..2 loop
    select count(*), count(distinct e.user_id),
           avg((length(e.final_text) < 0.85 * length(e.suggestion_text))::int), avg((length(e.final_text) > 1.2 * length(e.suggestion_text))::int),
           avg(((e.suggestion_text ~ '[!#]') and (e.final_text !~ '[!#]'))::int),
           percentile_cont(0.5) within group (order by length(e.final_text))::int
      into n_all, n_users, shorter, longer, punct, med
      from public.ai_events e
     where e.field = prim and e.is_test = me_test and e.outcome = 'edited' and e.decided_at > now() - interval '60 days'
       and (pass = 2 or (v_trade is not null and e.trade = v_trade));
    exit when n_all >= case pass when 1 then 6 else 8 end and n_users >= 3;
    n_all := 0;
  end loop;
  if n_all > 0 then
    note := case when shorter >= 0.5 then format('People usually trim these suggestions. Keep it brief, around %s characters.', med)
                 when longer >= 0.5 then 'People usually add detail to these suggestions. Name the specific task or material you can see, in one or two short sentences.'
                 else null end;
    if punct >= 0.35 then note := concat_ws(' ', note, 'People remove exclamation marks and hashtags. Stay plain.'); end if;
  end if;
  select count(*), count(*) filter (where e.outcome = 'discarded') into n_all, n_disc from public.ai_events e
   where e.field = prim and e.is_test = me_test and e.decided_at > now() - interval '60 days' and (v_trade is null or e.trade = v_trade);
  if n_all >= 10 and n_disc::numeric / n_all >= 0.5 then note := concat_ws(' ', note, 'These suggestions are often replaced entirely. Stay literal and say only what is clearly visible.'); end if;
  return out || jsonb_build_object('note', note);
end $function$;

CREATE OR REPLACE FUNCTION public.company_confirm_requests(p_limit integer DEFAULT 50)
 RETURNS TABLE(entry_id uuid, description text, photo_paths text[], work_date date, town text, region text, trade text, tagged_at timestamp with time zone, company_id uuid, company_name text, worker jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  return query
    select w.id, w.description, w.photo_paths, w.work_date, w.town, w.region, w.trade, w.company_tagged_at, w.company_id, e.name,
           jsonb_build_object('id', p.id, 'kind', p.kind, 'display_name', p.display_name, 'handle', p.handle, 'title', p.title, 'trade', p.trade,
                              'city', p.city, 'color', p.color, 'avatar_url', p.avatar_url, 'verified', passport_badge(p.id), 'identity_verified', p.identity_verified)
      from work_entries w
      join employer_members m on m.employer_id = w.company_id and m.user_id = me and m.role in ('owner', 'admin')
      join employers e on e.id = w.company_id
      join profiles p on p.id = w.worker_id
     where w.company_status = 'pending' and w.worker_id <> me and not w.only_me
       and not private.is_blocked(me, w.worker_id) and not private.test_mismatch(me, w.worker_id)
     order by w.company_tagged_at desc
     limit least(greatest(coalesce(p_limit, 50), 1), 100);
end $function$;

CREATE OR REPLACE FUNCTION public.search_places(p_q text DEFAULT ''::text, p_limit integer DEFAULT 12)
 RETURNS TABLE(city text, region text, people integer, jobs integer, work integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare q text := lower(btrim(left(coalesce(p_q, ''), 60))); lim int := least(greatest(coalesce(p_limit, 12), 1), 20);
begin
  perform private.search_tick();
  return query
  with src as (
    select p.city c, p.region r, 1 pe, 0 jo, 0 wo from profiles p where p.onboarded_at is not null and not (p.id = any (private.blocked_ids()))
    union all select j.city, j.region, 0, 1, 0 from jobs j where j.status = 'open'
    union all select w.town, w.region, 0, 0, 1 from work_entries w where not (w.worker_id = any (private.blocked_ids())) and (not w.only_me or w.worker_id = (select auth.uid()))),
  g as (
    select min(btrim(s.c)) c, min(s.r) r, sum(s.pe)::int pe, sum(s.jo)::int jo, sum(s.wo)::int wo
      from src s where nullif(btrim(s.c), '') is not null
     group by lower(btrim(s.c)), lower(coalesce(s.r, '')))
  select g.c, g.r, g.pe, g.jo, g.wo from g
   where q = '' or lower(g.c) like q || '%' or lower(g.c) like '% ' || q || '%' or lower(coalesce(g.r, '')) = q
   order by (q <> '' and lower(g.c) like q || '%') desc, g.pe + g.jo + g.wo desc, g.c
   limit lim;
end $function$;

CREATE OR REPLACE FUNCTION public.suggest_places(p_q text, p_limit integer DEFAULT 8)
 RETURNS TABLE(city text, region text, country text, lat double precision, lng double precision)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with src as (
    select p.city, p.region, p.country, p.lat, p.lng from profiles p where p.onboarded_at is not null
    union all select j.city, j.region, j.country, j.lat, j.lng from jobs j
    union all select e.city, e.region, e.country, e.lat, e.lng from employers e
    union all select w.town, w.region, null::text, null::float8, null::float8 from work_entries w where (not w.only_me or w.worker_id = (select auth.uid())))
  select min(s.city), min(s.region), min(s.country), max(s.lat), max(s.lng)
    from src s
   where (select auth.uid()) is not null
     and char_length(btrim(coalesce(p_q, ''))) >= 2
     and s.city is not null
     and left(lower(s.city), char_length(btrim(p_q))) = lower(btrim(p_q))
   group by lower(s.city), lower(coalesce(s.region, '')), lower(coalesce(s.country, ''))
   order by count(*) desc, min(s.city)
   limit least(greatest(coalesce(p_limit, 8), 1), 15)
$function$;

CREATE OR REPLACE FUNCTION public.place_summary(p_city text, p_region text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c text := lower(btrim(left(coalesce(p_city, ''), 60))); r text := nullif(lower(btrim(left(coalesce(p_region, ''), 40))), ''); blk uuid[];
begin
  if auth.uid() is null then raise exception 'Sign in to see places' using errcode = '42501'; end if;
  if c = '' then return null; end if;
  blk := private.blocked_ids();
  return jsonb_build_object(
    'city', (select min(x.city) from (select p.city from profiles p where lower(btrim(p.city)) = c union all select j.city from jobs j where lower(btrim(j.city)) = c union all select w.town from work_entries w where (not w.only_me or w.worker_id = (select auth.uid())) and lower(btrim(w.town)) = c) x),
    'region', p_region,
    'people', coalesce((select jsonb_agg(private.lite(p.id) order by public.passport_badge(p.id) desc, p.display_name) from (
        select p.id, p.display_name from profiles p where p.onboarded_at is not null and lower(btrim(p.city)) = c and (r is null or lower(coalesce(p.region, '')) = r)
           and not (p.id = any (blk)) order by p.display_name limit 30) p), '[]'::jsonb),
    'crews', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name, 'slug', k.slug, 'icon', k.icon, 'color', k.color, 'kind', k.kind, 'trade', k.trade, 'region', k.region,
                 'member_count', (select count(*) from crew_members m where m.crew_id = k.id), 'local_members', k.n) order by k.n desc, k.name) from (
        select k.*, (select count(*) from crew_members m join profiles p on p.id = m.user_id where m.crew_id = k.id and lower(btrim(p.city)) = c)::int n
          from crews k) k where k.n > 0 or lower(coalesce(k.region, '')) like c || '%' limit 12), '[]'::jsonb),
    'work', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'description', w.description, 'photo_path', w.photo_paths[1], 'trade', w.trade, 'town', w.town, 'region', w.region,
                 'work_date', w.work_date, 'post_id', w.post_id, 'worker', private.lite(w.worker_id)) order by w.created_at desc) from (
        select * from work_entries w where (not w.only_me or w.worker_id = (select auth.uid())) and lower(btrim(w.town)) = c and (r is null or lower(coalesce(w.region, '')) = r) and not (w.worker_id = any (blk))
           and coalesce(array_length(w.photo_paths, 1), 0) > 0 order by w.created_at desc limit 18) w), '[]'::jsonb),
    'jobs', coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'title', j.title, 'trade', j.trade, 'city', j.city, 'region', j.region, 'pay_min', j.pay_min, 'pay_max', j.pay_max,
                 'pay_unit', j.pay_unit, 'job_type', j.job_type, 'created_at', j.created_at, 'employer', (select e.name from employers e where e.id = j.employer_id)) order by j.created_at desc) from (
        select * from jobs j where j.status = 'open' and lower(btrim(j.city)) = c and (r is null or lower(coalesce(j.region, '')) = r) order by j.created_at desc limit 12) j), '[]'::jsonb));
end $function$;
