-- 058_dispatch_anon_read_grant.sql
-- 057 wrapped the manager/admin checks in CASE, but Postgres still checks EXECUTE privilege on
-- functions referenced by an RLS policy. is_admin() and is_company_manager() are SECURITY DEFINER
-- and both return false when auth.uid() is null, so letting anon execute them is safe and lets
-- signed-out visitors read open/filled dispatch listings.
grant execute on function public.is_admin() to anon;
grant execute on function public.is_company_manager(uuid) to anon;
