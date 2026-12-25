-- 073_company_owner_only_edits.sql
-- v139: Company pages are edited only by the company owner or a roster manager.
-- Kallus admins keep moderation only (Admin -> Companies / Project Dispatch):
--   verify/unverify via admin_set_company_verified(), delete company/photo/dispatch,
--   dispatch status via admin_set_dispatch_status(), and closed-listing reads.
-- Team self-join (company_members_insert) is intentionally unchanged.

-- 1) company_page: isManager no longer true for admins who are not owner/manager.
CREATE OR REPLACE FUNCTION public.company_page(p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.companies; me uuid := (select auth.uid()); mgr boolean;
begin
  perform private.rate_ok('company_page', 600, 600);
  if p_key is null or char_length(p_key) > 80 then return null; end if;
  select * into c from public.companies x where x.slug = lower(p_key) or x.id::text = lower(p_key) limit 1;
  if not found then return null; end if;
  mgr := me is not null and public.is_company_manager(c.id);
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
$function$;

-- 2) companies: edits by owner/manager only. verified stays admin-only via
--    admin_set_company_verified() + private.companies_verified_guard; the verified
--    column is not in the authenticated UPDATE column grants.
ALTER POLICY companies_update ON public.companies
  USING (public.is_company_manager(id))
  WITH CHECK (public.is_company_manager(id));

-- 3) company photos: add/edit by company members/managers only.
ALTER POLICY company_photos_insert ON public.company_photos
  WITH CHECK (public.is_company_member(company_id));
ALTER POLICY company_photos_update ON public.company_photos
  USING (public.is_company_manager(company_id))
  WITH CHECK (public.is_company_manager(company_id));

-- 4) dispatch: post/edit by owner/manager only.
ALTER POLICY dispatch_posts_insert ON public.dispatch_posts
  WITH CHECK (public.is_company_manager(company_id));
ALTER POLICY dispatch_posts_update ON public.dispatch_posts
  USING (public.is_company_manager(company_id))
  WITH CHECK (public.is_company_manager(company_id));

-- 5) share card: owner/manager only.
CREATE OR REPLACE FUNCTION public.set_company_card(p_company_id uuid, p_card_url text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid := (select auth.uid()); old text; v text := nullif(btrim(coalesce(p_card_url, '')), '');
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if not public.is_company_manager(p_company_id) then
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

-- Kept unchanged on purpose (moderation): companies_delete, company_photos_delete,
-- dispatch_posts_delete, company_members_delete, dispatch_posts_read (admin closed-listing reads),
-- admin_delete_company, admin_delete_dispatch, admin_set_dispatch_status, admin_set_company_verified,
-- admin_companies, admin_dispatch_posts. company_members_insert (team self-join) unchanged.
