-- 070_security_hardening_private_rls_rpc.sql
-- KBE-133 hardening (approved by Preston, Dec 23, 2026). Database only; no frontend change.
--
-- Phase 1: enable RLS (no FORCE) on the 10 remaining private tables. Only postgres has grants on
--          them and postgres/service_role bypass RLS, so behaviour is unchanged (defense in depth).
-- Phase 2a: revoke the unreachable anon EXECUTE on three private RLS helpers (authenticated keeps it).
-- Phase 2b: make authenticated's EXECUTE on the 17 private functions explicit, then revoke the
--          default PUBLIC EXECUTE, and stop PUBLIC getting EXECUTE on future private functions.
-- Phase 2c: get_shared_passport hides moderator-hidden posts (same rule as get_shared_collections /
--          get_shared_highlights); get_confirm_request returns only the state once a request is
--          expired or answered; respond_to_confirm caps name (80) and note (300) to the column
--          CHECK limits; generous per-caller rate limits on company_page, get_cohort_roster,
--          get_passport_endorsements, get_confirm_request; accept_tos / accept_terms only accept
--          published Terms versions.
-- Not changed: USAGE on schema private for authenticated; anon EXECUTE on the 21 public RPCs;
--          search_path on the six functions that use "public" (left as is); page_hits retention,
--          confirm_meta, school roster visibility; existing tos_acceptances rows.

-- Phase 1 ---------------------------------------------------------------------------------
alter table private.admins            enable row level security;
alter table private.ai_usage          enable row level security;
alter table private.app_settings      enable row level security;
alter table private.daily_active      enable row level security;
alter table private.hit_salts         enable row level security;
alter table private.join_alert_daily  enable row level security;
alter table private.join_alerts       enable row level security;
alter table private.page_hits         enable row level security;
alter table private.rate_hits         enable row level security;
alter table private.search_hits       enable row level security;

-- Phase 2a --------------------------------------------------------------------------------
revoke execute on function private.comment_crew_ok(uuid) from anon;
revoke execute on function private.crew_post_ok(uuid, uuid) from anon;
revoke execute on function private.post_crew_ok(uuid) from anon;

-- Phase 2b --------------------------------------------------------------------------------
-- Trigger functions: EXECUTE is checked when the trigger is created, not when it fires; the
-- explicit grants keep authenticated exactly where it was.
grant execute on function private.companies_verified_guard() to authenticated;
grant execute on function private.company_photos_private_guard() to authenticated;
grant execute on function private.crew_join_limit() to authenticated;
grant execute on function private.highlight_guard() to authenticated;
grant execute on function private.passport_collection_items_before() to authenticated;
grant execute on function private.passport_collections_before() to authenticated;
grant execute on function private.post_company_guard() to authenticated;
grant execute on function private.post_media_guard() to authenticated;
grant execute on function private.post_only_me_guard() to authenticated;
grant execute on function private.sync_only_me_post() to authenticated;
grant execute on function private.sync_only_me_work() to authenticated;
grant execute on function private.tool_guard() to authenticated;
grant execute on function private.work_inherit_only_me() to authenticated;
grant execute on function private.work_media_guard() to authenticated;
-- Helpers only called from postgres-owned SECURITY DEFINER functions; granted for parity.
grant execute on function private.company_slug_base(text) to authenticated;
grant execute on function private.report_alert_batches(timestamp with time zone, boolean) to authenticated;
grant execute on function private.report_reason_label(text) to authenticated;

revoke execute on function private.companies_verified_guard() from public;
revoke execute on function private.company_photos_private_guard() from public;
revoke execute on function private.crew_join_limit() from public;
revoke execute on function private.highlight_guard() from public;
revoke execute on function private.passport_collection_items_before() from public;
revoke execute on function private.passport_collections_before() from public;
revoke execute on function private.post_company_guard() from public;
revoke execute on function private.post_media_guard() from public;
revoke execute on function private.post_only_me_guard() from public;
revoke execute on function private.sync_only_me_post() from public;
revoke execute on function private.sync_only_me_work() from public;
revoke execute on function private.tool_guard() from public;
revoke execute on function private.work_inherit_only_me() from public;
revoke execute on function private.work_media_guard() from public;
revoke execute on function private.company_slug_base(text) from public;
revoke execute on function private.report_alert_batches(timestamp with time zone, boolean) from public;
revoke execute on function private.report_reason_label(text) from public;

