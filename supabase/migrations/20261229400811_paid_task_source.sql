-- Backwards compatible: yes. Keep both counting contracts from 810 and
-- use the same settled payments to check one earlier Task for a rebooking.
-- No reservation, permission to charge, or entitlement to future work.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Keep the population set-based. A category count must not call a separate
-- payment query for each candidate Task. The two nullable filters travel
-- together, so a half-specified pair never turns into a wider search.
CREATE FUNCTION public.paid_task_completions_for(
  p_bidder_ids uuid[], p_category text, p_gig_id uuid, p_poster_id uuid
)
RETURNS TABLE(gig_id uuid, helper_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp
AS $$
 -- The Gig and its current principal payment must point to one another.
 -- A tip, a cancellation fee or an earlier attempt cannot earn a job.
 SELECT g.id, g.accepted_by
 FROM public."Gig" g
 JOIN public."Payment" p ON p.id = g.payment_id AND p.gig_id = g.id
   AND p.payer_id = g.user_id AND p.payee_id = g.accepted_by
 WHERE g.accepted_by = ANY(p_bidder_ids) AND g.user_id <> g.accepted_by
   AND ((p_gig_id IS NULL AND p_poster_id IS NULL)
        OR (g.id = p_gig_id AND g.user_id = p_poster_id))
   AND (p_category IS NULL OR g.category = p_category)
   AND g.source_flow IN ('classic', 'magic', 'template', 'context_shortcut')
   AND g.status = 'completed' AND g.worker_completed_at IS NOT NULL
   AND g.owner_confirmed_at IS NOT NULL AND g.completion_problem_at IS NULL
   AND g.cancelled_at IS NULL AND (g.ending IS NULL OR g.ending->>'state' = 'goes_on')
   AND p.payment_type = 'gig_payment' AND (p.sold_type IS NULL OR p.sold_type = 'task')
   AND (p.sold_id IS NULL OR p.sold_id = g.id)
   AND NOT (coalesce(p.metadata, '{}'::jsonb) ? 'gig_fee')
   AND lower(p.currency) = 'usd' AND p.amount_total = round(g.price * 100)
   AND p.amount_to_payee BETWEEN 1 AND p.amount_total
   AND p.captured_at IS NOT NULL AND p.transfer_completed_at IS NOT NULL
   AND p.stripe_charge_id IS NOT NULL AND p.stripe_payment_intent_id IS NOT NULL
   AND ((p.dispute_id IS NULL AND p.dispute_status IS NULL) OR p.dispute_status = 'won')
   AND p.refund_reason IS DISTINCT FROM 'fraudulent'
   AND p.payment_status IN ('transferred', 'refunded_partial', 'partially_refunded', 'succeeded')
   AND coalesce(p.refunded_amount, 0) >= 0 AND coalesce(p.tip_cents, 0) >= 0
   AND coalesce(p.refunded_amount, 0) + coalesce(p.tip_cents, 0)::bigint < p.amount_total
   AND (p.payment_status NOT IN ('refunded_partial', 'partially_refunded') OR p.refunded_amount > 0)
   AND NOT EXISTS (
     SELECT FROM public."PaymentRefundRequest" r WHERE r.payment_id = p.id
     AND (r.status IN ('pending', 'requires_action') OR (r.status = 'succeeded' AND r.reason = 'fraudulent'))
   )
   AND NOT EXISTS (
     SELECT FROM public."Refund" r WHERE r.payment_id = p.id
     AND (r.refund_status IN ('pending', 'requires_action') OR
          (r.refund_status = 'succeeded' AND (r.reason = 'fraudulent' OR NOT EXISTS (
            SELECT FROM public."PaymentRefundReceipt" proof
            WHERE proof.payment_id = p.id AND proof.provider_refund_id = r.stripe_refund_id
              AND proof.status = 'succeeded' AND proof.amount_cents = r.amount
          ))))
   )
   -- Read the verified refund total once. A pending or mismatched ledger
   -- withholds this job until the payment has been reconciled.
   AND (SELECT CASE WHEN bool_or(r.status IN ('pending', 'requires_action')
                        OR (r.status = 'succeeded' AND (r.intent_id IS DISTINCT FROM p.stripe_payment_intent_id
                            OR r.charge_id IS DISTINCT FROM p.stripe_charge_id OR lower(r.currency) <> 'usd'))) THEN NULL
                    ELSE coalesce(sum(r.amount_cents) FILTER (WHERE r.status = 'succeeded'), 0) END
        FROM public."PaymentRefundReceipt" r WHERE r.payment_id = p.id) = coalesce(p.refunded_amount, 0)
   AND (
     (p.transfer_status = 'wallet_credited' AND p.stripe_transfer_id IS NULL
      AND p.stripe_transfer_reversal_id IS NULL AND EXISTS (
        SELECT FROM public."PaymentWalletSettlement" s
        JOIN public."WalletTransaction" t ON t.id = s.wallet_transaction_id
        JOIN public."Wallet" w ON w.id = t.wallet_id AND w.user_id = p.payee_id
        WHERE s.payment_id = p.id AND s.status = 'credited' AND s.amount_cents > 0
          AND s.frozen_payment = public.refund_payment_snapshot(p)
          AND s.refund_basis_cents <= coalesce(p.refunded_amount, 0)
          AND t.payment_id = p.id AND t.gig_id = g.id AND t.amount = s.amount_cents
          AND t.user_id = p.payee_id AND t.counterparty_id = p.payer_id
          AND t.direction = 'credit' AND t.type = 'gig_income' AND t.status = 'completed'
          AND lower(t.currency) = 'usd' AND lower(w.currency) = 'usd'
          AND NOT EXISTS (
            SELECT FROM public."PaymentRefundRecovery" r WHERE r.payment_id = p.id
            AND greatest(r.target_amount, r.recovered_amount) >= s.amount_cents
          )
      ))
     OR (p.stripe_transfer_id IS NOT NULL AND (
       (p.transfer_status = 'paid' AND p.stripe_transfer_reversal_id IS NULL)
       OR (p.transfer_status = 'partially_reversed' AND p.stripe_transfer_reversal_id IS NOT NULL
           AND p.refunded_amount > 0 AND EXISTS (
             SELECT FROM public."PaymentRefundRecovery" r WHERE r.payment_id = p.id
               AND r.kind = 'stripe_transfer' AND r.recovered_amount > 0
               AND r.recovered_amount < p.amount_to_payee AND r.recovered_amount = r.target_amount
           ))
     ))
   );
$$;

CREATE OR REPLACE FUNCTION public.count_category_completions_v2(p_bidder_ids uuid[], p_category text)
RETURNS TABLE(user_id uuid, cnt bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp
AS $$
 WITH workers AS (
   SELECT DISTINCT id FROM unnest(p_bidder_ids) AS requested(id) WHERE id IS NOT NULL
 )
 SELECT w.id, count(e.gig_id)
 FROM workers w
 LEFT JOIN public.paid_task_completions_for(p_bidder_ids, p_category, NULL, NULL) e
   ON e.helper_id = w.id
 GROUP BY w.id;
$$;

-- Require all three identities. The caller must separately check current
-- authority and availability before acting. A failed read stays an error.
CREATE FUNCTION public.is_paid_task_completion(p_gig_id uuid, p_poster_id uuid, p_helper_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp
AS $$
 SELECT p_gig_id IS NOT NULL AND p_poster_id IS NOT NULL AND p_helper_id IS NOT NULL
   AND EXISTS (
     SELECT 1
     FROM public.paid_task_completions_for(ARRAY[p_helper_id], NULL, p_gig_id, p_poster_id)
   );
$$;

REVOKE ALL ON FUNCTION public.paid_task_completions_for(uuid[],text,uuid,uuid),
 public.is_paid_task_completion(uuid,uuid,uuid),
 public.count_category_completions_v2(uuid[],text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.paid_task_completions_for(uuid[],text,uuid,uuid),
 public.is_paid_task_completion(uuid,uuid,uuid),
 public.count_category_completions_v2(uuid[],text) TO service_role;
COMMIT;
