-- Backwards compatible: yes. Additive only: four role-default rows for the permission the previous migration added,
-- defaulted or nullable columns with their CHECKs and indexes on "BusinessProfile", "BusinessCatalogItem",
-- "BusinessCatalogCategory" and "Review", two CHECKs that each accept one more value, one small helper function for
-- the search vector, and four new tables only the server reads. No existing column, row, function or policy changes. A backend from before this change
-- never reads the new columns or tables, every existing row passes the new and widened CHECKs (the new columns take
-- their defaults; no review has source 'order'), and an insert that omits the new columns still succeeds.
--
-- Wave D (catalog import, storefront orders, POS sync; spec section 3, founder decisions D1 to D3 of 2026-12-18):
--
--   1. orders.manage role defaults: admin, editor and staff hold it, viewers do not. Owners hold every permission in
--      code (ALL_PERMS). Counter staff can work the order queue without finance.view or catalog.manage.
--   2. "BusinessProfile".commerce_settings: the business's ordering settings (the server fills in what is absent).
--   3. "BusinessCatalogItem": whether an item can be ordered and how it is handed over, its option groups, its stock,
--      where it came from when a point-of-sale system supplied it, and a search vector over name, tags and description.
--      "BusinessCatalogCategory": where it came from, likewise.
--   4. "BusinessCustomer": a customer's first and latest feature may be 'catalog_order'.
--   5. Four tables, founder-approved, row-level security on, no client privileges:
--        "BusinessCatalogImportJob"    a catalog import waiting for the business's review
--        "BusinessOrder"               a storefront order and where it stands
--        "BusinessOrderItem"           its lines as they were when ordered
--        "BusinessCommerceConnection"  a business's link to Square, Shopify or Stripe Products (tokens encrypted by
--                                      the server before they are stored)
--   6. "Review".order_id: a review of a completed order, one an order.
--
-- No flag row: the founder ruled on 2026-12-18 that Wave D has no switch. What is built is on once its backend ships.
--
-- The generated search_tsv column rewrites "BusinessCatalogItem" once, under its lock; the table is small (a
-- business's catalog rows) and lock_timeout bounds the wait for the lock.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. Role defaults for orders.manage ──────────────────────────────────────

INSERT INTO public."BusinessRolePermission" (role_base, permission, allowed)
VALUES
  ('admin',  'orders.manage', true),
  ('editor', 'orders.manage', true),
  ('staff',  'orders.manage', true),
  ('viewer', 'orders.manage', false)
ON CONFLICT DO NOTHING;

-- ── 2. BusinessProfile ──────────────────────────────────────────────────────

ALTER TABLE public."BusinessProfile"
  ADD COLUMN IF NOT EXISTS commerce_settings jsonb NOT NULL DEFAULT '{}'::jsonb;
COMMENT ON COLUMN public."BusinessProfile".commerce_settings IS
  'Wave D: storefront ordering settings (ordering_enabled, prepaid_enabled, pay_at_pickup_enabled, pay_at_pickup_cap_cents, default_prep_minutes, accept_timeout_minutes, tax_rate_bps, pickup_instructions, pause_orders_until, auto_accept_prepaid, sms_alert_enabled, sms_alert_phone_e164). Absent keys take the server''s defaults. sms_alert_phone_e164 never leaves the server for a public reader.';

-- ── 3. BusinessCatalogItem and BusinessCatalogCategory ──────────────────────

/* An item's tags as one text, for its search vector. array_to_string is only STABLE (for element types whose text
   form follows a setting), which a generated column refuses; over text[] its answer never changes. */
CREATE OR REPLACE FUNCTION public.catalog_tags_text(p_tags text[])
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT coalesce(array_to_string(p_tags, ' '), '')
$function$;
REVOKE ALL ON FUNCTION public.catalog_tags_text(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.catalog_tags_text(text[]) TO service_role;

ALTER TABLE public."BusinessCatalogItem"
  ADD COLUMN IF NOT EXISTS is_orderable       boolean     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS fulfillment_modes  text[]      NOT NULL DEFAULT '{pickup}',
  ADD COLUMN IF NOT EXISTS modifiers          jsonb       NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS track_inventory    boolean     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS stock_quantity     integer,
  ADD COLUMN IF NOT EXISTS in_stock           boolean     NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS prep_minutes       integer,
  ADD COLUMN IF NOT EXISTS external_provider  text,
  ADD COLUMN IF NOT EXISTS external_id        text,
  ADD COLUMN IF NOT EXISTS external_variation_id text,
  ADD COLUMN IF NOT EXISTS external_version   text,
  ADD COLUMN IF NOT EXISTS last_synced_at     timestamptz,
  ADD COLUMN IF NOT EXISTS search_tsv         tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(name, '')), 'A') ||
    setweight(to_tsvector('english', public.catalog_tags_text(tags)), 'B') ||
    setweight(to_tsvector('english', coalesce(description, '')), 'C')
  ) STORED;

