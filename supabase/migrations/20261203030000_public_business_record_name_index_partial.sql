-- Backwards compatible: yes. Replaces one index with a smaller one that serves the same queries; no column, constraint
-- or data changes.
--
-- Fast business onboarding: "Find your business" searches PublicBusinessRecord names only among business rows still
-- listed (services/publicRecords: `NOT is_individual AND gone_at IS NULL AND name_folded LIKE …` and its trigram
-- fallback); a person's licence is found only by its number or phone, never by name. The name index therefore needs
-- only those rows. Measured locally on December 3 (S1, docs in the onboarding notes): the national health-provider file
-- is 79% individuals, so the full index takes 540 MB against about 115 MB partial. The table is empty in production
-- until the founder turns loading on, so both statements hold their locks for no time.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE INDEX public_business_record_name_trgm_live_idx
  ON public."PublicBusinessRecord" USING gin (name_folded gin_trgm_ops)
  WHERE NOT is_individual AND gone_at IS NULL;

DROP INDEX public.public_business_record_name_trgm_idx;

COMMIT;
