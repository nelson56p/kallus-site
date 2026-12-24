-- Migration 071: optional town/region location on posts (v131)
-- - Adds location_explicit boolean (default false) so cached 1.1/1.1.1 clients
--   continue to inherit the author's profile town on INSERT, while v131+ clients
--   send location_explicit = true to store either no location (NULL) or an
--   explicit town/region with server-rounded coarse coordinates (~0.7 mi / 1.1 km).
-- - Allows post owners to edit or remove a post's town/region on UPDATE with the
--   same sanitization and coarse rounding (never precise GPS coordinates).
-- - Tightens posts_guard() search_path to '' with fully qualified references.

alter table public.posts
  add column if not exists location_explicit boolean not null default false;

create or replace function public.posts_guard()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  a public.profiles;
  client boolean := current_user in ('authenticated', 'anon');
  c_clean text;
  r_clean text;
begin
  select * into a from public.profiles where id = new.author_id;
  if tg_op = 'INSERT' then
    if a.onboarded_at is null then
      raise exception 'Finish your profile before posting';
    end if;
    new.trade := a.trade;
    new.hidden := false;
    if coalesce(new.location_explicit, false) then
      c_clean := nullif(left(btrim(regexp_replace(coalesce(new.city, ''), '[\x00-\x1f\x7f]+', '', 'g')), 80), '');
      r_clean := nullif(left(btrim(regexp_replace(coalesce(new.region, ''), '[\x00-\x1f\x7f]+', '', 'g')), 40), '');
      if c_clean is null then
        new.city := null; new.region := null; new.lat := null; new.lng := null;
      else
        new.city := c_clean;
        new.region := r_clean;
        if new.lat is not null and new.lng is not null
           and new.lat between -90 and 90 and new.lng between -180 and 180 then
          new.lat := round(new.lat::numeric, 2)::double precision;
          new.lng := round(new.lng::numeric, 2)::double precision;
        else
          new.lat := null; new.lng := null;
        end if;
      end if;
    else
      -- Backward-compatible default for cached 1.1 / 1.1.1 clients
      new.city := a.city; new.region := a.region; new.lat := a.lat; new.lng := a.lng;
    end if;
  elsif client then
    new.author_id := old.author_id;
    new.trade := old.trade;
    -- The report trigger sets this for the duration of its hide update.
    if coalesce(current_setting('kallus.allow_hide', true), '') <> '1' then
      new.hidden := old.hidden;
    end if;
    if new.city is distinct from old.city
       or new.region is distinct from old.region
       or new.lat is distinct from old.lat
       or new.lng is distinct from old.lng
       or new.location_explicit is distinct from old.location_explicit then
      new.location_explicit := true;
      c_clean := nullif(left(btrim(regexp_replace(coalesce(new.city, ''), '[\x00-\x1f\x7f]+', '', 'g')), 80), '');
      r_clean := nullif(left(btrim(regexp_replace(coalesce(new.region, ''), '[\x00-\x1f\x7f]+', '', 'g')), 40), '');
      if c_clean is null then
        new.city := null; new.region := null; new.lat := null; new.lng := null;
      else
        new.city := c_clean;
        new.region := r_clean;
        if new.lat is not null and new.lng is not null
           and new.lat between -90 and 90 and new.lng between -180 and 180 then
          new.lat := round(new.lat::numeric, 2)::double precision;
          new.lng := round(new.lng::numeric, 2)::double precision;
        else
          new.lat := null; new.lng := null;
        end if;
      end if;
    end if;
  end if;

  if new.hour_entry_id is null then
    new.backed_hours := null; new.backed_by := null; new.backed_date := null;
  elsif tg_op = 'INSERT' or new.hour_entry_id is distinct from old.hour_entry_id then
    select e.hours, e.confirmed_by_name, e.work_date into new.backed_hours, new.backed_by, new.backed_date
      from public.hour_entries e
     where e.id = new.hour_entry_id and e.worker_id = new.author_id and e.status = 'confirmed';
    if not found then
      raise exception 'Posts can only link your own foreman-confirmed hours';
    end if;
  elsif client then
    new.backed_hours := old.backed_hours; new.backed_by := old.backed_by; new.backed_date := old.backed_date;
  end if;
  return new;
end $function$;

revoke all on function public.posts_guard() from public, anon;
