-- 079_account_security_contacts.sql
-- Kallus v156: Account & Security (Me) — private phone + email sync for profile_contacts.
-- Findings before this migration:
--   * profile_contacts (user_id PK -> profiles.id ON DELETE CASCADE; email; phone) already has RLS
--     policy contacts_owner FOR ALL TO authenticated USING/WITH CHECK (user_id = auth.uid()),
--     so owners can SELECT/INSERT/UPDATE/DELETE their own row (upsert works for a missing row).
--   * There was NO trigger keeping profile_contacts.email in sync with auth.users.email, and
--     get_shared_passport() returns profile_contacts.email on share links that include contact info,
--     so a confirmed email change would have left the OLD email on share links.
--   * Owners could write profile_contacts.email directly, which could put an unverified address on a share link.
-- Changes:
--   1) AFTER UPDATE OF email ON auth.users -> sync profile_contacts.email (insert row if missing).
--   2) BEFORE INSERT/UPDATE ON profile_contacts -> email is always taken from auth.users (owner writes to email are ignored),
--      and phone is trimmed (blank -> NULL) and capped at 30 chars.
--   3) Backfill any drift (none expected).

create or replace function private.sync_contact_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profile_contacts (user_id, email)
  values (new.id, new.email)
  on conflict (user_id) do update set email = excluded.email
  where public.profile_contacts.email is distinct from excluded.email;
  return null;
exception when foreign_key_violation then
  -- profile row already gone (account deletion cascade ordering); nothing to sync
  return null;
end
$$;
revoke all on function private.sync_contact_email() from public, anon, authenticated;

drop trigger if exists profile_contacts_email_sync on auth.users;
create trigger profile_contacts_email_sync
  after update of email on auth.users
  for each row
  when (old.email is distinct from new.email)
  execute function private.sync_contact_email();

create or replace function private.profile_contacts_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare auth_email text;
begin
  select u.email into auth_email from auth.users u where u.id = new.user_id;
  if found then new.email := auth_email; end if;
  if new.phone is not null then
    new.phone := nullif(btrim(new.phone), '');
    if new.phone is not null and char_length(new.phone) > 30 then
      raise exception 'Phone number must be 30 characters or fewer' using errcode = '22001';
    end if;
  end if;
  return new;
end
$$;
revoke all on function private.profile_contacts_guard() from public, anon, authenticated;

drop trigger if exists profile_contacts_guard on public.profile_contacts;
create trigger profile_contacts_guard
  before insert or update on public.profile_contacts
  for each row
  execute function private.profile_contacts_guard();

update public.profile_contacts c
   set email = u.email
  from auth.users u
 where u.id = c.user_id
   and c.email is distinct from u.email;
