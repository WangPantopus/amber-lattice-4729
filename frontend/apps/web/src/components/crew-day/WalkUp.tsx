import type { crewDays } from '@pantopus/api';
import { StateCard, dollars } from './parts';

const lower = (text: string) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;

/** Joining on the day itself, at the top of the visit's page: what the price is for, that nothing fits any more, that the card is still being asked, or when the crew comes. */
export default function WalkUpState({ walk, visit, crewName }: { walk: crewDays.CrewDayWalkUp; visit: crewDays.CrewDayVisit; crewName: string }) {
  const { state, quote } = visit;
  const when = walk.arrives_text ? `${crewName} arrives ${lower(walk.arrives_text)}${walk.done_by_text ? ` and is done by ${lower(walk.done_by_text)}` : ''}.` : '';
  if (walk.state === 'price') return <StateCard tone="good" title={quote ? `A visit fits today for ${dollars(quote.total_cents)}` : state.title} body={`${when} There's no visit until your card is held.`} deadline={state.deadline_line} />;
  if (walk.state === 'closed') return <StateCard tone="warn" title={walk.text.replace(/\.$/, '')} body="You don't have a visit, and nothing is held. Write to the crew below about another day." />;
  if (walk.state === 'asking') return <StateCard tone="warn" title="There's no visit yet" body={`${walk.text} Nothing was charged. This page looks again every few seconds.`} />;
  return <StateCard tone="good" title={walk.title ?? "You're on today's route"} body={`${when} ${state.body}`}><p className="text-sm leading-5 text-app-text-strong">{walk.text}</p></StateCard>;
}
