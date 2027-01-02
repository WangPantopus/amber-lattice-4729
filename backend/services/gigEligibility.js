/**
 * Who may post, bid on or take an open task (launch key `open_gigs`; the founder, December 23, 2026). The same two
 * rules Real-World Dispatch has:
 *
 *  1. Adults only. A date of birth, or a home's record of the person as a child or a teen, that says younger always
 *     refuses. With neither a date of birth nor the one-time "I'm 18 or older" (services/adultAttestation.js) the
 *     refusal is ADULT_CONFIRM_NEEDED, and the apps ask once (POST /api/money/adult-confirm) and send the request again.
 *  2. Work a licence covers goes only to the owner of a business whose own licence for that work is in force in the
 *     registries (dispatch/candidates.licenceForAll). A task needs one when its category is a licensed trade, its words
 *     name one (dispatch/trades.js), or its poster asked for one.
 *
 * Each check answers null (go ahead) or { status, body } to send. A read that fails answers 503, never "go ahead".
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const trades = require('./dispatch/trades');
const { adultStatus } = require('./adultAttestation');
const { listedAsMinor } = require('./dispatch/homes');
const { licenceForAll } = require('./dispatch/candidates');
const { canonicalGigCategory } = require('./magicTaskService');
const { accountOf, isRejected, REFUSED } = require('./payoutSetup');

const refuse = (status, code, error) => ({ status, body: { error, code } });
const TOO_YOUNG = refuse(403, 'AGE_NOT_ELIGIBLE', 'Tasks are for people 18 and older.');
const UNAVAILABLE = refuse(503, 'ELIGIBILITY_UNAVAILABLE', "We couldn't check this right now. Please try again.");

// The task categories that name a kind of work in dispatch/trades.js. No registry we read lists home inspectors, so
// nobody can be shown to hold that licence yet.
const CATEGORY_TRADES = {
  Plumbing: 'plumbing',
  Electrical: 'electrical',
  HVAC: 'hvac',
  Roofing: 'roofing',
  'General Contractor': 'structural',
  'Home Inspector': 'home_inspector',
  'Painting Pro': 'painting',
  Flooring: 'flooring',
  'Landscaping Pro': 'landscaping',
};
const LICENSED_CATEGORIES = new Set(['Plumbing', 'Electrical', 'HVAC', 'Roofing', 'General Contractor', 'Home Inspector']);

// Everyday help whose titles name fixtures without being work on them ("Clean the kitchen and toilets", "Pick up a
// ceiling fan"): here only words for the regulated work itself count.
const EVERYDAY_CATEGORIES = new Set([
  'Cleaning', 'Moving', 'Pet Care', 'Child Care', 'Tutoring', 'Photography', 'Cooking', 'Delivery', 'Event Help',
  'Errands', 'Grocery Pickup',
]);

// The category can be broad or out of date. A home inspection still
// requires the individual credential, even as part of another job.
function asksForHomeInspection(gig) {
  const fields = [gig.category, gig.title, gig.description, gig.scope_description, gig.license_type]
    .filter(value => typeof value === 'string')
    .map(value => value.normalize('NFKC').toLowerCase().replace(/\p{Cf}/gu, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ').trim())
    .filter(Boolean);

  function namesInspection(text) {
    // Setting a time around an inspection and transporting the inspector's
    // equipment or a completed report do not ask the helper to inspect.
    const work = text
      .replace(/\b(?:before|after|ahead of|prior to) (?:(?:a|an|the|my|our) )?(?:home|house|property) inspection\b/g, ' ')
      .replace(/\b(?:deliver|bring|pick up|drop off|mail|send) (?:(?:a|the|my|our|completed|existing) ){0,2}(?:home|house|property) inspection reports?\b/g, ' ')
      .replace(/\b(?:deliver|move|bring|pick up|drop off) (?:the )?(?:boxes|tools|gear|equipment) (?:for|from|to) the (?:home|house|property) inspector\b/g, ' ');
    return /\b(?:home|house|property) ?inspect(?:ions?|ors?)\b/.test(work)
      || /\b(?:inspect(?:ing)?|inspection of) (?:(?:my|our|this|the|a|new) ){0,2}(?:home|house|property)\b/.test(work);
  }

  // Match split requests too, without letting an adjacent field turn a
  // standalone request into one of the incidental references above.
  return fields.some(namesInspection) || namesInspection(fields.join(' '));
}

/**
 * The licences a task needs: null for none, else trade keys (a null key is "a contractor's licence of any trade", for
 * a poster who asked for a licence without naming one we know).
 */
