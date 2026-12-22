-- v115: Global Terms of Service & Liability Waiver clickwrap audit log (version 2026-12-22).
-- Append-only server-side record of each user's acceptance: who, which version, server timestamp, device, context.

create table if not exists public.tos_acceptances (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  tos_version text not null,
  accepted_at timestamptz not null default now(),
  user_agent text,
  context text not null default 'app',
  constraint tos_acceptances_user_version_key unique (user_id, tos_version),
  constraint tos_acceptances_version_ok check (tos_version ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  constraint tos_acceptances_context_ok check (context in ('app', 'signup', 'prompt', 'signup_metadata')),
  constraint tos_acceptances_ua_ok check (user_agent is null or char_length(user_agent) <= 400)
);
-- The unique (user_id, tos_version) index already serves user_id lookups (leading column).

alter table public.tos_acceptances enable row level security;
revoke all on table public.tos_acceptances from public, anon, authenticated;
grant select on table public.tos_acceptances to authenticated;

drop policy if exists tos_acceptances_select_own on public.tos_acceptances;
create policy tos_acceptances_select_own on public.tos_acceptances
  for select to authenticated
  using ((select auth.uid()) = user_id);

alter table public.profiles add column if not exists tos_version text;
alter table public.profiles add column if not exists tos_accepted_at timestamptz;

-- Clients can UPDATE their own profile row; keep the acceptance stamp server-only.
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
  end if;
  new.business_name := nullif(btrim(regexp_replace(coalesce(new.business_name, ''), '\s+', ' ', 'g')), '');
  if new.kind::text <> 'worker' then new.work_status := null; new.hiring := false; end if;
  return new;
end $function$;

create or replace function public.accept_tos(p_version text, p_user_agent text default null, p_context text default 'app')
 returns jsonb
 language plpgsql
 security definer
 set search_path = public
as $function$
declare
  uid uuid := (select auth.uid());
  ts timestamptz;
  ctx text := coalesce(nullif(btrim(p_context), ''), 'app');
begin
  if uid is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  if p_version is null or btrim(p_version) = '' or p_version !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or p_version::date > current_date + 1 then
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

revoke all on function public.accept_tos(text, text, text) from public, anon;
grant execute on function public.accept_tos(text, text, text) to authenticated;

-- Sign-up with email confirmation: the account (and the ticked agreement in its metadata) exists before the first session.
-- Record the acceptance at account creation with the server timestamp; accept_tos() later is a no-op for the same version.
create or replace function public.handle_new_user()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb); nm text; tv text := coalesce(meta->>'terms_version', '');
begin
  nm := left(coalesce(nullif(trim(meta->>'display_name'), ''), 'Kallus member'), 80);
  if length(nm) < 2 then nm := rpad(nm, 2, '.'); end if;
  insert into profiles (id, kind, display_name, handle)
  values (new.id, case when meta->>'kind' = 'employer' and private.company_signup_enabled() then 'employer'::profile_kind else 'worker'::profile_kind end,
          nm, private.free_handle(private.handle_base(nm), new.id));
  insert into profile_contacts (user_id, email) values (new.id, new.email);
  if meta->>'age_confirmed' = 'true' and tv ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    insert into public.user_consents (user_id, terms_version, source) values (new.id, tv, 'signup') on conflict do nothing;
    insert into public.tos_acceptances (user_id, tos_version, user_agent, context)
    values (new.id, tv, left(nullif(meta->>'tos_user_agent', ''), 400), 'signup_metadata') on conflict (user_id, tos_version) do nothing;
    update public.profiles p set tos_version = tv, tos_accepted_at = (select t.accepted_at from public.tos_acceptances t where t.user_id = new.id and t.tos_version = tv)
    where p.id = new.id;
  end if;
  if coalesce(meta->>'ref', '') <> '' then
    begin perform private.record_referral(new.id, left(meta->>'ref', 200), 'signup', left(coalesce(meta->>'ref_src', ''), 20));
    exception when others then raise warning 'record_referral failed: %', sqlstate;   -- never block sign-up
    end;
  end if;
  return new;
end $function$;
