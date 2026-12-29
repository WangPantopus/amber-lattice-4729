'use strict';

/**
 * Whether the app that asks has the right words about money (docs/product/crew-day/README.md). Apps that are installed keep their
 * own sentences, and some of them are wrong for the days opened since the pilot began: who collects the sales tax, for one.
 *
 *  - A client sends `X-Crew-Day-Money: 1` with every Crew Day call from the very change on that corrects its last sentence. No
 *    mark, or any other, counts as not corrected.
 *  - THE MARK SAYS ONLY THAT AN APP'S WORDS ARE RIGHT. Anybody can send it, so it protects against old words and not against
 *    misuse. No permission may ever hang on it: who may do or see something is decided elsewhere, before and without it.
 *  - Without it, nothing that begins with money goes on, and a crew's amounts for such a day aren't sent.
 *  - A household that reserved is never locked out: it sees its visit, reports, cancels, answers, appeals and pays what is due with
 *    any app. So does the crew with stopping, access, messages and "done".
 */

const { AsyncLocalStorage } = require('async_hooks');

const { clientSurface } = require('../../utils/clientSurface');
const rules = require('./rules');

const { CrewDayError } = rules;
const HEADER = 'x-crew-day-money';
const RULES = { needs_mark: true };
const asking = new AsyncLocalStorage();

/** Around every Crew Day route: what the client said about itself. */
const during = (req, fn) => asking.run({ right: req.get?.(HEADER) === '1', surface: clientSurface({ get: (name) => req.get?.(name) }) }, fn);
/** What the server does by itself asks nobody. */
const right = () => !RULES.needs_mark || !asking.getStore() || asking.getStore().right;
/** A day opened since the pilot began. One from before stays as it was, with every app. */
const since = (day) => require('./payouts').applies(day);

/** Refuses a step that begins something with money. `path`: the same page on the website. */
function mustBeRight(path = '/') {
  if (right()) return;
  const web = asking.getStore().surface === 'web';
  const text = web ? 'Reload this page to go on. Nothing was charged.' : 'Update Pantopus to go on, or use pantopus.com. Nothing was charged.';
  throw new CrewDayError(409, 'NEEDS_NEWER_APP', text, { text, url: rules.webUrl(path) });
}
/** The same, only for a day that is already open. */
const mustBeRightFor = (day, path) => { if (since(day)) mustBeRight(path); };
/** Whether a crew's amounts of this day may be sent to this app. */
const mayReadMoney = (day) => right() || !since(day);

const paths = {
  crew: (day) => `/app/businesses/${day.business_user_id}/crew-days/d/${day.id}`,
  crews: (businessUserId) => `/app/businesses/${businessUserId}/dashboard?tab=crew-days`,
  /** Never the private link of somebody without an account: it isn't ours to repeat in an answer. */
  home: (day, booking) => (booking?.household_user_id ? `/app/crew-days/bookings/${booking.id}` : `/crew-day/${day.share_code}`),
  requests: () => '/app/crew-days',
};

module.exports = { RULES, during, right, since, mustBeRight, mustBeRightFor, mayReadMoney, paths };
