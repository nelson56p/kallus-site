-- 054: Company Pages + Two-Way Project Dispatch (v105). Additive / idempotent.
-- companies: a member-run company page (shop, crew, contractor). owner_id = creator.
-- company_members: worker-owned roster. role owner | manager | member. Workers can leave freely.
-- company_photos: jobsite / work gallery.
-- dispatch_posts: kind open_for_work | need_trade; status open | filled | closed.

create table if not exists public.companies (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  slug text not null,
  trade text,
  city text,
  service_area text,
  bio text,
  logo_url text,
  website text,
  phone text,
  card_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.companies drop constraint if exists companies_name_len;
alter table public.companies add constraint companies_name_len check (char_length(btrim(name)) between 2 and 80);
alter table public.companies drop constraint if exists companies_slug_ok;
alter table public.companies add constraint companies_slug_ok check (slug ~ '^[a-z0-9-]{2,60}$');
create unique index if not exists companies_slug_key on public.companies (slug);
alter table public.companies drop constraint if exists companies_trade_ok;
alter table public.companies add constraint companies_trade_ok check (trade is null or public.is_trade(trade));
alter table public.companies drop constraint if exists companies_city_len;
alter table public.companies add constraint companies_city_len check (city is null or char_length(city) between 1 and 80);
alter table public.companies drop constraint if exists companies_service_area_len;
alter table public.companies add constraint companies_service_area_len check (service_area is null or char_length(service_area) between 1 and 120);
alter table public.companies drop constraint if exists companies_bio_len;
alter table public.companies add constraint companies_bio_len check (bio is null or char_length(bio) <= 600);
alter table public.companies drop constraint if exists companies_website_len;
alter table public.companies add constraint companies_website_len check (website is null or char_length(website) <= 200);
alter table public.companies drop constraint if exists companies_phone_len;
alter table public.companies add constraint companies_phone_len check (phone is null or char_length(phone) <= 32);
alter table public.companies drop constraint if exists companies_logo_url_ok;
alter table public.companies add constraint companies_logo_url_ok
  check (logo_url is null or logo_url ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/company/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$');
alter table public.companies drop constraint if exists companies_card_url_ok;
alter table public.companies add constraint companies_card_url_ok
  check (card_url is null or card_url ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/company/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-card\.jpg$');
create index if not exists companies_owner_idx on public.companies (owner_id);
create index if not exists companies_trade_idx on public.companies (trade);
create index if not exists companies_created_idx on public.companies (created_at desc);
create index if not exists companies_logo_url_idx on public.companies (logo_url) where logo_url is not null;
create index if not exists companies_card_url_idx on public.companies (card_url) where card_url is not null;

create table if not exists public.company_members (
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member',
  created_at timestamptz not null default now(),
  primary key (company_id, user_id)
);
alter table public.company_members drop constraint if exists company_members_role_check;
alter table public.company_members add constraint company_members_role_check check (role in ('owner', 'manager', 'member'));
create index if not exists company_members_user_idx on public.company_members (user_id);
create index if not exists company_members_mgr_idx on public.company_members (company_id, user_id) where role in ('owner', 'manager');

create table if not exists public.company_photos (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  uploaded_by uuid references public.profiles(id) on delete set null,
  photo_path text not null,
  caption text,
  trade text,
  city text,
  created_at timestamptz not null default now()
);
alter table public.company_photos drop constraint if exists company_photos_path_ok;
alter table public.company_photos add constraint company_photos_path_ok
  check (photo_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/company/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$');
alter table public.company_photos drop constraint if exists company_photos_caption_len;
alter table public.company_photos add constraint company_photos_caption_len check (caption is null or char_length(caption) <= 140);
alter table public.company_photos drop constraint if exists company_photos_trade_ok;
alter table public.company_photos add constraint company_photos_trade_ok check (trade is null or public.is_trade(trade));
alter table public.company_photos drop constraint if exists company_photos_city_len;
alter table public.company_photos add constraint company_photos_city_len check (city is null or char_length(city) between 1 and 80);
create index if not exists company_photos_company_idx on public.company_photos (company_id, created_at desc);
create index if not exists company_photos_uploader_idx on public.company_photos (uploaded_by);
create index if not exists company_photos_path_idx on public.company_photos (photo_path);

create table if not exists public.dispatch_posts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  posted_by uuid references public.profiles(id) on delete set null,
  kind text not null,
  title text not null,
  trade text,
  city text,
  start_date date,
  end_date date,
  crew_size integer,
  pay_rate text,
  details text,
  status text not null default 'open',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.dispatch_posts drop constraint if exists dispatch_posts_kind_check;
alter table public.dispatch_posts add constraint dispatch_posts_kind_check check (kind in ('open_for_work', 'need_trade'));
alter table public.dispatch_posts drop constraint if exists dispatch_posts_status_check;
alter table public.dispatch_posts add constraint dispatch_posts_status_check check (status in ('open', 'filled', 'closed'));
alter table public.dispatch_posts drop constraint if exists dispatch_posts_title_len;
alter table public.dispatch_posts add constraint dispatch_posts_title_len check (char_length(btrim(title)) between 3 and 120);
alter table public.dispatch_posts drop constraint if exists dispatch_posts_trade_ok;
alter table public.dispatch_posts add constraint dispatch_posts_trade_ok check (trade is null or public.is_trade(trade));
alter table public.dispatch_posts drop constraint if exists dispatch_posts_city_len;
alter table public.dispatch_posts add constraint dispatch_posts_city_len check (city is null or char_length(city) between 1 and 80);
alter table public.dispatch_posts drop constraint if exists dispatch_posts_dates_ok;
alter table public.dispatch_posts add constraint dispatch_posts_dates_ok check (start_date is null or end_date is null or end_date >= start_date);
alter table public.dispatch_posts drop constraint if exists dispatch_posts_crew_size_ok;
alter table public.dispatch_posts add constraint dispatch_posts_crew_size_ok check (crew_size is null or crew_size between 1 and 500);
alter table public.dispatch_posts drop constraint if exists dispatch_posts_pay_len;
alter table public.dispatch_posts add constraint dispatch_posts_pay_len check (pay_rate is null or char_length(pay_rate) <= 80);
alter table public.dispatch_posts drop constraint if exists dispatch_posts_details_len;
alter table public.dispatch_posts add constraint dispatch_posts_details_len check (details is null or char_length(details) <= 1200);
create index if not exists dispatch_posts_company_idx on public.dispatch_posts (company_id);
create index if not exists dispatch_posts_posted_by_idx on public.dispatch_posts (posted_by);
create index if not exists dispatch_posts_status_kind_created_idx on public.dispatch_posts (status, kind, created_at desc);
create index if not exists dispatch_posts_company_status_created_idx on public.dispatch_posts (company_id, status, created_at desc);
create index if not exists dispatch_posts_trade_status_idx on public.dispatch_posts (trade, status);

-- Owner or manager of the company (caller = auth.uid()).
create or replace function public.is_company_manager(p_company_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select (select auth.uid()) is not null and exists (
    select 1 from public.companies c
     where c.id = p_company_id
       and (c.owner_id = (select auth.uid())
            or exists (select 1 from public.company_members m
                        where m.company_id = c.id and m.user_id = (select auth.uid()) and m.role in ('owner', 'manager'))))
$$;
revoke all on function public.is_company_manager(uuid) from public, anon;
grant execute on function public.is_company_manager(uuid) to authenticated;

-- Slug: clean, unique, stable across renames (shared links keep working). Generated when blank.
create or replace function private.company_slug_base(p_name text)
returns text language sql immutable set search_path = '' as $$
  select coalesce(nullif(btrim(regexp_replace(regexp_replace(lower(translate(coalesce(p_name, ''),
      'àáâãäåèéêëìíîïòóôõöùúûüýÿñç', 'aaaaaaeeeeiiiiooooouuuuyync')), '[^a-z0-9]+', '-', 'g'), '-{2,}', '-', 'g'), '-'), ''), 'company')
$$;
create or replace function private.companies_before()
returns trigger language plpgsql security definer set search_path = public as $$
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
    if me is not null then new.card_url := old.card_url; end if;   -- card_url only via set_company_card
  end if;
  if me is not null and new.logo_url is not null and (tg_op = 'INSERT' or new.logo_url is distinct from old.logo_url) then
    if split_part(new.logo_url, '/', 1) <> me::text then
      raise exception 'Upload the company logo from your own account' using errcode = '42501';
    end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'post-photos' and o.name = new.logo_url) then
      raise exception 'That logo did not finish uploading. Try again.' using errcode = '22023';
    end if;
  end if;
  new.name := btrim(regexp_replace(new.name, '\s+', ' ', 'g'));
  new.website := nullif(btrim(coalesce(new.website, '')), '');
  new.phone := nullif(btrim(coalesce(new.phone, '')), '');
  new.updated_at := now();
  return new;
end $$;
revoke all on function private.companies_before() from public, anon, authenticated;
drop trigger if exists companies_before on public.companies;
create trigger companies_before before insert or update on public.companies
  for each row execute function private.companies_before();

create or replace function private.companies_add_owner()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.company_members (company_id, user_id, role) values (new.id, new.owner_id, 'owner')
    on conflict (company_id, user_id) do update set role = 'owner';
  return new;
end $$;
revoke all on function private.companies_add_owner() from public, anon, authenticated;
drop trigger if exists companies_add_owner on public.companies;
create trigger companies_add_owner after insert on public.companies
  for each row execute function private.companies_add_owner();

-- Roster roles are never client-writable; the owner row can't be removed except by cascade.
create or replace function private.company_members_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if current_setting('role', true) in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      if new.role <> 'member' or new.user_id <> (select auth.uid()) then
        raise exception 'Ask the company owner to add you as a manager' using errcode = '42501';
      end if;
    elsif new.role is distinct from old.role or new.user_id is distinct from old.user_id or new.company_id is distinct from old.company_id then
      raise exception 'Only the company owner can change roles' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.company_members_guard() from public, anon, authenticated;
drop trigger if exists company_members_guard on public.company_members;
create trigger company_members_guard before insert or update on public.company_members
  for each row execute function private.company_members_guard();

create or replace function private.company_photos_before()
returns trigger language plpgsql security definer set search_path = public as $$
declare me uuid := (select auth.uid());
begin
  if tg_op = 'INSERT' then
    if me is not null then new.uploaded_by := me; end if;
    if split_part(new.photo_path, '/', 1) <> coalesce(me, new.uploaded_by)::text then
      raise exception 'Upload the work photo from your own account' using errcode = '42501';
    end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'post-photos' and o.name = new.photo_path) then
      raise exception 'That photo did not finish uploading. Try again.' using errcode = '22023';
    end if;
    if (select count(*) from public.company_photos p where p.company_id = new.company_id) >= 60 then
      raise exception 'A company page can show up to 60 work photos' using errcode = '22023';
    end if;
  else
    new.id := old.id; new.company_id := old.company_id; new.photo_path := old.photo_path; new.uploaded_by := old.uploaded_by; new.created_at := old.created_at;
  end if;
  return new;
end $$;
revoke all on function private.company_photos_before() from public, anon, authenticated;
drop trigger if exists company_photos_before on public.company_photos;
create trigger company_photos_before before insert or update on public.company_photos
  for each row execute function private.company_photos_before();

create or replace function private.dispatch_posts_before()
returns trigger language plpgsql security definer set search_path = public as $$
declare me uuid := (select auth.uid());
begin
  if tg_op = 'INSERT' then
    if me is not null then new.posted_by := me; end if;
    new.created_at := now();
    if (select count(*) from public.dispatch_posts d where d.company_id = new.company_id and d.status = 'open') >= 25 then
      raise exception 'This company already has 25 open listings. Mark one filled or closed first.' using errcode = '22023';
    end if;
  else
    new.id := old.id; new.company_id := old.company_id; new.posted_by := old.posted_by; new.created_at := old.created_at;
  end if;
  new.title := btrim(regexp_replace(new.title, '\s+', ' ', 'g'));
  new.updated_at := now();
  return new;
end $$;
revoke all on function private.dispatch_posts_before() from public, anon, authenticated;
drop trigger if exists dispatch_posts_before on public.dispatch_posts;
create trigger dispatch_posts_before before insert or update on public.dispatch_posts
  for each row execute function private.dispatch_posts_before();

-- Suspension guard on new public content.
drop trigger if exists a_suspension_guard on public.companies;
create trigger a_suspension_guard before insert on public.companies for each row execute function private.suspension_guard();
drop trigger if exists a_suspension_guard on public.dispatch_posts;
create trigger a_suspension_guard before insert on public.dispatch_posts for each row execute function private.suspension_guard();
drop trigger if exists a_suspension_guard on public.company_photos;
create trigger a_suspension_guard before insert on public.company_photos for each row execute function private.suspension_guard();

-- RLS ------------------------------------------------------------------------------------------
alter table public.companies enable row level security;
alter table public.company_members enable row level security;
alter table public.company_photos enable row level security;
alter table public.dispatch_posts enable row level security;

revoke all on public.companies, public.company_members, public.company_photos, public.dispatch_posts from anon, authenticated;
grant select on public.companies, public.company_members, public.company_photos, public.dispatch_posts to anon, authenticated;
grant insert (name, trade, city, service_area, bio, logo_url, website, phone) on public.companies to authenticated;
grant update (name, trade, city, service_area, bio, logo_url, website, phone) on public.companies to authenticated;
grant delete on public.companies to authenticated;
grant insert (company_id, user_id) on public.company_members to authenticated;
grant delete on public.company_members to authenticated;
grant insert (company_id, photo_path, caption, trade, city) on public.company_photos to authenticated;
grant update (caption, trade, city) on public.company_photos to authenticated;
grant delete on public.company_photos to authenticated;
grant insert (company_id, kind, title, trade, city, start_date, end_date, crew_size, pay_rate, details, status) on public.dispatch_posts to authenticated;
grant update (kind, title, trade, city, start_date, end_date, crew_size, pay_rate, details, status) on public.dispatch_posts to authenticated;
grant delete on public.dispatch_posts to authenticated;

drop policy if exists companies_read on public.companies;
create policy companies_read on public.companies for select to anon, authenticated using (true);
drop policy if exists companies_insert on public.companies;
create policy companies_insert on public.companies for insert to authenticated
  with check (owner_id = (select auth.uid()));
drop policy if exists companies_update on public.companies;
create policy companies_update on public.companies for update to authenticated
  using (public.is_company_manager(id) or (select public.is_admin()))
  with check (public.is_company_manager(id) or (select public.is_admin()));
drop policy if exists companies_delete on public.companies;
create policy companies_delete on public.companies for delete to authenticated
  using (owner_id = (select auth.uid()) or (select public.is_admin()));

drop policy if exists company_members_read on public.company_members;
create policy company_members_read on public.company_members for select to anon, authenticated using (true);
drop policy if exists company_members_insert on public.company_members;
create policy company_members_insert on public.company_members for insert to authenticated
  with check (user_id = (select auth.uid()) and role = 'member');
drop policy if exists company_members_delete on public.company_members;
create policy company_members_delete on public.company_members for delete to authenticated
  using (role <> 'owner' and (user_id = (select auth.uid())
         or exists (select 1 from public.companies c where c.id = company_id and c.owner_id = (select auth.uid()))
         or (select public.is_admin())));

drop policy if exists company_photos_read on public.company_photos;
create policy company_photos_read on public.company_photos for select to anon, authenticated using (true);
drop policy if exists company_photos_insert on public.company_photos;
create policy company_photos_insert on public.company_photos for insert to authenticated
  with check (public.is_company_manager(company_id) or (select public.is_admin()));
drop policy if exists company_photos_update on public.company_photos;
create policy company_photos_update on public.company_photos for update to authenticated
  using (public.is_company_manager(company_id) or (select public.is_admin()))
  with check (public.is_company_manager(company_id) or (select public.is_admin()));
drop policy if exists company_photos_delete on public.company_photos;
create policy company_photos_delete on public.company_photos for delete to authenticated
  using (public.is_company_manager(company_id) or (select public.is_admin()));

drop policy if exists dispatch_posts_read on public.dispatch_posts;
create policy dispatch_posts_read on public.dispatch_posts for select to anon, authenticated
  using (status in ('open', 'filled') or public.is_company_manager(company_id) or (select public.is_admin()));
drop policy if exists dispatch_posts_insert on public.dispatch_posts;
create policy dispatch_posts_insert on public.dispatch_posts for insert to authenticated
  with check (public.is_company_manager(company_id) or (select public.is_admin()));
drop policy if exists dispatch_posts_update on public.dispatch_posts;
create policy dispatch_posts_update on public.dispatch_posts for update to authenticated
  using (public.is_company_manager(company_id) or (select public.is_admin()))
  with check (public.is_company_manager(company_id) or (select public.is_admin()));
drop policy if exists dispatch_posts_delete on public.dispatch_posts;
create policy dispatch_posts_delete on public.dispatch_posts for delete to authenticated
  using (public.is_company_manager(company_id) or (select public.is_admin()));

-- Set or clear the 1200x630 share card. Owner, manager, or Kallus admin. The file must be the caller's own upload.
create or replace function public.set_company_card(p_company_id uuid, p_card_url text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); old text; v text := nullif(btrim(coalesce(p_card_url, '')), '');
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if not (public.is_company_manager(p_company_id) or (select public.is_admin())) then
    raise exception 'Only the company owner or a manager can update the company share card' using errcode = '42501';
  end if;
  if v is not null then
    if v !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/company/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-card\.jpg$' then
      raise exception 'That company share card link is not valid' using errcode = '22023';
    end if;
    if split_part(v, '/', 1) <> me::text then
      raise exception 'Upload the company share card from your own account' using errcode = '42501';
    end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'post-photos' and o.name = v) then
      raise exception 'That company share card did not finish uploading. Try again.' using errcode = '22023';
    end if;
  end if;
  select c.card_url into old from public.companies c where c.id = p_company_id for update;
  if not found then raise exception 'Company not found' using errcode = 'P0002'; end if;
  update public.companies set card_url = v where id = p_company_id;
  return jsonb_build_object('id', p_company_id, 'card_url', v, 'previous', old);
end $$;
revoke all on function public.set_company_card(uuid, text) from public, anon;
grant execute on function public.set_company_card(uuid, text) to authenticated;

-- Owner-only: make a roster member a manager, or back to member.
create or replace function public.set_company_member_role(p_company_id uuid, p_user uuid, p_role text)
returns text language plpgsql security definer set search_path = public as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_role is null or p_role not in ('member', 'manager') then raise exception 'Role must be member or manager' using errcode = '22023'; end if;
  if not exists (select 1 from public.companies c where c.id = p_company_id and c.owner_id = me) then
    raise exception 'Only the company owner can change managers' using errcode = '42501';
  end if;
  if p_user = me then raise exception 'The company owner already manages this page' using errcode = '22023'; end if;
  update public.company_members set role = p_role where company_id = p_company_id and user_id = p_user;
  if not found then raise exception 'That person isn''t on this company roster' using errcode = '22023'; end if;
  return p_role;
end $$;
revoke all on function public.set_company_member_role(uuid, uuid, text) from public, anon;
grant execute on function public.set_company_member_role(uuid, uuid, text) to authenticated;

-- Public link-preview data for _worker.js (rate-limited; public fields only).
create or replace function public.company_share_preview(p_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not private.rate_ok('company_share_preview', 120, 600) then raise exception 'Too many requests. Try again in a few minutes.' using errcode = '54000'; end if;
  if p_key is null or char_length(p_key) > 80 then return null; end if;
  return (select jsonb_build_object('id', c.id, 'slug', c.slug, 'name', c.name, 'trade', c.trade, 'city', c.city,
            'service_area', c.service_area, 'bio', c.bio, 'logo_url', c.logo_url, 'card_url', c.card_url,
            'updated_at', c.updated_at,
            'memberCount', (select count(*) from public.company_members m where m.company_id = c.id),
            'photoCount', (select count(*) from public.company_photos p where p.company_id = c.id),
            'openDispatch', (select count(*) from public.dispatch_posts d where d.company_id = c.id and d.status = 'open'))
    from public.companies c where c.slug = lower(p_key) or c.id::text = lower(p_key) limit 1);
end $$;
revoke all on function public.company_share_preview(text) from public;
grant execute on function public.company_share_preview(text) to anon, authenticated;

-- Public company page bundle (works signed out): company + roster (public profile fields) + photos + visible dispatch.
create or replace function public.company_page(p_key text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
    'photos', coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at desc) from public.company_photos p where p.company_id = c.id), '[]'::jsonb),
    'dispatch', coalesce((select jsonb_agg(to_jsonb(d) order by (d.status = 'open') desc, d.created_at desc) from public.dispatch_posts d
         where d.company_id = c.id and (d.status in ('open', 'filled') or mgr)), '[]'::jsonb));
end $$;
revoke all on function public.company_page(text) from public;
grant execute on function public.company_page(text) to anon, authenticated;

-- Storage visibility: company logos, work photos and share cards are readable while referenced.
create or replace function public.media_visible(p_bucket text, p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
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
      or exists (select 1 from public.posts p where p.photo_paths @> array[p_name] and not p.hidden and private.crew_post_ok(p.crew_id, p.author_id))
      or exists (select 1 from public.work_entries w left join public.posts p on p.id = w.post_id
                  where w.photo_paths @> array[p_name] and not coalesce(p.hidden, false) and (p.id is null or private.crew_post_ok(p.crew_id, p.author_id)))
      or exists (select 1 from public.passport_tools t where t.photo_path = p_name and t.visible and private.tools_shown(t.user_id))
    when p_bucket = 'post-clips' then
         exists (select 1 from public.posts p where p.video_path = p_name and not p.hidden and private.crew_post_ok(p.crew_id, p.author_id))
      or exists (select 1 from public.work_entries w left join public.posts p on p.id = w.post_id
                  where w.video_path = p_name and not coalesce(p.hidden, false) and (p.id is null or private.crew_post_ok(p.crew_id, p.author_id)))
    else false end
$$;
