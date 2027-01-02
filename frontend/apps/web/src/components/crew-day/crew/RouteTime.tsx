import type { crewDays } from '@pantopus/api';
import { Card, Rows } from '../parts';

type Time = crewDays.CrewDayRouteTime;
const LOOK: Record<Time['spans'][number]['kind'], string> = {
  stop: 'bg-app-business-solid text-white', busy: 'bg-app-text-secondary text-white', free: 'border border-dashed border-app-border-strong bg-app-surface-sunken text-app-text-secondary',
};
const NAME: Record<Time['spans'][number]['kind'], string> = { stop: 'Stop', busy: 'Other job', free: 'Unbooked' };
const minutes = (n: number) => `${n} ${n === 1 ? 'minute' : 'minutes'}`;

/** What nobody has booked on a route, and how the rest is used. The crew's own estimate, for the crew alone; the server works all of it out. */
export default function RouteTime({ time, dateText }: { time: Time; /** Said when the day has routes on more than one date. */ dateText: string | null }) {
  const kinds = (['stop', 'busy', 'free'] as const).filter((kind) => time.spans.some((span) => span.kind === kind));
  return (
    <Card title={dateText ? `Unbooked time, ${dateText}` : 'Unbooked time'}>
      {time.short_text ? <p className="rounded-xl bg-app-warning-bg p-3 text-sm font-medium leading-5 text-app-text">{time.short_text}</p>
        : <p className="text-2xl font-bold leading-8 tracking-tight text-app-text">{time.free_text}</p>}
      <div aria-hidden className="mt-3">
        <div className="flex h-9 gap-0.5">{time.spans.map((span, i) => (
          <span key={i} style={{ flexGrow: span.minutes, flexBasis: 0 }} className={`grid min-w-0 place-items-center overflow-hidden whitespace-nowrap rounded-md text-xs font-semibold ${LOOK[span.kind]}`}>{span.kind === 'stop' && span.minutes / time.total_minutes > 0.16 ? span.label : ''}</span>))}</div>
        <div className="mt-1 flex justify-between text-xs text-app-text-secondary"><span>{time.from_text}</span><span>{time.to_text}</span></div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-app-text-secondary">{kinds.map((kind) => <span key={kind} className="inline-flex items-center gap-1.5"><span className={`h-3 w-3 rounded ${LOOK[kind]}`} />{NAME[kind]}</span>)}</div>
      </div>
      <ul className="sr-only">{time.spans.map((span, i) => <li key={i}>{span.label ?? NAME[span.kind]}, from {span.from_text}, {minutes(span.minutes)}</li>)}</ul>
      {(time.cards_text || time.new_homes_text) && <div className="mt-2"><Rows rows={[...(time.cards_text ? [{ label: 'Cards held', value: time.cards_text }] : []), ...(time.new_homes_text ? [{ label: 'New homes', value: time.new_homes_text }] : [])]} /></div>}
      {time.note && <p className="mt-2 text-[0.8125rem] leading-5 text-app-text-secondary">{time.note}</p>}
    </Card>
  );
}
