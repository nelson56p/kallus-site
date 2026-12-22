-- v114: Named Collections / Job Folders on the Passport.

create table if not exists public.passport_collections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  description text,
  cover_url text,
  only_me boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint passport_collections_title_ok check (char_length(btrim(title)) between 1 and 80),
  constraint passport_collections_desc_ok check (description is null or char_length(description) <= 300),
  constraint passport_collections_cover_ok check (cover_url is null or char_length(cover_url) <= 300)
);

create table if not exists public.passport_collection_items (
  collection_id uuid not null references public.passport_collections(id) on delete cascade,
  work_entry_id uuid not null references public.work_entries(id) on delete cascade,
  added_at timestamptz not null default now(),
  sort_order integer not null default 0,
  primary key (collection_id, work_entry_id)
);

create index if not exists passport_collections_user_idx on public.passport_collections (user_id, sort_order, created_at desc);
create index if not exists passport_collection_items_work_idx on public.passport_collection_items (work_entry_id);
create index if not exists passport_collection_items_coll_idx on public.passport_collection_items (collection_id, sort_order, added_at desc);

-- helpers (security definer so policies do not recurse through RLS)
create or replace function private.collection_owner(p_collection uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select c.user_id from public.passport_collections c where c.id = p_collection
$$;

create or replace function private.collection_public(p_collection uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.passport_collections c join public.profiles p on p.id = c.user_id
                  where c.id = p_collection and not c.only_me
                    and not (c.user_id = any ((select private.blocked_ids())::uuid[])))
$$;

create or replace function private.work_owned_by(p_work uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.work_entries w where w.id = p_work and w.worker_id = p_user)
$$;

create or replace function private.work_public_ok(p_work uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.work_entries w left join public.posts p on p.id = w.post_id
                  where w.id = p_work and not w.only_me and not coalesce(p.only_me, false) and not coalesce(p.hidden, false)
                    and (p.id is null or private.crew_post_ok(p.crew_id, p.author_id)))
$$;
revoke all on function private.collection_owner(uuid), private.collection_public(uuid), private.work_owned_by(uuid, uuid), private.work_public_ok(uuid) from public, anon;
grant execute on function private.collection_owner(uuid), private.collection_public(uuid), private.work_owned_by(uuid, uuid), private.work_public_ok(uuid) to authenticated;

-- normalize + guard writes
create or replace function private.passport_collections_before() returns trigger
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if tg_op = 'INSERT' then
    if me is not null then new.user_id := me; end if;
    new.created_at := now();
    if (select count(*) from public.passport_collections c where c.user_id = new.user_id) >= 50 then
      raise exception 'You can have up to 50 collections' using errcode = 'P0001';
    end if;
  else
    new.user_id := old.user_id; new.created_at := old.created_at;
  end if;
  new.title := btrim(regexp_replace(coalesce(new.title, ''), '\s+', ' ', 'g'));
  new.description := nullif(btrim(coalesce(new.description, '')), '');
  new.cover_url := nullif(btrim(coalesce(new.cover_url, '')), '');
  if new.cover_url is not null and split_part(new.cover_url, '/', 1) <> new.user_id::text then
    raise exception 'Choose a cover from your own work' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists passport_collections_before on public.passport_collections;
create trigger passport_collections_before before insert or update on public.passport_collections for each row execute function private.passport_collections_before();

create or replace function private.passport_collection_items_before() returns trigger
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); owner uuid;
begin
  if tg_op = 'UPDATE' then
    new.collection_id := old.collection_id; new.work_entry_id := old.work_entry_id; new.added_at := old.added_at;
    return new;
  end if;
  owner := private.collection_owner(new.collection_id);
  if owner is null then raise exception 'Collection not found' using errcode = 'P0002'; end if;
  if me is not null and (owner <> me or not private.work_owned_by(new.work_entry_id, me)) then
    raise exception 'You can only add your own work to your own collections' using errcode = '42501';
  end if;
  if not private.work_owned_by(new.work_entry_id, owner) then
    raise exception 'You can only add your own work to your own collections' using errcode = '42501';
  end if;
  if (select count(*) from public.passport_collection_items i where i.collection_id = new.collection_id) >= 200 then
    raise exception 'A collection can hold up to 200 jobs' using errcode = 'P0001';
  end if;
  new.added_at := now();
  return new;
end $$;
drop trigger if exists passport_collection_items_before on public.passport_collection_items;
create trigger passport_collection_items_before before insert or update on public.passport_collection_items for each row execute function private.passport_collection_items_before();

-- RLS
alter table public.passport_collections enable row level security;
alter table public.passport_collection_items enable row level security;

revoke all on public.passport_collections, public.passport_collection_items from anon, authenticated, public;
grant select, insert, update, delete on public.passport_collections to authenticated;
grant select, insert, update, delete on public.passport_collection_items to authenticated;

drop policy if exists pc_select on public.passport_collections;
create policy pc_select on public.passport_collections for select to authenticated using (
  user_id = (select auth.uid())
  or (not only_me and not (user_id = any ((select private.blocked_ids())::uuid[])))
);
drop policy if exists pc_insert on public.passport_collections;
create policy pc_insert on public.passport_collections for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists pc_update on public.passport_collections;
create policy pc_update on public.passport_collections for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists pc_delete on public.passport_collections;
create policy pc_delete on public.passport_collections for delete to authenticated using (user_id = (select auth.uid()));

drop policy if exists pci_select on public.passport_collection_items;
create policy pci_select on public.passport_collection_items for select to authenticated using (
  private.collection_owner(collection_id) = (select auth.uid())
  or (private.collection_public(collection_id) and private.work_public_ok(work_entry_id))
);
drop policy if exists pci_insert on public.passport_collection_items;
create policy pci_insert on public.passport_collection_items for insert to authenticated with check (
  private.collection_owner(collection_id) = (select auth.uid())
  and private.work_owned_by(work_entry_id, (select auth.uid()))
);
drop policy if exists pci_update on public.passport_collection_items;
create policy pci_update on public.passport_collection_items for update to authenticated
  using (private.collection_owner(collection_id) = (select auth.uid()))
  with check (private.collection_owner(collection_id) = (select auth.uid()) and private.work_owned_by(work_entry_id, (select auth.uid())));
drop policy if exists pci_delete on public.passport_collection_items;
create policy pci_delete on public.passport_collection_items for delete to authenticated using (private.collection_owner(collection_id) = (select auth.uid()));

-- Shared Passport links (including logged-out viewers): public collections with their publicly visible items.
create or replace function public.get_shared_collections(p_token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare g public.share_grants;
begin
  select * into g from public.share_grants where token = p_token;
  if not found or g.revoked_at is not null or (g.expires_at is not null and g.expires_at < now())
     or not ('work' = any(g.fields) or 'profile' = any(g.fields)) then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'description', c.description, 'coverUrl', c.cover_url,
             'items', coalesce((select jsonb_agg(i.work_entry_id order by i.sort_order, i.added_at desc)
                                  from public.passport_collection_items i join public.work_entries w on w.id = i.work_entry_id
                                  left join public.posts p on p.id = w.post_id
                                 where i.collection_id = c.id and not w.only_me and not coalesce(p.only_me, false) and not coalesce(p.hidden, false)
                                   and (p.id is null or private.crew_post_ok(p.crew_id, p.author_id))), '[]'::jsonb))
           order by c.sort_order, c.created_at desc)
      from public.passport_collections c where c.user_id = g.worker_id and not c.only_me), '[]'::jsonb);
end $$;
revoke all on function public.get_shared_collections(text) from public;
grant execute on function public.get_shared_collections(text) to anon, authenticated;