alter default privileges for role postgres in schema private revoke execute on functions from public;

-- Phase 2c --------------------------------------------------------------------------------

-- get_shared_passport: exclude work attached to moderator-hidden posts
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

-- get_confirm_request: state only once expired/answered; per-caller rate limit
CREATE OR REPLACE FUNCTION public.get_confirm_request(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e hour_entries; w profiles; g engagements; v_state text;
begin
  perform private.rate_ok('get_confirm_request', 600, 600);
  select * into e from hour_entries where confirm_token = p_token;
  if not found then return jsonb_build_object('state', 'invalid'); end if;
  v_state := case when e.status = 'pending' and e.token_expires_at < now() then 'expired' else e.status::text end;
  -- Expired or already answered: the page only needs the state; no worker, jobsite or photo details.
  if v_state <> 'pending' then return jsonb_build_object('state', v_state); end if;
  select * into w from profiles where id = e.worker_id;
  select * into g from engagements where id = e.engagement_id;
  return jsonb_build_object(
    'state', v_state,
    'workerName', w.display_name, 'workerTitle', w.title, 'workerColor', w.color, 'workerAvatar', w.avatar_url,
    'employerName', g.employer_name, 'role', g.role, 'workDate', e.work_date, 'hours', e.hours,
    'description', e.description, 'jobsite', e.jobsite, 'foremanName', e.foreman_name,
    'photos', (select coalesce(jsonb_agg(jsonb_build_object('type', 'upload', 'src', x)), '[]') from unnest(e.photo_paths) x),
    'confirmedByName', e.confirmed_by_name, 'confirmedAt', e.confirmed_at, 'foremanNote', e.foreman_note);
end $function$;

-- respond_to_confirm: cap name at 80 and note at 300 characters
CREATE OR REPLACE FUNCTION public.respond_to_confirm(p_token text, p_decision text, p_name text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e hour_entries; v_meta jsonb;
begin
  select * into e from hour_entries where confirm_token = p_token for update;
  if not found then raise exception 'This link is not valid'; end if;
  if e.status <> 'pending' then raise exception 'This request was already answered'; end if;
  if e.token_expires_at < now() then raise exception 'This link has expired — ask for a new one'; end if;
  if coalesce(length(trim(p_name)), 0) < 2 then raise exception 'Type your name to sign'; end if;
  -- Column limits: foreman_name <= 80, foreman_note <= 300 (CHECK constraints).
  if length(trim(p_name)) > 80 then raise exception 'Please use 80 characters or fewer for your name'; end if;
  if length(trim(coalesce(p_note, ''))) > 300 then raise exception 'Please use 300 characters or fewer for your note'; end if;
  if auth.uid() is not null and auth.uid() = e.worker_id then raise exception 'You can’t confirm your own hours. Send the link to your foreman.'; end if;
  begin
    v_meta := jsonb_build_object('ua', left(current_setting('request.headers', true)::jsonb->>'user-agent', 300),
                                 'ip', split_part(current_setting('request.headers', true)::jsonb->>'x-forwarded-for', ',', 1),
                                 'uid', auth.uid(), 'at', now());
  exception when others then v_meta := jsonb_build_object('at', now());
  end;
  update hour_entries set confirm_meta = v_meta where id = e.id;
  if p_decision = 'confirm' then
    update hour_entries set status = 'confirmed', confirmed_by_name = trim(p_name), confirmed_at = now(), foreman_note = nullif(trim(p_note), '') where id = e.id;
  elsif p_decision = 'dispute' then
    if coalesce(length(trim(p_note)), 0) = 0 then raise exception 'Tell the worker what’s off'; end if;
    update hour_entries set status = 'disputed', confirmed_by_name = trim(p_name), confirmed_at = now(), foreman_note = trim(p_note) where id = e.id;
  else raise exception 'Unknown decision';
  end if;
  return jsonb_build_object('state', case when p_decision = 'confirm' then 'confirmed' else 'disputed' end);
end $function$;

-- company_page: per-caller rate limit (600 per 10 minutes)
CREATE OR REPLACE FUNCTION public.company_page(p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.companies; me uuid := (select auth.uid()); mgr boolean;
begin
  perform private.rate_ok('company_page', 600, 600);
  if p_key is null or char_length(p_key) > 80 then return null; end if;
  select * into c from public.companies x where x.slug = lower(p_key) or x.id::text = lower(p_key) limit 1;
  if not found then return null; end if;
  mgr := me is not null and (public.is_company_manager(c.id) or (select public.is_admin()));
  return jsonb_build_object(
    'company', to_jsonb(c),
    'isManager', coalesce(mgr, false),
    'isOwner', me is not null and c.owner_id = me,
    'myRole', (select m.role from public.company_members m where m.company_id = c.id and m.user_id = me),
    'members', coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'role', m.role, 'created_at', m.created_at,
         'profile', jsonb_build_object('id', p.id, 'display_name', p.display_name, 'handle', p.handle, 'trade', p.trade, 'title', p.title,
            'city', p.city, 'region', p.region, 'color', p.color, 'avatar_url', p.avatar_url, 'kind', p.kind))
         order by case m.role when 'owner' then 0 when 'manager' then 1 else 2 end, m.created_at)
       from public.company_members m join public.profiles p on p.id = m.user_id where m.company_id = c.id), '[]'::jsonb),
    'photos', coalesce((select jsonb_agg(
         to_jsonb(ph) || jsonb_build_object('uploader', case when u.id is null then null else jsonb_build_object(
           'id', u.id, 'display_name', u.display_name, 'handle', u.handle, 'avatar_url', u.avatar_url, 'trade', u.trade, 'color', u.color
         ) end)
         order by ph.created_at desc)
       from public.company_photos ph
       left join public.profiles u on u.id = ph.uploaded_by
       where ph.company_id = c.id), '[]'::jsonb),
    'dispatch', coalesce((select jsonb_agg(to_jsonb(d) order by (d.status = 'open') desc, d.created_at desc) from public.dispatch_posts d
         where d.company_id = c.id and (d.status in ('open', 'filled') or mgr)), '[]'::jsonb));
