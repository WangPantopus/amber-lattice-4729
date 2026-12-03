-- Backwards compatible: yes. One new index on an existing table; no column, constraint or data changes.
--
-- Fast business onboarding, wave 2 (state business registries: Oregon, New York, Colorado, Connecticut, Florida). Each
-- registration is keyed by the state's own entity number in PublicBusinessRecord.identifiers->>'state_entity_id'
-- (CONTRACT.md §2). "Find your business" looks a business up by that number exactly, like the licence, UBI, EIN, NPI and
-- USDOT indexes the foundation migration (20261202230000) added; without this one, a lookup that includes the key reads
-- the whole table. The table is empty in production until the founder turns loading on, so a plain CREATE INDEX holds
-- its lock for no time.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE INDEX public_business_record_state_entity_idx
  ON public."PublicBusinessRecord" ((identifiers->>'state_entity_id')) WHERE identifiers ? 'state_entity_id';

COMMIT;
