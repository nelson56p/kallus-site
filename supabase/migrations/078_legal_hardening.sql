-- 078_legal_hardening.sql
-- Kallus v153: Pre-trade-school legal, privacy & compliance hardening.
-- 1) FERPA-safe private-by-default school cohort rosters (crews.public_roster DEFAULT false + set_crew_school)
-- 2) Apple Guideline 1.2 UGC reporting for Company Pages, Company Photos/Video Clips, and Project Dispatch (content_reports)
-- 3) Account deletion compliance: Stream UID discovery across posts/work_entries/company_photos/stream_uploads,
--    plus non-PII hashed Terms acceptance audit retention (tos_acceptance_audit) surviving account deletion.
-- 4) Supabase anon RPC lockdown: split dispatch_posts_read policy so anon no longer needs EXECUTE on is_admin() or is_company_manager(uuid).

-- 1. FERPA: school cohort rosters are private by default unless explicitly opted in.
alter table public.crews alter column public_roster set default false;

create or replace function public.set_crew_school(
  p_crew uuid,
  p_school_cohort boolean,
  p_school_name text default null::text,
  p_program text default null::text,
  p_cohort_term text default null::text,
  p_instructor_name text default null::text,
  p_instructor uuid default null::uuid,
  p_public_roster boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  me uuid := (select auth.uid());
  c public.crews;
  clean text;
  is_adm boolean := (select public.is_admin());
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if not (public.is_crew_leader(p_crew, me) or is_adm) then
    raise exception 'Only the crew owner or a crew leader can change this' using errcode = '42501';
  end if;
  select * into c from public.crews where id = p_crew;
  if c.id is null then raise exception 'Crew not found' using errcode = 'P0002'; end if;
  if not (c.created_by = me or is_adm) then
    p_instructor := c.instructor_id;
  end if;
  if p_instructor is not null and not exists (
       select 1 from public.crew_members m where m.crew_id = p_crew and m.user_id = p_instructor) then
    raise exception 'The instructor must be a member of this crew' using errcode = '22023';
  end if;
  clean := nullif(btrim(regexp_replace(coalesce(p_school_name, ''), '\s+', ' ', 'g')), '');
  if coalesce(p_school_cohort, false) and clean is null then
    raise exception 'Add the school name' using errcode = '22023';
  end if;
  if public.crew_text_blocked(coalesce(p_school_name, '') || ' ' || coalesce(p_program, '') || ' ' || coalesce(p_cohort_term, '') || ' ' || coalesce(p_instructor_name, '')) then
    raise exception 'That wording isn’t allowed on Kallus. Try something else.' using errcode = '22023';
  end if;
  update public.crews
     set crew_type = case when coalesce(p_school_cohort, false) then 'school_cohort' when kind = 'passion' then 'passion' else 'trade' end,
         school_name = case when coalesce(p_school_cohort, false) then left(clean, 120) else null end,
         program = case when coalesce(p_school_cohort, false) then nullif(btrim(left(regexp_replace(coalesce(p_program, ''), '\s+', ' ', 'g'), 80)), '') else null end,
         cohort_term = case when coalesce(p_school_cohort, false) then nullif(btrim(left(regexp_replace(coalesce(p_cohort_term, ''), '\s+', ' ', 'g'), 40)), '') else null end,
         instructor_name = case when coalesce(p_school_cohort, false) then nullif(btrim(left(regexp_replace(coalesce(p_instructor_name, ''), '\s+', ' ', 'g'), 80)), '') else null end,
         instructor_id = case when coalesce(p_school_cohort, false) then p_instructor else null end,
         public_roster = case when coalesce(p_school_cohort, false) then coalesce(p_public_roster, false) else false end,
         school_verified = case when coalesce(p_school_cohort, false) then school_verified else false end
   where id = p_crew
  returning * into c;
  return jsonb_build_object('id', c.id, 'crew_type', c.crew_type, 'is_school_cohort', c.is_school_cohort, 'school_name', c.school_name,
    'program', c.program, 'cohort_term', c.cohort_term, 'instructor_name', c.instructor_name, 'instructor_id', c.instructor_id,
    'school_verified', c.school_verified, 'public_roster', c.public_roster);
end $function$;

-- 2. Apple Guideline 1.2: UGC reporting for Company Pages, Company Photos/Video Clips, and Project Dispatch listings.
create table if not exists public.content_reports (
  id uuid primary key default gen_random_uuid(),
  target_type text not null check (target_type in ('company', 'company_photo', 'dispatch')),
  target_id uuid not null,
  reporter_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  reason public.report_reason not null,
  note text check (note is null or char_length(note) <= 500),
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null,
  unique (target_type, target_id, reporter_id)
);

create index if not exists content_reports_status_created_idx
  on public.content_reports (status, created_at desc);

alter table public.content_reports enable row level security;

drop policy if exists content_reports_insert on public.content_reports;
create policy content_reports_insert on public.content_reports
  for insert to authenticated
  with check (reporter_id = (select auth.uid()));

drop policy if exists content_reports_select on public.content_reports;
create policy content_reports_select on public.content_reports
  for select to authenticated
  using (reporter_id = (select auth.uid()) or (select public.is_admin()));

drop policy if exists content_reports_update on public.content_reports;
create policy content_reports_update on public.content_reports
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

grant select, insert, update on public.content_reports to authenticated;
revoke all on public.content_reports from anon;

-- 3. Account deletion: Stream UID discovery + non-PII Terms acceptance audit retention.
create or replace function public.stream_my_uids()
returns setof text
language sql
stable
security definer
set search_path to ''
as $function$
  select distinct uid from (
    select s.uid from public.stream_uploads s where s.user_id = (select auth.uid()) and s.status <> 'deleted'
    union
    select p.stream_uid as uid from public.posts p where p.author_id = (select auth.uid()) and p.stream_uid is not null
    union
    select w.stream_uid as uid from public.work_entries w where w.worker_id = (select auth.uid()) and w.stream_uid is not null
    union
    select cp.stream_uid as uid from public.company_photos cp where cp.uploaded_by = (select auth.uid()) and cp.stream_uid is not null
  ) x
  where uid is not null and uid <> ''
$function$;

create or replace function public.account_purge_stream_uids(p_user uuid)
returns setof text
language sql
stable
security definer
set search_path to ''
as $function$
  select distinct uid from (
    select s.uid from public.stream_uploads s where s.user_id = p_user and s.status <> 'deleted'
    union
    select p.stream_uid as uid from public.posts p where p.author_id = p_user and p.stream_uid is not null
    union
    select w.stream_uid as uid from public.work_entries w where w.worker_id = p_user and w.stream_uid is not null
    union
    select cp.stream_uid as uid from public.company_photos cp where cp.uploaded_by = p_user and cp.stream_uid is not null
  ) x
  where uid is not null and uid <> ''
$function$;

revoke all on function public.account_purge_stream_uids(uuid) from public, anon, authenticated;
grant execute on function public.account_purge_stream_uids(uuid) to service_role;

-- Non-PII legal audit log of Terms acceptance timestamps (survives auth.users deletion for statutory contract/dispute defense).
create table if not exists public.tos_acceptance_audit (
  id uuid primary key default gen_random_uuid(),
  user_id_hash text not null,
  tos_version text not null,
  accepted_at timestamptz not null,
  context text not null,
  archived_at timestamptz not null default now(),
  unique (user_id_hash, tos_version, accepted_at)
);

alter table public.tos_acceptance_audit enable row level security;
revoke all on public.tos_acceptance_audit from public, anon, authenticated;
grant select, insert on public.tos_acceptance_audit to service_role;

create or replace function public.archive_tos_acceptance_on_delete()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  insert into public.tos_acceptance_audit (user_id_hash, tos_version, accepted_at, context)
  values (
    encode(extensions.digest(old.user_id::text, 'sha256'), 'hex'),
    old.tos_version,
    old.accepted_at,
    old.context
  )
  on conflict (user_id_hash, tos_version, accepted_at) do nothing;
  return old;
end $function$;

revoke all on function public.archive_tos_acceptance_on_delete() from public, anon, authenticated;

drop trigger if exists trg_archive_tos_acceptance on public.tos_acceptances;
create trigger trg_archive_tos_acceptance
  before delete on public.tos_acceptances
  for each row execute function public.archive_tos_acceptance_on_delete();

-- 4. Supabase anon RPC lockdown: split dispatch_posts_read so anon never needs is_admin() or is_company_manager(uuid).
drop policy if exists dispatch_posts_read on public.dispatch_posts;

create policy dispatch_posts_read_anon on public.dispatch_posts
  for select to anon
  using (status = any (array['open'::text, 'filled'::text]));

create policy dispatch_posts_read_auth on public.dispatch_posts
  for select to authenticated
  using (
    status = any (array['open'::text, 'filled'::text])
    or public.is_company_manager(company_id)
    or (select public.is_admin())
  );

revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated, service_role;

revoke execute on function public.is_company_manager(uuid) from public, anon;
grant execute on function public.is_company_manager(uuid) to authenticated, service_role;