ALTER TABLE public."BusinessCatalogItem"
  DROP CONSTRAINT IF EXISTS bci_fulfillment_modes_check,
  ADD  CONSTRAINT bci_fulfillment_modes_check CHECK (
    fulfillment_modes <@ ARRAY['pickup', 'curbside', 'local_delivery']::text[]
  ),
  DROP CONSTRAINT IF EXISTS bci_stock_nonneg_check,
  ADD  CONSTRAINT bci_stock_nonneg_check CHECK (stock_quantity IS NULL OR stock_quantity >= 0),
  DROP CONSTRAINT IF EXISTS bci_external_provider_check,
  ADD  CONSTRAINT bci_external_provider_check CHECK (
    external_provider IS NULL OR external_provider IN ('square', 'shopify', 'stripe_products')
  );

CREATE UNIQUE INDEX IF NOT EXISTS idx_bci_external_unique
  ON public."BusinessCatalogItem" (business_user_id, external_provider, external_id, coalesce(external_variation_id, ''))
  WHERE external_provider IS NOT NULL AND external_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_bci_search_tsv
  ON public."BusinessCatalogItem" USING GIN (search_tsv)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_bci_orderable
  ON public."BusinessCatalogItem" (business_user_id, sort_order)
  WHERE status = 'active' AND is_orderable = true;

COMMENT ON COLUMN public."BusinessCatalogItem".modifiers IS
  'Wave D: option groups, [{ id, name, required, max_select, options: [{ id, name, price_delta_cents, external_id }] }]; at most 8 groups of 20 options, checked by the server.';
COMMENT ON COLUMN public."BusinessCatalogItem".stock_quantity IS
  'Wave D: units left when track_inventory is on. Never sent to a public reader (they get in_stock and low_stock).';

ALTER TABLE public."BusinessCatalogCategory"
  ADD COLUMN IF NOT EXISTS external_provider text,
  ADD COLUMN IF NOT EXISTS external_id text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_bcc_external_unique
  ON public."BusinessCatalogCategory" (business_user_id, external_provider, external_id)
  WHERE external_provider IS NOT NULL AND external_id IS NOT NULL;

-- ── 4. BusinessCustomer: 'catalog_order' as a first and latest feature ──────

ALTER TABLE public."BusinessCustomer" DROP CONSTRAINT IF EXISTS "BusinessCustomer_first_feature_check";
ALTER TABLE public."BusinessCustomer" ADD CONSTRAINT "BusinessCustomer_first_feature_check" CHECK (first_feature IN
  ('invoice', 'plan', 'booking', 'task', 'package', 'marketplace', 'quote', 'mail_coupon', 'catalog_order'));
ALTER TABLE public."BusinessCustomer" DROP CONSTRAINT IF EXISTS "BusinessCustomer_last_feature_check";
ALTER TABLE public."BusinessCustomer" ADD CONSTRAINT "BusinessCustomer_last_feature_check" CHECK (last_feature IN
  ('invoice', 'plan', 'booking', 'task', 'package', 'marketplace', 'quote', 'mail_coupon', 'catalog_order'));

