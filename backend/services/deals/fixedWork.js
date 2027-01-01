'use strict';

/**
 * Which work is fixed well enough that Pantopus may agree on it with nobody looking: a helper's automatic yes (accept.js) and the automatic booking of a helper
 * (docs/product/deal-agent/21-hiring-hold-contract.md, section 3). Both know the same words from here. What only words can tell can't be asked in the database: there the key of what a
 * task says stands for it (gig_read_key), since the same words give the same answer.
 */

const gigEligibility = require('../gigEligibility');
const gigPriceRules = require('../gigPriceRules');
const scope = require('./scope');

// Somebody looks after a child: that is read before it is promised.
const NEVER = ['Child Care'];
const CHILDREN = /\b(?:child(?:ren|care)?|kids?|toddlers?|bab(?:y|ies|ysit\w*)|infants?|newborns?)\b/i;
// The same for anybody else who needs somebody with them. There is no kind of work for it, so its words say it.
const PEOPLE = /\b(?:caregiv\w*|(?:elder|senior|respite|companion|home) care|elderly|(?:look|looking) after (?:my|our|his|her|their|an?) (?:elderly |old |sick |disabled )?(?:mother|mom|mum|father|dad|parents?|grand\w+|husband|wife|partner|brother|sister|son|daughter|person|man|woman))\b/i;
const CARED_FOR = ['child', 'elder'];

const said = (value) => (Array.isArray(value) ? value.length > 0 : Boolean(value && String(value).trim() && !['none', 'one_time', 'once'].includes(String(value).trim().toLowerCase())));
// What an older or another composer asks beside the list. Empty, "no", and one person say nothing.
const NOTHING = ['', 'no', 'none', 'n/a', 'na', 'not needed', '1', 'false'];
function asks(value) {
  if (value == null || value === false || value === 0 || value === 1) return false;
  if (Array.isArray(value)) return value.some(asks);
  if (typeof value === 'object') return Object.values(value).some(asks);
  return typeof value !== 'string' || !NOTHING.includes(value.trim().toLowerCase());
}
const DETAILS = ['scope_description', 'logistics_details', 'items', 'care_details', 'event_details', 'remote_details', 'urgent_details', 'pickup_address', 'dropoff_address'];
/** What its words ask for and its list doesn't: the items of that kind of work, in their order. */
function unsaid(gig, text) {
  const listed = new Set((Array.isArray(gig.requirements) ? gig.requirements : []).map((item) => item.key));
  return scope.catalogue(gig.category, text).items.filter((item) => item.picked && !listed.has(item.key));
}

// Words in the task itself that ask for more than the list.
const ASKS = /\b(?:must|have to|has to|need(?:s|ed)? to|you(?:['’]ll| will)? need|needed|requir\w*|please|bring|supply|also|plus|insur\w*|waivers?|sign(?:ed|ing)?|licen[cs]\w*|permits?|certif\w*|experienc\w*|references?|background|every|weekly|daily|monthly|each|recurring|ongoing|regular(?:ly)?|(?:two|three|four|five|[2-9]) (?:people|persons|helpers|men|women|guys|workers|movers|of you)|team|\d+[- ]?(?:year|yr|month)s?[- ]?olds?|sons?|daughters?|grand\w+|mother|father|mom|dad|elderly|disab\w*|wheelchair|pets?|dogs?|cats?|medic\w*|driv(?:e|ing)|ladders?|roofs?|gutters?|chemicals?|asbestos|mold|cash|tips?|deposit|unless|only if|if you)\b/i;
// Any other wording may limit the work. The poster decides, even for a very short message.
const isToRead = (text) => {
  const words = String(text ?? '').trim();
  return words !== '' && !/^happy to help[!.]?$/i.test(words);
};
/** The same of an offer: what it says, and a time in words where it names no hours. */
const saysMore = (bid) => isToRead(bid.message) || (!bid.starts_at && Boolean(String(bid.proposed_time || '').trim()));

const LINES = {
  BUSINESS: 'For a business you book yourself.',
  NEED_NOW: 'The first person who accepts gets this one, so there is nothing for me to book.',
  LICENSED: 'This work needs a license. You choose who does it.',
  HOURLY: 'I only book one price for the whole job.',
  REPEATS: 'I book one visit, not a job that repeats.',
  CARE: 'You choose who looks after somebody.',
  OPEN_ENDED: 'Something about this job is still open, so I can’t know the whole price.',
  NO_TIME: 'Say which day, and about how long it takes.',
  PLACE: 'I can only book for your own verified home, or for work that needs no visit.',
};
const no = (code, line = LINES[code]) => ({ code, line });

/**
 * Why nobody is ever booked for this task by itself: { code, line }, or null. `gig`: its whole row. `posterId`: whose instruction it is. `homes`: the homes that are theirs, verified. Asked when the
 * sheet opens, so that they read it before and not after, and again right before the bank. Pure.
 */
function whyNever(gig, { posterId, homes }) {
  const text = `${gig.title || ''} ${gig.description || ''}`;
  if (gig.user_id !== posterId) return no('BUSINESS');
  if (gigPriceRules.priceStyle(gig) === 'need_now') return no('NEED_NOW');
  if (gigEligibility.licencesNeeded(gig)) return no('LICENSED');
  if (gig.pay_type === 'hourly') return no('HOURLY');
  if (said(gig.recurrence) || said(gig.schedule_pattern)) return no('REPEATS');
  if (NEVER.includes(scope.catalogue(gig.category).category) || CHILDREN.test(text) || PEOPLE.test(text) || CARED_FOR.includes(gig.care_details?.careType)) return no('CARE');
  // (The details of looking after a pet are said, and don't make a price uncertain.)
  if (DETAILS.some((key) => key !== 'care_details' && asks(gig[key])) || gig.requires_insurance || gig.deposit_required) return no('OPEN_ENDED');
  // The special instructions too: no helper reads those before the booking.
  const [missing] = unsaid(gig, `${text} ${gig.special_instructions || ''}`);
  if (missing) return no('SCOPE_UNSAID', `Your description mentions ${missing.noun.replace(/^(?:the|an?|all the|their) /, '')}, and your list doesn’t. Add it, and I can book.`);
  // Nothing is listed for a kind of work that has a list: then nobody has agreed on what the job is.
  if (!(Array.isArray(gig.requirements) && gig.requirements.length) && scope.catalogue(gig.category).items.length) return no('SCOPE_UNSAID', 'Say what the job includes, so that everybody offers the same. Then I can book.');
  if (!(gig.scheduled_start || gig.time_window_start) || !(Number(gig.estimated_duration) > 0)) return no('NO_TIME');
  if (gig.task_format !== 'remote' && !(gig.origin_home_id && homes.includes(gig.origin_home_id))) return no('PLACE');
  return null;
}

module.exports = { ASKS, isToRead, saysMore, NEVER, CHILDREN, DETAILS, said, asks, unsaid, whyNever };
