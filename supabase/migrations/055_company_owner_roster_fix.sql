-- 055_company_owner_roster_fix.sql
-- v105 fix: creating a company failed with 403 "Ask the company owner to add you as a manager".
-- The AFTER INSERT trigger companies_add_owner adds the creator as roster 'owner', but
-- company_members_guard rejected any client-role insert whose role <> 'member'.
-- Allow exactly that system row: role 'owner', for the caller, on a company the caller owns.
create or replace function private.company_members_guard()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if current_setting('role', true) in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      if new.role = 'owner'
         and new.user_id = (select auth.uid())
         and exists (select 1 from public.companies c where c.id = new.company_id and c.owner_id = (select auth.uid())) then
        return new;   -- owner roster row added by private.companies_add_owner()
      end if;
      if new.role <> 'member' or new.user_id <> (select auth.uid()) then
        raise exception 'Ask the company owner to add you as a manager' using errcode = '42501';
      end if;
    elsif new.role is distinct from old.role or new.user_id is distinct from old.user_id or new.company_id is distinct from old.company_id then
      raise exception 'Only the company owner can change roles' using errcode = '42501';
    end if;
  end if;
  return new;
end $function$;
