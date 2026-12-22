-- Backwards compatible: yes. Adds the new table public."LiveCard" (founder-approved 2026-12-21) and nothing else.
--
-- One row for each live card a phone is showing: an iPhone's Live Activity, or an Android phone's ongoing notification,
-- about one pickup order or one task. The phone adds the row when it puts the card up, with the token that reaches that
-- card; services/liveCards.js sends each step to it and takes the row away when the card is over, when the person signs
-- out on that phone, or when the token is dead. `state_key` is what the card was last told, so nothing is sent twice.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public."LiveCard" (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  device_id   text NOT NULL CHECK (char_length(device_id) BETWEEN 1 AND 64),
  platform    text NOT NULL CHECK (platform IN ('ios', 'android')),
  kind        text NOT NULL CHECK (kind IN ('order', 'task')),
  subject_id  uuid NOT NULL,
  token       text NOT NULL CHECK (char_length(token) BETWEEN 1 AND 4096),
  state_key   text,
  sent_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT live_card_one_per_phone UNIQUE (device_id, kind, subject_id)
);

ALTER TABLE public."LiveCard" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."LiveCard" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."LiveCard" TO service_role;

CREATE INDEX IF NOT EXISTS live_card_subject_idx ON public."LiveCard" (kind, subject_id);
CREATE INDEX IF NOT EXISTS live_card_user_device_idx ON public."LiveCard" (user_id, device_id);
CREATE INDEX IF NOT EXISTS live_card_updated_idx ON public."LiveCard" (updated_at);

COMMENT ON TABLE public."LiveCard" IS 'A live card a phone is showing about one pickup order or task, and the token that reaches it.';

COMMIT;
