-- Backwards compatible: yes. Turns on the four Wave A business money switches for everyone; no schema, permissions or
-- API shapes change.
--
-- Founder direction, December 3: "make sure we can actually see these in the app, not hidden, turn everything on".
-- From now on every business has the Money screen (invoices and payment links, the counter QR, tips and a tax line,
-- refunds until the payout, the statement and the people it knows). Upserts so an environment that never seeded a
-- row still gets it on.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES
  ('business_pay_links', true, false, ARRAY[]::uuid[],
   'Wave A: single-use pay-links and the standing counter QR for a business. On for everyone (founder, December 3).'),
  ('business_invoice_tips', true, false, ARRAY[]::uuid[],
   'Wave A: tips (0% Pantopus fee) and a pass-through sales tax line on invoices and pay-links. On for everyone (founder, December 3).'),
  ('business_invoice_refunds', true, false, ARRAY[]::uuid[],
   'Wave A: a business refunds its invoices, pay-links, bookings and packages, in full or in part, until the payout. On for everyone (founder, December 3).'),
  ('business_statement', true, false, ARRAY[]::uuid[],
   'The business statement and the people a business knows. On for everyone (founder, December 3).')
ON CONFLICT (flag_name) DO UPDATE
SET enabled_globally = true,
    updated_at = now(),
    description = EXCLUDED.description;

COMMIT;
