-- Whoever picked a helper and left the payment page could never call the task off or close it afterwards: the canceled
-- payment of that pick counted as one to look at. Now it doesn't, also for tasks that were left before this step. A checkout
-- that is still open is let go by the server first (services/gigStopService.js); while the bank decides about it, it counts
-- as before.
-- And whoever manages a business's tasks can add photos to one: only the business's own account could, and nobody signs in
-- with that.
-- Backwards compatible: yes. Two functions are replaced in place, with the same arguments, answers and grants. No table, no
-- column.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.read_gig_stop_preview(p_gig_id uuid, p_actor_id uuid, p_action text, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE g public."Gig"; p public."Payment"; t jsonb; reason text; financial text:='none'; active uuid; waived text; late jsonb;
BEGIN
 SELECT * INTO g FROM public."Gig" WHERE id=p_gig_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF NOT public.gig_stop_actor_allowed(g,p_actor_id,p_action) THEN RETURN jsonb_build_object('error','FORBIDDEN'); END IF;
 SELECT * INTO p FROM public."Payment" WHERE id=g.payment_id FOR UPDATE;
 PERFORM 1 FROM public."GigBid" WHERE gig_id=g.id AND status='accepted' ORDER BY id FOR UPDATE;
 t:=public.gig_stop_terms(g,p_action);
 -- Only a fee that would really be charged: the poster's, and not one that is too small for the bank. A helper who leaves has none (worker_release).
 late:=CASE WHEN p_action='cancel' AND (t->>'policyFeeCents')::integer>=50 AND coalesce(public.gig_stop_owner_allowed(g.user_id,p_actor_id),false) THEN public.gig_late_fee(p,p_actor_id,(t->>'policyFeeCents')::integer) END;
 -- A private reason that costs nothing. Only asked about where the server says so, behind its switch.
 IF p_reason IS NOT NULL AND late IS NOT NULL AND (p_reason='safety_concern' OR (p_reason='emergency' AND late->>'emergencyWaivedAt' IS NULL)) THEN
  t:=jsonb_set(t,'{policyFeeCents}','0'::jsonb); waived:='WAIVED';
 END IF;
 IF p_action='cancel' AND (t->>'policyFeeCents')::integer BETWEEN 1 AND 49
  AND coalesce(public.gig_stop_owner_allowed(g.user_id,p_actor_id),false) THEN
  t:=jsonb_set(t,'{policyFeeCents}','0'::jsonb); waived:='FEE_BELOW_MINIMUM';
 END IF;
 SELECT id INTO active FROM public."GigStopRequest" WHERE gig_id=g.id AND state<>'completed';
 IF active IS NOT NULL THEN reason:='STOP_ACTIVE';
 ELSIF p_action='agreed_end' AND (g.status NOT IN ('in_progress','completed') OR g.accepted_by IS NULL OR g.owner_confirmed_at IS NOT NULL
  OR coalesce(p.gig_completion_original->>'state','')='pending') THEN reason:='CONFIRMED';
 ELSIF p_action<>'agreed_end' AND (g.started_at IS NOT NULL OR g.status NOT IN ('open','assigned') OR g.worker_completed_at IS NOT NULL OR g.owner_confirmed_at IS NOT NULL) THEN reason:='STARTED_POLICY_REVIEW';
 ELSIF g.status='open' AND (p_action NOT IN ('cancel','close') OR g.accepted_by IS NOT NULL OR g.payment_id IS NOT NULL
  -- A payment page that was left counts for nothing: its checkout is canceled, and Stripe has said that nothing is held or was charged (cancel_paid_gig_acceptance).
  OR EXISTS(SELECT FROM public."Payment" x WHERE x.gig_id=g.id AND NOT EXISTS(SELECT FROM public."GigStopRequest" s WHERE s.payment_id=x.id AND s.state='completed')
   AND NOT (x.payment_status='canceled' AND x.captured_at IS NULL AND x.dispute_id IS NULL AND coalesce(x.refunded_amount,0)=0
    AND EXISTS(SELECT FROM public."GigPaymentAcceptance" a WHERE a.payment_id=x.id AND a.state='canceled')))
  OR EXISTS(SELECT FROM public."GigPaymentAcceptance" WHERE gig_id=g.id AND state IN ('initializing','pending','canceling'))
  OR EXISTS(SELECT FROM public."GigBid" WHERE gig_id=g.id AND status IN ('accepted','pending_payment'))) THEN reason:='PAYMENT_REVIEW';
 ELSIF g.status='assigned' AND (p_action='close' OR g.accepted_by IS NULL
  OR (SELECT count(*) FROM public."GigBid" WHERE gig_id=g.id AND status='accepted')>1
  OR EXISTS(SELECT FROM public."GigBid" WHERE gig_id=g.id AND status='accepted' AND user_id IS DISTINCT FROM g.accepted_by)) THEN reason:='ASSIGNMENT_CHANGED';
 ELSIF (t->>'policyFeeCents')::integer<>0 AND (p_action IS DISTINCT FROM 'cancel' OR g.status IS DISTINCT FROM 'assigned'
  OR NOT coalesce(public.gig_stop_owner_allowed(g.user_id,p_actor_id),false) OR p.id IS NULL
  OR p.payment_status IS DISTINCT FROM 'authorized' OR p.stripe_payment_intent_id IS NULL) THEN reason:='FEE_POLICY_REVIEW';
 ELSIF g.payment_id IS NULL AND (g.status IN ('assigned','in_progress','completed') AND g.price<>0) THEN reason:='PAYMENT_REVIEW';
 ELSIF g.payment_id IS NOT NULL THEN
  IF p.id IS NULL OR p.gig_id IS DISTINCT FROM g.id OR p.payer_id IS DISTINCT FROM g.user_id OR p.payee_id IS DISTINCT FROM g.accepted_by
   OR p.payment_type IS DISTINCT FROM 'gig_payment' OR lower(p.currency) IS DISTINCT FROM 'usd' OR p.amount_total IS DISTINCT FROM round(g.price*100)::bigint
   OR p.amount_total<50 OR p.dispute_id IS NOT NULL OR p.payment_status='disputed'
   OR p.stripe_transfer_id IS NOT NULL OR (p.transfer_status IS NOT NULL AND p.transfer_status<>'pending')
   OR p.escrow_released_at IS NOT NULL OR p.escrow_released_by IS NOT NULL OR p.transfer_completed_at IS NOT NULL
   OR p.stripe_transfer_reversal_id IS NOT NULL OR EXISTS(SELECT FROM public."WalletTransaction" WHERE payment_id=p.id AND type IN ('gig_income','tip_income'))
   OR EXISTS(SELECT FROM public."PaymentRefundRequest" WHERE payment_id=p.id AND status IN ('pending','requires_action'))
   OR EXISTS(SELECT FROM public."PaymentRefundReceipt" WHERE payment_id=p.id AND status IN ('pending','requires_action'))
   OR EXISTS(SELECT FROM public."GigAuthorizationExpiry" WHERE payment_id=p.id AND kind='cancel' AND state='pending')
   OR EXISTS(SELECT FROM public."GigLegacyAuthorization" WHERE payment_id=p.id AND NOT superseded AND (lease_until>clock_timestamp() OR cancel_requested)) THEN reason:='PAYMENT_REVIEW';
  ELSIF p.payment_status IN ('captured_hold','transfer_scheduled','refunded_partial') THEN
   IF p_action<>'cancel' OR p.captured_at IS NULL OR p.stripe_charge_id IS NULL THEN reason:='CAPTURED_POLICY_REVIEW'; ELSE financial:='refund'; END IF;
  ELSIF p.captured_at IS NOT NULL OR coalesce(p.capture_attempts,0)<>0 OR coalesce(p.refunded_amount,0)<>0
    OR p.payment_status NOT IN ('none','setup_pending','ready_to_authorize','authorize_pending','authorization_failed','authorized','canceled') THEN reason:='PAYMENT_REVIEW';
  ELSIF p.stripe_payment_intent_id IS NOT NULL THEN
   financial:=CASE WHEN (t->>'policyFeeCents')::integer>0 THEN 'fee' ELSE 'release' END;
  ELSIF p.payment_status IS DISTINCT FROM 'ready_to_authorize' OR p.payment_attempted_at IS NOT NULL
   OR EXISTS(SELECT FROM public."GigLegacyAuthorization" WHERE payment_id=p.id AND (requested_at IS NOT NULL OR intent_id IS NOT NULL))
   THEN reason:='PROVIDER_OUTCOME_UNKNOWN';
  END IF;
 END IF;
 RETURN jsonb_build_object('gig',to_jsonb(g),'payment',CASE WHEN p.id IS NULL THEN NULL ELSE to_jsonb(p) END,
 'terms',t,'eligible',reason IS NULL,'unavailableReason',reason,'financialAction',financial,'activeRequestId',active)
  ||CASE WHEN waived IS NULL OR reason IS NOT NULL THEN '{}'::jsonb ELSE jsonb_build_object('feeStatus','not_charged','feeReason',waived) END
  ||CASE WHEN late IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('lateFee',late) END;
END $function$;

REVOKE ALL ON FUNCTION public.read_gig_stop_preview(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_gig_stop_preview(uuid,uuid,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.attach_gig_media(p_gig_id uuid,p_actor_id uuid,p_media jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE g public."Gig"; m public."GigMedia"; item jsonb; files jsonb:='[]'; used integer; position integer;
BEGIN
 SELECT * INTO g FROM public."Gig" WHERE id=p_gig_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 -- For a business's task, whoever manages or posts its tasks, as in every other step of a task.
 IF NOT coalesce(public.paid_gig_actor_allowed(g.user_id,p_actor_id),false) THEN RETURN jsonb_build_object('error','FORBIDDEN'); END IF;
 IF jsonb_typeof(p_media) IS DISTINCT FROM 'array' OR jsonb_array_length(p_media) NOT BETWEEN 1 AND 10 THEN
  RETURN jsonb_build_object('error','GIG_MEDIA_LIMIT'); END IF;
 SELECT count(*) INTO used FROM (SELECT unnest(coalesce(g.attachments,'{}')) AS url
  UNION SELECT file_url FROM public."GigMedia" WHERE gig_id=g.id) urls WHERE url IS NOT NULL;
 IF used+jsonb_array_length(p_media)>10 THEN RETURN jsonb_build_object('error','GIG_MEDIA_LIMIT'); END IF;
 SELECT coalesce(max(display_order)+1,0) INTO position FROM public."GigMedia" WHERE gig_id=g.id;
 FOR item IN SELECT value FROM jsonb_array_elements(p_media) LOOP
  INSERT INTO public."GigMedia"(gig_id,uploaded_by,file_url,file_key,file_name,file_type,mime_type,file_size,thumbnail_url,display_order)
  VALUES(g.id,p_actor_id,item->>'file_url',item->>'file_key',item->>'file_name',item->>'file_type',item->>'mime_type',
   (item->>'file_size')::bigint,item->>'thumbnail_url',position) RETURNING * INTO m;
  files:=files||jsonb_build_array(to_jsonb(m)); position:=position+1;
 END LOOP;
 UPDATE public."Gig" SET attachments=coalesce(attachments,'{}')||ARRAY(SELECT value->>'file_url' FROM jsonb_array_elements(files)),
  updated_at=clock_timestamp() WHERE id=g.id;
 RETURN jsonb_build_object('media',files);
END $$;

REVOKE ALL ON FUNCTION public.attach_gig_media(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.attach_gig_media(uuid,uuid,jsonb) TO service_role;

COMMIT;
