-- 082_admin_audit_log.sql
-- Immutable append-only admin & moderation audit log (Phase 1 enterprise readiness).
-- Records every admin and moderation action with actor, action, target, timestamp,
-- and minimal non-PII before/after metadata.

create table if not exists private.admin_audit_log (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  actor_id    uuid,
  actor_role  text not null default 'admin' check (actor_role in ('admin', 'system', 'trigger')),
  action      text not null check (length(btrim(action)) between 2 and 80),
  target_type text not null check (length(btrim(target_type)) between 2 and 40),
  target_id   text,
  before_meta jsonb,
  after_meta  jsonb
);

comment on table private.admin_audit_log is
  'Immutable append-only audit trail of all Kallus admin and moderation actions. No UPDATE/DELETE permitted except via documented retention purge GUC.';

create index if not exists idx_admin_audit_log_created_at
  on private.admin_audit_log (created_at desc);

create index if not exists idx_admin_audit_log_actor_created
  on private.admin_audit_log (actor_id, created_at desc)
  where actor_id is not null;

create index if not exists idx_admin_audit_log_target_created
  on private.admin_audit_log (target_type, target_id, created_at desc);

create index if not exists idx_admin_audit_log_action_created
  on private.admin_audit_log (action, created_at desc);

alter table private.admin_audit_log enable row level security;
revoke all on table private.admin_audit_log from public, anon, authenticated;
revoke all on sequence private.admin_audit_log_id_seq from public, anon, authenticated;

-- Enforce strict append-only immutability.
-- Only a documented retention/cleanup path executed by postgres/supabase_admin/service_role
-- with SET LOCAL kallus.audit_retention_purge = 'allow' may delete rows.
create or replace function private.admin_audit_log_immutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE'
     and current_setting('kallus.audit_retention_purge', true) = 'allow'
     and current_user in ('postgres', 'supabase_admin', 'service_role') then
    return old;
  end if;
  raise exception 'private.admin_audit_log is append-only; % is prohibited', tg_op
    using errcode = '42501';
end;
$$;

drop trigger if exists trg_admin_audit_log_immutable on private.admin_audit_log;
create trigger trg_admin_audit_log_immutable
  before update or delete on private.admin_audit_log
  for each row execute function private.admin_audit_log_immutable();

