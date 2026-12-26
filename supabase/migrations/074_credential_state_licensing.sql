-- 074_credential_state_licensing.sql
-- Phase 1: Multi-State License Wallet. Additive, optional, nullable columns on public.credentials.
-- Zero breaking changes: existing rows keep every value (region default 'MT' untouched), no backfill.
-- Privacy: credentials RLS stays owner-only (cred_owner). profile_credentials (other members) and
-- get_shared_passport (share links) are NOT changed, so they never return these columns or the number
-- beyond what they already return. License numbers remain owner-only / explicit share-link opt-in.

alter table public.credentials
  add column if not exists license_level text,
  add column if not exists earned_by text,
  add column if not exists origin_region text,
  add column if not exists trade text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'credentials_license_level_check' and conrelid = 'public.credentials'::regclass) then
    alter table public.credentials add constraint credentials_license_level_check
      check (license_level is null or license_level in ('apprentice','journeyman','master','residential','contractor','certification','other'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'credentials_earned_by_check' and conrelid = 'public.credentials'::regclass) then
    alter table public.credentials add constraint credentials_earned_by_check
      check (earned_by is null or earned_by in ('exam','reciprocity','grandfathering','program','other'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'credentials_origin_region_check' and conrelid = 'public.credentials'::regclass) then
    alter table public.credentials add constraint credentials_origin_region_check
      check (origin_region is null or origin_region ~ '^[A-Z]{2}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'credentials_trade_check' and conrelid = 'public.credentials'::regclass) then
    alter table public.credentials add constraint credentials_trade_check
      check (trade is null or (length(btrim(trade)) between 1 and 48));
  end if;
end $$;

comment on column public.credentials.license_level is 'Optional worker-entered level: apprentice, journeyman, master, residential, contractor, certification, other.';
comment on column public.credentials.earned_by is 'Optional worker-entered basis: exam, reciprocity, grandfathering, program, other.';
comment on column public.credentials.origin_region is 'Optional 2-letter US state where the original exam was passed, when earned_by = reciprocity.';
comment on column public.credentials.trade is 'Optional trade key or label for this license/cert.';
