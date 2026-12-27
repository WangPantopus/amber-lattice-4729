-- Backwards compatible: yes. One nullable column on an existing server-only table, no default, no row changed. A backend that
-- doesn't know it reads and writes links as before.
--
-- A link for one purpose can show only the Work pieces its maker chose (founder, 2026-12-18). Null: every piece the link may
-- show, as every link made before this. Otherwise { "ids": [piece ids], "saved_at": when the choice was saved }.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."ProfileShareLink"
  ADD COLUMN pieces jsonb CHECK (pieces IS NULL OR (jsonb_typeof(pieces) = 'object' AND jsonb_typeof(pieces->'ids') = 'array'));

COMMENT ON COLUMN public."ProfileShareLink".pieces IS
  'The Work pieces this link shows, chosen by its maker: { ids, saved_at }. Null: every piece the link may show.';
