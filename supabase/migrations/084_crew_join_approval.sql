-- 084_crew_join_approval.sql
-- Owner/leader join approval for Crew-only crews + private revocable/rotatable invite links.
-- Database-enforced: direct INSERT into public.crew_members is blocked for crew_only crews.

-- 1. Join requests table ----------------------------------------------------------------------
create table if not exists public.crew_join_requests (
  id             uuid primary key default gen_random_uuid(),
  crew_id        uuid not null references public.crews(id) on delete cascade,
  user_id        uuid not null references auth.users(id) on delete cascade,
  status         text not null default 'pending'
                   check (status in ('pending', 'approved', 'declined', 'cancelled')),
  note           text check (note is null or char_length(note) <= 240),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  responded_at   timestamptz,
  responded_by   uuid references auth.users(id) on delete set null,
  cooldown_until timestamptz,
  unique (crew_id, user_id)
);

comment on table public.crew_join_requests is
  'Join requests for crew_only crews. All writes go through SECURITY DEFINER RPCs; clients cannot self-approve.';

create index if not exists idx_crew_join_requests_crew_status
  on public.crew_join_requests (crew_id, status, created_at desc);

create index if not exists idx_crew_join_requests_user_status
  on public.crew_join_requests (user_id, status);

create index if not exists idx_crew_join_requests_responded_by
  on public.crew_join_requests (responded_by)
  where responded_by is not null;

alter table public.crew_join_requests enable row level security;

revoke all on public.crew_join_requests from anon, public;
grant select on public.crew_join_requests to authenticated;

drop policy if exists crew_join_requests_read on public.crew_join_requests;
create policy crew_join_requests_read on public.crew_join_requests
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or public.is_crew_leader(crew_id, (select auth.uid()))
    or (select public.is_admin())
  );

-- 2. Private invite tokens table --------------------------------------------------------------
create table if not exists public.crew_invite_tokens (
  id          uuid primary key default gen_random_uuid(),
  crew_id     uuid not null references public.crews(id) on delete cascade,
  token       text not null unique check (token ~ '^[A-Za-z0-9_-]{16,48}$'),
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz,
  revoked_at  timestamptz,
  uses_count  integer not null default 0 check (uses_count >= 0)
);

comment on table public.crew_invite_tokens is
  'Private, revocable/rotatable invite tokens for crews (lets invited members join crew_only crews directly).';

create index if not exists idx_crew_invite_tokens_crew_active
  on public.crew_invite_tokens (crew_id, created_at desc)
  where revoked_at is null;

create index if not exists idx_crew_invite_tokens_created_by
  on public.crew_invite_tokens (created_by)
  where created_by is not null;

alter table public.crew_invite_tokens enable row level security;

revoke all on public.crew_invite_tokens from anon, public;
grant select on public.crew_invite_tokens to authenticated;

drop policy if exists crew_invite_tokens_read on public.crew_invite_tokens;
create policy crew_invite_tokens_read on public.crew_invite_tokens
  for select to authenticated
  using (
    public.is_crew_leader(crew_id, (select auth.uid()))
    or (select public.is_admin())
  );

-- 3. Tighten crew_members INSERT policy: block direct client joins on crew_only crews ---------
drop policy if exists crew_members_join on public.crew_members;
create policy crew_members_join on public.crew_members
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and not exists (
      select 1 from public.crew_blocks b
      where b.crew_id = crew_members.crew_id
        and b.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.crews c
      where c.id = crew_members.crew_id
        and not c.crew_only
    )
  );

-- 4. Expand notifications.kind check constraint -----------------------------------------------
alter table public.notifications drop constraint if exists notifications_kind_ok;
alter table public.notifications add constraint notifications_kind_ok
  check (kind = any (array[
    'comment'::text, 'reply'::text, 'like'::text, 'comment_like'::text,
    'connect_request'::text, 'connect_accept'::text,
    'crew_join'::text, 'crew_join_request'::text, 'crew_join_approved'::text,
    'vouch'::text, 'new_member'::text, 'new_member_batch'::text,
    'company_confirm'::text, 'company_confirmed'::text,
    'invite_joined'::text, 'report_alert'::text, 'report_urgent'::text
  ]));

