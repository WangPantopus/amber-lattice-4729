'use strict';

/**
 * Sending a free note to a business's own customers and followers (Wave E, E-PR2).
 *
 * A customer note costs nothing, so it has no funding step: sending it locks the draft and schedules it for the next
 * morning round. A business may send two in any 30 days, to at most 500 people. Each person keeps the same opt-outs
 * as for any offer (ads off, or this business blocked), and can stop the business from the note itself.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { nextRound, FALLBACK_TIME_ZONE } = require('../mailDelivery');
const { validTimezone } = require('../../utils/timezone');
const campaigns = require('./campaigns');
const reach = require('./reach');
const dispatch = require('./dispatch');
const moderation = require('../campaignMoney/moderation');
const C = require('./constants');

const { CampaignError } = campaigns;

async function sendNote(business, campaignId, now = new Date()) {
  const saved = await campaigns.loadCampaign(business.id, campaignId);
  if (saved.audience_mode !== 'own_customers') {
    throw new CampaignError(400, 'CAMPAIGN_NOT_A_NOTE', 'Only a customer note is sent free. A neighborhood campaign is funded first.');
  }
  if (saved.status !== 'draft') throw new CampaignError(409, 'CAMPAIGN_LOCKED', 'This note was already sent.');
  const limitReached = () => new CampaignError(429, 'NOTE_LIMIT_REACHED',
    `You can send ${C.NOTE_SENDS_PER_WINDOW} notes in ${C.NOTE_WINDOW_DAYS} days. You can send another soon.`);
  if (await reach.noteSendsInWindow(business.id, now) >= C.NOTE_SENDS_PER_WINDOW) throw limitReached();
  // Counted before their own opt-outs, which the business is never told of (reach.js); delivery leaves those out.
  const recipients = await reach.knownPeople(business.id);
  if (recipients.length === 0) {
    throw new CampaignError(400, 'NOTE_NO_RECIPIENTS', 'No customers or followers to send to yet.');
  }

  // Content gate (EG3): free customer notes pass the same words/picture check as funded campaigns before going out.
  const verdict = await moderation.checkCreative(saved);
  if (verdict.status === 'rejected') {
    throw new CampaignError(422, 'CAMPAIGN_CREATIVE_REJECTED', "This note didn't pass our content check. Change its words or its photo and try again.");
  }
  if (verdict.status === 'unchecked') {
    throw new CampaignError(503, 'MODERATION_UNAVAILABLE', "We couldn't check this note right now. Please try again in a few minutes.");
  }

  // A draft whose morning has passed goes out on the next one, and stays valid for as long as it was going to.
  // `sent_to`: what the business may be told of who got it (campaigns.js), counted before their own opt-outs.
  const fields = { status: 'scheduled', updated_at: now.toISOString(), creative_payload: { ...saved.creative_payload, sent_to: recipients.length } };
  if (new Date(saved.starts_at) <= now) {
    const zone = validTimezone(saved.creative_payload?.time_zone) || FALLBACK_TIME_ZONE;
    const startsAt = nextRound(zone, now);
    const length = new Date(saved.ends_at).getTime() - new Date(saved.starts_at).getTime();
    fields.starts_at = startsAt.toISOString();
    fields.ends_at = new Date(startsAt.getTime() + Math.max(length, 24 * 60 * 60 * 1000)).toISOString();
  }
  const { data: locked, error } = await supabaseAdmin.from('AdCampaign').update(fields)
    .eq('id', campaignId).eq('business_user_id', business.id).eq('status', 'draft').eq('updated_at', saved.updated_at)
    .select(campaigns.CAMPAIGN_COLUMNS).maybeSingle();
  if (error) throw new Error(error.message);
  if (!locked) {
    // Only the words and photo that were checked go out.
    const current = await campaigns.loadCampaign(business.id, campaignId);
    if (current.status === 'draft') throw new CampaignError(409, 'CAMPAIGN_CHANGED', 'This note was changed while it was being sent. Look it over and send it again.');
    throw new CampaignError(409, 'CAMPAIGN_LOCKED', 'This note was already sent.');
  }

  // Two notes sent at the same moment could both have passed the check above: the later one goes back to a draft.
  if (await reach.noteSendsInWindow(business.id, now) > C.NOTE_SENDS_PER_WINDOW) {
    await supabaseAdmin.from('AdCampaign').update({ status: 'draft', updated_at: new Date().toISOString() })
      .eq('id', campaignId).eq('status', 'scheduled');
    throw limitReached();
  }

  const scheduled = await dispatch.scheduleCampaignDispatch(campaignId, { now });
  return {
    campaign: campaigns.view({ ...locked, status: scheduled.ok ? scheduled.status : locked.status }),
    recipients: recipients.length,
    sends_left: Math.max(0, C.NOTE_SENDS_PER_WINDOW - await reach.noteSendsInWindow(business.id, now)),
  };
}

module.exports = { sendNote };
