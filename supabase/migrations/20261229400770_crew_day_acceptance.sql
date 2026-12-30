-- Backwards compatible: yes
-- PROPOSAL, not applied anywhere. V3.3 step 1, the free part: the shared pool (F1) and "Works for me" (F2).
-- Additive: one new table and one index. Nothing that exists changes its meaning, and an older server never reads either.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- One home's yes to one offer. It books nothing, holds nothing and promises nothing. An offer's terms never change (another
-- offer is another row), so a yes is always to exactly these terms.
CREATE TABLE public."CrewDayAcceptance" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id uuid NOT NULL REFERENCES public."CrewDayProposal"(id) ON DELETE CASCADE,
  -- The request through which this home is in the pool: its own, or the one it counted itself in on. Two requests on one street
  -- are one pool, so it needn't be the request the offer was sent to.
  request_id uuid NOT NULL REFERENCES public."CrewDay"(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  home_id uuid NOT NULL,
  address_key text NOT NULL CHECK (char_length(address_key) BETWEEN 1 AND 240),
  -- The price it said yes to: an option of the offer, or the crew's own price for this home. Only 'listed' and 'approved' count.
  option_id text CHECK (option_id IS NULL OR char_length(option_id) <= 40),
  price_state text NOT NULL DEFAULT 'listed' CHECK (price_state IN ('listed', 'asked', 'quoted', 'approved')),
  price_cents integer CHECK (price_cents IS NULL OR price_cents BETWEEN 1 AND 10000000),
  quoted_by uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  quoted_at timestamptz,
  first_choice boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- By person and home, as in "CrewDayInterest": two residents each have a voice, neither learns of the other, and one home is
  -- counted once, by address_key.
  CONSTRAINT crew_day_acceptance_once UNIQUE (proposal_id, user_id, address_key),
  CONSTRAINT crew_day_acceptance_price CHECK ((price_state = 'asked') = (price_cents IS NULL))
);
-- One first choice for a home, among all offers.
CREATE UNIQUE INDEX crew_day_acceptance_first_idx ON public."CrewDayAcceptance" (request_id, user_id, address_key) WHERE first_choice;
CREATE INDEX crew_day_acceptance_user_idx ON public."CrewDayAcceptance" (user_id);

ALTER TABLE public."CrewDayAcceptance" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."CrewDayAcceptance" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."CrewDayAcceptance" TO service_role;

-- Whether a home has its visit already, and so isn't in the pool, is read from its visits by address.
CREATE INDEX crew_day_booking_address_idx ON public."CrewDayBooking" (address_key) WHERE address_key IS NOT NULL;

COMMIT;
