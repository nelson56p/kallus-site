-- 057_dispatch_anon_read_fix.sql
-- v105 fix: signed-out visitors got 401 "permission denied for function is_admin" when reading
-- dispatch_posts, because the SELECT policy called is_company_manager()/is_admin(), which anon
-- cannot execute. Evaluate those manager/admin checks only for signed-in users (CASE guarantees
-- the branch is not evaluated for anon). Public visitors still see open + filled listings only.
drop policy if exists dispatch_posts_read on public.dispatch_posts;
create policy dispatch_posts_read on public.dispatch_posts
  for select to anon, authenticated
  using (
    status = any (array['open'::text, 'filled'::text])
    or case when (select auth.uid()) is null then false
            else public.is_company_manager(company_id) or (select public.is_admin()) end
  );
