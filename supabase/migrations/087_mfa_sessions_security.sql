-- Migration 087: TOTP 2FA recovery codes, user security event log, and active session listing
-- Enterprise Phase 1/2: MFA (AAL2) + signed-in devices manager.
-- All tables live in private schema with RLS enabled (no direct client access).
-- Client RPCs are SECURITY DEFINER with strict auth.uid() checks and explicit search_path.

-- 1. Append-only user security event log
CREATE TABLE IF NOT EXISTS private.user_security_events (
  id         bigserial PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  event      text NOT NULL CHECK (event IN (
    'mfa_enrolled',
    'mfa_unenrolled',
    'mfa_recovery_regenerated',
    'mfa_recovery_used',
    'mfa_recovery_failed',
    'sessions_signed_out_others',
    'sessions_signed_out_all'
  )),
  meta       jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_user_security_events_user_created
  ON private.user_security_events (user_id, created_at DESC);

ALTER TABLE private.user_security_events ENABLE ROW LEVEL SECURITY;

-- 2. Hashed one-time MFA recovery codes (never stored in plaintext)
CREATE TABLE IF NOT EXISTS private.mfa_recovery_codes (
  id         bigserial PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  code_hash  text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at    timestamptz
);

CREATE INDEX IF NOT EXISTS idx_mfa_recovery_codes_user_unused
  ON private.mfa_recovery_codes (user_id)
  WHERE used_at IS NULL;

ALTER TABLE private.mfa_recovery_codes ENABLE ROW LEVEL SECURITY;

-- 3. List caller's own active sessions (reads auth.sessions safely without exposing secrets or raw IPs)
CREATE OR REPLACE FUNCTION public.list_my_sessions()
RETURNS TABLE (
  id           uuid,
  is_current   boolean,
  user_agent   text,
  created_at   timestamptz,
  updated_at   timestamptz,
  refreshed_at timestamptz,
  aal          text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_sid uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;

  BEGIN
    v_sid := NULLIF(auth.jwt()->>'session_id', '')::uuid;
  EXCEPTION WHEN OTHERS THEN
    v_sid := NULL;
  END;

  RETURN QUERY
  SELECT
    s.id,
    (v_sid IS NOT NULL AND s.id = v_sid) AS is_current,
    COALESCE(s.user_agent, '') AS user_agent,
    s.created_at,
    s.updated_at,
    CASE WHEN s.refreshed_at IS NOT NULL THEN s.refreshed_at AT TIME ZONE 'UTC' ELSE NULL END AS refreshed_at,
    COALESCE(s.aal::text, 'aal1') AS aal
  FROM auth.sessions s
  WHERE s.user_id = v_uid
    AND (s.not_after IS NULL OR s.not_after > now())
  ORDER BY
    (v_sid IS NOT NULL AND s.id = v_sid) DESC,
    COALESCE(
      CASE WHEN s.refreshed_at IS NOT NULL THEN s.refreshed_at AT TIME ZONE 'UTC' ELSE NULL END,
      s.updated_at,
      s.created_at
    ) DESC
  LIMIT 50;
END;
$$;

REVOKE ALL ON FUNCTION public.list_my_sessions() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_my_sessions() TO authenticated;

-- 4. Log caller's own security event (and mirror admin MFA changes into private.admin_audit_log)
CREATE OR REPLACE FUNCTION public.log_my_security_event(
  p_event text,
  p_meta  jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_admin boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;

  IF p_event NOT IN ('mfa_enrolled', 'mfa_unenrolled', 'sessions_signed_out_others', 'sessions_signed_out_all') THEN
    RAISE EXCEPTION 'Invalid security event' USING ERRCODE = '22023';
  END IF;

  INSERT INTO private.user_security_events (user_id, event, meta)
  VALUES (v_uid, p_event, COALESCE(p_meta, '{}'::jsonb));

  SELECT EXISTS(SELECT 1 FROM private.admins WHERE user_id = v_uid) INTO v_is_admin;
  IF v_is_admin AND p_event IN ('mfa_enrolled', 'mfa_unenrolled') THEN
    PERFORM private.write_admin_audit(
      p_event,
      'mfa_factor',
      v_uid::text,
      NULL,
      COALESCE(p_meta, '{}'::jsonb),
      v_uid,
      'admin'
    );
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.log_my_security_event(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.log_my_security_event(text, jsonb) TO authenticated;

-- 5. Generate 8 one-time recovery codes (requires verified TOTP factor + AAL2 session)
CREATE OR REPLACE FUNCTION public.generate_mfa_recovery_codes()
RETURNS text[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, auth, extensions, pg_temp
AS $$
DECLARE
  v_uid      uuid := auth.uid();
  v_aal      text := COALESCE(auth.jwt()->>'aal', 'aal1');
  v_has_totp boolean := false;
  v_alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  v_bytes    bytea;
  v_code     text;
  v_norm     text;
  v_codes    text[] := ARRAY[]::text[];
  i          int;
  j          int;
  v_idx      int;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;

  IF v_aal <> 'aal2' THEN
    RAISE EXCEPTION 'Verify with your authenticator app first' USING ERRCODE = '42501';
  END IF;

  SELECT EXISTS(
    SELECT 1 FROM auth.mfa_factors
    WHERE user_id = v_uid AND factor_type = 'totp' AND status = 'verified'
  ) INTO v_has_totp;

  IF NOT v_has_totp THEN
    RAISE EXCEPTION 'Turn on two-factor authentication first' USING ERRCODE = '42501';
  END IF;

  DELETE FROM private.mfa_recovery_codes WHERE user_id = v_uid;

  FOR i IN 1..8 LOOP
    v_bytes := extensions.gen_random_bytes(8);
    v_norm := '';
    FOR j IN 0..7 LOOP
      v_idx := (get_byte(v_bytes, j) % length(v_alphabet)) + 1;
      v_norm := v_norm || substr(v_alphabet, v_idx, 1);
    END LOOP;
    v_code := substr(v_norm, 1, 4) || '-' || substr(v_norm, 5, 4);
    v_codes := array_append(v_codes, v_code);

    INSERT INTO private.mfa_recovery_codes (user_id, code_hash)
    VALUES (
      v_uid,
      encode(extensions.digest(v_uid::text || ':' || v_norm, 'sha256'), 'hex')
    );
  END LOOP;

  INSERT INTO private.user_security_events (user_id, event, meta)
  VALUES (v_uid, 'mfa_recovery_regenerated', jsonb_build_object('count', 8));

  RETURN v_codes;
END;
$$;

REVOKE ALL ON FUNCTION public.generate_mfa_recovery_codes() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.generate_mfa_recovery_codes() TO authenticated;

-- 6. Clear caller's recovery codes (called after unenrolling 2FA)
CREATE OR REPLACE FUNCTION public.clear_mfa_recovery_codes()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, auth, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_has_totp boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;

  SELECT EXISTS(
    SELECT 1 FROM auth.mfa_factors
    WHERE user_id = v_uid AND factor_type = 'totp' AND status = 'verified'
  ) INTO v_has_totp;

  IF v_has_totp THEN
    RAISE EXCEPTION 'Remove two-factor authentication first' USING ERRCODE = '42501';
  END IF;

  DELETE FROM private.mfa_recovery_codes WHERE user_id = v_uid;
END;
$$;

REVOKE ALL ON FUNCTION public.clear_mfa_recovery_codes() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.clear_mfa_recovery_codes() TO authenticated;

-- 7. Fetch caller's recovery code count + recent security events
CREATE OR REPLACE FUNCTION public.mfa_security_status()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rem int := 0;
  v_ev  jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;

  SELECT count(*)::int INTO v_rem
  FROM private.mfa_recovery_codes
  WHERE user_id = v_uid AND used_at IS NULL;

  SELECT COALESCE(jsonb_agg(row_to_json(t)), '[]'::jsonb) INTO v_ev
  FROM (
    SELECT event, created_at
    FROM private.user_security_events
    WHERE user_id = v_uid
      AND event <> 'mfa_recovery_failed'
    ORDER BY created_at DESC
    LIMIT 10
  ) t;

  RETURN jsonb_build_object(
    'recovery_remaining', v_rem,
    'recent_events', v_ev
  );
END;
$$;

REVOKE ALL ON FUNCTION public.mfa_security_status() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mfa_security_status() TO authenticated;

-- 8. Consume a one-time recovery code (service_role only, invoked by kallus-account Edge Function)
CREATE OR REPLACE FUNCTION public.consume_mfa_recovery_code(
  p_user uuid,
  p_code text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions, pg_temp
AS $$
DECLARE
  v_norm   text;
  v_hash   text;
  v_fails  int := 0;
  v_row_id bigint;
  v_is_admin boolean := false;
BEGIN
  IF p_user IS NULL OR p_code IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Enter a recovery code.');
  END IF;

  -- Rate limit: max 5 failed attempts per 15 minutes
  SELECT count(*)::int INTO v_fails
  FROM private.user_security_events
  WHERE user_id = p_user
    AND event = 'mfa_recovery_failed'
    AND created_at > now() - interval '15 minutes';

  IF v_fails >= 5 THEN
    RETURN jsonb_build_object('ok', false, 'rate_limited', true, 'error', 'Too many attempts. Wait 15 minutes and try again.');
  END IF;

  v_norm := upper(regexp_replace(trim(p_code), '[^A-Za-z0-9]', '', 'g'));
  IF length(v_norm) < 6 OR length(v_norm) > 16 THEN
    INSERT INTO private.user_security_events (user_id, event) VALUES (p_user, 'mfa_recovery_failed');
    RETURN jsonb_build_object('ok', false, 'error', 'That recovery code isn''t valid.');
  END IF;

  v_hash := encode(extensions.digest(p_user::text || ':' || v_norm, 'sha256'), 'hex');

  UPDATE private.mfa_recovery_codes
  SET used_at = now()
  WHERE id = (
    SELECT id FROM private.mfa_recovery_codes
    WHERE user_id = p_user AND code_hash = v_hash AND used_at IS NULL
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  RETURNING id INTO v_row_id;

  IF v_row_id IS NULL THEN
    INSERT INTO private.user_security_events (user_id, event) VALUES (p_user, 'mfa_recovery_failed');
    RETURN jsonb_build_object('ok', false, 'error', 'That recovery code isn''t valid or was already used.');
  END IF;

  -- Clear remaining recovery codes because TOTP will be reset
  DELETE FROM private.mfa_recovery_codes WHERE user_id = p_user AND used_at IS NULL;

  INSERT INTO private.user_security_events (user_id, event, meta)
  VALUES (p_user, 'mfa_recovery_used', jsonb_build_object('reset_totp', true));

  SELECT EXISTS(SELECT 1 FROM private.admins WHERE user_id = p_user) INTO v_is_admin;
  IF v_is_admin THEN
    PERFORM private.write_admin_audit(
      'mfa_recovery_used',
      'mfa_factor',
      p_user::text,
      NULL,
      jsonb_build_object('reset_totp', true),
      p_user,
      'admin'
    );
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.consume_mfa_recovery_code(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.consume_mfa_recovery_code(uuid, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_mfa_recovery_code(uuid, text) TO service_role;