-- 5. Avoid redundant crew_join alert to the owner who just approved the request ---------------
create or replace function private.on_crew_join()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare c public.crews;
begin
  select * into c from public.crews where id = new.crew_id;
  if c.created_by is not null
     and c.created_by::text is distinct from nullif(current_setting('kallus.crew_approve_actor', true), '') then
    perform private.notify(c.created_by, new.user_id, 'crew_join', null, null, null, c.id, c.name);
  end if;
  return null;
end;
$$;

-- 6. Clean up pending requests when a user is blocked from a crew -----------------------------
create or replace function private.on_crew_block_cleanup()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  update public.crew_join_requests
     set status = 'cancelled', updated_at = now()
   where crew_id = new.crew_id and user_id = new.user_id and status = 'pending';
  delete from public.notifications
   where crew_id = new.crew_id and actor_id = new.user_id and kind = 'crew_join_request';
  return null;
end;
$$;

drop trigger if exists trg_crew_block_cleanup on public.crew_blocks;
create trigger trg_crew_block_cleanup
  after insert on public.crew_blocks
  for each row execute function private.on_crew_block_cleanup();

-- 7. Internal helper to mint a URL-safe random invite token -----------------------------------
create or replace function private.mint_crew_invite_token(
  p_crew uuid,
  p_actor uuid,
  p_expires_days integer default null
)
returns public.crew_invite_tokens
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_tok text;
  v_exp timestamptz;
  v_row public.crew_invite_tokens;
begin
  if p_expires_days is not null then
    if p_expires_days < 1 or p_expires_days > 365 then
      raise exception 'Expiration must be between 1 and 365 days' using errcode = '22023';
    end if;
    v_exp := now() + make_interval(days => p_expires_days);
  end if;
  v_tok := replace(replace(rtrim(encode(extensions.gen_random_bytes(18), 'base64'), '='), '+', '-'), '/', '_');
  insert into public.crew_invite_tokens (crew_id, token, created_by, expires_at)
  values (p_crew, v_tok, p_actor, v_exp)
  returning * into v_row;
  return v_row;
end;
$$;

