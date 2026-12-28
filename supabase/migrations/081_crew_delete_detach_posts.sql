-- 081: owners can delete a crew that has posts; crew-only posts stay hidden after the crew is gone.
CREATE OR REPLACE FUNCTION public.posts_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a public.profiles;
  -- v133: inside a SECURITY DEFINER trigger current_user is the owner (postgres), so detect API clients by the
  -- request role set by PostgREST (SET ROLE authenticated/anon). Keep current_user as a fallback.
  client boolean := coalesce(current_setting('role', true), '') in ('authenticated', 'anon') or current_user in ('authenticated', 'anon');
  c_clean text;
  r_clean text;
  v_tags text[];
begin
  select * into a from public.profiles where id = new.author_id;
  if tg_op = 'INSERT' then
    if a.onboarded_at is null then
      raise exception 'Finish your profile before posting';
    end if;
    new.trade := a.trade;
    new.hidden := false;
    if client then new.edited_at := null; end if;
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

    -- v133 proof integrity: media, timestamps, identity and the confirmed-hours link never change from the client.
    new.id := old.id;
    new.created_at := old.created_at;
    new.photo_paths := old.photo_paths;
    new.video_path := old.video_path;
    new.video_duration := old.video_duration;
    new.media_type := old.media_type;
    new.video_provider := old.video_provider;
    new.stream_uid := old.stream_uid;
    new.stream_status := old.stream_status;
    new.video_width := old.video_width;
    new.video_height := old.video_height;
    new.hour_entry_id := old.hour_entry_id;
    -- 081: deleting a crew runs the posts_crew_id_fkey ON DELETE SET NULL action, which updates
    -- posts while the request role is still 'authenticated'. Restoring crew_id here put the
    -- deleted crew id back and the FK check failed (HTTP 409), so an owner could not delete a
    -- crew that had posts. Allow the detach only when the old crew row is already gone; a client
    -- cannot make that true while the crew still exists, so clients still cannot move or untag posts.
    -- Crew-only posts were already set hidden = true by private.crew_delete_hide (BEFORE DELETE),
    -- and hidden is preserved below, so detaching them never publishes them.
    if not (new.crew_id is null and old.crew_id is not null
            and not exists (select 1 from public.crews c where c.id = old.crew_id)) then
      new.crew_id := old.crew_id;
    end if;
    new.company_id := old.company_id;

    -- v133 caption: keep newlines, strip other control chars, trim, cap at the composer's 2000.
    if new.body is distinct from old.body then
      new.body := nullif(btrim(regexp_replace(replace(coalesce(new.body, ''), E'\r\n', E'\n'), '[\x00-\x09\x0b-\x1f\x7f]', '', 'g')), '');
      if new.body is not null and length(new.body) > 2000 then
        raise exception 'Captions can be up to 2,000 characters' using errcode = '22023';
      end if;
    end if;

    -- v133 tags: strip control chars, drop a leading #, lowercase, trim, dedupe (keep order), drop empties, max 8.
    if new.tags is distinct from old.tags then
      select coalesce(array_agg(t order by ord), '{}'::text[]) into v_tags
        from (
          select distinct on (t) t, ord from (
            select nullif(lower(btrim(regexp_replace(regexp_replace(coalesce(u.x, ''), '[\x00-\x1f\x7f]+', '', 'g'), '^#+', ''))), '') as t, u.ord
              from unnest(coalesce(new.tags, '{}'::text[])) with ordinality as u(x, ord)
          ) s
          where t is not null
          order by t, ord
        ) d;
      if cardinality(v_tags) > 8 then
        raise exception 'Up to 8 tags per post' using errcode = '22023';
      end if;
      new.tags := v_tags;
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

    -- v133 edited_at is server-owned: clients can't spoof it. Set only when caption, category or tags really changed.
    new.edited_at := old.edited_at;
    if new.body is distinct from old.body
       or new.category is distinct from old.category
       or new.tags is distinct from old.tags then
      new.edited_at := now();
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