end;
$function$;

-- get_cohort_roster: per-caller rate limit (600 per 10 minutes)
CREATE OR REPLACE FUNCTION public.get_cohort_roster(p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid := (select auth.uid());
  c public.crews;
  v_admin boolean := coalesce((select public.is_admin()), false);
  v_member boolean;
  v_full boolean;
  v_can boolean;
  blocked uuid[] := coalesce((select private.blocked_ids()), '{}');
  members jsonb;
begin
  perform private.rate_ok('get_cohort_roster', 600, 600);
  if p_key is null or char_length(p_key) > 80 then return null; end if;
  select * into c from public.crews x where x.slug = lower(p_key) or x.id::text = lower(p_key) limit 1;
  if c.id is null then return null; end if;
  v_member := me is not null and (c.created_by = me or exists (select 1 from public.crew_members m where m.crew_id = c.id and m.user_id = me));
  v_full := v_member or v_admin or (c.crew_type = 'school_cohort' and c.public_roster);
  v_can := me is not null and private.can_endorse(c.id, me);
  if v_full then
    select coalesce(jsonb_agg(jsonb_build_object(
             'profile', private.lite(m.user_id),
             'joined_at', m.joined_at,
             'is_owner', m.user_id = c.created_by,
             'is_instructor', m.user_id = c.instructor_id,
             'endorsements', coalesce((
                select jsonb_agg(jsonb_build_object('id', e.id, 'label', e.label, 'skill', e.skill, 'note', e.note, 'hours', e.hours,
                         'level', e.level, 'created_at', e.created_at, 'instructor_name', coalesce(c.instructor_name, ip.display_name),
                         'instructor_id', e.instructor_id)
                       order by e.created_at desc)
                  from public.instructor_endorsements e
                  left join public.profiles ip on ip.id = e.instructor_id
                 where e.crew_id = c.id and e.student_id = m.user_id and e.revoked_at is null), '[]'::jsonb))
           order by (m.user_id = c.created_by) desc, p.display_name), '[]'::jsonb)
      into members
      from public.crew_members m
      join public.profiles p on p.id = m.user_id
     where m.crew_id = c.id
       and (m.user_id = me or not (m.user_id = any (blocked)));
  end if;
  return jsonb_build_object(
    'crew', jsonb_build_object('id', c.id, 'slug', c.slug, 'name', c.name, 'kind', c.kind, 'trade', c.trade, 'region', c.region,
       'description', c.description, 'icon', c.icon, 'color', c.color, 'member_count', c.member_count, 'crew_only', c.crew_only,
       'crew_type', c.crew_type, 'is_school_cohort', c.is_school_cohort, 'school_name', c.school_name, 'program', c.program,
       'cohort_term', c.cohort_term, 'instructor_name', c.instructor_name, 'school_verified', c.school_verified, 'public_roster', c.public_roster),
    'full', v_full, 'is_member', v_member, 'can_endorse', v_can, 'members', coalesce(members, '[]'::jsonb));
end $function$;

-- get_passport_endorsements: per-caller rate limit (600 per 10 minutes)
CREATE OR REPLACE FUNCTION public.get_passport_endorsements(p_student uuid)
 RETURNS TABLE(id uuid, label text, skill text, note text, hours numeric, level text, created_at timestamp with time zone, crew_id uuid, crew_slug text, crew_name text, school_name text, program text, cohort_term text, school_verified boolean, instructor_name text, instructor jsonb, can_revoke boolean)
 LANGUAGE sql
 VOLATILE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select e.id, e.label, e.skill, e.note, e.hours, e.level, e.created_at, e.crew_id, c.slug, c.name, c.school_name, c.program, c.cohort_term,
         c.school_verified, coalesce(c.instructor_name, ip.display_name),
         private.lite(e.instructor_id),
         coalesce((select auth.uid()) = e.instructor_id or private.can_endorse(e.crew_id, (select auth.uid())), false)
    from public.instructor_endorsements e
    join public.crews c on c.id = e.crew_id
    left join public.profiles ip on ip.id = e.instructor_id
   where (select private.rate_ok('get_passport_endorsements', 600, 600))
     and e.student_id = p_student
     and e.revoked_at is null
     and private.endorsement_visible(p_student)
   order by e.created_at desc
   limit 50
$function$;

-- accept_tos / accept_terms: published Terms versions only
CREATE OR REPLACE FUNCTION public.accept_tos(p_version text, p_user_agent text DEFAULT NULL::text, p_context text DEFAULT 'app'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  uid uuid := (select auth.uid());
  ts timestamptz;
  ctx text := coalesce(nullif(btrim(p_context), ''), 'app');
begin
  if uid is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  if p_version is null or btrim(p_version) = '' or p_version !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or p_version::date > current_date + 1 then
    raise exception 'Invalid terms version' using errcode = '22023';
  end if;
  -- Only published Terms versions can be recorded (current live version: 2026-12-22).
  if p_version not in ('2026-12-12', '2026-12-22') then
    raise exception 'Invalid terms version' using errcode = '22023';
  end if;
  if ctx not in ('app', 'signup', 'prompt') then ctx := 'app'; end if;

  insert into public.tos_acceptances (user_id, tos_version, user_agent, context)
  values (uid, p_version, left(nullif(btrim(coalesce(p_user_agent, '')), ''), 400), ctx)
  on conflict (user_id, tos_version) do nothing;

  select accepted_at into ts from public.tos_acceptances where user_id = uid and tos_version = p_version;

  update public.profiles set tos_version = p_version, tos_accepted_at = ts where id = uid;

  -- keep the earlier consent log (migration for 2026-12-12) in step
  insert into public.user_consents (user_id, terms_version, source)
  values (uid, p_version, case when ctx = 'signup' then 'signup' else 'existing_user_prompt' end)
  on conflict (user_id, terms_version) do nothing;

  return jsonb_build_object('ok', true, 'tos_version', p_version, 'accepted_at', ts);
end $function$;

CREATE OR REPLACE FUNCTION public.accept_terms(p_version text)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid := (select auth.uid()); ts timestamptz;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  if p_version is null or p_version !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or p_version::date > current_date + 1 then raise exception 'Invalid terms version' using errcode = '22023'; end if;
  -- Only published Terms versions can be recorded (current live version: 2026-12-22).
  if p_version not in ('2026-12-12', '2026-12-22') then raise exception 'Invalid terms version' using errcode = '22023'; end if;
  insert into public.user_consents (user_id, terms_version, source) values (uid, p_version, 'existing_user_prompt') on conflict (user_id, terms_version) do nothing;
  select terms_accepted_at into ts from public.user_consents where user_id = uid and terms_version = p_version;
  return ts;
end $function$;
