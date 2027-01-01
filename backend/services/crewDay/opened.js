'use strict';

/**
 * A street's request once its day has opened, as its homes read it. Not for a pool (./pool.js): there a day opens beside the other offers.
 */

/** Whether its own day stands: opened by a crew, and not called off since. */
const hasDay = (request, day) => request.status === 'offer_ready' && Boolean(day) && day.status !== 'cancelled';

/** The offers of the other crews aren't shown beside the day: nobody can choose them now. They run on, and are there again should the day be called off. */
const offersFor = (request, day, offers) => (hasDay(request, day) ? [] : offers);

/** `visitId`: this person's own visit on that day, or none. A request's page then leads there, and no longer to a price. `offer.booking_id` says it to the apps. */
function withVisit(page, visitId) {
  if (!page.offer) return page;
  const offer = { ...page.offer, booking_id: visitId || null };
  if (!visitId) return { ...page, offer };
  const steps = page.steps.map((step, i) => (i === page.steps.length - 1 ? { title: 'You\'ve reserved', text: 'Your visit has its own page', state: 'done' } : step));
  return { ...page, offer, status_text: 'You\'ve reserved', answer_note: 'Your visit has its own page.', steps };
}

module.exports = { offersFor, withVisit };
