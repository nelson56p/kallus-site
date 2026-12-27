-- 076_cover_preset_timber.sql
-- v151: allow preset:timber alongside the existing built-in cover presets.
-- Existing values (preset:concrete, preset:electrical, preset:welding, preset:plumbing, preset:hvac,
-- storage paths, and NULL/Auto) stay valid. Constraint names match 075 (profiles_cover_url_chk,
-- companies_cover_url_chk).

alter table public.profiles drop constraint if exists profiles_cover_url_chk;
alter table public.profiles add constraint profiles_cover_url_chk check (
  cover_url is null
  or cover_url in ('preset:timber','preset:concrete','preset:electrical','preset:welding','preset:plumbing','preset:hvac')
  or (char_length(cover_url) <= 200
      and cover_url ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9][A-Za-z0-9._/-]*\.(jpg|jpeg|png|webp)$'
      and cover_url !~ '\.\.')
);

alter table public.companies drop constraint if exists companies_cover_url_chk;
alter table public.companies add constraint companies_cover_url_chk check (
  cover_url is null
  or cover_url in ('preset:timber','preset:concrete','preset:electrical','preset:welding','preset:plumbing','preset:hvac')
  or (char_length(cover_url) <= 200
      and cover_url ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9][A-Za-z0-9._/-]*\.(jpg|jpeg|png|webp)$'
      and cover_url !~ '\.\.')
);
