import type { crewDays } from '@pantopus/api';
import { StateCard, dollars, isPriced } from './parts';

type Visit = crewDays.CrewDayVisit;
const lower = (text: string) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;

/** Said while the bank asks the home itself, on the way to a visit today. The server gives up after about five minutes. */
export const APPROVE_SOON = "There's no visit until your card is held. We stop after about 5 minutes.";

/** A bank can show a hold for a while after it was let go. */
export const HOLD_GOES = "If your bank still shows a hold, it's being let go.";

/** Whether there is something to reserve: the ordinary way, or joining on the day while it still fits. */
export const canReserve = (visit: Visit) => Boolean(visit.quote && isPriced(visit.quote)) && visit.paid_routes?.open !== false && (visit.walk_up ? visit.walk_up.state === 'price' : visit.actions.some((action) => action.key === 'reserve'));
/** The crew has changed its price for this package since. The server refuses the old one every time, so the way on is today's price. */
export const packageRepriced = (visit: Visit) => {
  if (!visit.package || visit.status !== 'price_offered' || !visit.actions.some((action) => action.key === 'edit_details')) return false;
  const had = visit.quote?.items.find((item) => item.kind === 'option');
  const now = had && visit.day.price_options.find((option) => option.id === had.id);
  return Boolean(now && now.price_cents !== null && now.price_cents !== had.price_cents);
};

/** Joining on the day itself, at the top of the visit's page: what the price is for, that nothing fits any more, that the card is still being asked, or when the crew comes. */
export default function WalkUpState({ walk, visit, crewName }: { walk: crewDays.CrewDayWalkUp; visit: Visit; crewName: string }) {
  const { state, quote, day } = visit;
  // Worked out as the card was held: once the crew says it runs late, only the visit's own time is right.
  const moved = visit.visit.window_start !== day.window_start || Boolean(visit.visit.eta_text);
  const when = walk.arrives_text && !moved ? `${crewName} arrives ${lower(walk.arrives_text)}${walk.done_by_text ? ` and is done by ${lower(walk.done_by_text)}` : ''}. ` : '';
  if (walk.state === 'price') return <StateCard tone="good" title={quote && isPriced(quote) ? `A visit fits today for ${dollars(quote.total_cents)}` : state.title} body={`${when}There's no visit until your card is held.`} deadline={state.deadline_line} />;
  if (walk.state === 'closed') return walk.title ? <NothingToReserve title={walk.title} why={walk.text} /> : <NothingToReserve title={walk.text.replace(/\.$/, '')} />;
  if (walk.state === 'asking') return <StateCard tone="warn" title={state.title} body={`${state.body} We stop after about 5 minutes.`} />;
  return <StateCard tone="good" title={walk.title ?? state.title} body={`${when}${state.body}`}><p className="text-sm leading-5 text-app-text-strong">{moved ? 'The crew has your address now.' : walk.text}</p></StateCard>;
}

/** A price that still stands, on a day that takes nobody any more. */
export function NothingToReserve({ title = "This visit can't be reserved any more", why = '' }: { title?: string; why?: string }) {
  return <StateCard tone="warn" title={title} body={`${why && `${why} `}You don't have a visit. Write to the crew below about another day.`} />;
}
