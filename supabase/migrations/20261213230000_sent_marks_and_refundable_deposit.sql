-- Backwards compatible: yes. Additive only: one nullable column each on "Plan" and "BusinessQuote", and one more key in the
-- deposit that business_quote_cards returns. No existing column, row, policy or privilege changes. A backend from before
-- this change reads and writes none of it, and ignores the new key.
--
--   "Plan".followup_sent_at           when the morning-after notices of a plan went out
--   "BusinessQuote".visit_notice_day  the last day (0, 7 or 12) an unscheduled job's two sides were told; null: none yet
--     Both were remembered only by the notices' own idempotency keys, which go with a notice when someone deletes it, so
--     the next run of the job sent it again.
--   business_quote_cards              the same function as in 20261209130000, with `refundable` on the deposit: nobody is
--     promised a deposit back that was already paid out.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."Plan" ADD COLUMN IF NOT EXISTS followup_sent_at timestamptz;
ALTER TABLE public."BusinessQuote" ADD COLUMN IF NOT EXISTS visit_notice_day smallint;

CREATE OR REPLACE FUNCTION public.business_quote_cards(p_quote_ids uuid[], p_actor_id uuid) RETURNS SETOF jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
-- The customer's own finished quotes here that they can review now, as can_review_job says. Looked up together: asking
-- it about each card plans the whole look again, about 1 ms a card.
WITH reviewable AS MATERIALIZED (
  SELECT m.id FROM public."BusinessQuote" m CROSS JOIN LATERAL public.reviewable_jobs(p_actor_id, m.business_user_id, 'quote', m.id) j
   WHERE m.id = ANY (p_quote_ids) AND m.customer_user_id = p_actor_id AND m.status = 'done'
     AND public.may_review_business(p_actor_id, m.business_user_id) AND public.recent_business_review(p_actor_id, m.business_user_id) IS NULL
     AND j.refusal IS NULL AND NOT EXISTS (SELECT 1 FROM public."Review" r WHERE r.reviewer_id = p_actor_id AND r.quote_id = m.id))
SELECT jsonb_build_object(
  'quote', to_jsonb(q) - 'created_by_user_id' - 'client_request_id',
  'previous_total_cents', (SELECT p.total_cents FROM public."BusinessQuote" p WHERE p.id = q.replaces_quote_id),
  -- The standing invoice of each part; for the deposit also one refunded in full (void, with when it was paid).
  -- `refundable`: false once its payment was paid out or disputed, when a refund is refused (businessMoney/refunds.js).
  'deposit', (SELECT jsonb_build_object('id', i.id, 'status', i.status, 'paid_at', i.paid_at, 'total_cents', i.total_cents, 'refunded_cents', i.refunded_cents,
       'refundable', NOT EXISTS (SELECT 1 FROM public."Payment" p WHERE p.id = i.payment_id AND (p.transfer_completed_at IS NOT NULL OR p.dispute_id IS NOT NULL)))
     FROM public."BusinessInvoice" i WHERE i.quote_id = q.id AND i.quote_part = 'deposit' AND (i.status <> 'void' OR i.paid_at IS NOT NULL)
     ORDER BY (i.status <> 'void') DESC, i.created_at DESC LIMIT 1),
  'balance', (SELECT jsonb_build_object('id', i.id, 'status', i.status, 'paid_at', i.paid_at, 'total_cents', i.total_cents, 'refunded_cents', i.refunded_cents)
     FROM public."BusinessInvoice" i WHERE i.quote_id = q.id AND i.quote_part = 'balance' AND i.status <> 'void' LIMIT 1),
  'users', (SELECT jsonb_agg(jsonb_build_object('id', u.id, 'username', u.username, 'name', u.name, 'first_name', u.first_name,
       'middle_name', u.middle_name, 'last_name', u.last_name, 'profile_picture_url', u.profile_picture_url, 'account_type', u.account_type))
     FROM public."User" u WHERE u.id IN (q.business_user_id, q.customer_user_id)),
  'profiles', (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', l.user_id, 'handle', l.handle, 'display_name', l.display_name, 'avatar_url', l.avatar_url)), '[]'::jsonb)
     FROM public."LocalProfile" l WHERE l.user_id = q.customer_user_id),
  'time_zone', (SELECT b.timezone FROM public."BusinessLocation" b WHERE b.business_user_id = q.business_user_id AND b.is_active
     ORDER BY b.is_primary DESC NULLS LAST LIMIT 1),
  'blocked', EXISTS (SELECT 1 FROM public."UserBlock" k
     WHERE (k.blocker_user_id = q.business_user_id AND k.blocked_user_id = q.customer_user_id)
        OR (k.blocker_user_id = q.customer_user_id AND k.blocked_user_id = q.business_user_id)),
  'can_quote', public.business_has_permission(q.business_user_id, 'quotes.manage'::public.business_permission, p_actor_id),
  'can_bill', public.business_has_permission(q.business_user_id, 'finance.manage'::public.business_permission, p_actor_id),
  -- (An overdue quote is reviewed from the business's page.)
  'can_review', q.id IN (SELECT id FROM reviewable))
FROM public."BusinessQuote" q WHERE q.id = ANY (p_quote_ids);
$$;

REVOKE ALL ON FUNCTION public.business_quote_cards(uuid[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_quote_cards(uuid[], uuid) TO service_role;

COMMIT;
