'use strict';

/**
 * A business's own pause: everything Pantopus gets ready by itself, or with a model, for that business stops for the whole team
 * until somebody resumes it. One time on the business's profile row (`assistant_paused_at`). A person's "Pause all"
 * (pauses.js) is theirs and goes with them; neither asks the other.
 *
 * Whatever works for a business asks `businessPaused` when it starts and again right before it acts. Orders, bookings,
 * payments, paid mail and the notices about them are no help from Pantopus: they never ask, and go on.
 *
 * Nothing is made up for afterwards: what came due while it was paused is over (`missedByPause`).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { audit } = require('../businessActing');
const { businessClock } = require('../businessMoney/shared');
const { inZone, iso, monthDay } = require('./plainTimes');

/** Whoever may change the business's page may pause its help, and resume it. */
const PAUSE_PERMISSION = 'profile.edit';
const PROFILE = 'BusinessProfile';
const GOES_ON = 'Orders, bookings, payments and the notices about them go on.';

/** What a yes, a question or a file gets while it is paused, with the way to do it by hand. */
const pausedWords = (byHand) => `Pantopus’s help is paused for this business, so nothing was done. ${byHand} Anyone who may edit the business’s page can resume it there.`;

/** { paused, resumed }: the times, or null. Throws when it can't be read: nobody may take that for "not paused". */
async function read(businessId) {
  const { data, error } = await supabaseAdmin.from(PROFILE).select('assistant_paused_at, assistant_resumed_at').eq('business_user_id', businessId).maybeSingle();
  if (error) throw new Error(`Business pause read failed: ${error.message}`);
  return { paused: data?.assistant_paused_at || null, resumed: data?.assistant_resumed_at || null };
}

/** Whether this business has paused Pantopus's help, read now. Throws when it can't be read. */
const businessPaused = async (businessId) => Boolean((await read(businessId)).paused);

/** The same for work that came due at `dueAt`: also when the pause ended only after that. */
async function missedByPause(businessId, dueAt) {
  const { paused, resumed } = await read(businessId);
  return Boolean(paused) || Boolean(resumed && Date.parse(resumed) >= Date.parse(dueAt));
}

const listed = (words, last = 'and') => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} ${last} ${words[words.length - 1]}`);

/** What the pause stops here, by the switches as they are for this business and this person. */
async function whatStops(businessId, user) {
  const { isFeatureEnabled } = require('../featureFlagService');
  const local = require('../gig/localRequests');
  const [suggests, writes, shows] = await Promise.all([
    isFeatureEnabled(require('./visitProposals').SWITCH, user),
    require('../businessInsights').v2On(businessId),
    local.isOn(user).then(async (on) => on && local.choiceOf(await local.profileOf(businessId).catch((err) => {
      if (err.statusCode === 404) return null;
      throw err;
    })).on),
  ]);
  return [
    'answering in Ask',
    suggests ? 'suggesting other times for visits' : null,
    'reading photos, PDFs and websites for your catalog',
    writes ? 'writing the letter about your business' : null,
    shows ? 'showing your team new tasks near you' : null,
  ].filter(Boolean);
}

/** What the settings of the three apps show, in the same words. */
async function setting(businessId, user) {
  const [{ paused }, stops, zone] = await Promise.all([read(businessId), whatStops(businessId, user), businessClock(businessId)]);
  const since = paused ? inZone(paused, zone) : null;
  return {
    paused: paused ? { since: iso(paused), line: `Paused since ${monthDay(since, inZone(new Date(), zone))}, for everyone on the team. Pantopus isn’t ${listed(stops, 'or')}. ${GOES_ON}` } : null,
    line: `Pantopus helps here by ${listed(stops)}. You can pause all of it for everyone on the team.`,
    question: { title: 'Pause everything?', text: `Pantopus stops ${listed(stops)}, for everyone on the team. ${GOES_ON} When you resume, nothing is sent late.` },
  };
}

/**
 * Pause or resume, whoever presses first: pausing again keeps the first time, and resuming twice changes nothing more.
 * Throws when the business isn't as asked afterwards, unless a colleague changed it back meanwhile.
 */
async function setPaused(businessId, actorUserId, paused) {
  const now = new Date().toISOString();
  const change = supabaseAdmin.from(PROFILE).update(paused ? { assistant_paused_at: now } : { assistant_paused_at: null, assistant_resumed_at: now }).eq('business_user_id', businessId);
  const { data, error } = await (paused ? change.is('assistant_paused_at', null) : change.not('assistant_paused_at', 'is', null)).select('business_user_id');
  if (error) throw new Error(`Business pause failed: ${error.message}`);
  if (data.length) {
    await audit({ businessUserId: businessId, actorUserId, action: paused ? 'assistant.paused' : 'assistant.resumed', targetType: 'Business', targetId: businessId });
    logger.info('business_pause.changed', { businessId, actorUserId, paused });
  } else if (paused && !(await businessPaused(businessId))) {
    // No profile row to keep it on: never said to be paused when it isn't.
    const { data: row, error: unread } = await supabaseAdmin.from(PROFILE).select('business_user_id').eq('business_user_id', businessId).maybeSingle();
    if (unread || !row) throw new Error('Business pause failed: no profile');
  }
}

module.exports = { PAUSE_PERMISSION, pausedWords, businessPaused, missedByPause, setting, setPaused };