-- 8. Update set_crew_post_visibility: handle switching crew_only <-> public cleanly -----------
create or replace function public.set_crew_post_visibility(p_crew uuid, p_crew_only boolean)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
declare
  me uuid := (select auth.uid());
  v_is_leader boolean;
  v_is_admin boolean;
  v_old boolean;
  v_new boolean := coalesce(p_crew_only, false);
  v_crew_name text;
  v_approved int := 0;
  r record;
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  v_is_leader := coalesce(public.is_crew_leader(p_crew, me), false);
  v_is_admin := coalesce((select public.is_admin()), false);
  if not (v_is_leader or v_is_admin) then
    raise exception 'Only the crew owner or a crew leader can change this' using errcode = '42501';
  end if;

  select c.crew_only, c.name into v_old, v_crew_name
    from public.crews c where c.id = p_crew for update;
  if not found then raise exception 'Crew not found'; end if;

  perform set_config('kallus.crew_only_ok', '1', true);
  update public.crews set crew_only = v_new where id = p_crew;
  perform set_config('kallus.crew_only_ok', '', true);

  -- Switching Public -> Crew only: ensure an active invite token exists for owners/leaders
  if v_new and not coalesce(v_old, false) then
    if not exists (
      select 1 from public.crew_invite_tokens t
      where t.crew_id = p_crew and t.revoked_at is null
        and (t.expires_at is null or t.expires_at > now())
    ) then
      perform private.mint_crew_invite_token(p_crew, me, null);
    end if;
  end if;

  -- Switching Crew only -> Public: auto-approve pending non-blocked, non-suspended requests
  if not v_new and coalesce(v_old, false) then
    perform set_config('kallus.crew_approve_actor', me::text, true);
    for r in
      select req.id, req.user_id
        from public.crew_join_requests req
       where req.crew_id = p_crew
         and req.status = 'pending'
         and not private.is_suspended(req.user_id)
         and not exists (
           select 1 from public.crew_blocks b
           where b.crew_id = p_crew and b.user_id = req.user_id
         )
         and (select count(*) from public.crew_members cm where cm.user_id = req.user_id) < 100
    loop
      insert into public.crew_members (crew_id, user_id, role)
      values (p_crew, r.user_id, 'member')
      on conflict do nothing;

      update public.crew_join_requests
         set status = 'approved',
             responded_at = now(),
             responded_by = me,
             updated_at = now(),
             cooldown_until = null
       where id = r.id;

      perform private.notify(r.user_id, me, 'crew_join_approved', null, null, null, p_crew, v_crew_name);
      v_approved := v_approved + 1;
    end loop;
    perform set_config('kallus.crew_approve_actor', '', true);

    -- Cancel any remaining pending requests (e.g. blocked or over cap) and clear stale request notifications
    update public.crew_join_requests
       set status = 'cancelled', updated_at = now()
     where crew_id = p_crew and status = 'pending';

    delete from public.notifications
     where crew_id = p_crew and kind = 'crew_join_request';
  end if;

  if v_is_admin and not v_is_leader then
    perform private.write_admin_audit(
      'crew_visibility_override',
      'crew',
      p_crew::text,
      jsonb_build_object('crew_only', v_old),
      jsonb_build_object('crew_only', v_new, 'auto_approved_requests', v_approved),
      me,
      'admin'
    );
  end if;

  return v_new;
end;
$$;

