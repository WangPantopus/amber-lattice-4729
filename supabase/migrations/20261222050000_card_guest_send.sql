-- Backwards compatible: yes. One index and a wider type check: no table, column, function, trigger, policy or grant
-- changes, and every existing row passes. The release applies migrations first; an older backend never writes the new
-- events or looks a card up this way.
--
-- A card made before signing up (December 21, 2026; featureFlags cardGuestSendEnabled) is a card by link like any other,
-- in "Mail" with no sender account. Its link is short, pantopus.com/c/<code>, and the row keeps only the code's hash
-- (escrow_claim_token_hash), as for every link; the index finds the card a code names without a scan. It is partial, so
-- it holds only mail that waits, or waited, on a link.
--
-- The steps before a card is sent are counted too, so a day with no cards sent can be read: whether anyone looked, wrote,
-- reached the table or shared their link (browser beacons with an anonymous id), and whether a shared link was opened or
-- a card reported (recorded by the server). Counts only: no name, address, note, picture or id of a card.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS idx_mail_escrow_claim_token_hash
  ON public."Mail" (escrow_claim_token_hash)
  WHERE escrow_claim_token_hash IS NOT NULL;

ALTER TABLE public."FunnelEvent" DROP CONSTRAINT funnelevent_type_check;
ALTER TABLE public."FunnelEvent" ADD CONSTRAINT funnelevent_type_check CHECK (
  event_type IN (
    't0_preview_viewed', 't0_aha_viewed', 't0_share_clicked',
    't0_wall_viewed', 'register_started', 't1_account_created',
    'session_open', 'reminder_sent', 'reminder_action', 'suggestion_decision',
    'plan_viewed', 'plan_created', 'plan_requested', 'plan_accepted',
    'plan_attended', 'plan_hosted_again', 'plan_share_opened',
    'pulse_helpful_marked', 'pulse_follow',
    'plan_invited', 'plan_invite_joined',
    'plan_open_link_made', 'plan_guest_answered', 'plan_guest_let_in', 'plan_bring_claimed', 'plan_occasion_started',
    'plan_deal_set', 'plan_deal_unlocked', 'plan_deal_short', 'plan_paid', 'plan_check_sent', 'plan_check_paid',
    'plan_tip_paid',
    'card_sent', 'card_taken_back', 'card_page_seen', 'card_code_sent', 'card_claimed', 'card_reply_sent',
    'card_passed_on',
    'around_you_opened',
    't0_record_opened', 't0_ask_opened', 't0_end_reached',
    'card_door_viewed', 'card_write_started', 'card_table_reached', 'card_link_shared', 'card_opened', 'card_reported'
  )
);
COMMIT;
