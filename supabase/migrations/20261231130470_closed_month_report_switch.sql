-- Backwards compatible: yes. One switch row (off); no table, column or function changes.
--
-- The comparison of a month that is over, by product and location, on a business's statement page
-- (GET /api/businesses/:businessId/statement/comparison, services/businessInsights/closedMonth.js). Without the row the switch
-- is off too, but the admin route only changes switches that exist.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('closed_month_report', false, false, ARRAY[]::uuid[],
  'The comparison of a month that is over, by product and location, on a business''s statement page. Read for the business; staff with finance.view. Needs business_statement. Shown only while every group has at least 10 different customers and nothing in the month has changed since it was first shown. Off until the founder turns it on.')
ON CONFLICT (flag_name) DO NOTHING;

COMMIT;