function licencesNeeded(gig) {
  const category = canonicalGigCategory(gig.category) || null;
  const trade = CATEGORY_TRADES[category] || null;
  const named = new Set([
    ...trades.regulatedWorkNamed(gig.title, gig.description),
    ...(EVERYDAY_CATEGORIES.has(category) ? [] : trades.regulatedTradesNamed(gig.title)),
  ]);
  if (LICENSED_CATEGORIES.has(category)) named.add(trade);
  if (asksForHomeInspection(gig)) named.add('home_inspector');
  if (gig.requires_license) {
    for (const key of trades.regulatedTradesNamed(gig.license_type)) named.add(key);
    if (named.size === 0) named.add(trade);
  }
  return named.size ? [...named] : null;
}

/**
 * For what needs no confirmation (a question about a task, a new conversation about one): the refusal when we know this
 * person is younger, else null. Somebody whose age we don't know isn't asked anything.
 */
async function minorRefusal(userId) {
  try {
    const [status, young] = await Promise.all([adultStatus(userId), listedAsMinor(userId)]);
    return status.ineligible || young ? TOO_YOUNG : null;
  } catch (err) {
    logger.warn('gig.adult_check_failed', { userId, error: err.message });
    return UNAVAILABLE;
  }
}

/** Null when this person is an adult, else the refusal. `doing` finishes "Confirm you're 18 or older to …". */
async function adultRefusal(userId, doing) {
  try {
    const [status, young] = await Promise.all([adultStatus(userId), listedAsMinor(userId)]);
    if (status.ineligible || young) return TOO_YOUNG;
    if (status.attestedAt) return null;
    const { data: user, error } = await supabaseAdmin.from('User').select('date_of_birth').eq('id', userId).maybeSingle();
    if (error) throw error;
    return user?.date_of_birth ? null : refuse(403, 'ADULT_CONFIRM_NEEDED', `Confirm you're 18 or older to ${doing}.`);
  } catch (err) {
    logger.warn('gig.adult_check_failed', { userId, error: err.message });
    return UNAVAILABLE;
  }
}

/** Whether this person owns a business licensed for every one of these trades. */
async function ownsLicensedBusiness(userId, needed) {
  const { data, error } = await supabaseAdmin.from('BusinessTeam').select('business_user_id')
    .eq('user_id', userId).eq('role_base', 'owner').eq('is_active', true).limit(20);
  if (error) throw error;
  const licences = await Promise.all((data || []).map((row) => licenceForAll(row.business_user_id, needed)));
  return licences.some((licence) => licence.active);
}

/** Null when the task needs no licence, or this person owns a business that holds it; else the refusal. */
async function licenceRefusal(userId, gig) {
  const needed = licencesNeeded(gig);
  if (!needed) return null;
  // A contractor registry match cannot verify the individual inspector.
  if (needed.includes('home_inspector')) {
    return refuse(403, 'LICENSE_REQUIRED', 'A verified individual home inspector license is required for this work.');
  }
  try {
    if (await ownsLicensedBusiness(userId, needed)) return null;
  } catch (err) {
    logger.warn('gig.licence_check_failed', { userId, gigId: gig.id, error: err.message });
    return UNAVAILABLE;
  }
  return refuse(403, 'LICENSE_REQUIRED',
    'This work needs a license. Only the owner of a business whose license for it is on file with Pantopus can take it.');
}

/** Null when this person may bid on or take the task, else the refusal (age first). */
async function takeRefusal(userId, gig, doing = 'bid on tasks') {
  return (await adultRefusal(userId, doing)) || licenceRefusal(userId, gig);
}

/**
 * Whether this person can ever be paid out, before they offer on a paid task or take one. No account, or a setup that isn't
 * finished, is no reason: the money waits in their wallet and they are asked once they were picked (services/payoutSetup.js).
 * Only whom Stripe has refused is. reserve_instant_gig asks the same. The poster never reads any of it. The code is its own: the
 * apps answer `payout_required` with the way to a bank account, which wouldn't help this person.
 */
async function payeeRefusal(userId) {
  try {
    return isRejected(await accountOf(userId)) ? refuse(403, 'payout_refused', REFUSED.join(' ')) : null;
  } catch (err) {
    logger.warn('gig.payee_check_failed', { userId, error: err.message });
    return UNAVAILABLE;
  }
}

/** The columns of a Gig that licenceRefusal reads. */
const LICENCE_COLUMNS = 'category, description, scope_description, requires_license, license_type';

module.exports = { adultRefusal, minorRefusal, licenceRefusal, takeRefusal, payeeRefusal, licencesNeeded, LICENCE_COLUMNS };
