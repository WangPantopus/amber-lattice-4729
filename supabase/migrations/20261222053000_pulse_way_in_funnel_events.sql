-- Backwards compatible: yes. No table, column or index changes; the funnel's type check is widened with five Pulse events
-- (every existing row passes). Deployed backends never accept them; the new backend accepts them only after this
-- migration (the release applies migrations first).
--
-- Pulse, the way in (founder, December 21, 2026): how people open the list and how a post gets made are counted, so a
-- change to either can be judged. All five are app and browser beacons from a signed-in person (POST
-- /api/hub/funnel-events). Counts only: no words, place or id of a post.
--   pulse_list_opened   the list was opened: by a swipe, its header, or the size kept from last time
--   pulse_post_started  a Moment or a Post was chosen from Pulse's +
--   pulse_post_refused  Post was pressed and something was still missing
--   pulse_post_left     it was closed without posting, and at which step
--   pulse_post_sent     it was posted
--
-- The card_door_viewed … card_reported events are the Christmas cards' own (20261222050000_card_guest_send.sql), kept here
-- so neither migration takes the other's away.
BEGIN;
SET LOCAL lock_timeout = '5s';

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
    'card_door_viewed', 'card_write_started', 'card_table_reached', 'card_link_shared', 'card_opened', 'card_reported',
    'pulse_list_opened', 'pulse_post_started', 'pulse_post_refused', 'pulse_post_left', 'pulse_post_sent'
  )
);
COMMIT;
