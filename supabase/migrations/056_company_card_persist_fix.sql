-- 056_company_card_persist_fix.sql
-- v105 fix: set_company_card() returned the new card path but companies.card_url stayed NULL,
-- because the BEFORE UPDATE trigger private.companies_before() reset card_url to its old value
-- for every client-role update (to stop clients writing card_url directly).
-- set_company_card() now sets a transaction-local flag that the trigger honours; direct client
-- updates of card_url are still ignored.
create or replace function private.companies_before()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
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
    -- card_url only via set_company_card() (which sets kallus.company_card for this transaction)
    if me is not null and coalesce(current_setting('kallus.company_card', true), '') <> '1' then new.card_url := old.card_url; end if;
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
end $function$;

create or replace function public.set_company_card(p_company_id uuid, p_card_url text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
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
  perform set_config('kallus.company_card', '1', true);
  update public.companies set card_url = v where id = p_company_id;
  perform set_config('kallus.company_card', '', true);
  return jsonb_build_object('id', p_company_id, 'card_url', v, 'previous', old);
end $function$;