-- 9. Request to join a crew_only crew ---------------------------------------------------------
create or replace function public.request_crew_join(p_crew uuid, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  me uuid := (select auth.uid());
  c public.crews;
  existing public.crew_join_requests;
  req public.crew_join_requests;
  v_note text;
  v_days int;
  ldr record;
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if private.is_suspended(me) then
    raise exception 'Your account is restricted.' using errcode = '42501';
  end if;

  select * into c from public.crews where id = p_crew;
  if not found then raise exception 'Crew not found' using errcode = 'P0002'; end if;

  if exists (select 1 from public.crew_members m where m.crew_id = p_crew and m.user_id = me) then
    return jsonb_build_object('status', 'member', 'crew_id', p_crew);
  end if;

  if exists (select 1 from public.crew_blocks b where b.crew_id = p_crew and b.user_id = me) then
    raise exception 'The crew owner removed you from this crew.' using errcode = '42501';
  end if;

  -- If crew is public, join directly
  if not c.crew_only then
    insert into public.crew_members (crew_id, user_id, role)
    values (p_crew, me, 'member')
    on conflict do nothing;
    return jsonb_build_object('status', 'member', 'crew_id', p_crew);
  end if;

  perform private.rate_ok('crew_join_request', 15, 3600);

  select * into existing
    from public.crew_join_requests
   where crew_id = p_crew and user_id = me
   for update;

  if found then
    if existing.status = 'pending' then
      return jsonb_build_object('status', 'pending', 'request_id', existing.id, 'created_at', existing.created_at);
    end if;
    if existing.status = 'declined' and existing.cooldown_until is not null and existing.cooldown_until > now() then
      v_days := greatest(1, ceil(extract(epoch from (existing.cooldown_until - now())) / 86400.0)::int);
      raise exception 'You can request to join this crew again in % %.',
        v_days, case when v_days = 1 then 'day' else 'days' end
        using errcode = '42501';
    end if;
  end if;

  v_note := nullif(btrim(left(coalesce(p_note, ''), 240)), '');
  if v_note is not null and public.crew_text_blocked(v_note) then
    raise exception 'That wording isn’t allowed on Kallus. Try something else.' using errcode = '22023';
  end if;

  insert into public.crew_join_requests (crew_id, user_id, status, note, created_at, updated_at, responded_at, responded_by, cooldown_until)
  values (p_crew, me, 'pending', v_note, now(), now(), null, null, null)
  on conflict (crew_id, user_id) do update
    set status = 'pending',
        note = excluded.note,
        created_at = now(),
        updated_at = now(),
        responded_at = null,
        responded_by = null,
        cooldown_until = null
  returning * into req;

  -- Notify owner and all crew leaders
  if c.created_by is not null then
    perform private.notify(c.created_by, me, 'crew_join_request', null, null, null, p_crew, c.name);
  end if;
  for ldr in
    select m.user_id from public.crew_members m
    where m.crew_id = p_crew and m.role = 'leader'
      and m.user_id is distinct from c.created_by
  loop
    perform private.notify(ldr.user_id, me, 'crew_join_request', null, null, null, p_crew, c.name);
  end loop;

  return jsonb_build_object('status', 'pending', 'request_id', req.id, 'created_at', req.created_at);
end;
$$;

-- 10. Cancel a pending join request -----------------------------------------------------------
create or replace function public.cancel_crew_join_request(p_crew uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  me uuid := (select auth.uid());
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;

  update public.crew_join_requests
     set status = 'cancelled', updated_at = now()
   where crew_id = p_crew and user_id = me and status = 'pending';

  delete from public.notifications
   where crew_id = p_crew and actor_id = me and kind = 'crew_join_request';

  return jsonb_build_object('status', 'cancelled', 'crew_id', p_crew);
end;
$$;

-- 11. Approve or decline a join request (owner, leader, or admin) -----------------------------
create or replace function public.respond_crew_join_request(p_request uuid, p_approve boolean)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  me uuid := (select auth.uid());
  req public.crew_join_requests;
  c public.crews;
  v_is_leader boolean;
  v_is_admin boolean;
  v_approve boolean := coalesce(p_approve, false);
  v_cooldown timestamptz;
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;

  select * into req from public.crew_join_requests where id = p_request for update;
  if not found then raise exception 'Join request not found' using errcode = 'P0002'; end if;

  v_is_leader := coalesce(public.is_crew_leader(req.crew_id, me), false);
  v_is_admin := coalesce((select public.is_admin()), false);
  if not (v_is_leader or v_is_admin) then
    raise exception 'Only the crew owner or a crew leader can review join requests' using errcode = '42501';
  end if;

  if req.status <> 'pending' then
    return jsonb_build_object('status', req.status, 'already_handled', true, 'crew_id', req.crew_id, 'user_id', req.user_id);
  end if;

  select * into c from public.crews where id = req.crew_id;

  if v_approve then
    if exists (select 1 from public.crew_blocks b where b.crew_id = req.crew_id and b.user_id = req.user_id) then
      raise exception 'This person was removed from the crew.' using errcode = '42501';
    end if;
    if (select count(*) from public.crew_members m where m.user_id = req.user_id) >= 100 then
      raise exception 'This person is already in the maximum number of crews.' using errcode = 'PT429';
    end if;

    perform set_config('kallus.crew_approve_actor', me::text, true);
    insert into public.crew_members (crew_id, user_id, role)
    values (req.crew_id, req.user_id, 'member')
    on conflict do nothing;
    perform set_config('kallus.crew_approve_actor', '', true);

    update public.crew_join_requests
       set status = 'approved',
           responded_at = now(),
           responded_by = me,
           updated_at = now(),
           cooldown_until = null
     where id = req.id;

    delete from public.notifications
     where crew_id = req.crew_id and actor_id = req.user_id and kind = 'crew_join_request';

    perform private.notify(req.user_id, me, 'crew_join_approved', null, null, null, req.crew_id, c.name);
  else
    v_cooldown := now() + interval '7 days';
    update public.crew_join_requests
       set status = 'declined',
           responded_at = now(),
           responded_by = me,
           updated_at = now(),
           cooldown_until = v_cooldown
     where id = req.id;

    delete from public.notifications
     where crew_id = req.crew_id and actor_id = req.user_id and kind = 'crew_join_request';
  end if;

  if v_is_admin and not v_is_leader then
    perform private.write_admin_audit(
      case when v_approve then 'crew_join_approve_override' else 'crew_join_decline_override' end,
      'crew_join_request',
      req.id::text,
      jsonb_build_object('status', 'pending', 'crew_id', req.crew_id, 'user_id', req.user_id),
      jsonb_build_object('status', case when v_approve then 'approved' else 'declined' end),
      me,
      'admin'
    );
  end if;

  return jsonb_build_object(
    'status', case when v_approve then 'approved' else 'declined' end,
    'crew_id', req.crew_id,
    'user_id', req.user_id,
    'cooldown_until', v_cooldown
  );
end;
$$;

-- 12. List pending join requests for a crew (owner, leader, or admin) -------------------------
create or replace function public.list_crew_join_requests(p_crew uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  me uuid := (select auth.uid());
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if not (coalesce(public.is_crew_leader(p_crew, me), false) or coalesce((select public.is_admin()), false)) then
    raise exception 'Only the crew owner or a crew leader can view join requests' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id,
      'crew_id', r.crew_id,
      'user_id', r.user_id,
      'note', r.note,
      'created_at', r.created_at,
      'display_name', p.display_name,
      'handle', p.handle,
      'trade', p.trade,
      'city', p.city,
      'avatar_url', p.avatar_url,
      'color', p.color
    ) order by r.created_at desc)
    from public.crew_join_requests r
    join public.v_public_profiles p on p.id = r.user_id
    where r.crew_id = p_crew
      and r.status = 'pending'
  ), '[]'::jsonb);
