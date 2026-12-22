-- 065_revoke_anon_rpc_grants.sql
-- v116 hardening: least privilege for SECURITY DEFINER functions in public (Supabase advisor lint 0028).
-- Audit of all 23 public SECURITY DEFINER functions executable by anon (Dec 22, 2026):
--   Kept for anon (19), because signed-out visitors, public share links, link-preview crawlers, the
--   Pages worker (publishable key), or anon-role storage policies depend on them:
--     company_page, company_share_preview, crew_invite_preview, invite_preview,
--     get_shared_passport, get_shared_highlights, get_shared_tools, get_shared_trip, get_shared_collections,
--     get_cohort_roster, get_passport_endorsements, get_confirm_request, respond_to_confirm,
--     evidence_for_token (storage policy "passport-docs confirm token", anon),
--     media_visible (storage policy "media visible read", anon; /api/m),
--     stream_visible (worker playback check as anon or caller),
--     hit_salt, log_hit, ai_examples (Pages worker calls these with the publishable key = anon; HIT_KEY checked inside).
--   Kept for anon (2), because the dispatch_posts SELECT policy references them and Postgres checks
--     EXECUTE on every function a policy references, even inside the CASE that skips them for anon
--     (see 057/058): is_admin, is_company_manager. Both return false when auth.uid() is null.
--   Revoked from anon (2): not called by the app, the worker, cron, any RLS policy, view or other function.
--     can_view_post(uuid)      - unused helper (062); exposes post visibility checks to signed-out callers.
--     passport_badge(uuid)    - internal badge lookup; only used inside SECURITY DEFINER functions and
--                               security_invoker views that anon cannot SELECT (v_post_cards, v_public_profiles).
--   authenticated keeps EXECUTE on both.

revoke execute on function public.can_view_post(uuid) from public, anon;
revoke execute on function public.passport_badge(uuid) from public, anon;

grant execute on function public.can_view_post(uuid) to authenticated;
grant execute on function public.passport_badge(uuid) to authenticated;
