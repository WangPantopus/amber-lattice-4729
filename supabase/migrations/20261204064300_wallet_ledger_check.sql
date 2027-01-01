-- Backwards compatible: yes. One new read-only, server-only function; no table, column or existing function changes.
-- Deployed code never calls it.
--
-- Every change to a wallet's balance writes a ledger row (wallet_credit, wallet_debit), so a wallet's balance is the
-- sum of its ledger: credits less debits. Nothing checked that. This answers, for the hourly money alarm:
--   wallets_total_cents   what every wallet holds together (what people could ask to withdraw)
--   mismatch_count        how many wallets hold something other than their ledger adds up to
--   mismatches            up to p_limit of them: { wallet_id, user_id, balance_cents, ledger_cents }
-- Refused to PUBLIC, anon and authenticated.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.wallet_ledger_check(p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 WITH ledger AS (
  SELECT t.wallet_id, sum(CASE WHEN t.direction = 'credit' THEN t.amount ELSE -t.amount END) AS net
  FROM public."WalletTransaction" t GROUP BY t.wallet_id
 ), off AS (
  SELECT w.id AS wallet_id, w.user_id, w.balance AS balance_cents, coalesce(l.net, 0) AS ledger_cents
  FROM public."Wallet" w LEFT JOIN ledger l ON l.wallet_id = w.id
  WHERE w.balance <> coalesce(l.net, 0)
 )
 SELECT jsonb_build_object(
  'wallets_total_cents', (SELECT coalesce(sum(balance), 0) FROM public."Wallet"),
  'mismatch_count', (SELECT count(*) FROM off),
  'mismatches', (SELECT coalesce(jsonb_agg(to_jsonb(m)), '[]'::jsonb)
   FROM (SELECT * FROM off ORDER BY wallet_id LIMIT greatest(1, least(coalesce(p_limit, 20), 100))) m));
$function$;

COMMENT ON FUNCTION public.wallet_ledger_check(integer) IS
  'Money alarm: what all wallets hold, and the wallets whose balance is not the sum of their ledger rows.';

REVOKE ALL ON FUNCTION public.wallet_ledger_check(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wallet_ledger_check(integer) TO service_role;

COMMIT;
