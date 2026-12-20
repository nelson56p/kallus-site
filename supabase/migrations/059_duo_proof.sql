-- 059: Duo Proof (Company + Worker dual attribution) + Admin Companies & Dispatch control (v106).
-- Additive & idempotent.

-- 1. companies.verified (admin-only toggle)
alter table public.companies add column if not exists verified boolean not null default false;

create or replace function private.companies_verified_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is not null and not (select public.is_admin()) then
    if tg_op = 'INSERT' and coalesce(new.verified, false) then
      raise exception 'Only admins can verify companies' using errcode = '42501';
    elsif tg_op = 'UPDATE' and new.verified is distinct from old.verified then
      raise exception 'Only admins can verify companies' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists companies_verified_guard on public.companies;
create trigger companies_verified_guard
  before insert or update on public.companies
  for each row execute function private.companies_verified_guard();

-- 2. Helper: is_company_member(company_id)
create or replace function public.is_company_member(p_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = 'public'
as $$
  select (select auth.uid()) is not null and exists (
    select 1 from public.companies c
     where c.id = p_company_id
       and (c.owner_id = (select auth.uid())
            or exists (select 1 from public.company_members m
                        where m.company_id = c.id and m.user_id = (select auth.uid())))
  )
$$;
revoke all on function public.is_company_member(uuid) from public;
grant execute on function public.is_company_member(uuid) to authenticated;

-- 3. posts.company_id + index + membership guard
alter table public.posts add column if not exists company_id uuid references public.companies(id) on delete set null;
create index if not exists posts_company_id_idx on public.posts (company_id) where company_id is not null;

create or replace function private.post_company_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.company_id is not null and (select auth.uid()) is not null
     and not (select public.is_admin())
     and not public.is_company_member(new.company_id) then
    raise exception 'Only members of this company can publish Duo Proof for it' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists zz_post_company_guard on public.posts;
create trigger zz_post_company_guard
  before insert or update of company_id on public.posts
  for each row execute function private.post_company_guard();

-- 4. Shared photo paths between posts & company_photos (one upload serves both surfaces)
alter table public.company_photos add column if not exists post_id uuid references public.posts(id) on delete set null;
create index if not exists company_photos_post_id_idx on public.company_photos (post_id) where post_id is not null;

alter table public.company_photos drop constraint if exists company_photos_path_ok;
alter table public.company_photos add constraint company_photos_path_ok
  check (photo_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(company/|work/)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$');

create or replace function private.post_media_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if cardinality(coalesce(new.photo_paths, '{}')) > 10 then raise exception 'Up to 10 photos per post' using errcode = '22023'; end if;
  if (tg_op = 'INSERT' or new.photo_paths is distinct from old.photo_paths)
     and not private.own_media_ok(new.author_id, new.photo_paths, case when tg_op = 'UPDATE' then old.photo_paths end, 'post-photos', '(work/|company/)?') then
    raise exception 'That photo isn''t one of your uploads' using errcode = '42501';
  end if;
  if new.video_path is not null and (tg_op = 'INSERT' or new.video_path is distinct from old.video_path)
     and not private.own_media_ok(new.author_id, array[new.video_path], null, 'post-clips', 'clips/') then
    raise exception 'That clip isn''t one of your uploads' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop policy if exists company_photos_insert on public.company_photos;
create policy company_photos_insert on public.company_photos
  for insert to authenticated
  with check (public.is_company_member(company_id) or (select public.is_admin()));

drop policy if exists company_photos_delete on public.company_photos;
create policy company_photos_delete on public.company_photos
  for delete to authenticated
  using (public.is_company_manager(company_id) or uploaded_by = (select auth.uid()) or (select public.is_admin()));

-- 5. Update v_post_cards (append Duo Proof company columns at end so crew_feed SETOF stays compatible)
create or replace view public.v_post_cards
with (security_invoker = true) as
select p.id,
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
  a.display_name as author_name,
  a.handle as author_handle,
  a.title as author_title,
  a.color as author_color,
  a.identity_verified as author_identity_verified,
  public.passport_badge(a.id) as author_verified,
  c.name as crew_name,
  c.emoji as crew_emoji,
  ((select count(*) from public.post_likes l where l.post_id = p.id))::integer as like_count,
  ((select count(*) from public.post_comments m where m.post_id = p.id))::integer as comment_count,
  p.backed_hours as hour_entry_hours,
  p.backed_by as hour_entry_confirmed_by,
  p.backed_date as hour_entry_date,
  a.avatar_url as author_avatar_url,
  p.media_type,
  p.video_path,
  p.video_duration,
  p.company_id,
  co.name as company_name,
  co.slug as company_slug,
  co.logo_url as company_logo_url,
  coalesce(co.verified, false) as company_verified,
  co.trade as company_trade
from public.posts p
  join public.profiles a on a.id = p.author_id
  left join public.crews c on c.id = p.crew_id
  left join public.companies co on co.id = p.company_id
where (not p.hidden or p.author_id = (select auth.uid()))
  and not (p.author_id = any((select private.blocked_ids())::uuid[]));

-- 6. Update company_page(p_key) to return uploader profile on each work photo
create or replace function public.company_page(p_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare c public.companies; me uuid := (select auth.uid()); mgr boolean;
begin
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
$$;

-- 7. Admin RPCs for Companies & Project Dispatch
create or replace function public.admin_companies(p_limit integer default 100)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select public.is_admin()) then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'total', (select count(*)::int from public.companies),
    'verified', (select count(*)::int from public.companies where verified),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'name', c.name,
        'slug', c.slug,
        'trade', c.trade,
        'city', c.city,
        'verified', c.verified,
        'logo_url', c.logo_url,
        'created_at', c.created_at,
        'owner_id', c.owner_id,
        'owner_name', o.display_name,
        'owner_handle', o.handle,
        'member_count', (select count(*)::int from public.company_members m where m.company_id = c.id),
        'photo_count', (select count(*)::int from public.company_photos ph where ph.company_id = c.id),
        'open_dispatch_count', (select count(*)::int from public.dispatch_posts d where d.company_id = c.id and d.status = 'open')
      ) order by c.created_at desc)
      from (select * from public.companies order by created_at desc limit least(greatest(coalesce(p_limit, 100), 1), 200)) c
      left join public.profiles o on o.id = c.owner_id
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.admin_companies(integer) from public;
grant execute on function public.admin_companies(integer) to authenticated;

