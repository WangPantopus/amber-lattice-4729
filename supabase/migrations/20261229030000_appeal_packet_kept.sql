-- Backwards compatible: yes. Adds one column that nothing deployed reads or writes, empty on every row. No existing column, row,
-- function, index, policy or grant changes.
--
-- A bought appeal packet (backend/services/appealPacket.js) keeps the figures it was sold with, so its owner can download the same
-- PDF again after the county's next yearly file, or once the county is switched off. It holds what the PDF prints and no more: the
-- buyer's own home, and similar homes by parcel number, size, year and value (or sale), never an address or an owner's name.
-- The table is the server's alone (row level security with no policy, no grants), so the column is too.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."AppealPacketPurchase" ADD COLUMN packet jsonb;

COMMIT;
