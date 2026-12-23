-- 069_past_share_links: let a worker remove their own revoked/expired Passport share links
-- ("Past links" -> Remove / Clear all). Active links can never be removed through this path.
--
-- Why not a plain DELETE policy: job_applications.share_grant_id references share_grants(id)
-- ON DELETE CASCADE (and is NOT NULL), so hard-deleting an application link would silently
-- delete the worker's job application. Such links are hidden instead (cleared_at); every
-- other past link is deleted outright. No DELETE grant/policy is added for clients.

alter table public.share_grants add column if not exists cleared_at timestamptz;

comment on column public.share_grants.cleared_at is
  'Set when the owner removes a past (revoked/expired) link that a job application still references; hidden from the owner''s list.';

create or replace function public.remove_past_share_links(p_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_hidden integer := 0;
  v_deleted integer := 0;
begin
  if v_uid is null then
    raise exception 'Sign in to remove past links' using errcode = '42501';
  end if;

  -- Past application links: hide (keeps the job application intact).
  update public.share_grants g
     set cleared_at = now()
   where g.worker_id = v_uid
     and (p_id is null or g.id = p_id)
     and g.cleared_at is null
     and (g.revoked_at is not null or (g.expires_at is not null and g.expires_at < now()))
     and exists (select 1 from public.job_applications a where a.share_grant_id = g.id);
  get diagnostics v_hidden = row_count;

  -- Every other past link: delete.
  delete from public.share_grants g
   where g.worker_id = v_uid
     and (p_id is null or g.id = p_id)
     and (g.revoked_at is not null or (g.expires_at is not null and g.expires_at < now()))
     and not exists (select 1 from public.job_applications a where a.share_grant_id = g.id);
  get diagnostics v_deleted = row_count;

  return v_hidden + v_deleted;
end;
$$;

revoke all on function public.remove_past_share_links(uuid) from public, anon;
grant execute on function public.remove_past_share_links(uuid) to authenticated;