end;
$$;

-- 13. Caller's join request status (single crew or all crews) ---------------------------------
create or replace function public.my_crew_join_status(p_crew uuid default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  me uuid := (select auth.uid());
  r public.crew_join_requests;
begin
  if me is null then
    return case when p_crew is null then '[]'::jsonb else jsonb_build_object('status', 'none') end;
  end if;

  if p_crew is not null then
    select * into r
      from public.crew_join_requests
     where crew_id = p_crew and user_id = me;
    if not found then
      return jsonb_build_object('status', 'none');
    end if;
    return jsonb_build_object(
      'status', r.status,
      'request_id', r.id,
      'created_at', r.created_at,
      'cooldown_until', r.cooldown_until
    );
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'crew_id', x.crew_id,
      'status', x.status,
      'request_id', x.id,
      'created_at', x.created_at,
      'cooldown_until', x.cooldown_until
    ))
    from public.crew_join_requests x
    where x.user_id = me
      and (x.status = 'pending' or (x.status = 'declined' and x.cooldown_until > now()))
  ), '[]'::jsonb);
end;
$$;

-- 14. Get, create, rotate, or revoke private crew invite token --------------------------------
create or replace function public.get_or_create_crew_invite(
  p_crew uuid,
  p_rotate boolean default false,
  p_expires_days integer default null
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  me uuid := (select auth.uid());
  v_is_leader boolean;
  v_is_admin boolean;
  c public.crews;
  tok public.crew_invite_tokens;
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  v_is_leader := coalesce(public.is_crew_leader(p_crew, me), false);
  v_is_admin := coalesce((select public.is_admin()), false);
  if not (v_is_leader or v_is_admin) then
    raise exception 'Only the crew owner or a crew leader can manage private invite links' using errcode = '42501';
  end if;

  select * into c from public.crews where id = p_crew;
  if not found then raise exception 'Crew not found' using errcode = 'P0002'; end if;
  if c.is_system then raise exception 'System crews do not use private invite tokens' using errcode = '22023'; end if;

  if coalesce(p_rotate, false) then
    update public.crew_invite_tokens
       set revoked_at = now()
     where crew_id = p_crew and revoked_at is null;
  else
    select * into tok
      from public.crew_invite_tokens
     where crew_id = p_crew
       and revoked_at is null
       and (expires_at is null or expires_at > now())
     order by created_at desc
     limit 1;
  end if;

  if tok.id is null then
    tok := private.mint_crew_invite_token(p_crew, me, p_expires_days);
    if v_is_admin and not v_is_leader then
      perform private.write_admin_audit(
        case when coalesce(p_rotate, false) then 'crew_invite_rotate_override' else 'crew_invite_create_override' end,
        'crew',
        p_crew::text,
        null,
        jsonb_build_object('token_id', tok.id, 'expires_at', tok.expires_at),
        me,
        'admin'
      );
    end if;
  end if;

  return jsonb_build_object(
    'id', tok.id,
    'crew_id', tok.crew_id,
    'token', tok.token,
    'created_at', tok.created_at,
    'expires_at', tok.expires_at,
    'uses_count', tok.uses_count
  );
end;
$$;

create or replace function public.revoke_crew_invite(p_crew uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  me uuid := (select auth.uid());
  v_is_leader boolean;
  v_is_admin boolean;
  v_cnt int := 0;
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  v_is_leader := coalesce(public.is_crew_leader(p_crew, me), false);
  v_is_admin := coalesce((select public.is_admin()), false);
  if not (v_is_leader or v_is_admin) then
    raise exception 'Only the crew owner or a crew leader can revoke invite links' using errcode = '42501';
  end if;

  update public.crew_invite_tokens
     set revoked_at = now()
   where crew_id = p_crew and revoked_at is null;
  get diagnostics v_cnt = row_count;

  if v_is_admin and not v_is_leader then
    perform private.write_admin_audit(
      'crew_invite_revoke_override',
      'crew',
      p_crew::text,
      null,
      jsonb_build_object('revoked_count', v_cnt),
      me,
      'admin'
    );
  end if;

  return jsonb_build_object('revoked', v_cnt, 'crew_id', p_crew);
end;
$$;

-- 15. Join a crew directly with a valid private invite token ----------------------------------
create or replace function public.join_crew_with_invite(p_token text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  me uuid := (select auth.uid());
  v_tok text := btrim(coalesce(p_token, ''));
  tok public.crew_invite_tokens;
  c public.crews;
  already boolean;
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if private.is_suspended(me) then
    raise exception 'Your account is restricted.' using errcode = '42501';
  end if;

  perform private.rate_ok('crew_invite_join', 30, 600);

  if v_tok !~ '^[A-Za-z0-9_-]{16,48}$' then
    raise exception 'This invite link is no longer valid. Ask the crew owner for a new link.' using errcode = '42501';
  end if;

  select * into tok
    from public.crew_invite_tokens
   where token = v_tok
     and revoked_at is null
     and (expires_at is null or expires_at > now())
   for update;

  if not found then
    raise exception 'This invite link is no longer valid. Ask the crew owner for a new link.' using errcode = '42501';
  end if;

  select * into c from public.crews where id = tok.crew_id;
  if not found then
    raise exception 'Crew not found' using errcode = 'P0002';
  end if;

  if exists (select 1 from public.crew_blocks b where b.crew_id = tok.crew_id and b.user_id = me) then
    raise exception 'The crew owner removed you from this crew.' using errcode = '42501';
  end if;

  already := exists (select 1 from public.crew_members m where m.crew_id = tok.crew_id and m.user_id = me);
  if not already then
    insert into public.crew_members (crew_id, user_id, role)
    values (tok.crew_id, me, 'member')
    on conflict do nothing;

    update public.crew_invite_tokens
       set uses_count = uses_count + 1
     where id = tok.id;
  end if;

  -- Resolve any pending/declined join request for this user & crew
  update public.crew_join_requests
     set status = 'approved',
         responded_at = now(),
         updated_at = now(),
         cooldown_until = null
   where crew_id = tok.crew_id and user_id = me and status in ('pending', 'declined');

  delete from public.notifications
   where crew_id = tok.crew_id and actor_id = me and kind = 'crew_join_request';

  return jsonb_build_object(
    'status', case when already then 'member' else 'joined' end,
    'crew_id', c.id,
    'slug', c.slug,
    'name', c.name
  );
end;
$$;

-- 16. Update crew_invite_preview to expose crew_only and optional invite token validity -------
drop function if exists public.crew_invite_preview(text);
create or replace function public.crew_invite_preview(p_key text, p_token text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_tok text := nullif(btrim(coalesce(p_token, '')), '');
begin
  if not private.rate_ok('crew_invite_preview', 120, 600) then
    raise exception 'Too many requests. Try again in a few minutes.' using errcode = '54000';
  end if;
  if p_key is null or char_length(p_key) > 80 then return null; end if;

  return (
    select jsonb_build_object(
      'id', c.id,
      'slug', c.slug,
      'name', c.name,
      'description', c.description,
      'icon', c.icon,
      'color', c.color,
      'emoji', c.emoji,
      'kind', c.kind,
      'trade', c.trade,
      'region', c.region,
      'crew_only', c.crew_only,
      'memberCount', (select count(*) from public.crew_members m where m.crew_id = c.id),
      'avatar_url', c.avatar_url,
      'card_url', c.card_url,
      'is_school_cohort', coalesce(c.is_school_cohort, false),
      'crew_type', c.crew_type,
      'school_name', c.school_name,
      'program', c.program,
      'cohort_term', c.cohort_term,
      'invite_valid', case
        when v_tok is null then null
        else exists (
          select 1 from public.crew_invite_tokens t
          where t.crew_id = c.id
            and t.token = v_tok
            and t.revoked_at is null
            and (t.expires_at is null or t.expires_at > now())
        )
      end
    )
    from public.crews c
    where c.slug = lower(p_key) or c.id::text = lower(p_key)
    limit 1
  );
end;
$$;

-- 17. Explicit EXECUTE privileges (least privilege) -------------------------------------------
revoke all on function public.request_crew_join(uuid, text) from public, anon;
grant execute on function public.request_crew_join(uuid, text) to authenticated;

revoke all on function public.cancel_crew_join_request(uuid) from public, anon;
grant execute on function public.cancel_crew_join_request(uuid) to authenticated;

revoke all on function public.respond_crew_join_request(uuid, boolean) from public, anon;
grant execute on function public.respond_crew_join_request(uuid, boolean) to authenticated;

revoke all on function public.list_crew_join_requests(uuid) from public, anon;
grant execute on function public.list_crew_join_requests(uuid) to authenticated;

revoke all on function public.my_crew_join_status(uuid) from public, anon;
grant execute on function public.my_crew_join_status(uuid) to authenticated;

revoke all on function public.get_or_create_crew_invite(uuid, boolean, integer) from public, anon;
grant execute on function public.get_or_create_crew_invite(uuid, boolean, integer) to authenticated;

revoke all on function public.revoke_crew_invite(uuid) from public, anon;
grant execute on function public.revoke_crew_invite(uuid) to authenticated;

revoke all on function public.join_crew_with_invite(text) from public, anon;
grant execute on function public.join_crew_with_invite(text) to authenticated;

revoke all on function public.crew_invite_preview(text, text) from public;
grant execute on function public.crew_invite_preview(text, text) to anon, authenticated;

revoke all on function private.mint_crew_invite_token(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function private.on_crew_block_cleanup() from public, anon, authenticated;
