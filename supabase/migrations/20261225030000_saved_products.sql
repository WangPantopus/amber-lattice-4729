-- Backwards compatible: yes. Adds the new table public."BusinessCatalogItemSave" (founder-approved 2026-12-24) and nothing else.
--
-- One row for each product or service of a business a person saved, for their own Saved (services/saved/savedList.js).
-- Only they see it: the business is told nothing. A business takes something off its page by archiving it, so the save
-- stays and says it isn't available any more; a row goes only with its person, or with an item deleted for good.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public."BusinessCatalogItemSave" (
  user_id     uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  item_id     uuid NOT NULL REFERENCES public."BusinessCatalogItem"(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, item_id)
);

ALTER TABLE public."BusinessCatalogItemSave" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."BusinessCatalogItemSave" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."BusinessCatalogItemSave" TO service_role;

CREATE INDEX IF NOT EXISTS business_catalog_item_save_newest_idx ON public."BusinessCatalogItemSave" (user_id, created_at DESC, item_id);
CREATE INDEX IF NOT EXISTS business_catalog_item_save_item_idx ON public."BusinessCatalogItemSave" (item_id);

COMMENT ON TABLE public."BusinessCatalogItemSave" IS 'A product or service of a business that a person saved, for their own Saved.';

COMMIT;
