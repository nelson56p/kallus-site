-- 075_cover_photos.sql
-- v150: optional custom cover photo for Passports (profiles.cover_url) and Company pages (companies.cover_url).
-- Values:
--   NULL                                   -> Auto (latest work photo, falling back to the trade texture)
--   preset:concrete|electrical|welding|plumbing|hvac -> built-in trade backdrop
--   <uid>/<folder>/<file>                  -> an uploaded cover (/cover/) or a pinned existing work photo
-- Additive and idempotent.

alter table public.profiles  add column if not exists cover_url text;
alter table public.companies add column if not exists cover_url text;

alter table public.profiles drop constraint if exists profiles_cover_url_chk;
alter table public.profiles add constraint profiles_cover_url_chk check (
  cover_url is null
  or cover_url in ('preset:concrete','preset:electrical','preset:welding','preset:plumbing','preset:hvac')
  or (char_length(cover_url) <= 200
      and cover_url ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9][A-Za-z0-9._/-]*\.(jpg|jpeg|png|webp)$'
      and cover_url !~ '\.\.')
);

alter table public.companies drop constraint if exists companies_cover_url_chk;
alter table public.companies add constraint companies_cover_url_chk check (
  cover_url is null
  or cover_url in ('preset:concrete','preset:electrical','preset:welding','preset:plumbing','preset:hvac')
  or (char_length(cover_url) <= 200
      and cover_url ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9][A-Za-z0-9._/-]*\.(jpg|jpeg|png|webp)$'
      and cover_url !~ '\.\.')
);

-- Column-level grants (profiles SELECT and companies SELECT/UPDATE are column-scoped).
grant select (cover_url) on public.profiles to authenticated;
grant select (cover_url) on public.companies to anon, authenticated;
grant update (cover_url) on public.companies to authenticated;

-- Other members read profiles through v_public_profiles (security_invoker). Append cover_url.
create or replace view public.v_public_profiles with (security_invoker = true) as
 SELECT id,
    kind,
    display_name,
    handle,
    trade,
    title,
    city,
    region,
    color,
    identity_verified,
    created_at,
    passport_badge(id) AS verified,
    country,
    avatar_url,
    work_status,
    business_name,
    hiring,
    cover_url
   FROM profiles p;
grant select (cover_url) on public.v_public_profiles to authenticated;

-- Passport cover paths must live in the owner's own storage folder (same rule as avatar_url).
create or replace function public.profiles_guard()
 returns trigger
 language plpgsql
 set search_path to 'public', 'extensions'
as $function$
begin
  if is_client() then
    if tg_op = 'INSERT' then
      new.identity_verified := false; new.employer_id := null; new.hiring := false;
      new.tos_version := null; new.tos_accepted_at := null;   -- v115: only accept_tos() sets these
    else
      new.identity_verified := old.identity_verified; new.employer_id := old.employer_id; new.id := old.id;
      new.hiring := old.hiring;   -- only set_hiring() changes this
      new.tos_version := old.tos_version; new.tos_accepted_at := old.tos_accepted_at;   -- v115: only accept_tos() sets these
      if old.onboarded_at is not null then new.kind := old.kind; end if;   -- role is picked at sign-up / onboarding only
      -- Company sign-up closed: a tradesperson can't become a Company during onboarding (existing Company rows unaffected)
      if new.kind::text = 'employer' and old.kind::text <> 'employer' and not private.company_signup_enabled() then new.kind := old.kind; end if;
    end if;
    if new.avatar_url is not null and split_part(new.avatar_url, '/', 1) <> new.id::text then
      raise exception 'Profile photo must be uploaded to your own folder' using errcode = '42501';
    end if;
    -- v150: a Passport cover photo must be one of the owner's own uploads / work photos.
    if new.cover_url is not null and new.cover_url not like 'preset:%' and split_part(new.cover_url, '/', 1) <> new.id::text then
      raise exception 'Cover photo must be one of your own photos' using errcode = '42501';
    end if;
  end if;
  new.business_name := nullif(btrim(regexp_replace(coalesce(new.business_name, ''), '\s+', ' ', 'g')), '');
  if new.kind::text <> 'worker' then new.work_status := null; new.hiring := false; end if;
  return new;
end $function$;

-- Company cover: a pinned team work photo must belong to this company; a fresh upload must be the editor's own /cover/ file.
create or replace function private.companies_before()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare base text; cand text; n int := 1; me uuid := (select auth.uid());
begin
  if tg_op = 'INSERT' then
    if me is not null then new.owner_id := me; end if;
    if (select count(*) from public.companies c where c.owner_id = new.owner_id) >= 10 then
      raise exception 'You can run up to 10 company pages' using errcode = '22023';
    end if;
    base := left(private.company_slug_base(new.name), 48);
    base := btrim(base, '-');
    if char_length(base) < 2 then base := 'company'; end if;
    if base in ('new', 'edit', 'create', 'admin', 'me') then base := base || '-co'; end if;
    cand := base;
    while exists (select 1 from public.companies c where c.slug = cand) loop
      n := n + 1; cand := base || '-' || n;
    end loop;
    new.slug := cand;
    new.created_at := now();
  else
    new.id := old.id; new.owner_id := old.owner_id; new.slug := old.slug; new.created_at := old.created_at;
    -- card_url only via set_company_card() (which sets kallus.company_card for this transaction)
    if me is not null and coalesce(current_setting('kallus.company_card', true), '') <> '1' then new.card_url := old.card_url; end if;
  end if;
  if me is not null and new.logo_url is not null and (tg_op = 'INSERT' or new.logo_url is distinct from old.logo_url) then
    if split_part(new.logo_url, '/', 1) <> me::text then
      raise exception 'Upload the company logo from your own account' using errcode = '42501';
    end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'post-photos' and o.name = new.logo_url) then
      raise exception 'That logo did not finish uploading. Try again.' using errcode = '22023';
    end if;
  end if;
  -- v150: cover photo validation (only when it changes).
  if me is not null and new.cover_url is not null and new.cover_url not like 'preset:%'
     and (tg_op = 'INSERT' or new.cover_url is distinct from old.cover_url) then
    if not (
      (tg_op = 'UPDATE' and exists (select 1 from public.company_photos p where p.company_id = new.id and p.photo_path = new.cover_url))
      or (new.cover_url ~ ('^' || me::text || '/cover/[A-Za-z0-9._-]+$')
          and exists (select 1 from storage.objects o where o.bucket_id = 'post-photos' and o.name = new.cover_url))
    ) then
      raise exception 'Pick one of this company''s work photos or upload a new cover.' using errcode = '22023';
    end if;
  end if;
  new.name := btrim(regexp_replace(new.name, '\s+', ' ', 'g'));
  new.website := nullif(btrim(coalesce(new.website, '')), '');
  new.phone := nullif(btrim(coalesce(new.phone, '')), '');
  new.updated_at := now();
  return new;
end $function$;

-- Uploaded covers live at <uid>/cover/<file>.jpg and are readable only while a Passport or company page uses them.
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
    else false end
$function$;

-- Shared Passport links carry the chosen cover.
create or replace function public.get_shared_passport(p_token text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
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
                 'color', p.color, 'avatarUrl', p.avatar_url, 'coverUrl', p.cover_url, 'identityVerified', p.identity_verified, 'memberSince', p.created_at,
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
                   from (select * from work_entries we where we.worker_id = p.id and not we.only_me and private.post_crew_ok(we.post_id)
                          and not exists (select 1 from posts hp where hp.id = we.post_id and hp.hidden)
                        order by work_date desc, created_at desc limit 60) w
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