create or replace function public.admin_set_company_verified(p_company_id uuid, p_verified boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare out_id uuid; out_v boolean;
begin
  if not (select public.is_admin()) then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  update public.companies set verified = coalesce(p_verified, false), updated_at = now()
   where id = p_company_id
   returning id, verified into out_id, out_v;
  if not found then raise exception 'Company not found' using errcode = 'P0002'; end if;
  return jsonb_build_object('id', out_id, 'verified', out_v);
end;
$$;
revoke all on function public.admin_set_company_verified(uuid, boolean) from public;
grant execute on function public.admin_set_company_verified(uuid, boolean) to authenticated;

create or replace function public.admin_delete_company(p_company_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select public.is_admin()) then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  delete from public.companies where id = p_company_id;
  return found;
end;
$$;
revoke all on function public.admin_delete_company(uuid) from public;
grant execute on function public.admin_delete_company(uuid) to authenticated;

create or replace function public.admin_dispatch_posts(p_limit integer default 100)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select public.is_admin()) then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'total', (select count(*)::int from public.dispatch_posts),
    'open', (select count(*)::int from public.dispatch_posts where status = 'open'),
    'filled', (select count(*)::int from public.dispatch_posts where status = 'filled'),
    'closed', (select count(*)::int from public.dispatch_posts where status = 'closed'),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id,
        'company_id', d.company_id,
        'company_name', c.name,
        'company_slug', c.slug,
        'company_verified', coalesce(c.verified, false),
        'posted_by', d.posted_by,
        'poster_name', u.display_name,
        'poster_handle', u.handle,
        'kind', d.kind,
        'title', d.title,
        'trade', d.trade,
        'city', d.city,
        'status', d.status,
        'start_date', d.start_date,
        'end_date', d.end_date,
        'crew_size', d.crew_size,
        'pay_rate', d.pay_rate,
        'created_at', d.created_at
      ) order by (d.status = 'open') desc, d.created_at desc)
      from (select * from public.dispatch_posts order by (status = 'open') desc, created_at desc limit least(greatest(coalesce(p_limit, 100), 1), 200)) d
      left join public.companies c on c.id = d.company_id
      left join public.profiles u on u.id = d.posted_by
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.admin_dispatch_posts(integer) from public;
grant execute on function public.admin_dispatch_posts(integer) to authenticated;

create or replace function public.admin_set_dispatch_status(p_dispatch_id uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare out_id uuid; out_s text;
begin
  if not (select public.is_admin()) then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  if p_status not in ('open', 'filled', 'closed') then
    raise exception 'Invalid dispatch status' using errcode = '22023';
  end if;
  update public.dispatch_posts set status = p_status, updated_at = now()
   where id = p_dispatch_id
   returning id, status into out_id, out_s;
  if not found then raise exception 'Dispatch listing not found' using errcode = 'P0002'; end if;
  return jsonb_build_object('id', out_id, 'status', out_s);
end;
$$;
revoke all on function public.admin_set_dispatch_status(uuid, text) from public;
grant execute on function public.admin_set_dispatch_status(uuid, text) to authenticated;

create or replace function public.admin_delete_dispatch(p_dispatch_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select public.is_admin()) then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  delete from public.dispatch_posts where id = p_dispatch_id;
  return found;
end;
$$;
revoke all on function public.admin_delete_dispatch(uuid) from public;
grant execute on function public.admin_delete_dispatch(uuid) to authenticated;

alter table public.company_photos alter column uploaded_by set default auth.uid();
grant insert (post_id, uploaded_by) on public.company_photos to authenticated;
