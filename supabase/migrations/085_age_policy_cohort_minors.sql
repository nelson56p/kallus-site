-- Migration 085: Age policy enforcement (18+ public, 16-17 school cohort invite only)
-- Enforces age bracket attestation on signup & Terms acceptance, locks profile age columns,
-- sets private-by-default Passport visibility for 16-17 cohort minors, and restricts DMs
-- involving 16-17 cohort minors to shared school cohort members.

BEGIN;

-- 1. Schema additions
ALTER TABLE public.tos_acceptances
  ADD COLUMN IF NOT EXISTS age_bracket text NOT NULL DEFAULT '18+'
    CHECK (age_bracket IN ('18+', '16-17')),
  ADD COLUMN IF NOT EXISTS cohort_crew_id uuid NULL
    REFERENCES public.crews(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS tos_acceptances_cohort_crew_idx
  ON public.tos_acceptances (cohort_crew_id)
  WHERE cohort_crew_id IS NOT NULL;

ALTER TABLE public.tos_acceptance_audit
  ADD COLUMN IF NOT EXISTS age_bracket text NULL;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS age_bracket text NOT NULL DEFAULT '18+'
    CHECK (age_bracket IN ('18+', '16-17')),
  ADD COLUMN IF NOT EXISTS minor_cohort_crew_id uuid NULL
    REFERENCES public.crews(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS profiles_minor_cohort_crew_idx
  ON public.profiles (minor_cohort_crew_id)
  WHERE minor_cohort_crew_id IS NOT NULL;

-- 2. Helper: validate a v161 private invite token belongs to an active school cohort crew
CREATE OR REPLACE FUNCTION private.valid_cohort_invite_crew(p_token text)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tok text := nullif(btrim(coalesce(p_token, '')), '');
  v_crew_id uuid;
BEGIN
  IF v_tok IS NULL OR v_tok !~ '^[A-Za-z0-9_-]{16,48}$' THEN
    RETURN NULL;
  END IF;

  SELECT c.id INTO v_crew_id
  FROM public.crew_invite_tokens t
  JOIN public.crews c ON c.id = t.crew_id
  WHERE t.token = v_tok
    AND t.revoked_at IS NULL
    AND (t.expires_at IS NULL OR t.expires_at > now())
    AND coalesce(c.is_school_cohort, false) = true
  LIMIT 1;

  RETURN v_crew_id;
END;
$$;

REVOKE ALL ON FUNCTION private.valid_cohort_invite_crew(text) FROM PUBLIC;

-- 3. Helper: DM restriction for 16-17 cohort minors (only shared school cohort members)
CREATE OR REPLACE FUNCTION private.dm_minor_allowed(a uuid, b uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  has_minor boolean;
BEGIN
  IF a IS NULL OR b IS NULL THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id IN (a, b) AND p.age_bracket = '16-17'
  ) INTO has_minor;

  IF NOT has_minor THEN
    RETURN true;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.crew_members m1
    JOIN public.crew_members m2 ON m2.crew_id = m1.crew_id
    JOIN public.crews c ON c.id = m1.crew_id
    WHERE m1.user_id = a
      AND m2.user_id = b
      AND coalesce(c.is_school_cohort, false) = true
  );
END;
$$;

REVOKE ALL ON FUNCTION private.dm_minor_allowed(uuid, uuid) FROM PUBLIC;

-- 4. Archive age_bracket when a user deletes their account
CREATE OR REPLACE FUNCTION public.archive_tos_acceptance_on_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.tos_acceptance_audit (user_id_hash, tos_version, accepted_at, context, age_bracket)
  VALUES (
    encode(extensions.digest(old.user_id::text, 'sha256'), 'hex'),
    old.tos_version,
    old.accepted_at,
    old.context,
    old.age_bracket
  )
  ON CONFLICT (user_id_hash, tos_version, accepted_at) DO NOTHING;
  RETURN old;
END;
$$;

-- 5. Lock age_bracket & minor_cohort_crew_id in profiles_guard()
CREATE OR REPLACE FUNCTION public.profiles_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = 'public', 'extensions'
AS $$
BEGIN
  IF is_client() THEN
    IF tg_op = 'INSERT' THEN
      new.identity_verified := false; new.employer_id := null; new.hiring := false;
      new.tos_version := null; new.tos_accepted_at := null;
      new.age_bracket := '18+'; new.minor_cohort_crew_id := null;
    ELSE
      new.identity_verified := old.identity_verified; new.employer_id := old.employer_id; new.id := old.id;
      new.hiring := old.hiring;
      new.tos_version := old.tos_version; new.tos_accepted_at := old.tos_accepted_at;
      new.age_bracket := old.age_bracket; new.minor_cohort_crew_id := old.minor_cohort_crew_id;
      IF old.onboarded_at IS NOT NULL THEN new.kind := old.kind; END IF;
      IF new.kind::text = 'employer' AND old.kind::text <> 'employer' AND NOT private.company_signup_enabled() THEN new.kind := old.kind; END IF;
    END IF;
    IF new.avatar_url IS NOT NULL AND split_part(new.avatar_url, '/', 1) <> new.id::text THEN
      RAISE EXCEPTION 'Profile photo must be uploaded to your own folder' USING ERRCODE = '42501';
    END IF;
    IF new.cover_url IS NOT NULL AND new.cover_url NOT LIKE 'preset:%' AND split_part(new.cover_url, '/', 1) <> new.id::text THEN
      RAISE EXCEPTION 'Cover photo must be one of your own photos' USING ERRCODE = '42501';
    END IF;
  END IF;
  new.business_name := nullif(btrim(regexp_replace(coalesce(new.business_name, ''), 's+', ' ', 'g')), '');
  IF new.kind::text <> 'worker' THEN new.work_status := null; new.hiring := false; END IF;
  RETURN new;
END;
$$;

-- 6. Enforce age policy at account creation in handle_new_user()
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
DECLARE
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  nm text;
  tv text := coalesce(meta->>'terms_version', '');
  v_age text := coalesce(nullif(btrim(meta->>'age_bracket'), ''), '18+');
  v_tok text := nullif(btrim(coalesce(meta->>'cohort_invite_token', '')), '');
  v_cohort uuid := null;
BEGIN
  IF v_age NOT IN ('18+', '16-17') THEN
    RAISE EXCEPTION 'Invalid age bracket' USING ERRCODE = '22023';
  END IF;

  IF v_age = '16-17' THEN
    v_cohort := private.valid_cohort_invite_crew(v_tok);
    IF v_cohort IS NULL THEN
      RAISE EXCEPTION 'Kallus is 18+ for public signup. Ages 16–17 may join only with a valid school cohort invite link.' USING ERRCODE = '42501';
    END IF;
  END IF;

  nm := left(coalesce(nullif(trim(meta->>'display_name'), ''), 'Kallus member'), 80);
  IF length(nm) < 2 THEN nm := rpad(nm, 2, '.'); END IF;

  INSERT INTO public.profiles (id, kind, display_name, handle, age_bracket, minor_cohort_crew_id)
  VALUES (
    new.id,
    CASE WHEN meta->>'kind' = 'employer' AND private.company_signup_enabled() THEN 'employer'::profile_kind ELSE 'worker'::profile_kind END,
    nm,
    private.free_handle(private.handle_base(nm), new.id),
    v_age,
    v_cohort
  );

  INSERT INTO public.profile_contacts (user_id, email) VALUES (new.id, new.email);

  -- 16-17 school cohort minors get private-by-default Passport visibility and immediate cohort membership
  IF v_age = '16-17' AND v_cohort IS NOT NULL THEN
    INSERT INTO public.passport_visibility (worker_id, field, visible) VALUES
      (new.id, 'profile', false),
      (new.id, 'work', false),
      (new.id, 'work_history', false),
      (new.id, 'confirmed_hours', false),
      (new.id, 'credentials', false),
      (new.id, 'contact', false),
      (new.id, 'connections', false)
    ON CONFLICT (worker_id, field) DO UPDATE SET visible = false;

    INSERT INTO public.crew_members (crew_id, user_id, role)
    VALUES (v_cohort, new.id, 'member')
    ON CONFLICT DO NOTHING;

    UPDATE public.crew_invite_tokens
       SET uses_count = uses_count + 1
     WHERE token = v_tok AND crew_id = v_cohort AND revoked_at IS NULL;
  END IF;

  IF meta->>'age_confirmed' = 'true' AND tv ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    INSERT INTO public.user_consents (user_id, terms_version, source)
    VALUES (new.id, tv, 'signup') ON CONFLICT DO NOTHING;

    INSERT INTO public.tos_acceptances (user_id, tos_version, user_agent, context, age_bracket, cohort_crew_id)
    VALUES (new.id, tv, left(nullif(meta->>'tos_user_agent', ''), 400), 'signup_metadata', v_age, v_cohort)
    ON CONFLICT (user_id, tos_version) DO NOTHING;

    UPDATE public.profiles p
       SET tos_version = tv,
           tos_accepted_at = (SELECT t.accepted_at FROM public.tos_acceptances t WHERE t.user_id = new.id AND t.tos_version = tv)
     WHERE p.id = new.id;
  END IF;

  IF coalesce(meta->>'ref', '') <> '' THEN
    BEGIN
      PERFORM private.record_referral(new.id, left(meta->>'ref', 200), 'signup', left(coalesce(meta->>'ref_src', ''), 20));
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'record_referral failed: %', sqlstate;
    END;
  END IF;

  RETURN new;
END;
$$;

-- 7. Enforce age bracket & cohort invite basis on accept_tos()
DROP FUNCTION IF EXISTS public.accept_tos(text, text, text);

CREATE OR REPLACE FUNCTION public.accept_tos(
  p_version text,
  p_user_agent text DEFAULT NULL,
  p_context text DEFAULT 'app',
  p_age_bracket text DEFAULT '18+',
  p_cohort_invite_token text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
DECLARE
  uid uuid := (SELECT auth.uid());
  ts timestamptz;
  ctx text := coalesce(nullif(btrim(p_context), ''), 'app');
  v_age text := coalesce(nullif(btrim(p_age_bracket), ''), '18+');
  v_cohort uuid := null;
  cur_age text;
  cur_cohort uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '28000'; END IF;
  IF p_version IS NULL OR btrim(p_version) = '' OR p_version !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR p_version::date > current_date + 1 THEN
    RAISE EXCEPTION 'Invalid terms version' USING ERRCODE = '22023';
  END IF;
  IF p_version NOT IN ('2026-12-12', '2026-12-22') THEN
    RAISE EXCEPTION 'Invalid terms version' USING ERRCODE = '22023';
  END IF;
  IF ctx NOT IN ('app', 'signup', 'prompt') THEN ctx := 'app'; END IF;
  IF v_age NOT IN ('18+', '16-17') THEN
    RAISE EXCEPTION 'Invalid age bracket' USING ERRCODE = '22023';
  END IF;

  SELECT age_bracket, minor_cohort_crew_id INTO cur_age, cur_cohort
    FROM public.profiles WHERE id = uid;

  IF v_age = '16-17' THEN
    v_cohort := private.valid_cohort_invite_crew(p_cohort_invite_token);
    IF v_cohort IS NULL AND cur_age = '16-17' AND cur_cohort IS NOT NULL THEN
      v_cohort := cur_cohort;
    END IF;
    IF v_cohort IS NULL THEN
      RAISE EXCEPTION 'Kallus is 18+ for public signup. Ages 16–17 may join only with a valid school cohort invite link.' USING ERRCODE = '42501';
    END IF;
  END IF;

  INSERT INTO public.tos_acceptances (user_id, tos_version, user_agent, context, age_bracket, cohort_crew_id)
  VALUES (uid, p_version, left(nullif(btrim(coalesce(p_user_agent, '')), ''), 400), ctx, v_age, v_cohort)
  ON CONFLICT (user_id, tos_version) DO NOTHING;

  SELECT accepted_at INTO ts FROM public.tos_acceptances WHERE user_id = uid AND tos_version = p_version;

  UPDATE public.profiles SET tos_version = p_version, tos_accepted_at = ts WHERE id = uid;

  INSERT INTO public.user_consents (user_id, terms_version, source)
  VALUES (uid, p_version, CASE WHEN ctx = 'signup' THEN 'signup' ELSE 'existing_user_prompt' END)
  ON CONFLICT (user_id, terms_version) DO NOTHING;

  RETURN jsonb_build_object(
    'ok', true,
    'tos_version', p_version,
    'accepted_at', ts,
    'age_bracket', v_age,
    'cohort_crew_id', v_cohort
  );
END;
$$;

REVOKE ALL ON FUNCTION public.accept_tos(text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.accept_tos(text, text, text, text, text) TO authenticated;

-- 8. Restrict DMs involving 16-17 school cohort minors to shared school cohort members
CREATE OR REPLACE FUNCTION public.dm_open(p_user uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
DECLARE me uuid := (SELECT auth.uid()); k text; cid uuid;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Sign in first'; END IF;
  IF p_user IS NULL OR p_user = me THEN RAISE EXCEPTION 'Pick someone else to message'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user) OR private.test_mismatch(me, p_user) THEN RAISE EXCEPTION 'Person not found'; END IF;
  IF private.is_blocked(me, p_user) THEN RAISE EXCEPTION 'You can''t message this person'; END IF;
  IF NOT private.dm_minor_allowed(me, p_user) THEN
    RAISE EXCEPTION 'Direct messages for 16–17 school cohort members are limited to members of their school cohort.' USING ERRCODE = '42501';
  END IF;
  k := least(me::text, p_user::text) || ':' || greatest(me::text, p_user::text);
  SELECT id INTO cid FROM public.dm_conversations WHERE direct_key = k;
  IF cid IS NULL THEN
    INSERT INTO public.dm_conversations (kind, direct_key, created_by) VALUES ('direct', k, me)
      ON CONFLICT (direct_key) DO NOTHING RETURNING id INTO cid;
    IF cid IS NULL THEN SELECT id INTO cid FROM public.dm_conversations WHERE direct_key = k; END IF;
    INSERT INTO public.dm_participants (conversation_id, user_id, status) VALUES
      (cid, me, 'active'), (cid, p_user, CASE WHEN private.dm_trusted(me, p_user) THEN 'active' ELSE 'request' END)
      ON CONFLICT DO NOTHING;
  END IF;
  RETURN cid;
END;
$$;

DROP POLICY IF EXISTS dm_messages_insert ON public.dm_messages;
CREATE POLICY dm_messages_insert ON public.dm_messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    sender_id = (SELECT auth.uid())
    AND private.dm_member(conversation_id, (SELECT auth.uid()))
    AND NOT EXISTS (
      SELECT 1 FROM public.dm_participants dp
      WHERE dp.conversation_id = dm_messages.conversation_id
        AND dp.user_id <> (SELECT auth.uid())
        AND NOT private.dm_minor_allowed((SELECT auth.uid()), dp.user_id)
    )
  );

COMMIT;