-- ── 5. The four tables ──────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public."BusinessCatalogImportJob" (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_user_id  uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  actor_user_id     uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  lane              text NOT NULL CHECK (lane IN ('url', 'photo_vision', 'pdf', 'csv', 'template', 'pos_sync')),
  source_ref        text, -- sanitized URL hostname/path, filename, or template key (never raw photo bytes)
  detected_platform text, -- 'shopify' | 'woocommerce' | 'jsonld' | 'pdf' | 'claude_web' | 'claude_vision' | 'csv' | 'template' | 'square'
  status            text NOT NULL DEFAULT 'running'
                    CHECK (status IN ('running', 'ready_for_review', 'published', 'failed', 'expired')),
  progress_message  text,
  extracted_items   jsonb NOT NULL DEFAULT '[]'::jsonb,
  extracted_categories jsonb NOT NULL DEFAULT '[]'::jsonb,
  item_count        integer NOT NULL DEFAULT 0,
  published_count   integer NOT NULL DEFAULT 0,
  ai_tokens_used    integer NOT NULL DEFAULT 0,
  error_code        text,
  error_message     text,
  expires_at        timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  published_at      timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bcij_biz_created ON public."BusinessCatalogImportJob" (business_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bcij_expires ON public."BusinessCatalogImportJob" (expires_at) WHERE status IN ('ready_for_review', 'failed');

CREATE TABLE IF NOT EXISTS public."BusinessOrder" (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number         text NOT NULL, -- e.g. 'P-104' (unique per business per UTC day)
  business_user_id     uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  location_id          uuid REFERENCES public."BusinessLocation"(id) ON DELETE SET NULL,
  customer_user_id     uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  guest_email          text,
  guest_name           text,
  guest_token_hash     text,
  fulfillment_mode     text NOT NULL DEFAULT 'pickup'
                       CHECK (fulfillment_mode IN ('pickup', 'curbside', 'local_delivery')),
  payment_mode         text NOT NULL CHECK (payment_mode IN ('prepaid', 'pay_at_pickup')),
  status               text NOT NULL DEFAULT 'pending_payment' CHECK (status IN (
                         'pending_payment', 'placed', 'accepted', 'preparing',
                         'ready', 'completed', 'declined', 'cancelled', 'expired', 'no_show'
                       )),
  currency             text NOT NULL DEFAULT 'USD',
  subtotal_cents       integer NOT NULL CHECK (subtotal_cents > 0),
  discount_cents       integer NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  tax_cents            integer NOT NULL DEFAULT 0 CHECK (tax_cents >= 0),
  tip_cents            integer NOT NULL DEFAULT 0 CHECK (tip_cents >= 0),
  total_cents          integer NOT NULL CHECK (total_cents >= 0 AND total_cents = subtotal_cents - discount_cents + tax_cents + tip_cents),
  fee_basis            text CHECK (fee_basis IN ('pantopus', 'own')),
  way_in               text,
  payment_id           uuid REFERENCES public."Payment"(id) ON DELETE SET NULL,
  coupon_redemption_id uuid REFERENCES public."OfferRedemption"(id) ON DELETE SET NULL,
  prep_minutes         integer CHECK (prep_minutes IS NULL OR prep_minutes BETWEEN 1 AND 1440),
  ready_by_at          timestamptz,
  accept_deadline_at   timestamptz,
  sms_reminder_sent_at timestamptz,
  placed_at            timestamptz,
  accepted_at          timestamptz,
  accepted_by_user_id  uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  ready_at             timestamptz,
  completed_at         timestamptz,
  closed_at            timestamptz,
  customer_note        text CHECK (customer_note IS NULL OR char_length(customer_note) <= 300),
  decline_reason       text CHECK (decline_reason IS NULL OR char_length(decline_reason) <= 300),
  external_provider    text CHECK (external_provider IS NULL OR external_provider IN ('square', 'shopify')),
  external_order_id    text,
  external_sync_error  text,
  client_request_id    uuid NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bo_customer_or_guest CHECK (
    (customer_user_id IS NOT NULL AND guest_email IS NULL)
    OR (customer_user_id IS NULL AND guest_email IS NOT NULL AND payment_mode = 'prepaid')
  ),
  CONSTRAINT bo_not_self CHECK (customer_user_id IS NULL OR customer_user_id <> business_user_id),
  CONSTRAINT bo_request_once UNIQUE (business_user_id, client_request_id)
);
CREATE INDEX IF NOT EXISTS idx_bo_biz_status_created ON public."BusinessOrder" (business_user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bo_customer_created ON public."BusinessOrder" (customer_user_id, created_at DESC) WHERE customer_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_bo_accept_deadline ON public."BusinessOrder" (accept_deadline_at) WHERE status = 'placed';
CREATE INDEX IF NOT EXISTS idx_bo_guest_token ON public."BusinessOrder" (guest_token_hash) WHERE guest_token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_bo_payment ON public."BusinessOrder" (payment_id) WHERE payment_id IS NOT NULL;
-- The sweeper's read, every minute and across all businesses: checkouts nobody paid for, oldest first.
CREATE INDEX IF NOT EXISTS idx_bo_pending_created ON public."BusinessOrder" (created_at) WHERE status = 'pending_payment';
-- An order number names one order of a business on a UTC day (place_business_order hands them out under a lock; this
-- is what holds if anything else ever writes one). It also finds a day's orders when the next number is worked out.
CREATE UNIQUE INDEX IF NOT EXISTS idx_bo_number_per_day
  ON public."BusinessOrder" (business_user_id, ((created_at AT TIME ZONE 'UTC')::date), order_number);

CREATE TABLE IF NOT EXISTS public."BusinessOrderItem" (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id              uuid NOT NULL REFERENCES public."BusinessOrder"(id) ON DELETE CASCADE,
  catalog_item_id       uuid REFERENCES public."BusinessCatalogItem"(id) ON DELETE SET NULL,
  name_snapshot         text NOT NULL,
  kind_snapshot         text NOT NULL,
  unit_price_cents      integer NOT NULL CHECK (unit_price_cents >= 0),
  quantity              integer NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  selected_modifiers    jsonb NOT NULL DEFAULT '[]'::jsonb,
  modifiers_cents       integer NOT NULL DEFAULT 0 CHECK (modifiers_cents >= 0),
  line_total_cents      integer NOT NULL CHECK (line_total_cents = (unit_price_cents + modifiers_cents) * quantity),
  item_note             text CHECK (item_note IS NULL OR char_length(item_note) <= 200),
  stock_decremented     boolean NOT NULL DEFAULT false,
  external_item_id      text,
  external_variation_id text,
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_boi_order ON public."BusinessOrderItem" (order_id);
CREATE INDEX IF NOT EXISTS idx_boi_catalog_item ON public."BusinessOrderItem" (catalog_item_id) WHERE catalog_item_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public."BusinessCommerceConnection" (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_user_id      uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  provider              text NOT NULL CHECK (provider IN ('square', 'shopify', 'stripe_products')),
  merchant_external_id  text NOT NULL,
  external_location_id  text,
  shop_domain           text,
  access_token_enc      text, -- AES-256-GCM encrypted; NULL for stripe_products (uses StripeAccount)
  refresh_token_enc     text,
  token_expires_at      timestamptz,
  scopes                text[] NOT NULL DEFAULT '{}',
  sync_catalog          boolean NOT NULL DEFAULT true,
  sync_inventory        boolean NOT NULL DEFAULT true,
  push_orders           boolean NOT NULL DEFAULT false,
  sync_cursor           text,
  webhook_id            text,
  status                text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'needs_reauth', 'disconnected')),
  last_synced_at        timestamptz,
  last_sync_status      text,
  last_sync_error       text,
  connected_by_user_id  uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_user_id, provider)
);
CREATE INDEX IF NOT EXISTS idx_bcconn_provider_merchant ON public."BusinessCommerceConnection" (provider, merchant_external_id) WHERE status = 'active';

-- Only the server reads and writes these: row-level security on with no policy, and no client privileges.
ALTER TABLE public."BusinessCatalogImportJob" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."BusinessOrder" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."BusinessOrderItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."BusinessCommerceConnection" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."BusinessCatalogImportJob", public."BusinessOrder", public."BusinessOrderItem",
  public."BusinessCommerceConnection" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."BusinessCatalogImportJob", public."BusinessOrder", public."BusinessOrderItem",
  public."BusinessCommerceConnection" TO service_role;

-- ── 6. Review: a review of an order ─────────────────────────────────────────

ALTER TABLE public."Review"
  ADD COLUMN IF NOT EXISTS order_id uuid REFERENCES public."BusinessOrder"(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS review_order_uidx ON public."Review" (order_id) WHERE order_id IS NOT NULL;

-- One source, and only its own id (which goes when what it was for is deleted).
ALTER TABLE public."Review" DROP CONSTRAINT IF EXISTS review_source_fields;
ALTER TABLE public."Review" ADD CONSTRAINT review_source_fields CHECK (
  source IN ('gig', 'invoice', 'booking', 'quote', 'plan', 'package', 'order')
  AND (gig_id IS NOT NULL) = (source = 'gig')
  AND (invoice_id IS NULL OR source = 'invoice') AND (booking_id IS NULL OR source = 'booking')
  AND (quote_id IS NULL OR source = 'quote') AND (plan_request_id IS NULL OR source = 'plan')
  AND (package_credit_id IS NULL OR source = 'package') AND (order_id IS NULL OR source = 'order'));

COMMIT;
