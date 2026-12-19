-- Backwards compatible: yes. Sixteen existing server-only functions, same names, arguments, answers, messages and
-- privileges. No table, column, index, policy or data changes. Only the error code of their mismatch errors changes, and no
-- server code reads that code: each caller turns any error from them into its own message.
--
-- Why: SQLSTATE 40001 (serialization_failure) tells PostgREST that running the same transaction again can succeed, and
-- PostgREST 14 does so at once and without end, even after the caller has given up (PostgREST #3673, fixed in 16). These
-- errors mean the opposite: what was sent does not match what is stored, so every run fails the same way. One refund with
-- mismatched evidence kept a database connection looping until it was ended by hand, and ten of them left no connection
-- for anything else (2026-12-18).
--
-- PT409 is answered once, as HTTP 409. Use it (or another PTxxx code) for a mismatch; never raise 40001 by hand.
-- delete_home_authorized still catches a real 40001 from Postgres and answers HOME_DELETE_RETRY, so it is not changed.
--
-- Each body below is the newest one, with '40001' replaced by 'PT409' and nothing else. A seventeenth,
-- business_payment_release_after_partial_refund, already has PT409 from 20261219031348.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.collect_wallet_refund_debts(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r record; w public."Wallet"; take bigint; collected bigint:=0; remaining bigint:=0; cleared integer:=0;
 tx public."WalletTransaction";
BEGIN
 IF p_user_id IS NULL THEN RETURN jsonb_build_object('error','USER_REQUIRED'); END IF;
 -- settle_payment_refund_wallet's lock order: the payments, their recovery rows, then the wallet.
 PERFORM 1 FROM public."Payment" p
  WHERE p.payee_id=p_user_id AND EXISTS(SELECT FROM public."PaymentRefundRecovery" rr
   WHERE rr.payment_id=p.id AND rr.kind='wallet' AND rr.debt_amount>0)
  ORDER BY p.id FOR UPDATE;
 PERFORM 1 FROM public."PaymentRefundRecovery" rr
  WHERE rr.kind='wallet' AND rr.debt_amount>0
   AND rr.payment_id IN (SELECT id FROM public."Payment" WHERE payee_id=p_user_id)
  ORDER BY rr.payment_id FOR UPDATE;
 SELECT * INTO w FROM public."Wallet" WHERE user_id=p_user_id AND lower(currency)='usd' FOR UPDATE;
 FOR r IN SELECT rr.payment_id, rr.recovered_amount, rr.debt_amount, p.gig_id, p.payer_id
   FROM public."PaymentRefundRecovery" rr JOIN public."Payment" p ON p.id=rr.payment_id
   WHERE p.payee_id=p_user_id AND rr.kind='wallet' AND rr.debt_amount>0
   ORDER BY p.created_at, rr.payment_id LOOP
  take:=CASE WHEN w.id IS NULL OR w.frozen THEN 0 ELSE least(r.debt_amount::bigint, greatest(w.balance, 0)) END;
  IF take>0 THEN
   -- The key names the amount recovered after this debit, so each collection is its own ledger row.
   tx:=public.wallet_debit(p_user_id,take,'adjustment','Paid toward a refunded or disputed payment',
    r.payment_id,r.gig_id,r.payer_id,NULL,
    ('refund-debt:'||r.payment_id||':'||(r.recovered_amount+take))::varchar,
    jsonb_build_object('verified_refund_recovery',true,'refund_debt_collection',true,'debt_before_cents',r.debt_amount));
   IF tx.direction<>'debit' OR tx.amount<>take OR tx.payment_id IS DISTINCT FROM r.payment_id OR tx.user_id<>p_user_id THEN
    RAISE EXCEPTION 'Debt collection receipt mismatch' USING ERRCODE='PT409'; END IF;
   UPDATE public."PaymentRefundRecovery" SET recovered_amount=recovered_amount+take::integer,
    debt_amount=debt_amount-take::integer, updated_at=clock_timestamp()
   WHERE payment_id=r.payment_id;
   w.balance:=w.balance-take;
   collected:=collected+take;
   IF take=r.debt_amount THEN
    cleared:=cleared+1;
    UPDATE public."PaymentRefundRequest" SET reversal_status='succeeded',updated_at=clock_timestamp()
    WHERE payment_id=r.payment_id AND operation='refund' AND status='succeeded' AND reversal_status='debt';
   END IF;
  END IF;
  remaining:=remaining+(r.debt_amount-take);
 END LOOP;
 RETURN jsonb_build_object('collected',collected,'remaining',remaining,'cleared',cleared);
END $function$;
REVOKE ALL ON FUNCTION public.collect_wallet_refund_debts(p_user_id uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.freeze_active_bid_checkout()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
 IF EXISTS(SELECT FROM public."GigPaymentAcceptance" WHERE bid_id=OLD.id AND state IN ('initializing','pending','canceling'))
  AND OLD.status='pending_payment'
  AND (TG_OP='DELETE' OR ROW(NEW.gig_id,NEW.user_id,NEW.bid_amount,NEW.status)
     IS DISTINCT FROM ROW(OLD.gig_id,OLD.user_id,OLD.bid_amount,OLD.status)) THEN
  RAISE EXCEPTION 'Abort the active payment checkout before changing this bid' USING ERRCODE='PT409'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.freeze_active_bid_checkout() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.freeze_active_gig_checkout()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
 IF EXISTS(SELECT FROM public."GigPaymentAcceptance" WHERE gig_id=OLD.id AND state IN ('initializing','pending','canceling'))
  AND (TG_OP='DELETE' OR ROW(NEW.user_id,NEW.price,NEW.status,NEW.accepted_by,NEW.payment_id)
     IS DISTINCT FROM ROW(OLD.user_id,OLD.price,OLD.status,OLD.accepted_by,OLD.payment_id)) THEN
  RAISE EXCEPTION 'Abort the active payment checkout before changing this gig' USING ERRCODE='PT409'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.freeze_active_gig_checkout() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.freeze_pending_refund_payment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
 IF (public.refund_payment_snapshot(NEW) IS DISTINCT FROM public.refund_payment_snapshot(OLD)
   OR (OLD.payment_status='refund_pending' AND NEW.payment_status IS DISTINCT FROM OLD.payment_status
    AND NEW.payment_status IS DISTINCT FROM 'disputed'))
  AND EXISTS(SELECT FROM public."PaymentRefundRequest" WHERE payment_id=OLD.id AND status IN ('pending','requires_action')) THEN
  RAISE EXCEPTION 'Refund payment terms are frozen' USING ERRCODE='PT409'; END IF;
 RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.freeze_pending_refund_payment() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.freeze_wallet_settlement_terms()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
 IF public.refund_payment_snapshot(NEW) IS DISTINCT FROM public.refund_payment_snapshot(OLD)
  AND EXISTS(SELECT FROM public."PaymentWalletSettlement" WHERE payment_id=OLD.id) THEN
  RAISE EXCEPTION 'Settled payment terms are frozen' USING ERRCODE='PT409'; END IF;
 RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.freeze_wallet_settlement_terms() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.generate_home_task_recurrence(p_id uuid, p_revision bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE s public."HomeTaskRecurrence"; t public."HomeTask"; r jsonb; c jsonb; v_reason text;
  due_at timestamptz; next_at timestamptz; request_id uuid; payload jsonb; v_now timestamptz;
BEGIN
  -- Unlocked routing read, then the same global lock order as task mutations.
  IF p_revision IS NULL OR p_revision<1 THEN RETURN '{"outcome":"unchanged"}'::jsonb; END IF;
  SELECT * INTO s FROM public."HomeTaskRecurrence" WHERE id=p_id;
  IF NOT FOUND THEN RETURN '{"outcome":"unchanged"}'::jsonb; END IF;
  IF NOT public.lock_home_record_scope(s.home_id) THEN RETURN '{"outcome":"unchanged"}'::jsonb; END IF;
  SELECT * INTO t FROM public."HomeTask" WHERE id=s.source_task_id AND home_id=s.home_id;
  PERFORM id FROM public."Mail" WHERE id=t.source_mail_id FOR SHARE;
  SELECT * INTO t FROM public."HomeTask" WHERE id=s.source_task_id AND home_id=s.home_id FOR UPDATE;
  SELECT * INTO s FROM public."HomeTaskRecurrence" WHERE id=p_id FOR UPDATE;
  v_now:=clock_timestamp();
  IF NOT FOUND OR s.state<>'active' OR s.revision<>p_revision OR s.next_due_at>v_now THEN
    RETURN '{"outcome":"unchanged"}'::jsonb; END IF;
  c:=public.home_record_context(s.home_id,s.actor_user_id);
  IF t.id IS NULL OR t.status='canceled' OR public.home_task_recurrence_source_hash(t)<>s.source_hash THEN v_reason:='source_changed';
  ELSIF NOT EXISTS(SELECT FROM auth.users WHERE id=s.actor_user_id AND deleted_at IS NULL
      AND (banned_until IS NULL OR banned_until<=clock_timestamp()))
    OR NOT coalesce(public.home_task_readable(t,s.actor_user_id),false)
    OR NOT coalesce(c->'permissions' ? 'tasks.manage' OR (c->'permissions' ? 'tasks.edit' AND t.created_by=s.actor_user_id),false)
    THEN v_reason:='access_changed'; END IF;
  IF v_reason IS NOT NULL THEN
    UPDATE public."HomeTaskRecurrence" SET state='needs_review',reason=v_reason,next_due_at=NULL,
      revision=revision+1,updated_at=v_now WHERE id=p_id;
    RETURN jsonb_build_object('outcome','paused','reason',v_reason);
  END IF;
  SELECT w.previous_due,w.next_due INTO due_at,next_at FROM public.home_task_recurrence_window(
    s.anchor_at,s.timezone,s.frequency,s.step,v_now) w;
  IF due_at IS NULL OR due_at<s.next_due_at THEN RAISE EXCEPTION 'Home recurrence date mismatch'; END IF;
  -- Coalesce missed dates into the latest due occurrence; advance directly to
  -- the future. The original creation receipt protects its UUID after deletion.
  request_id:=md5(s.id::text||':'||s.revision::text||':'||extract(epoch FROM due_at)::text)::uuid;
  payload:=jsonb_build_object('title',t.title,'description',t.description,'task_type',t.task_type,
    'assigned_to',t.assigned_to,'priority',t.priority,'budget',t.budget,'visibility',t.visibility,
    'viewer_user_ids',t.viewer_user_ids,'due_at',due_at,'status','open','recurrence_rule',NULL,'is_recurring',false);
  r:=public.create_home_task_with_receipt(s.home_id,s.actor_user_id,request_id,payload);
  IF r->>'ok' IS DISTINCT FROM 'true' THEN
    IF r->>'code' IN ('HOME_RECORD_DENIED','HOME_RECORD_WRITE_DENIED','HOME_RECORD_RECIPIENT_DENIED','HOME_TASK_SOURCE_DENIED') THEN
      UPDATE public."HomeTaskRecurrence" SET state='needs_review',reason='access_changed',next_due_at=NULL,
        revision=revision+1,updated_at=clock_timestamp() WHERE id=p_id;
      RETURN '{"outcome":"paused","reason":"access_changed"}'::jsonb;
    END IF;
    RAISE EXCEPTION 'Home recurrence creation unresolved' USING ERRCODE='PT409';
  END IF;
  UPDATE public."HomeTaskRecurrence" SET next_due_at=next_at,last_due_at=due_at,last_task_id=(r->'record'->>'id')::uuid,
    generated_count=generated_count+1,updated_at=clock_timestamp() WHERE id=p_id;
  RETURN jsonb_build_object('outcome','generated','task_id',r->'record'->>'id','due_at',due_at,'next_due_at',next_at);
END $function$;
REVOKE ALL ON FUNCTION public.generate_home_task_recurrence(p_id uuid, p_revision bigint) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.materialize_paid_gig_acceptance(p_attempt_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE a public."GigPaymentAcceptance"%ROWTYPE; g public."Gig"%ROWTYPE;
 room uuid; recipient record; event_id uuid; note_id uuid; note_title text; note_body text; note_icon text; note_link text;
BEGIN
 SELECT * INTO a FROM public."GigPaymentAcceptance" WHERE id=p_attempt_id;
 SELECT * INTO g FROM public."Gig" WHERE id=a.gig_id FOR UPDATE;
 SELECT * INTO a FROM public."GigPaymentAcceptance" WHERE id=p_attempt_id FOR UPDATE;
 IF a.state IS DISTINCT FROM 'accepted' OR g.payment_id IS DISTINCT FROM a.payment_id
 OR g.accepted_by IS DISTINCT FROM a.payee_id OR g.user_id IS DISTINCT FROM a.payer_id THEN
 RAISE EXCEPTION 'Acceptance effects do not match the assignment' USING ERRCODE='PT409'; END IF;
 IF a.room_id IS NOT NULL THEN RETURN a.room_id; END IF;
 SELECT id INTO room FROM public."ChatRoom" WHERE gig_id=g.id AND type='gig' ORDER BY created_at,id LIMIT 1;
 IF room IS NULL THEN
  INSERT INTO public."ChatRoom"(type,gig_id,name) VALUES('gig',g.id,left('Gig: '||g.title,255)) RETURNING id INTO room;
 END IF;
 INSERT INTO public."ChatParticipant"(room_id,user_id,role,is_active) VALUES
 (room,a.payer_id,'owner',true),(room,a.payee_id,'member',true)
 ON CONFLICT(room_id,user_id) DO UPDATE SET is_active=true,left_at=NULL;
 IF NOT EXISTS(SELECT FROM public."ChatMessage" WHERE room_id=room AND metadata->>'acceptance_attempt_id'=a.id::text) THEN
  INSERT INTO public."ChatMessage"(room_id,user_id,type,message,metadata)
  VALUES(room,a.payer_id,'gig_offer','Offer accepted for "'||g.title||'" • Budget: $'||(a.amount/100.0)::numeric(12,2)||' • Open gig: /gigs/'||g.id,
   jsonb_build_object('gigId',g.id,'gig_id',g.id,'title',g.title,'category',g.category,'status','assigned',
    'price',a.amount/100.0,'auto_generated',true,'acceptance_attempt_id',a.id));
 END IF;
 UPDATE public."GigPaymentAcceptance" SET room_id=room WHERE id=a.id;
 IF a.effects_preexisting THEN RETURN room; END IF;
 FOR recipient IN
  SELECT a.payee_id AS user_id,'bid_accepted'::text AS kind
  UNION SELECT b.user_id,'bid_on_standby' FROM public."GigBid" b
   WHERE b.gig_id=g.id AND b.status IN ('pending','countered') AND b.user_id<>a.payee_id
  UNION SELECT a.payee_id,'payout_onboarding_nudge' WHERE NOT EXISTS
   (SELECT FROM public."StripeAccount" WHERE user_id=a.payee_id AND stripe_account_id IS NOT NULL)
 LOOP
  event_id:=NULL;
  INSERT INTO public."GigAcceptanceDelivery"(acceptance_id,user_id,kind)
   VALUES(a.id,recipient.user_id,recipient.kind) ON CONFLICT DO NOTHING RETURNING id INTO event_id;
  IF event_id IS NULL THEN CONTINUE; END IF;
  note_link:='/gigs/'||g.id;
  IF recipient.kind='bid_accepted' THEN
   note_title:='Your bid was accepted!'; note_body:='Your bid on "'||g.title||'" was accepted. Open the gig to see the details.'; note_icon:='🎉';
  ELSIF recipient.kind='bid_on_standby' THEN
   note_title:='Another bid was selected first for "'||g.title||'"';
   note_body:='Your bid is still active. You may still be selected if the assignment changes, or you can withdraw your bid.'; note_icon:='⏳';
  ELSE
   note_title:='Set up your payout account'; note_body:='Set up your payout account to withdraw your earnings from paid gigs.';
   note_icon:='💳'; note_link:='/app/settings/payments';
  END IF;
  INSERT INTO public."Notification"(user_id,type,title,body,icon,link,metadata,idempotency_key)
   VALUES(recipient.user_id,recipient.kind,note_title,note_body,note_icon,note_link,
    jsonb_build_object('gig_id',g.id,'acceptance_attempt_id',a.id,'address_unlocked',recipient.kind='bid_accepted'),
    'gig-acceptance:'||event_id) RETURNING id INTO note_id;
  UPDATE public."GigAcceptanceDelivery" SET notification_id=note_id WHERE id=event_id;
 END LOOP;
 RETURN room;
END $function$;
REVOKE ALL ON FUNCTION public.materialize_paid_gig_acceptance(p_attempt_id uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.mutate_home_record_before_default_visibility(p_home_id uuid, p_actor_id uuid, p_kind text, p_action text, p_record_id uuid DEFAULT NULL::uuid, p_payload jsonb DEFAULT '{}'::jsonb, p_source_mail_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE r jsonb; before_assignee uuid; t public."HomeTask"; n public."Notification";
  push_allowed boolean; event_id uuid;
BEGIN
  IF p_kind='task' AND p_action IN ('create','update') THEN
    IF NOT public.lock_home_record_scope(p_home_id) THEN
      RETURN '{"ok":false,"code":"HOME_NOT_FOUND","status":404}'::jsonb; END IF;
    -- Home lock serializes all supported task writers. The preserved mutator
    -- then obtains source-Mail and task locks in their original order.
    SELECT assigned_to INTO before_assignee FROM public."HomeTask"
      WHERE home_id=p_home_id AND id=p_record_id;
  END IF;
  r:=public.mutate_home_record_before_assignment_delivery(p_home_id,p_actor_id,p_kind,p_action,p_record_id,p_payload,p_source_mail_id);
  IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'replayed'='true' OR p_kind<>'task'
    OR p_action NOT IN ('create','update') THEN RETURN r; END IF;
  SELECT * INTO t FROM public."HomeTask" WHERE home_id=p_home_id AND id=(r->'record'->>'id')::uuid;
  IF t.id IS NULL OR t.assigned_to IS NULL OR t.assigned_to=p_actor_id
    OR t.status NOT IN ('open','in_progress')
    OR (p_action='update' AND t.assigned_to IS NOT DISTINCT FROM before_assignee) THEN RETURN r; END IF;
  -- Current recipient access and assignment have already been locked/validated
  -- by the original mutator. A private first-use Home permits only self assignment.
  IF NOT public.home_task_readable(t,t.assigned_to) THEN
    RAISE EXCEPTION 'Task notification recipient changed' USING ERRCODE='PT409'; END IF;
  SELECT coalesce((SELECT push_notifications FROM public."MailPreferences" WHERE user_id=t.assigned_to),true)
    AND coalesce((SELECT home_reminders_enabled FROM public."UserNotificationPreferences" WHERE user_id=t.assigned_to),true)
    INTO push_allowed;
  event_id:=gen_random_uuid();
  -- Notification text deliberately contains no task title, Home address, mail
  -- content or actor name. Only the authorized task read exposes private details.
  INSERT INTO public."Notification"(user_id,type,title,body,icon,link,metadata,context,context_type)
    VALUES(t.assigned_to,'task_assigned','A Home task was assigned to you',
      'Open Pantopus to view the current task details.','📋',
      '/app/homes/'||p_home_id||'/dashboard?tab=tasks',
      jsonb_build_object('home_id',p_home_id,'task_id',t.id,'assignment_event_id',event_id),
      'personal','personal') RETURNING * INTO n;
  INSERT INTO public."HomeTaskAssignmentDelivery"(id,home_id,task_id,actor_id,user_id,notification_id,
    notification_snapshot,push_allowed_at_assignment)
    VALUES(event_id,p_home_id,t.id,p_actor_id,t.assigned_to,n.id,public.home_task_assignment_note_snapshot(n),push_allowed);
  RETURN r;
END $function$;
REVOKE ALL ON FUNCTION public.mutate_home_record_before_default_visibility(p_home_id uuid, p_actor_id uuid, p_kind text, p_action text, p_record_id uuid, p_payload jsonb, p_source_mail_id uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.plan_payment_release_after_partial_refund(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE p public."Payment"; tx public."WalletTransaction";
BEGIN
 SELECT * INTO p FROM public."Payment" WHERE id=p_payment_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF p.payment_type IS DISTINCT FROM 'plan_payment' OR p.sold_type IS NULL OR p.sold_type NOT IN ('plan_spot','plan_bill') THEN
  RETURN jsonb_build_object('error','NOT_PLAN_PAYMENT'); END IF;
 -- Already paid out by this function: the same answer again.
 IF p.payment_status='transferred' AND p.transfer_status='wallet_credited' THEN
  SELECT * INTO tx FROM public."WalletTransaction" WHERE idempotency_key='gig_income:'||p.id;
  IF FOUND THEN RETURN jsonb_build_object('payment',to_jsonb(p),'transaction',to_jsonb(tx),'changed',false); END IF;
 END IF;
 IF p.payment_status IS DISTINCT FROM 'refunded_partial' THEN RETURN jsonb_build_object('error','NOT_REFUNDED_IN_PART'); END IF;
 IF coalesce(p.refunded_amount,0)<=0 OR p.refunded_amount>=p.amount_total THEN RETURN jsonb_build_object('error','NOT_REFUNDED_IN_PART'); END IF;
 IF p.transfer_completed_at IS NOT NULL OR p.stripe_transfer_id IS NOT NULL THEN RETURN jsonb_build_object('error','ALREADY_TRANSFERRED'); END IF;
 IF p.dispute_id IS NOT NULL AND p.dispute_status IS DISTINCT FROM 'won' THEN RETURN jsonb_build_object('error','DISPUTED'); END IF;
 IF EXISTS(SELECT FROM public."PaymentRefundRequest" WHERE payment_id=p.id AND status IN ('pending','requires_action'))
  OR EXISTS(SELECT FROM public."PaymentRefundReceipt" WHERE payment_id=p.id AND status IN ('pending','requires_action')) THEN
  RETURN jsonb_build_object('error','REFUND_IN_PROGRESS'); END IF;
 IF p.payout_after IS NULL OR p.payout_after>clock_timestamp() THEN RETURN jsonb_build_object('error','NOT_DUE'); END IF;
 IF (p.metadata->>'repriced_refunded_amount') IS DISTINCT FROM p.refunded_amount::text THEN
  RETURN jsonb_build_object('error','NOT_REPRICED'); END IF;
 IF p.amount_to_payee IS NULL OR p.amount_to_payee<=0 OR p.amount_to_payee>p.amount_total-p.refunded_amount THEN
  RETURN jsonb_build_object('error','BAD_AMOUNT'); END IF;
 tx:=public.wallet_credit_before_refund_fence(p.payee_id,p.amount_to_payee::bigint,'gig_income',
  CASE WHEN p.sold_type='plan_bill' THEN 'Plan bill paid' ELSE 'Plan spot paid' END,
  p.id,p.gig_id,p.payer_id,p.stripe_payment_intent_id,'gig_income:'||p.id,
  jsonb_build_object('refunded_cents',p.refunded_amount,'sold_type',p.sold_type));
 IF tx.payment_id IS DISTINCT FROM p.id OR tx.amount IS DISTINCT FROM p.amount_to_payee::bigint OR tx.user_id IS DISTINCT FROM p.payee_id THEN
  RAISE EXCEPTION 'Wallet income receipt does not match' USING ERRCODE='PT409'; END IF;
 UPDATE public."Payment" SET payment_status='transferred',transfer_status='wallet_credited',
  transfer_completed_at=coalesce(transfer_completed_at,clock_timestamp()),updated_at=clock_timestamp()
  WHERE id=p.id RETURNING * INTO p;
 RETURN jsonb_build_object('payment',to_jsonb(p),'transaction',to_jsonb(tx),'changed',true);
END $function$;
REVOKE ALL ON FUNCTION public.plan_payment_release_after_partial_refund(p_payment_id uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.record_paid_gig_capture(p_payment_id uuid, p_intent_id text, p_charge_id text, p_amount integer, p_customer_id text, p_currency text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE p public."Payment"%ROWTYPE; g public."Gig"%ROWTYPE; original jsonb; confirmation jsonb; observed_home_id uuid; reused boolean;
BEGIN
 SELECT * INTO p FROM public."Payment" WHERE id=p_payment_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 SELECT origin_home_id INTO observed_home_id FROM public."Gig" WHERE id=p.gig_id;
 IF observed_home_id IS NOT NULL THEN PERFORM public.lock_home_record_scope(observed_home_id); END IF;
 SELECT * INTO g FROM public."Gig" WHERE id=p.gig_id FOR UPDATE;
 SELECT * INTO p FROM public."Payment" WHERE id=p_payment_id FOR UPDATE;
 IF g.origin_home_id IS DISTINCT FROM observed_home_id OR g.id IS NULL OR g.payment_id IS DISTINCT FROM p.id OR g.user_id IS DISTINCT FROM p.payer_id OR g.accepted_by IS DISTINCT FROM p.payee_id
  OR round(g.price*100)::integer IS DISTINCT FROM p.amount_total OR p.payment_type IS DISTINCT FROM 'gig_payment' OR g.status IS DISTINCT FROM 'completed'
  OR g.worker_completed_at IS NULL OR coalesce(p.refunded_amount,0)<>0 OR p.dispute_id IS NOT NULL
  OR p_intent_id IS NULL OR p_customer_id IS NULL OR p_currency IS DISTINCT FROM 'usd'
  OR p.stripe_payment_intent_id IS DISTINCT FROM p_intent_id OR p.stripe_customer_id IS DISTINCT FROM p_customer_id
  OR p.amount_total IS DISTINCT FROM p_amount OR lower(p.currency) IS DISTINCT FROM p_currency
  OR p_charge_id IS NULL OR p_charge_id !~ '^ch_[A-Za-z0-9]+$'
  OR p.payment_status IS NULL OR p.payment_status NOT IN ('authorized','capture_pending','captured_hold') THEN RETURN jsonb_build_object('error','TERMS_CHANGED'); END IF;
 original:=p.gig_completion_original;
 IF g.owner_confirmed_at IS NULL AND (original IS NULL OR original->>'state'<>'pending'
  OR original->>'snapshot' IS DISTINCT FROM public.gig_completion_snapshot_hash(to_jsonb(g))) THEN
  RETURN jsonb_build_object('error','COMPLETION_NOT_PREPARED'); END IF;
 reused:=p.payment_status='captured_hold' AND p.captured_at IS NOT NULL AND p.stripe_charge_id=p_charge_id;
 IF NOT reused THEN
  UPDATE public."Payment" SET payment_status='captured_hold',stripe_charge_id=p_charge_id,captured_at=coalesce(captured_at,now()),
   cooling_off_ends_at=coalesce(cooling_off_ends_at,now()+interval '48 hours'),payment_succeeded_at=coalesce(payment_succeeded_at,now()),
   updated_at=now() WHERE id=p.id RETURNING * INTO p;
  UPDATE public."Gig" SET payment_status=p.payment_status,updated_at=now() WHERE id=g.id;
 END IF;
 IF original IS NOT NULL THEN
  confirmation:=public.confirm_gig_completion(g.id,(original->>'actor_id')::uuid,to_jsonb(g),
   (original->>'satisfaction')::integer,original->>'note');
  IF confirmation->'gig'->>'owner_confirmed_at' IS NULL OR confirmation ? 'error' THEN
   RAISE EXCEPTION 'Capture awaits original completion confirmation' USING ERRCODE='PT409'; END IF;
  SELECT * INTO p FROM public."Payment" WHERE id=p.id;
 END IF;
 RETURN jsonb_build_object('payment',to_jsonb(p),'reused',reused,'confirmation',confirmation);
END $function$;
REVOKE ALL ON FUNCTION public.record_paid_gig_capture(p_payment_id uuid, p_intent_id text, p_charge_id text, p_amount integer, p_customer_id text, p_currency text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.record_payment_refund_receipts_before_stop_fence(p_payment_id uuid, p_expected jsonb, p_receipts jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE p public."Payment"; item jsonb; old_receipt public."PaymentRefundReceipt"; r public."PaymentRefundRequest";
 old_refund public."Refund"; request_id uuid; total_success bigint; total_pending bigint; next_status text; restore_status text; captured bigint;
BEGIN
 SELECT * INTO p FROM public."Payment" WHERE id=p_payment_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF public.refund_payment_snapshot(p) IS DISTINCT FROM p_expected THEN RETURN jsonb_build_object('error','PAYMENT_CHANGED'); END IF;
 IF jsonb_typeof(p_receipts)<>'array' THEN RETURN jsonb_build_object('error','INVALID_PROOF'); END IF;
 captured:=public.payment_captured_amount(p);
 FOR item IN SELECT value FROM jsonb_array_elements(p_receipts) LOOP
  IF item->>'id' IS NULL OR item->>'intentId' IS DISTINCT FROM p.stripe_payment_intent_id
   OR item->>'chargeId' IS DISTINCT FROM p.stripe_charge_id OR lower(item->>'currency') IS DISTINCT FROM lower(p.currency)
   OR (item->>'amountCents')::bigint<=0 OR (item->>'amountCents')::bigint>captured
   OR item->>'status' NOT IN ('pending','requires_action','succeeded','failed','canceled') THEN
   RAISE EXCEPTION 'Refund evidence does not match the exact payment' USING ERRCODE='PT409'; END IF;
  request_id:=nullif(item->>'requestId','')::uuid;
  IF request_id IS NOT NULL THEN
   SELECT * INTO r FROM public."PaymentRefundRequest" WHERE id=request_id FOR UPDATE;
   IF NOT FOUND OR r.payment_id<>p.id OR r.amount_cents<>(item->>'amountCents')::integer OR r.operation<>'refund'
    OR r.frozen_payment IS DISTINCT FROM public.refund_payment_snapshot(p)
    OR (r.provider_refund_id IS NOT NULL AND r.provider_refund_id<>item->>'id') THEN
    RAISE EXCEPTION 'Refund request evidence does not match' USING ERRCODE='PT409'; END IF;
  END IF;
  SELECT * INTO old_receipt FROM public."PaymentRefundReceipt" WHERE provider_refund_id=item->>'id' FOR UPDATE;
  IF FOUND THEN
   IF old_receipt.payment_id<>p.id OR old_receipt.amount_cents<>(item->>'amountCents')::integer
    OR old_receipt.currency<>lower(item->>'currency') OR old_receipt.intent_id<>item->>'intentId'
    OR old_receipt.charge_id<>item->>'chargeId' OR old_receipt.request_id IS DISTINCT FROM request_id THEN
    RAISE EXCEPTION 'Refund receipt cannot be rebound' USING ERRCODE='PT409'; END IF;
   -- A stale pending event cannot undo a final, already verified receipt.
   IF old_receipt.status IN ('succeeded','failed','canceled') AND old_receipt.status<>item->>'status' THEN CONTINUE; END IF;
  END IF;
  INSERT INTO public."PaymentRefundReceipt"(provider_refund_id,payment_id,request_id,intent_id,charge_id,
   amount_cents,currency,status,provider_created_at,verified_at)
  VALUES(item->>'id',p.id,request_id,item->>'intentId',item->>'chargeId',(item->>'amountCents')::integer,
   lower(item->>'currency'),item->>'status',(item->>'createdAt')::timestamptz,clock_timestamp())
  ON CONFLICT(provider_refund_id) DO UPDATE SET status=EXCLUDED.status,verified_at=EXCLUDED.verified_at;
  SELECT * INTO old_refund FROM public."Refund" WHERE stripe_refund_id=item->>'id' FOR UPDATE;
  IF FOUND AND (old_refund.payment_id<>p.id OR old_refund.amount<>(item->>'amountCents')::integer
   OR lower(old_refund.currency)<>lower(item->>'currency')) THEN
   RAISE EXCEPTION 'Historical refund requires reconciliation' USING ERRCODE='PT409'; END IF;
  IF NOT FOUND THEN
   INSERT INTO public."Refund"(payment_id,stripe_refund_id,amount,currency,reason,description,refund_status,initiated_by,
    metadata,refund_succeeded_at)
   VALUES(p.id,item->>'id',(item->>'amountCents')::integer,upper(item->>'currency'),
    CASE WHEN request_id IS NOT NULL THEN r.reason ELSE 'other' END,
    CASE WHEN request_id IS NOT NULL THEN r.description ELSE 'Provider-verified refund' END,item->>'status',
    coalesce(CASE WHEN request_id IS NOT NULL THEN r.actor_id END,p.payer_id),
    jsonb_build_object('verified_receipt',true,'refund_request_id',request_id),
    CASE WHEN item->>'status'='succeeded' THEN clock_timestamp() END);
  ELSE
   UPDATE public."Refund" SET refund_status=item->>'status',
    refund_succeeded_at=CASE WHEN item->>'status'='succeeded' THEN coalesce(refund_succeeded_at,clock_timestamp()) END
   WHERE id=old_refund.id;
  END IF;
  IF request_id IS NOT NULL THEN
   UPDATE public."PaymentRefundRequest" SET provider_refund_id=item->>'id',provider_status=item->>'status',status=item->>'status',
    lease_token=NULL,lease_until=NULL,updated_at=clock_timestamp() WHERE id=request_id;
  END IF;
 END LOOP;
 SELECT coalesce(sum(amount_cents) FILTER(WHERE status='succeeded'),0),
  coalesce(sum(amount_cents) FILTER(WHERE status IN ('pending','requires_action')),0)
 INTO total_success,total_pending FROM public."PaymentRefundReceipt" WHERE payment_id=p.id;
 IF total_success>captured OR total_success+total_pending>captured OR total_success<coalesce(p.refunded_amount,0) THEN
  RAISE EXCEPTION 'Refund accounting requires reconciliation' USING ERRCODE='PT409'; END IF;
 SELECT x.previous_status INTO restore_status FROM public."PaymentRefundRequest" x WHERE x.payment_id=p.id ORDER BY x.created_at DESC,x.id DESC LIMIT 1;
 next_status:=p.payment_status;
 IF p.payment_status<>'disputed' THEN
  IF total_success=captured THEN next_status:='refunded_full';
  ELSIF total_pending>0 OR EXISTS(SELECT FROM public."PaymentRefundRequest" WHERE payment_id=p.id AND status IN ('pending','requires_action')) THEN
   next_status:='refund_pending';
  ELSIF total_success>0 THEN next_status:='refunded_partial';
  ELSIF p.payment_status='refund_pending' THEN
   next_status:=coalesce(restore_status,CASE WHEN p.stripe_transfer_id IS NOT NULL OR EXISTS(
    SELECT FROM public."WalletTransaction" WHERE payment_id=p.id AND type IN ('gig_income','tip_income')) THEN 'transferred' ELSE 'captured_hold' END);
  END IF;
 END IF;
 UPDATE public."Payment" SET refunded_amount=total_success,payment_status=next_status,updated_at=clock_timestamp() WHERE id=p.id RETURNING * INTO p;
 UPDATE public."Gig" SET payment_status=p.payment_status,updated_at=clock_timestamp() WHERE id=p.gig_id AND payment_id=p.id;
 PERFORM public.settle_payment_refund_wallet(p.id);
 RETURN jsonb_build_object('payment',to_jsonb(p));
END $function$;
REVOKE ALL ON FUNCTION public.record_payment_refund_receipts_before_stop_fence(p_payment_id uuid, p_expected jsonb, p_receipts jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_home_task_recurrence(p_home_id uuid, p_actor_id uuid, p_task_id uuid, p_request_id uuid, p_command jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE r jsonb; c jsonb; s public."HomeTaskRecurrence"; t public."HomeTask";
  receipt public."HomeTaskRecurrenceCommand"; h text; action text; next_at timestamptz; old_revision bigint;
BEGIN
  IF p_home_id IS NULL OR p_actor_id IS NULL OR p_task_id IS NULL OR p_request_id IS NULL
    OR jsonb_typeof(p_command) IS DISTINCT FROM 'object'
    OR EXISTS(SELECT FROM jsonb_object_keys(p_command) k WHERE k NOT IN
      ('action','expected_revision','expected_task_updated_at','frequency','interval','timezone'))
    OR p_command->>'action' IS NULL OR p_command->>'action' NOT IN ('start','pause')
    OR jsonb_typeof(p_command->'expected_revision') IS DISTINCT FROM 'number'
    OR (p_command->>'expected_revision') !~ '^[0-9]{1,15}$' THEN
    RETURN '{"ok":false,"code":"HOME_RECORD_INVALID","status":400}'::jsonb; END IF;
  action:=p_command->>'action';
  IF action='pause' AND EXISTS(SELECT FROM jsonb_object_keys(p_command) k WHERE k NOT IN ('action','expected_revision')) THEN
    RETURN '{"ok":false,"code":"HOME_RECORD_INVALID","status":400}'::jsonb; END IF;
  r:=public.get_home_task_recurrence(p_home_id,p_actor_id,p_task_id);
  IF r->>'ok' IS DISTINCT FROM 'true' THEN RETURN r; END IF;
  IF r->>'can_manage' IS DISTINCT FROM 'true' THEN
    RETURN '{"ok":false,"code":"HOME_RECORD_WRITE_DENIED","status":403}'::jsonb; END IF;
  -- get_home_records already acquired Home/authority -> source-Mail -> task.
  SELECT * INTO t FROM public."HomeTask" WHERE id=p_task_id AND home_id=p_home_id FOR UPDATE;
  SELECT * INTO s FROM public."HomeTaskRecurrence" WHERE source_task_id=p_task_id AND home_id=p_home_id FOR UPDATE;
  old_revision:=coalesce(s.revision,0);
  c:=public.home_record_context(p_home_id,p_actor_id);
  h:=encode(sha256(convert_to(jsonb_build_object('task_id',p_task_id,'command',p_command)::text,'UTF8')),'hex');
  SELECT * INTO receipt FROM public."HomeTaskRecurrenceCommand" WHERE home_id=p_home_id
    AND actor_user_id=p_actor_id AND request_id=p_request_id FOR UPDATE;
  IF FOUND THEN
    IF receipt.request_hash<>h THEN RETURN '{"ok":false,"code":"HOME_TASK_RECURRENCE_CONFLICT","status":409}'::jsonb; END IF;
    -- A replay proves the old operation; it NEVER reapplies it over a later pause.
    RETURN r||jsonb_build_object('replayed',true,'receipt',jsonb_build_object('request_id',p_request_id,
      'actor_id',p_actor_id,'home_id',p_home_id,'task_id',p_task_id,'action',receipt.action,
      'revision',receipt.revision,'request_hash',receipt.request_hash,'created_at',receipt.created_at));
  END IF;
  IF (p_command->>'expected_revision')::bigint<>old_revision THEN
    RETURN '{"ok":false,"code":"HOME_TASK_RECURRENCE_STALE","status":409}'::jsonb; END IF;
  IF action='start' THEN
    IF jsonb_typeof(p_command->'expected_task_updated_at') IS DISTINCT FROM 'string'
      OR (p_command->>'expected_task_updated_at')::timestamptz IS DISTINCT FROM t.updated_at THEN
      RETURN '{"ok":false,"code":"HOME_TASK_RECURRENCE_STALE","status":409}'::jsonb; END IF;
    IF t.due_at IS NULL OR t.status='canceled' OR t.source_mail_id IS NOT NULL OR t.mail_id IS NOT NULL
      OR t.linked_gig_id IS NOT NULL OR t.converted_to_gig_id IS NOT NULL
      OR t.details ?| ARRAY['source','sourceMailId','source_mail_id','sourceMailType','sourceObjectId']
      OR jsonb_typeof(p_command->'interval') IS DISTINCT FROM 'number'
      OR (p_command->>'interval') !~ '^[0-9]{1,3}$' THEN
      RETURN '{"ok":false,"code":"HOME_RECORD_INVALID","status":400}'::jsonb; END IF;
    SELECT w.next_due INTO next_at FROM public.home_task_recurrence_window(t.due_at,p_command->>'timezone',
      p_command->>'frequency',(p_command->>'interval')::integer,clock_timestamp()) w;
    INSERT INTO public."HomeTaskRecurrence"(home_id,source_task_id,actor_user_id,private_setup,revision,state,
      frequency,step,timezone,anchor_at,source_hash,next_due_at)
      VALUES(p_home_id,p_task_id,p_actor_id,c->>'private'='true',old_revision+1,'active',p_command->>'frequency',
        (p_command->>'interval')::integer,p_command->>'timezone',t.due_at,public.home_task_recurrence_source_hash(t),next_at)
      ON CONFLICT(source_task_id) DO UPDATE SET actor_user_id=excluded.actor_user_id,private_setup=excluded.private_setup,
        revision=excluded.revision,state='active',reason=NULL,frequency=excluded.frequency,step=excluded.step,
        timezone=excluded.timezone,anchor_at=excluded.anchor_at,source_hash=excluded.source_hash,
        next_due_at=excluded.next_due_at,updated_at=clock_timestamp();
  ELSIF s.id IS NOT NULL THEN
    UPDATE public."HomeTaskRecurrence" SET state='paused',reason=NULL,next_due_at=NULL,
      revision=revision+1,updated_at=clock_timestamp() WHERE id=s.id;
  END IF;
  r:=public.get_home_task_recurrence(p_home_id,p_actor_id,p_task_id);
  INSERT INTO public."HomeTaskRecurrenceCommand"(home_id,actor_user_id,request_id,source_task_id,private_setup,request_hash,action,revision)
    VALUES(p_home_id,p_actor_id,p_request_id,p_task_id,c->>'private'='true',h,action,(r->>'revision')::bigint) RETURNING * INTO receipt;
  r:=public.get_home_task_recurrence(p_home_id,p_actor_id,p_task_id);
  IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'can_manage' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Home recurrence authority changed' USING ERRCODE='PT409'; END IF;
  RETURN r||jsonb_build_object('replayed',false,'receipt',jsonb_build_object('request_id',p_request_id,
    'actor_id',p_actor_id,'home_id',p_home_id,'task_id',p_task_id,'action',receipt.action,
    'revision',receipt.revision,'request_hash',receipt.request_hash,'created_at',receipt.created_at));
END $function$;
REVOKE ALL ON FUNCTION public.set_home_task_recurrence(p_home_id uuid, p_actor_id uuid, p_task_id uuid, p_request_id uuid, p_command jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.settle_gig_fee_wallet_income(p_payment_id uuid, p_expected jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE target_gig uuid; p public."Payment"; g public."Gig"; s public."PaymentWalletSettlement"; tx public."WalletTransaction";
 fee jsonb; fee_cents integer; net integer; recipient record; event_id uuid; note_id uuid; verified_total bigint;
BEGIN
 SELECT gig_id INTO target_gig FROM public."Payment" WHERE id=p_payment_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF target_gig IS NOT NULL THEN PERFORM 1 FROM public."Gig" WHERE id=target_gig FOR UPDATE; END IF;
 SELECT * INTO p FROM public."Payment" WHERE id=p_payment_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF p.gig_id IS DISTINCT FROM target_gig OR public.refund_payment_snapshot(p) IS DISTINCT FROM p_expected THEN
  RETURN jsonb_build_object('error','TERMS_CHANGED'); END IF;
 SELECT * INTO s FROM public."PaymentWalletSettlement" WHERE payment_id=p.id FOR UPDATE;
 IF FOUND THEN
  IF s.frozen_payment IS DISTINCT FROM public.refund_payment_snapshot(p) THEN RETURN jsonb_build_object('error','TERMS_CHANGED'); END IF;
  IF s.wallet_transaction_id IS NOT NULL AND NOT EXISTS(SELECT FROM public."WalletTransaction" t JOIN public."Wallet" w ON w.id=t.wallet_id WHERE t.id=s.wallet_transaction_id
   AND t.payment_id=p.id AND t.user_id=p.payee_id AND t.counterparty_id=p.payer_id AND t.gig_id=p.gig_id
   AND t.amount=s.amount_cents AND t.direction='credit' AND t.type='gig_income' AND w.user_id=p.payee_id AND lower(w.currency)='usd') THEN
   RETURN jsonb_build_object('error','SETTLEMENT_PROOF_REQUIRED'); END IF;
  RETURN jsonb_build_object('payment',to_jsonb(p),'settlement',to_jsonb(s),'reused',true);
 END IF;
 fee:=p.metadata->'gig_fee';
 IF jsonb_typeof(fee) IS DISTINCT FROM 'object' OR fee->>'state' IS DISTINCT FROM 'captured'
  OR fee->>'kind' IS NULL OR fee->>'kind' NOT IN ('poster_no_show','late_cancel')
  OR jsonb_typeof(fee->'fee_cents') IS DISTINCT FROM 'number' OR jsonb_typeof(fee->'released_cents') IS DISTINCT FROM 'number' THEN
  RETURN jsonb_build_object('error','FEE_PROOF_REQUIRED'); END IF;
 fee_cents:=(fee->>'fee_cents')::integer;
 IF p.payment_type IS DISTINCT FROM 'gig_payment' OR p.gig_id IS NULL OR p.captured_at IS NULL
  OR p.stripe_charge_id IS NULL OR p.stripe_customer_id IS NULL OR p.stripe_payment_intent_id IS NULL
  OR lower(p.currency) IS DISTINCT FROM 'usd' OR p.amount_total<50 OR p.amount_to_payee<0 OR p.amount_to_payee>p.amount_total
  OR fee_cents<=0 OR fee_cents>=p.amount_total OR (fee->>'released_cents')::integer IS DISTINCT FROM p.amount_total-fee_cents
  OR fee->>'charge_id' IS DISTINCT FROM p.stripe_charge_id THEN
  RETURN jsonb_build_object('error','CAPTURE_PROOF_REQUIRED'); END IF;
 IF p.payment_status IS NULL OR p.payment_status NOT IN ('captured_hold','refunded_partial','refunded_full')
  OR (p.dispute_id IS NOT NULL AND p.dispute_status IS DISTINCT FROM 'won')
  OR p.stripe_transfer_id IS NOT NULL THEN RETURN jsonb_build_object('error','PAYMENT_STATE'); END IF;
 IF coalesce(p.cooling_off_ends_at,p.captured_at+interval '48 hours')>clock_timestamp() THEN RETURN jsonb_build_object('error','COOLING_OFF'); END IF;
 IF EXISTS(SELECT FROM public."PaymentRefundRequest" WHERE payment_id=p.id AND status IN ('pending','requires_action'))
  OR EXISTS(SELECT FROM public."PaymentRefundReceipt" WHERE payment_id=p.id AND status IN ('pending','requires_action')) THEN
  RETURN jsonb_build_object('error','REFUND_ACTIVE'); END IF;
 SELECT coalesce(sum(amount_cents),0) INTO verified_total FROM public."PaymentRefundReceipt" WHERE payment_id=p.id AND status='succeeded';
 IF verified_total IS DISTINCT FROM coalesce(p.refunded_amount,0)::bigint OR verified_total>fee_cents THEN
  RETURN jsonb_build_object('error','REFUND_PROOF_REQUIRED'); END IF;
 SELECT * INTO g FROM public."Gig" WHERE id=p.gig_id;
 IF g.id IS NULL OR g.payment_id IS DISTINCT FROM p.id OR g.user_id IS DISTINCT FROM p.payer_id OR g.accepted_by IS DISTINCT FROM p.payee_id
  OR g.status IS DISTINCT FROM 'cancelled' OR g.started_at IS NOT NULL OR round(g.price*100)::bigint IS DISTINCT FROM p.amount_total
  OR round(coalesce(g.cancellation_fee,0)*100)::integer IS DISTINCT FROM fee_cents THEN
  RETURN jsonb_build_object('error','GIG_TERMS_CHANGED'); END IF;
 IF p.transfer_status='wallet_credited' OR EXISTS(SELECT FROM public."WalletTransaction" WHERE payment_id=p.id
  AND type IN ('gig_income','tip_income') AND direction='credit') THEN RETURN jsonb_build_object('error','SETTLEMENT_PROOF_REQUIRED'); END IF;
 -- The worker share of a fee uses the same proportional split as a task payment.
 net:=floor(fee_cents::numeric*p.amount_to_payee/p.amount_total)-floor(verified_total::numeric*p.amount_to_payee/p.amount_total);
 IF net>0 THEN
  tx:=public.wallet_credit_before_refund_fence(p.payee_id,net,'gig_income',
   CASE WHEN fee->>'kind'='poster_no_show' THEN 'Income from no-show fee' ELSE 'Income from cancellation fee' END,
   p.id,p.gig_id,p.payer_id,NULL,('gig_income:'||p.id)::varchar,
   jsonb_build_object('verified_wallet_settlement',true,'refund_basis_cents',verified_total,'gig_fee_cents',fee_cents,'gig_fee_kind',fee->>'kind'));
  IF tx.payment_id IS DISTINCT FROM p.id OR tx.user_id IS DISTINCT FROM p.payee_id OR tx.counterparty_id IS DISTINCT FROM p.payer_id
   OR tx.gig_id IS DISTINCT FROM p.gig_id OR tx.amount IS DISTINCT FROM net OR tx.direction<>'credit' OR tx.type<>'gig_income'
   OR NOT EXISTS(SELECT FROM public."Wallet" WHERE id=tx.wallet_id AND user_id=p.payee_id AND lower(currency)='usd') THEN
   RAISE EXCEPTION 'Wallet settlement receipt mismatch' USING ERRCODE='PT409'; END IF;
 END IF;
 INSERT INTO public."PaymentWalletSettlement"(payment_id,wallet_transaction_id,frozen_payment,amount_cents,refund_basis_cents,currency,status)
 VALUES(p.id,tx.id,public.refund_payment_snapshot(p),net,verified_total,'usd',CASE WHEN net>0 THEN 'credited' ELSE 'no_earnings' END) RETURNING * INTO s;
 IF net>0 THEN
  FOR recipient IN SELECT p.payee_id AS user_id,'payout_sent'::text AS kind
    UNION ALL SELECT p.payer_id,'payment_completed' LOOP
   INSERT INTO public."PaymentWalletDelivery"(settlement_id,user_id,kind)
    VALUES(s.id,recipient.user_id,recipient.kind) RETURNING id INTO event_id;
   INSERT INTO public."Notification"(user_id,type,title,body,icon,link,metadata,idempotency_key)
    VALUES(recipient.user_id,recipient.kind,
     CASE WHEN recipient.kind='payout_sent' THEN '$'||to_char(net/100.0,'FM9999999990.00')||' credited to your wallet'
      ELSE 'Worker earnings credited' END,
     CASE WHEN recipient.kind='payout_sent' THEN 'Your gig earnings were credited to your Pantopus wallet. Open your wallet for its current balance and withdrawal options.'
      ELSE '$'||to_char(net/100.0,'FM9999999990.00')||' was credited to the worker’s Pantopus wallet. This is the worker share after applicable fees and refunds.' END,
     CASE WHEN recipient.kind='payout_sent' THEN '💰' ELSE '✅' END,
     CASE WHEN recipient.kind='payout_sent' THEN '/app/wallet' ELSE '/gigs/'||p.gig_id END,
     jsonb_build_object('gig_id',p.gig_id,'payment_id',p.id,'wallet_settlement_id',s.id,
      'amount',net,'amount_cents',net,'currency','usd'),
     'wallet-settlement:'||s.id||':'||recipient.kind) RETURNING id INTO note_id;
   UPDATE public."PaymentWalletDelivery" SET notification_id=note_id WHERE id=event_id;
  END LOOP;
 END IF;
 -- Refund status and worker settlement are distinct, as for a task payment.
 UPDATE public."Payment" SET payment_status=CASE WHEN verified_total>0 THEN payment_status ELSE 'transferred' END,
  transfer_status=CASE WHEN net>0 THEN 'wallet_credited' ELSE transfer_status END,
  transfer_completed_at=coalesce(transfer_completed_at,clock_timestamp()),updated_at=clock_timestamp()
 WHERE id=p.id RETURNING * INTO p;
 UPDATE public."Gig" SET payment_status=p.payment_status,updated_at=clock_timestamp() WHERE id=p.gig_id AND payment_id=p.id;
 RETURN jsonb_build_object('payment',to_jsonb(p),'settlement',to_jsonb(s),'reused',false);
END $function$;
REVOKE ALL ON FUNCTION public.settle_gig_fee_wallet_income(p_payment_id uuid, p_expected jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.settle_paid_gig_wallet_income_before_stop_fence(p_payment_id uuid, p_expected jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE p public."Payment"; g public."Gig"; s public."PaymentWalletSettlement";
 tx public."WalletTransaction"; income public."WalletTransaction"; verified_total bigint; net integer; income_count integer; recipient record; event_id uuid; note_id uuid;
BEGIN
 SELECT * INTO p FROM public."Payment" WHERE id=p_payment_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF public.refund_payment_snapshot(p) IS DISTINCT FROM p_expected THEN RETURN jsonb_build_object('error','TERMS_CHANGED'); END IF;
 SELECT * INTO s FROM public."PaymentWalletSettlement" WHERE payment_id=p.id FOR UPDATE;
 IF FOUND THEN
  IF s.frozen_payment IS DISTINCT FROM public.refund_payment_snapshot(p) THEN RETURN jsonb_build_object('error','TERMS_CHANGED'); END IF;
  IF s.wallet_transaction_id IS NOT NULL AND NOT EXISTS(SELECT FROM public."WalletTransaction" t JOIN public."Wallet" w ON w.id=t.wallet_id WHERE t.id=s.wallet_transaction_id
   AND t.payment_id=p.id AND t.user_id=p.payee_id AND t.counterparty_id=p.payer_id AND t.gig_id=p.gig_id
   AND t.amount=s.amount_cents AND t.direction='credit' AND t.type=(CASE WHEN p.payment_type='tip' THEN 'tip_income' ELSE 'gig_income' END) AND w.user_id=p.payee_id AND lower(w.currency)='usd') THEN RETURN jsonb_build_object('error','SETTLEMENT_PROOF_REQUIRED'); END IF;
  RETURN jsonb_build_object('payment',to_jsonb(p),'settlement',to_jsonb(s),'reused',true);
 END IF;
 IF (p.payment_type IS NULL OR p.payment_type NOT IN ('gig_payment','tip')) OR p.gig_id IS NULL OR p.captured_at IS NULL
  OR p.stripe_charge_id IS NULL OR p.stripe_customer_id IS NULL OR p.stripe_payment_intent_id IS NULL
  OR lower(p.currency) IS DISTINCT FROM 'usd' OR p.amount_total<50 OR p.amount_to_payee<0 OR p.amount_to_payee>p.amount_total THEN
  RETURN jsonb_build_object('error','CAPTURE_PROOF_REQUIRED'); END IF;
 IF p.payment_status NOT IN ('captured_hold','transfer_scheduled','refunded_partial','refunded_full','transferred')
  OR p.payment_status IS NULL OR (p.dispute_id IS NOT NULL AND p.dispute_status IS DISTINCT FROM 'won') OR p.stripe_transfer_id IS NOT NULL THEN
  RETURN jsonb_build_object('error','PAYMENT_STATE'); END IF;
 IF coalesce(p.cooling_off_ends_at,p.captured_at+interval '48 hours')>clock_timestamp() THEN RETURN jsonb_build_object('error','COOLING_OFF'); END IF;
 IF EXISTS(SELECT FROM public."PaymentRefundRequest" WHERE payment_id=p.id AND status IN ('pending','requires_action'))
  OR EXISTS(SELECT FROM public."PaymentRefundReceipt" WHERE payment_id=p.id AND status IN ('pending','requires_action')) THEN
  RETURN jsonb_build_object('error','REFUND_ACTIVE'); END IF;
 SELECT * INTO g FROM public."Gig" WHERE id=p.gig_id FOR UPDATE;
 IF NOT FOUND OR g.user_id IS DISTINCT FROM p.payer_id
  OR g.accepted_by IS DISTINCT FROM p.payee_id OR g.status IS DISTINCT FROM 'completed'
  OR (p.payment_type='gig_payment' AND (g.payment_id IS DISTINCT FROM p.id
   OR g.worker_completed_at IS NULL OR g.owner_confirmed_at IS NULL
   OR round(g.price*100)::bigint IS DISTINCT FROM p.amount_total)) THEN
  RETURN jsonb_build_object('error','GIG_TERMS_CHANGED'); END IF;
 SELECT coalesce(sum(amount_cents),0) INTO verified_total FROM public."PaymentRefundReceipt" WHERE payment_id=p.id AND status='succeeded';
 IF verified_total IS DISTINCT FROM coalesce(p.refunded_amount,0)::bigint OR verified_total>p.amount_total THEN
  RETURN jsonb_build_object('error','REFUND_PROOF_REQUIRED'); END IF;
 SELECT count(*) INTO income_count FROM public."WalletTransaction" WHERE payment_id=p.id AND type IN ('gig_income','tip_income') AND direction='credit';
 IF income_count>1 THEN RETURN jsonb_build_object('error','SETTLEMENT_PROOF_REQUIRED'); END IF;
 IF income_count=1 THEN
  SELECT * INTO income FROM public."WalletTransaction" WHERE payment_id=p.id AND type IN ('gig_income','tip_income') AND direction='credit';
  IF income.user_id IS DISTINCT FROM p.payee_id OR income.counterparty_id IS DISTINCT FROM p.payer_id
   OR income.gig_id IS DISTINCT FROM p.gig_id OR income.type IS DISTINCT FROM (CASE WHEN p.payment_type='tip' THEN 'tip_income' ELSE 'gig_income' END) OR income.amount IS DISTINCT FROM p.amount_to_payee
   OR NOT EXISTS(SELECT FROM public."Wallet" WHERE id=income.wallet_id AND user_id=p.payee_id AND lower(currency)='usd') THEN
   RETURN jsonb_build_object('error','SETTLEMENT_PROOF_REQUIRED'); END IF;
  -- Exact historical full credit has basis zero. A later refund is recovered
  -- from that original credit by the separate verified refund transaction.
  INSERT INTO public."PaymentWalletSettlement"(payment_id,wallet_transaction_id,frozen_payment,amount_cents,refund_basis_cents,currency,status)
  VALUES(p.id,income.id,public.refund_payment_snapshot(p),income.amount,0,'usd','credited') RETURNING * INTO s;
 ELSE
  IF p.payment_status='transferred' OR p.transfer_status='wallet_credited' THEN RETURN jsonb_build_object('error','SETTLEMENT_PROOF_REQUIRED'); END IF;
  net:=p.amount_to_payee-floor(verified_total::numeric*p.amount_to_payee/p.amount_total);
  IF net>0 THEN
   -- The preserved primitive is service-only. Only this transaction computes
   -- and freezes a residual income amount; legacy wrappers still reject it.
   tx:=public.wallet_credit_before_refund_fence(p.payee_id,net,
    (CASE WHEN p.payment_type='tip' THEN 'tip_income' ELSE 'gig_income' END)::varchar,
    CASE WHEN p.payment_type='tip' THEN 'Tip received' ELSE 'Income from completed gig' END,
    p.id,p.gig_id,p.payer_id,NULL,
    ((CASE WHEN p.payment_type='tip' THEN 'tip_income:' ELSE 'gig_income:' END)||p.id)::varchar,
    jsonb_build_object('verified_wallet_settlement',true,'refund_basis_cents',verified_total));
   IF tx.payment_id IS DISTINCT FROM p.id OR tx.user_id IS DISTINCT FROM p.payee_id OR tx.counterparty_id IS DISTINCT FROM p.payer_id
    OR tx.gig_id IS DISTINCT FROM p.gig_id OR tx.amount IS DISTINCT FROM net OR tx.direction<>'credit' OR tx.type IS DISTINCT FROM (CASE WHEN p.payment_type='tip' THEN 'tip_income' ELSE 'gig_income' END)
    OR NOT EXISTS(SELECT FROM public."Wallet" WHERE id=tx.wallet_id AND user_id=p.payee_id AND lower(currency)='usd') THEN
    RAISE EXCEPTION 'Wallet settlement receipt mismatch' USING ERRCODE='PT409'; END IF;
  END IF;
  INSERT INTO public."PaymentWalletSettlement"(payment_id,wallet_transaction_id,frozen_payment,amount_cents,refund_basis_cents,currency,status)
  VALUES(p.id,tx.id,public.refund_payment_snapshot(p),net,verified_total,'usd',CASE WHEN net>0 THEN 'credited' ELSE 'no_earnings' END) RETURNING * INTO s;
  -- Materialize only a new, nonzero income. Historical adoption and existing
  -- receipts never replay notices or recreate a recipient-deleted notification.
  IF net>0 THEN
   FOR recipient IN SELECT p.payee_id AS user_id,'payout_sent'::text AS kind
     UNION ALL SELECT p.payer_id,'payment_completed' LOOP
    INSERT INTO public."PaymentWalletDelivery"(settlement_id,user_id,kind)
     VALUES(s.id,recipient.user_id,recipient.kind) RETURNING id INTO event_id;
    INSERT INTO public."Notification"(user_id,type,title,body,icon,link,metadata,idempotency_key)
     VALUES(recipient.user_id,recipient.kind,
      CASE WHEN recipient.kind='payout_sent' THEN '$'||to_char(net/100.0,'FM9999999990.00')||' credited to your wallet'
       ELSE 'Worker earnings credited' END,
      CASE WHEN recipient.kind='payout_sent' THEN 'Your gig earnings were credited to your Pantopus wallet. Open your wallet for its current balance and withdrawal options.'
       ELSE '$'||to_char(net/100.0,'FM9999999990.00')||' was credited to the worker’s Pantopus wallet. This is the worker share after applicable fees and refunds.' END,
      CASE WHEN recipient.kind='payout_sent' THEN '💰' ELSE '✅' END,
      CASE WHEN recipient.kind='payout_sent' THEN '/app/wallet' ELSE '/gigs/'||p.gig_id END,
      jsonb_build_object('gig_id',p.gig_id,'payment_id',p.id,'wallet_settlement_id',s.id,
       'amount',net,'amount_cents',net,'currency','usd'),
      'wallet-settlement:'||s.id||':'||recipient.kind) RETURNING id INTO note_id;
    UPDATE public."PaymentWalletDelivery" SET notification_id=note_id WHERE id=event_id;
   END LOOP;
  END IF;
 END IF;
 -- Refund status and worker settlement are distinct. Preserve partial/full
 -- refund accounting instead of hiding it behind a generic transferred state.
 UPDATE public."Payment" SET payment_status=CASE WHEN verified_total>0 THEN payment_status ELSE 'transferred' END,
  transfer_status=CASE WHEN s.amount_cents>0 THEN 'wallet_credited' ELSE transfer_status END,
  transfer_completed_at=coalesce(transfer_completed_at,clock_timestamp()),updated_at=clock_timestamp()
 WHERE id=p.id RETURNING * INTO p;
 UPDATE public."Gig" SET payment_status=p.payment_status,updated_at=clock_timestamp() WHERE id=p.gig_id AND payment_id=p.id;
 PERFORM public.settle_payment_refund_wallet(p.id);
 RETURN jsonb_build_object('payment',to_jsonb(p),'settlement',to_jsonb(s),'reused',false);
END $function$;
REVOKE ALL ON FUNCTION public.settle_paid_gig_wallet_income_before_stop_fence(p_payment_id uuid, p_expected jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.settle_payment_refund_wallet(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE p public."Payment"; recovery public."PaymentRefundRecovery"; w public."Wallet";
 s public."PaymentWalletSettlement"; target integer; paid integer; owed integer; basis integer:=0; income_count integer;
 left_out integer:=0;
 tx public."WalletTransaction"; credit public."WalletTransaction";
BEGIN
 SELECT * INTO p FROM public."Payment" WHERE id=p_payment_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 SELECT * INTO s FROM public."PaymentWalletSettlement" WHERE payment_id=p.id FOR UPDATE;
 IF FOUND THEN
  IF s.frozen_payment IS DISTINCT FROM public.refund_payment_snapshot(p) THEN RAISE EXCEPTION 'Settlement terms changed' USING ERRCODE='PT409'; END IF;
  basis:=s.refund_basis_cents;
  IF s.status='no_earnings' THEN RETURN jsonb_build_object('required',false); END IF;
  SELECT * INTO credit FROM public."WalletTransaction" WHERE id=s.wallet_transaction_id AND payment_id=p.id
   AND user_id=p.payee_id AND counterparty_id=p.payer_id AND gig_id=p.gig_id
   AND amount=s.amount_cents
   AND type=(CASE WHEN p.payment_type='tip' THEN 'tip_income' ELSE 'gig_income' END)
   AND direction='credit';
  IF NOT FOUND OR NOT EXISTS(SELECT FROM public."Wallet" WHERE id=credit.wallet_id AND user_id=p.payee_id AND lower(currency)='usd') THEN RAISE EXCEPTION 'Settlement credit proof missing' USING ERRCODE='PT409'; END IF;
 ELSE
  SELECT count(*) INTO income_count FROM public."WalletTransaction" WHERE payment_id=p.id
   AND type IN ('gig_income','tip_income') AND direction='credit';
  IF income_count>1 THEN RAISE EXCEPTION 'Legacy settlement credit is ambiguous' USING ERRCODE='PT409'; END IF;
  IF income_count=1 THEN
   SELECT * INTO credit FROM public."WalletTransaction" WHERE payment_id=p.id AND type IN ('gig_income','tip_income') AND direction='credit';
   IF credit.user_id IS DISTINCT FROM p.payee_id OR credit.counterparty_id IS DISTINCT FROM p.payer_id
    OR credit.gig_id IS DISTINCT FROM p.gig_id OR credit.amount IS DISTINCT FROM p.amount_to_payee
    OR credit.type IS DISTINCT FROM (CASE WHEN p.payment_type='tip' THEN 'tip_income' ELSE 'gig_income' END)
    OR NOT EXISTS(SELECT FROM public."Wallet" WHERE id=credit.wallet_id AND user_id=p.payee_id AND lower(currency)='usd') THEN
    RAISE EXCEPTION 'Legacy settlement credit proof missing' USING ERRCODE='PT409'; END IF;
   -- A business payment refunded in part before its payout: what had been refunded then, which its share already leaves out.
   IF p.gig_id IS NULL AND jsonb_typeof(credit.metadata->'refunded_cents')='number' THEN
    left_out:=(credit.metadata->>'refunded_cents')::integer; END IF;
  END IF;
 END IF;
 IF credit.id IS NULL AND p.stripe_transfer_id IS NULL THEN RETURN jsonb_build_object('required',false); END IF;
 -- Refunds already deducted before residual credit must not be clawed back
 -- again. Cumulative floors make multiple partial refunds sum exactly.
 IF coalesce(p.refunded_amount,0)<basis THEN RAISE EXCEPTION 'Refund basis regressed' USING ERRCODE='PT409'; END IF;
 target:=floor(coalesce(p.refunded_amount,0)::numeric*p.amount_to_payee/p.amount_total)
  -floor(basis::numeric*p.amount_to_payee/p.amount_total);
 SELECT * INTO recovery FROM public."PaymentRefundRecovery" WHERE payment_id=p.id FOR UPDATE;
 paid:=coalesce(recovery.recovered_amount,0);
 IF left_out>0 AND left_out<p.amount_total THEN
  IF coalesce(p.refunded_amount,0)<left_out THEN RAISE EXCEPTION 'Refund basis regressed' USING ERRCODE='PT409'; END IF;
  basis:=left_out;
  -- The share was of what was left, so each later refund takes its part of that. Never less than was already recovered.
  target:=greatest(paid,floor((p.refunded_amount-left_out)::numeric*p.amount_to_payee/(p.amount_total-left_out)));
 END IF;
 IF target<paid THEN RAISE EXCEPTION 'Refund recovery amount cannot regress' USING ERRCODE='PT409'; END IF;
 owed:=target-paid;
 IF p.stripe_transfer_id IS NULL AND owed>0 THEN
  SELECT * INTO w FROM public."Wallet" WHERE id=credit.wallet_id AND user_id=p.payee_id FOR UPDATE;
  IF w.id IS NOT NULL AND NOT w.frozen AND w.balance>=owed THEN
   tx:=public.wallet_debit(p.payee_id,owed,'adjustment','Refund recovery',p.id,p.gig_id,p.payer_id,NULL,
    ('refund-wallet:'||p.id||':'||target)::varchar,jsonb_build_object('verified_refund_recovery',true,'refund_basis_cents',basis));
   IF tx.direction<>'debit' OR tx.amount<>owed OR tx.payment_id IS DISTINCT FROM p.id OR tx.user_id<>p.payee_id THEN
    RAISE EXCEPTION 'Wallet refund recovery receipt mismatch' USING ERRCODE='PT409'; END IF;
   paid:=paid+owed; owed:=0;
  END IF;
 END IF;
 INSERT INTO public."PaymentRefundRecovery"(payment_id,target_amount,recovered_amount,debt_amount,kind)
 VALUES(p.id,target,paid,owed,CASE WHEN p.stripe_transfer_id IS NOT NULL THEN 'stripe_transfer' ELSE 'wallet' END)
 ON CONFLICT(payment_id) DO UPDATE SET target_amount=EXCLUDED.target_amount,recovered_amount=EXCLUDED.recovered_amount,
  debt_amount=EXCLUDED.debt_amount,updated_at=clock_timestamp();
 UPDATE public."PaymentRefundRequest" SET reversal_status=CASE WHEN owed>0 THEN 'debt' ELSE 'succeeded' END,
  updated_at=clock_timestamp() WHERE payment_id=p.id AND operation='refund' AND status='succeeded';
 RETURN jsonb_build_object('target',target,'recovered',paid,'debt',owed);
END $function$;
REVOKE ALL ON FUNCTION public.settle_payment_refund_wallet(p_payment_id uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.wallet_credit(p_user_id uuid, p_amount bigint, p_type character varying, p_description text DEFAULT NULL::text, p_payment_id uuid DEFAULT NULL::uuid, p_gig_id uuid DEFAULT NULL::uuid, p_counterparty_id uuid DEFAULT NULL::uuid, p_stripe_pi_id character varying DEFAULT NULL::character varying, p_idempotency_key character varying DEFAULT NULL::character varying, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS "WalletTransaction"
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE p public."Payment"; tx public."WalletTransaction";
BEGIN
 IF p_type IN ('gig_income','tip_income') AND p_payment_id IS NOT NULL THEN
  SELECT * INTO p FROM public."Payment" WHERE id=p_payment_id FOR UPDATE;
  IF NOT FOUND OR p.payee_id IS DISTINCT FROM p_user_id OR p.payer_id IS DISTINCT FROM p_counterparty_id
   OR p.gig_id IS DISTINCT FROM p_gig_id OR p.amount_to_payee IS DISTINCT FROM p_amount OR p_amount<=0 THEN
   RAISE EXCEPTION 'Wallet income does not match payment' USING ERRCODE='PT409'; END IF;
  -- The wallet is in US dollars: income from a payment charged in any other currency is never credited at face value.
  IF lower(coalesce(p.currency,'usd')) <> 'usd' THEN
   RAISE EXCEPTION 'Wallet income must be in US dollars' USING ERRCODE='22023'; END IF;
  SELECT * INTO tx FROM public."WalletTransaction" WHERE idempotency_key=p_idempotency_key;
  IF FOUND THEN
   IF tx.payment_id IS DISTINCT FROM p_payment_id OR tx.user_id IS DISTINCT FROM p_user_id OR tx.amount IS DISTINCT FROM p_amount
    OR tx.type IS DISTINCT FROM p_type OR tx.direction<>'credit' THEN
    RAISE EXCEPTION 'Wallet income receipt does not match' USING ERRCODE='PT409'; END IF;
   RETURN tx;
  END IF;
  IF p.payment_status NOT IN ('captured_hold','transfer_scheduled') OR (p.dispute_id IS NOT NULL AND p.dispute_status IS DISTINCT FROM 'won') OR coalesce(p.refunded_amount,0)<>0
   OR EXISTS(SELECT FROM public."PaymentRefundRequest" WHERE payment_id=p.id AND status IN ('pending','requires_action'))
   OR EXISTS(SELECT FROM public."PaymentRefundReceipt" WHERE payment_id=p.id AND status IN ('pending','requires_action','succeeded')) THEN
   RAISE EXCEPTION 'Payment cannot be released while refund or dispute is active' USING ERRCODE='PT409'; END IF;
 END IF;
 RETURN public.wallet_credit_before_refund_fence(p_user_id,p_amount,p_type,p_description,p_payment_id,p_gig_id,p_counterparty_id,
  p_stripe_pi_id,p_idempotency_key,p_metadata);
END $function$;
REVOKE ALL ON FUNCTION public.wallet_credit(p_user_id uuid, p_amount bigint, p_type character varying, p_description text, p_payment_id uuid, p_gig_id uuid, p_counterparty_id uuid, p_stripe_pi_id character varying, p_idempotency_key character varying, p_metadata jsonb) FROM PUBLIC, anon, authenticated;

COMMIT;