-- Internal helper called by admin/moderation RPCs and triggers.
create or replace function private.write_admin_audit(
  p_action      text,
  p_target_type text,
  p_target_id   text default null,
  p_before      jsonb default null,
  p_after       jsonb default null,
  p_actor       uuid default null,
  p_actor_role  text default 'admin'
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_actor uuid := coalesce(p_actor, (select auth.uid()));
begin
  insert into private.admin_audit_log (
    actor_id, actor_role, action, target_type, target_id, before_meta, after_meta
  ) values (
    v_actor,
    coalesce(nullif(p_actor_role, ''), 'admin'),
    p_action,
    p_target_type,
    p_target_id,
    p_before,
    p_after
  )
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function private.write_admin_audit(text, text, text, jsonb, jsonb, uuid, text) from public, anon, authenticated;

-- Trigger on private.admins so admin grants/revocations (including cascade on account deletion) are always recorded.
create or replace function private.admins_audit_trg()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.write_admin_audit(
      'admin.granted', 'admin', new.user_id::text,
      null, jsonb_build_object('user_id', new.user_id),
      (select auth.uid()),
      case when (select auth.uid()) is null then 'system' else 'admin' end
    );
    return new;
  elsif tg_op = 'DELETE' then
    perform private.write_admin_audit(
      'admin.revoked', 'admin', old.user_id::text,
      jsonb_build_object('user_id', old.user_id), null,
      (select auth.uid()),
      case when (select auth.uid()) is null then 'system' else 'admin' end
    );
    return old;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_admins_audit on private.admins;
create trigger trg_admins_audit
  after insert or delete on private.admins
  for each row execute function private.admins_audit_trg();

-- Wire audit logging into all admin & moderation RPCs (preserving exact signatures and return types).

create or replace function public.admin_resolve_report(
  p_kind text,
  p_id uuid,
  p_status text default 'dismissed'::text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_admin();
  st text := case when p_status in ('dismissed','actioned','open') then p_status else 'dismissed' end;
  prev_status text;
  v_target text;
begin
  if p_kind = 'post' then
    select status, post_id::text into prev_status, v_target from public.post_reports where id = p_id;
    update public.post_reports set status = st, resolved_at = case when st = 'open' then null else now() end, resolved_by = case when st = 'open' then null else me end where id = p_id;
  elsif p_kind = 'user' then
    select status, reported_id::text into prev_status, v_target from public.user_reports where id = p_id;
    update public.user_reports set status = st, resolved_at = case when st = 'open' then null else now() end, resolved_by = case when st = 'open' then null else me end where id = p_id;
  elsif p_kind = 'comment' then
    select status, comment_id::text into prev_status, v_target from public.comment_reports where id = p_id;
    update public.comment_reports set status = st, resolved_at = case when st = 'open' then null else now() end, resolved_by = case when st = 'open' then null else me end where id = p_id;
  elsif p_kind = 'crew' then
    select status, crew_id::text into prev_status, v_target from public.crew_reports where id = p_id;
    update public.crew_reports set status = st, resolved_at = case when st = 'open' then null else now() end, resolved_by = case when st = 'open' then null else me end where id = p_id;
  elsif p_kind = 'tool' then
    select status, tool_id::text into prev_status, v_target from public.tool_reports where id = p_id;
    update public.tool_reports set status = st, resolved_at = case when st = 'open' then null else now() end, resolved_by = case when st = 'open' then null else me end where id = p_id;
  else
    raise exception 'Unknown report type';
  end if;
  if not found then raise exception 'Report not found'; end if;
  perform private.write_admin_audit(
    case when st = 'dismissed' then 'report.dismiss' when st = 'actioned' then 'report.resolve' else 'report.reopen' end,
    'report',
    p_id::text,
    jsonb_build_object('kind', p_kind, 'status', prev_status, 'subject_id', v_target),
    jsonb_build_object('kind', p_kind, 'status', st, 'subject_id', v_target),
    me
  );
end;
$$;

create or replace function public.admin_set_post_hidden(p_post uuid, p_hidden boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_admin();
  prev_hidden boolean;
  next_hidden boolean := coalesce(p_hidden, true);
  v_author uuid;
begin
  select hidden, author_id into prev_hidden, v_author from public.posts where id = p_post;
  if not found then raise exception 'Post not found'; end if;
  perform set_config('kallus.allow_hide', '1', true);
  update public.posts set hidden = next_hidden where id = p_post;
  perform set_config('kallus.allow_hide', '', true);
  if p_hidden then perform private.resolve_target('post', p_post, 'actioned', me); end if;
  perform private.write_admin_audit(
    case when next_hidden then 'post.hide' else 'post.unhide' end,
    'post',
    p_post::text,
    jsonb_build_object('hidden', prev_hidden, 'author_id', v_author),
    jsonb_build_object('hidden', next_hidden, 'author_id', v_author),
    me
  );
end;
$$;

create or replace function public.admin_remove_post(p_post uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_admin();
  p public.posts;
begin
  select * into p from public.posts where id = p_post;
  if not found then raise exception 'Post not found'; end if;
  delete from public.posts where id = p_post;
  perform private.write_admin_audit(
    'post.remove',
    'post',
    p_post::text,
    jsonb_build_object('author_id', p.author_id, 'crew_id', p.crew_id, 'hidden', p.hidden, 'media_type', p.media_type),
    jsonb_build_object('deleted', true),
    me
  );
  return jsonb_build_object('author', p.author_id, 'photos', coalesce(to_jsonb(p.photo_paths), '[]'::jsonb), 'video', p.video_path);
end;
$$;

create or replace function public.admin_remove_comment(p_comment uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_admin();
  v_post uuid;
  v_author uuid;
begin
  select post_id, author_id into v_post, v_author from public.post_comments where id = p_comment;
  delete from public.post_comments where id = p_comment or parent_id = p_comment;
  perform private.write_admin_audit(
    'comment.remove',
    'comment',
    p_comment::text,
    jsonb_build_object('post_id', v_post, 'author_id', v_author),
    jsonb_build_object('deleted', true),
    me
  );
end;
$$;

create or replace function public.admin_remove_crew(p_crew uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_admin();
  c public.crews;
begin
  select * into c from public.crews where id = p_crew;
  if found and c.is_system then raise exception 'Built-in crews can''t be removed'; end if;
  delete from public.crews where id = p_crew;
  perform private.write_admin_audit(
    'crew.remove',
    'crew',
    p_crew::text,
    case when c.id is not null then jsonb_build_object('slug', c.slug, 'created_by', c.created_by, 'crew_type', c.crew_type) else null end,
    jsonb_build_object('deleted', true),
    me
  );
end;
$$;

create or replace function public.admin_remove_tool(p_tool uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_admin();
  t public.passport_tools;
begin
  select * into t from public.passport_tools where id = p_tool;
  if not found then raise exception 'Tool not found'; end if;
  update public.tool_reports set status = 'actioned', resolved_at = now(), resolved_by = me where tool_id = p_tool and status = 'open';
  delete from public.passport_tools where id = p_tool;
  perform private.write_admin_audit(
    'tool.remove',
    'tool',
    p_tool::text,
    jsonb_build_object('user_id', t.user_id, 'brand', t.brand, 'tool_type', t.tool_type),
    jsonb_build_object('deleted', true),
    me
  );
end;
$$;

create or replace function public.admin_set_suspended(p_user uuid, p_on boolean, p_reason text default null::text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.assert_admin();
  prev_reason text;
  was_suspended boolean;
  clean_reason text := left(nullif(btrim(coalesce(p_reason, '')), ''), 300);
begin
  if p_user = me then raise exception 'You can''t suspend yourself'; end if;
  if exists (select 1 from private.admins a where a.user_id = p_user) then raise exception 'Admins can''t be suspended'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'Member not found'; end if;
  select true, reason into was_suspended, prev_reason from private.suspensions where user_id = p_user;
  was_suspended := coalesce(was_suspended, false);
  if p_on then
    insert into private.suspensions (user_id, reason, suspended_by) values (p_user, clean_reason, me)
      on conflict (user_id) do update set reason = excluded.reason, suspended_at = now(), suspended_by = me;
    perform private.resolve_target('user', p_user, 'actioned', me);
  else
    delete from private.suspensions where user_id = p_user;
  end if;
  perform private.write_admin_audit(
    case when p_on then 'user.suspend' else 'user.unsuspend' end,
    'user',
    p_user::text,
    jsonb_build_object('suspended', was_suspended, 'reason', prev_reason),
    jsonb_build_object('suspended', coalesce(p_on, false), 'reason', case when p_on then clean_reason else null end),
    me
  );
end;
$$;

create or replace function public.admin_set_company_verified(p_company_id uuid, p_verified boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  prev_v boolean;
  out_id uuid;
  out_v boolean;
begin
  if not (select public.is_admin()) then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  select verified into prev_v from public.companies where id = p_company_id;
  if not found then raise exception 'Company not found' using errcode = 'P0002'; end if;
  update public.companies set verified = coalesce(p_verified, false), updated_at = now()
   where id = p_company_id
   returning id, verified into out_id, out_v;
  perform private.write_admin_audit(
    case when out_v then 'company.verify' else 'company.unverify' end,
    'company',
    out_id::text,
    jsonb_build_object('verified', prev_v),
    jsonb_build_object('verified', out_v),
    me
  );
  return jsonb_build_object('id', out_id, 'verified', out_v);
end;
$$;

create or replace function public.admin_delete_company(p_company_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  v_slug text;
  v_owner uuid;
begin
  if not (select public.is_admin()) then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  select slug, owner_id into v_slug, v_owner from public.companies where id = p_company_id;
  delete from public.companies where id = p_company_id;
  if found then
    perform private.write_admin_audit(
      'company.delete',
      'company',
      p_company_id::text,
      jsonb_build_object('slug', v_slug, 'owner_id', v_owner),
      jsonb_build_object('deleted', true),
      me
    );
    return true;
  end if;
  return false;
end;
$$;

create or replace function public.admin_set_dispatch_status(p_dispatch_id uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  prev_s text;
  out_id uuid;
  out_s text;
begin
  if not (select public.is_admin()) then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  if p_status not in ('open', 'filled', 'closed') then
    raise exception 'Invalid dispatch status' using errcode = '22023';
  end if;
  select status into prev_s from public.dispatch_posts where id = p_dispatch_id;
  if not found then raise exception 'Dispatch listing not found' using errcode = 'P0002'; end if;
  update public.dispatch_posts set status = p_status, updated_at = now()
   where id = p_dispatch_id
   returning id, status into out_id, out_s;
  perform private.write_admin_audit(
    'dispatch.status',
    'dispatch',
    out_id::text,
    jsonb_build_object('status', prev_s),
    jsonb_build_object('status', out_s),
    me
  );
  return jsonb_build_object('id', out_id, 'status', out_s);
end;
$$;

create or replace function public.admin_delete_dispatch(p_dispatch_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  v_company uuid;
  v_status text;
begin
  if not (select public.is_admin()) then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  select company_id, status into v_company, v_status from public.dispatch_posts where id = p_dispatch_id;
  delete from public.dispatch_posts where id = p_dispatch_id;
  if found then
    perform private.write_admin_audit(
      'dispatch.delete',
      'dispatch',
      p_dispatch_id::text,
      jsonb_build_object('company_id', v_company, 'status', v_status),
      jsonb_build_object('deleted', true),
      me
    );
    return true;
  end if;
  return false;
end;
$$;

create or replace function public.set_school_verified(p_crew uuid, p_verified boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  prev_v boolean;
  next_v boolean;
begin
  if not coalesce((select public.is_admin()), false) then
    raise exception 'Only Kallus admins can verify a school cohort' using errcode = '42501';
  end if;
  select school_verified into prev_v from public.crews where id = p_crew;
  if not found then raise exception 'Crew not found' using errcode = 'P0002'; end if;
  update public.crews
     set school_verified = coalesce(p_verified, false) and crew_type = 'school_cohort'
   where id = p_crew
   returning school_verified into next_v;
  perform private.write_admin_audit(
    case when next_v then 'school.verify' else 'school.unverify' end,
    'crew',
    p_crew::text,
    jsonb_build_object('school_verified', prev_v),
    jsonb_build_object('school_verified', next_v),
    me
  );
  return coalesce(p_verified, false);
end;
$$;

-- Admin-only read RPC for viewing the immutable audit log in /#/admin.
create or replace function public.admin_audit_log(
  p_limit integer default 50,
  p_action text default null
)
returns table(
  id bigint,
  created_at timestamptz,
  actor_id uuid,
  actor_handle text,
  actor_role text,
  action text,
  target_type text,
  target_id text,
  before_meta jsonb,
  after_meta jsonb
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  lim integer := greatest(1, least(coalesce(p_limit, 50), 200));
begin
  perform private.assert_admin();
  return query
  select
    l.id,
    l.created_at,
    l.actor_id,
    p.handle as actor_handle,
    l.actor_role,
    l.action,
    l.target_type,
    l.target_id,
    l.before_meta,
    l.after_meta
  from private.admin_audit_log l
  left join public.profiles p on p.id = l.actor_id
  where (p_action is null or l.action = p_action)
  order by l.created_at desc, l.id desc
  limit lim;
end;
$$;

revoke all on function public.admin_audit_log(integer, text) from public, anon;
grant execute on function public.admin_audit_log(integer, text) to authenticated;
