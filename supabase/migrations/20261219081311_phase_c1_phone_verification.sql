-- Phase C1 (C1.1): a phone number proven by a code belongs to one account.
--
-- Backwards compatible: yes. One new function only the server calls and one partial index. No table, column, trigger,
-- policy or row changes. Nothing deployed calls the function.
--
-- claim_verified_phone puts a number somebody just proved (backend/services/accountPhone.js) on their account, and takes
-- it off every other account in the same transaction, proven there or only typed in: "User".phone_number is unique.
-- Nobody signs in with that column, so an account that loses it loses nothing else. Any other write that changes the
-- number drops its proof (trigger user_phone_change_clears_proof, the phase C1 schema migration).
--
-- A number may change hands three times in 30 days. Each proof is a row in "IdentityAuditLog" (action
-- 'account_phone_verified', target_id the number's keyed hash, never the number), and one by somebody other than the
-- last person to prove it is a move. Dropping the number first, or deleting the account, doesn't reset the count.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS idx_identity_audit_account_phone ON public."IdentityAuditLog" (target_id, created_at DESC)
  WHERE action = 'account_phone_verified';

CREATE OR REPLACE FUNCTION public.claim_verified_phone(p_user_id uuid, p_phone text, p_phone_hash text) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' SET lock_timeout TO '5s' AS $function$
DECLARE
  v_at timestamptz;
  v_holder uuid; v_last uuid; v_move boolean; v_moves integer;
BEGIN
  IF p_user_id IS NULL OR p_phone IS NULL OR p_phone !~ '^\+[1-9][0-9]{6,14}$' OR coalesce(p_phone_hash, '') !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'claim_verified_phone: bad arguments' USING ERRCODE = '22023';
  END IF;
  -- One proof of a number at a time.
  PERFORM pg_advisory_xact_lock(hashtextextended('account_phone:' || p_phone_hash, 0));
  v_at := clock_timestamp();

  FOR attempt IN 1..3 LOOP
    BEGIN
      -- Every account this touches, locked in one order, so two people trading numbers can't block each other for good.
      PERFORM 1 FROM public."User"
        WHERE id = p_user_id OR phone_number = p_phone OR (phone_e164_hash = p_phone_hash AND phone_verified_at IS NOT NULL)
        ORDER BY id FOR UPDATE;
      IF NOT EXISTS (SELECT 1 FROM public."User" WHERE id = p_user_id) THEN
        RETURN jsonb_build_object('result', 'no_account');
      END IF;

      SELECT id INTO v_holder FROM public."User"
        WHERE id <> p_user_id AND phone_verified_at IS NOT NULL AND (phone_number = p_phone OR phone_e164_hash = p_phone_hash)
        ORDER BY id LIMIT 1;
      -- Who proved it last (null once that account is deleted, which is still somebody else).
      SELECT l.actor_user_id INTO v_last FROM public."IdentityAuditLog" l
        WHERE l.action = 'account_phone_verified' AND l.target_id = p_phone_hash
        ORDER BY l.created_at DESC LIMIT 1;
      v_move := v_holder IS NOT NULL OR (FOUND AND v_last IS DISTINCT FROM p_user_id);
      IF v_move THEN
        SELECT count(*) INTO v_moves FROM public."IdentityAuditLog" l
          WHERE l.action = 'account_phone_verified' AND l.target_id = p_phone_hash AND l.metadata ->> 'moved' = 'true'
            AND l.created_at > v_at - interval '30 days';
        IF v_moves >= 3 THEN RETURN jsonb_build_object('result', 'phone_in_use'); END IF;
      END IF;

      UPDATE public."User" SET phone_number = CASE WHEN phone_number = p_phone THEN NULL ELSE phone_number END,
          phone_verified_at = NULL, phone_e164_hash = NULL, updated_at = v_at
        WHERE id <> p_user_id AND (phone_number = p_phone OR (phone_e164_hash = p_phone_hash AND phone_verified_at IS NOT NULL));
      UPDATE public."User" SET phone_number = p_phone, phone_verified_at = v_at, phone_e164_hash = p_phone_hash, updated_at = v_at
        WHERE id = p_user_id;
      INSERT INTO public."IdentityAuditLog" (actor_user_id, target_user_id, action, target_type, target_id, metadata, created_at)
        VALUES (p_user_id, v_holder, 'account_phone_verified', 'account_phone', p_phone_hash,
          jsonb_build_object('moved', v_move), v_at);
      RETURN jsonb_build_object('result', 'verified', 'phone_verified_at', v_at, 'moved', v_move);
    EXCEPTION WHEN unique_violation THEN
      -- Somebody typed this number into their profile in the same moment: read again, and it comes off them too.
      NULL;
    END;
  END LOOP;
  RAISE EXCEPTION 'claim_verified_phone: the number kept changing hands' USING ERRCODE = 'PT409';
END $function$;

REVOKE ALL ON FUNCTION public.claim_verified_phone(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_verified_phone(uuid, text, text) TO service_role;

COMMIT;
