'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { apiError, formatCents } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import Gates from './AdminGates';
import { day, dayOf, isKept, nextReview, today, tomorrow, useKept } from './adminWords';
import { useShown } from './newest';
import { Busy, Card, Chip, Field, Problem, Rows, StateCard, TextArea, TextInput, primaryButton, quietButton, secondaryButton, toFirstMissing } from './parts';

type Now = crewDays.AdminCrewDayExposure;
type Full = Now & Required<Pick<Now, 'funding' | 'counted' | 'losses' | 'stops' | 'review_fields'>>;
const HREF = '/app/admin/crew-days/exposure';
const STATE: Record<Now['state'], [crewDays.Tone, string]> = { open: ['good', 'Paid Crew Days are open'], paused: ['warn', 'Nothing new is taken'], closed: ['neutral', 'Paid Crew Days are closed'] };
const KIND: Record<crewDays.AdminCrewDayCounted['kind'], string> = { visit: 'Visit', extra: 'Extra work', link: 'Older payment link', dispatch: 'Day asked for through a request' };
const isFull = (now: Now): now is Full => Boolean(now.funding && now.counted && now.losses && now.stops && now.review_fields);
const set = (cents: number | null | undefined) => (cents === null || cents === undefined ? 'Not set' : formatCents(cents));
const outOf = (limit: number | null | undefined) => (limit === null || limit === undefined ? ', no limit set' : ` of ${formatCents(limit)}`);
const against = (cents: number, limit: number | null | undefined) => `${formatCents(cents)}${outOf(limit)}`;
const moment = (at: string) => new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** The largest charge that still fits, or null when none does. The server refuses whatever is larger. */
const largest = (now: Now) => { const left = (now.room_cents ?? 0) - (now.extra_cents ?? 0); return now.state === 'open' && left > 0 ? left : null; };
const isFullUp = (now: Now) => Boolean(now.limits?.max_outstanding_cents) && now.outstanding_cents >= (now.limits?.max_outstanding_cents ?? 0);

type Stop = NonNullable<Now['stops']>[number];
type Need = NonNullable<Stop['needs']>;
/** What a stop needs next. A server from before this doesn't say: a loss then counts as one that only money clears. */
const needOf = (stop: Stop, now: Now): Need => stop.needs ?? (stop.key === 'loss' ? 'recovery' : now.review_covers_stops ? 'founder' : 'review');
type Next = 'none' | 'write' | 'founder' | 'recovery';
/** What staff can do now: a review that is asked for comes first. */
const nextOf = (now: Now): Next => { const needs = (now.stops ?? []).map((stop) => needOf(stop, now)); return !needs.length ? 'none' : needs.includes('review') ? 'write' : needs.includes('founder') ? 'founder' : 'recovery'; };
const STOP: Record<Stop['key'], string> = { dispute: "A bank's dispute", loss: 'The loss limit' };
const NEED: Record<Need, string> = { recovery: 'Money has to come back first', review: 'Needs a review', founder: 'Waits for the founder' };

/** What the last check of the money set aside is worth today, in a sentence. */
function fundingText({ good, said_cents: said, verified_on: on, good_until: until }: Full['funding']): string {
  if (good && on && until) return `Checked on ${day(on)}. After ${day(until)} it counts as $0 until somebody checks it again.`;
  if (on && said !== null) return `${formatCents(said)} was checked on ${day(on)}. That check doesn't count today, so it counts as $0.`;
  return 'Nobody has checked it yet, so it counts as $0.';
}
const setText = (now: Full) => (!now.set ? 'Not set' : now.named_set && now.named_set !== now.set ? `The ${now.set} one. The ${now.named_set} one is named, and the checked money doesn't cover it.` : `The ${now.set} one`);

function Standing({ now, toReview = false }: { now: Now; /** The review stands on this page. */ toReview?: boolean }) {
  const [tone, title] = now.state === 'open' && isFull(now) && largest(now) === null ? ['warn' as const, 'No room for another charge'] : STATE[now.state] ?? STATE.closed;
  const next = nextOf(now);
  const stops = now.stops ?? [];
  // Each stop stands by itself below.
  const gated = new Set((now.gates ?? []).flatMap((gate) => gate.reasons));
  const others = now.reasons.filter((reason) => !stops.some((stop) => stop.text === reason) && !gated.has(reason)).join(' ');
  const body = [others || (stops.length || gated.size ? '' : tone === 'good' ? 'Within every limit.' : 'What is left is less than a charge needs.'), now.state === 'open' ? '' : 'Homes that already reserved carry on.',
    next === 'none' ? '' : "Until this is cleared, their visits can't move to a new date."].filter(Boolean).join(' ');
  return (
    <StateCard tone={tone} title={title} body={body}>
      {stops.length > 0 && <ul className="mt-1 space-y-2.5">{stops.map((stop) => <li key={stop.key} className="text-sm leading-5 text-app-text"><span className="font-semibold">{STOP[stop.key] ?? 'Stopped'}: {NEED[needOf(stop, now)].replace(/^./, (first) => first.toLowerCase())}.</span> {stop.text}</li>)}</ul>}
      {toReview && next !== 'recovery' && <a href="#crew-day-review" className="mt-1 inline-flex min-h-11 items-center text-sm font-semibold text-app-link hover:underline">Go to the review</a>}
    </StateCard>
  );
}

/** Reads it now, every half minute and on coming back: a stop has to show on a page that was left open. */
function useExposure() {
  const [now, setNow, begin] = useShown<Now | null>(null);
  const [problem, setProblem] = useState('');
  const load = useCallback(() => { const turn = begin(); return crewDays.adminExposure().then((next) => { if (turn.show(next)) setProblem(''); }).catch((error) => { if (turn.wanted()) setProblem(apiError(error).message); }); }, [begin]);
  useEffect(() => {
    void load();
    const again = () => { if (document.visibilityState === 'visible') void load(); };
    const timer = setInterval(again, 30_000);
    document.addEventListener('visibilitychange', again);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', again); };
  }, [load]);
  return { now, setNow, problem, load };
}

/** What is at risk, short, beside the queue. */
export default function Exposure() {
  const { now, problem, load } = useExposure();
  const head = <h3 id="crew-day-exposure" className="text-base font-bold text-app-text">Money at risk</h3>;
  const old = problem && <Problem>{problem}{now ? ' What you see may be old.' : ''}</Problem>;
  if (!now) return <section aria-labelledby="crew-day-exposure" className="space-y-3">{head}{problem ? <>{old}<button type="button" className={`${secondaryButton} !w-auto`} onClick={() => void load()}>Try again</button></> : <p role="status" className="text-sm text-app-text-secondary">Reading what is at risk…</p>}</section>;
  const { limits } = now;
  const waits = now.counted?.filter((one) => one.waits_for_bank).length ?? 0;
  return (
    <section aria-labelledby="crew-day-exposure" className="space-y-3">
      {head}
      {old}
      <Standing now={now} />
      {waits > 0 && <p className="text-sm font-semibold leading-5 text-app-text">{waits} {waits === 1 ? 'card waits' : 'cards wait'} for a bank&apos;s answer.</p>}
      <Card><Rows rows={[{ label: 'At risk', value: against(now.outstanding_cents, limits?.max_outstanding_cents), strong: true }, { label: 'Lost so far', value: against(now.loss_cents, limits?.max_loss_cents), strong: true }, ...(now.loss && now.loss.left_cents !== null ? [{ label: 'Left of the loss limit', value: formatCents(now.loss.left_cents) }] : []), ...(now.usable_cents !== undefined ? [{ label: 'Usable money', value: formatCents(now.usable_cents) }] : []),
        { label: isFull(now) ? 'Money set aside' : 'Reserve set aside', value: isFull(now) ? formatCents(now.funding.cents) : set(limits?.reserve_cents) }, { label: 'Next review', value: nextReview(now.next_review) }]} />
        {isFull(now) ? <Link href={HREF} className={`${secondaryButton} mt-3`}>See what counts</Link> : <p className="mt-2 text-xs leading-5 text-app-text-secondary">The limits are set on the server. Nothing here opens paid routes.</p>}</Card>
    </section>
  );
}

/** One charge, why it counts and until when. One whose bank hasn't answered stands out: nobody knows whether it holds anything. */
function Counted({ one, lost = false }: { one: crewDays.AdminCrewDayCounted; /** The sum is what was lost on it, not the charge. */ lost?: boolean }) {
  const inside = (
    <><span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><span className="font-semibold text-app-text">{KIND[one.kind] ?? 'Charge'}{lost ? '' : `, ${formatCents(one.cents)}`}</span>{one.disputed && <Chip tone="warn">In dispute</Chip>}{one.waits_for_bank && <Chip tone="warn">{one.claimed_at ? `Asked ${moment(one.claimed_at)}` : 'Asked'}</Chip>}</span>
      <span className="block break-words text-sm leading-5 text-app-text-secondary">{one.why}{one.until ? `, until ${dayOf(one.until)}` : ''}</span></span>
    <span className="flex-none text-right text-sm font-semibold tabular-nums text-app-text"><span className="sr-only">{lost ? 'Lost ' : 'Counts as '}</span>{formatCents(one.risk_cents)}</span></>
  );
  return <li>{one.day_id ? <Link href={`/app/admin/crew-days/d/${one.day_id}${one.booking_id ? `#visit-${one.booking_id}` : ''}`} className="-mx-2 flex min-h-14 items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-app-hover">{inside}<ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden /></Link> : <div className="flex min-h-14 items-center gap-3 py-2.5">{inside}</div>}</li>;
}

const DRAFT = 'crew-day-exposure-review';
/** After a stop: what happened, what changes, what was decided and when to look again. It is written down with today's sums, and opens nothing. */
function ReviewForm({ now, focus, onWritten }: { now: Full; /** Opened by a tap: the first question is next. */ focus: boolean; onWritten: (now: Now) => void }) {
  // Looking up the charge leaves this page.
  const [said, setSaid, forget] = useKept(DRAFT);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; field?: string } | null>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { if (focus) form.current?.querySelector('textarea')?.focus(); }, [focus]);
  const send = async () => {
    if (busy) return;
    if (said.next_review && said.next_review <= today()) { setProblem({ text: '', field: 'next_review' }); toFirstMissing(form.current); return; }
    setBusy(true);
    setProblem(null);
    try {
      const next = await crewDays.adminExposureReview(said);
      forget();
      toast.success('The review is written down.');
      onWritten(next);
    } catch (error) {
      const field = (error as { data?: { field?: string } })?.data?.field;
      setProblem({ text: apiError(error).message, field });
      if (field) toFirstMissing(form.current);
    }
    setBusy(false);
  };
  const wrong = (key: string) => (problem?.field === key ? 'Answer this too, in a sentence.' : null);
  return (
    <form ref={form} noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {Object.entries(now.review_fields).map(([key, question]) => (
        <Field key={key} label={question} hint={key === 'next_review' ? undefined : 'Up to 2,000 characters.'} error={key === 'next_review' && problem?.field === key ? 'Pick a day after today.' : wrong(key)}>{(p) => (key === 'next_review'
          ? <TextInput {...p} type="date" min={tomorrow()} value={said[key] ?? ''} disabled={busy} onChange={(e) => setSaid({ ...said, [key]: e.target.value })} />
          : <TextArea {...p} rows={3} maxLength={2000} value={said[key] ?? ''} disabled={busy} onChange={(e) => setSaid({ ...said, [key]: e.target.value })} />)}</Field>
      ))}
      <p className="text-sm leading-5 text-app-text-secondary">Written down with it: {formatCents(now.outstanding_cents)} at risk, {formatCents(now.loss_cents)} lost, {formatCents(now.funding.cents)} set aside. Leave out names and addresses.</p>
      {problem && !problem.field && <Problem>{problem.text}</Problem>}
      <button type="submit" className={primaryButton} disabled={busy}><Busy on={busy}>Write it down</Busy></button>
      <p className="text-center text-sm leading-5 text-app-text-secondary">This opens nothing. Only the founder does, on the server, after a review.</p>
    </form>
  );
}

const FEW = 12;

/** Everything that counts against the pilot's limits, for staff: what is at risk and until when, what was lost, the money behind it, and the review after a stop. */
export function ExposurePage() {
  const { now, setNow, problem, load } = useExposure();
  const [all, setAll] = useState(false);
  // A review begun before is there again.
  const [writing, setWriting] = useState<false | 'again' | 'tapped'>(false);
  useEffect(() => { if (isKept(DRAFT)) setWriting('again'); }, []);
  const back = <Link href="/app/admin/crew-days" className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Street days</Link>;
  if (!now) return <div className="mx-auto max-w-5xl space-y-4 px-4 py-4">{back}{problem ? <><Problem>{problem}</Problem><button type="button" className={`${secondaryButton} !w-auto`} onClick={() => void load()}>Try again</button></> : <p role="status" className="text-sm text-app-text-secondary">Reading what is at risk…</p>}</div>;
  if (!isFull(now)) return <div className="mx-auto max-w-5xl space-y-4 px-4 py-4">{back}<Exposure /></div>;
  const { limits, funding, review } = now;
  const { counted } = now;
  const total = now.counted_total ?? counted.length;
  const more = now.extra_cents ?? 0;
  const next = nextOf(now);
  const room = largest(now);
  /** A loss at its limit stands beside whatever a review can clear. */
  const onlyMoney = (now.stops ?? []).some((stop) => needOf(stop, now) === 'recovery');
  const { loss } = now;
  // The order somebody reads and tabs through is the order on a phone: after a stop, what to do comes before the long list.
  const list = (
    <div className="space-y-5 lg:col-start-1 lg:row-start-2"><Card title="At risk now">
            <p className="text-2xl font-bold tabular-nums tracking-tight text-app-text">{formatCents(now.outstanding_cents)}<span className="text-base font-medium text-app-text-secondary">{outOf(limits?.max_outstanding_cents)}</span></p>
            <p className="mt-1 text-sm leading-5 text-app-text-strong">{room !== null ? `Room for one more charge of up to ${formatCents(room)}.` : now.state === 'open' || isFullUp(now) ? 'No room for another charge.' : 'Nothing new is taken, for the reason above.'}</p>
            {counted.length === 0 ? <p className="mt-3 text-sm text-app-text-secondary">Nothing counts right now.</p> : <>
              <ul className="mt-3 divide-y divide-app-border-subtle">{(all ? counted : counted.slice(0, FEW)).map((one) => <Counted key={one.key} one={one} />)}</ul>
              {!all && counted.length > FEW && <button type="button" className={`${quietButton} -ml-3 mt-1`} onClick={() => setAll(true)}>Show all {counted.length}</button>}
              {total > counted.length && <p className="mt-2 text-sm leading-5 text-app-text-secondary">{counted.length} of {total} are listed. The sum above has all of them.</p>}</>}
          </Card>
          {now.businesses && now.businesses.length > 0 && <Card title="By crew"><ul className="divide-y divide-app-border-subtle">{now.businesses.map((one) => (
            <li key={one.business_user_id} className="flex items-baseline justify-between gap-3 py-3 first:pt-0 last:pb-0"><span className="min-w-0"><span className="block text-sm font-semibold leading-5 text-app-text">{one.name ?? 'A crew without a name'}</span><span className="block text-sm leading-5 text-app-text-secondary">{one.charges} {one.charges === 1 ? 'charge' : 'charges'}, {one.share_pct}% of all. {one.own_limit ? `Its own limit is ${formatCents(one.limit_cents)}.` : 'No limit of its own.'}{now.state === 'open' ? ` Room for ${formatCents(Math.max(0, Math.min(one.room_cents, now.room_cents ?? one.room_cents)))}.` : ''}</span></span><span className="flex-none text-sm font-semibold tabular-nums text-app-text">{formatCents(one.outstanding_cents)}</span></li>))}</ul></Card>}
          <Card title="Lost so far">
            <p className="text-2xl font-bold tabular-nums tracking-tight text-app-text">{formatCents(now.loss_cents)}<span className="text-base font-medium text-app-text-secondary">{outOf(limits?.max_loss_cents)}</span></p>
            <p className="mt-1 text-sm leading-5 text-app-text-strong">What Pantopus is out of pocket on, added up from the pilot&apos;s first day. At the limit everything new stops. No review, new month or money put aside makes it smaller: only money that comes back does.</p>
            {loss && <div className="mt-3"><Rows rows={[{ label: 'Lost in all', value: formatCents(loss.lost_cents) }, { label: 'Came back', value: loss.recovered_cents ? `−${formatCents(loss.recovered_cents)}` : formatCents(0) }, { label: 'Left before everything new stops', value: loss.left_cents === null ? 'No limit set' : formatCents(loss.left_cents), strong: true }]} /></div>}
            {now.losses.length > 0 && <ul className="mt-3 divide-y divide-app-border-subtle">{now.losses.map((one) => <Counted key={one.payment_id} lost one={{ key: one.payment_id, kind: one.kind ?? (one.booking_id ? 'visit' : 'link'), booking_id: one.booking_id, day_id: one.day_id, cents: one.cents, risk_cents: one.cents, why: `${one.dispute ? 'After a bank\'s dispute' : 'After money went back'}${one.recovered_cents ? `. ${formatCents(one.lost_cents ?? 0)} was lost, ${formatCents(one.recovered_cents)} came back` : ''}` }} />)}</ul>}
            {loss?.history && loss.history.length > 0 && <><h3 className="mt-4 text-sm font-bold leading-5 text-app-text">When the limit was reached</h3><ul className="mt-1 space-y-1">{loss.history.map((one) => <li key={`${one.at}${one.state}`} className="text-sm leading-5 text-app-text-strong">{moment(one.at)}: {one.state === 'reached' ? `reached, with ${formatCents(one.loss_cents)} lost of ${formatCents(one.limit_cents)}` : `below it again, at ${formatCents(one.loss_cents)}, after ${formatCents(one.recovered_cents)} came back`}</li>)}</ul></>}
          </Card></div>
  );
  const reviewing = (
    <div id="crew-day-review" tabIndex={-1} className="scroll-mt-20 outline-none"><Card title="Review">
            <div className="space-y-4">
              {next === 'founder' && <StateCard tone="info" title="Waits for the founder" body={onlyMoney ? 'The review of the dispute is written. The loss limit is still reached, so nothing new opens until money comes back.' : 'A review is written. New reservations stay paused until the founder sets the date they open again, on the server.'} />}
              {next === 'write' && <p className="text-sm font-medium leading-5 text-app-text">{review ? 'Something new happened after this review. Ask the founder, then write another.' : 'Ask the founder what they decide, then write the review.'} {onlyMoney ? 'It clears the dispute alone. The loss limit stays reached until money comes back.' : <>Everything new opens again only after that and the founder&apos;s own date on the server.</>}</p>}
              {next === 'recovery' && <p className="text-sm font-medium leading-5 text-app-text">You can write down what happened, but no review opens anything now. Money has to come back first, until the losses are below their limit.</p>}
              {review ? (
                <div className="space-y-3 text-sm leading-5"><dl className="space-y-3">{Object.entries(now.review_fields).map(([key, question]) => <div key={key}><dt className="font-semibold text-app-text">{question}</dt><dd className="whitespace-pre-wrap break-words text-app-text-strong">{key === 'next_review' ? nextReview(review.next_review) : String((review as unknown as Record<string, unknown>)[key] ?? '')}</dd></div>)}</dl>
                  <p className="text-app-text-secondary">Written {moment(review.at)}.</p></div>
              ) : next === 'none' && <p className="text-sm leading-5 text-app-text-secondary">No review yet. After a bank&apos;s dispute everything new stops until one is written and the founder opens it again. At the loss limit money has to come back first.</p>}
              {writing ? <ReviewForm now={now} focus={writing === 'tapped'} onWritten={(next) => { setNow(next); setWriting(false); setTimeout(() => document.getElementById('crew-day-review')?.focus(), 0); }} /> : <button type="button" className={next === 'write' ? primaryButton : secondaryButton} onClick={() => setWriting('tapped')}>{review ? 'Write a new review' : 'Write the review'}</button>}
            </div>
          </Card></div>
  );
  const behind = <Card title="The money behind it">
            <Rows rows={[{ label: <>Set aside<span className="mt-0.5 block text-[0.8125rem] leading-5 text-app-text-secondary">{fundingText(funding)}</span></>, value: formatCents(funding.cents), wide: true }, { label: 'Protected, never counted on', value: set(limits?.contingency_cents) }, ...(now.usable_cents !== undefined ? [{ label: 'Usable, the most that may be at risk', value: formatCents(now.usable_cents) }, { label: 'Of it free now', value: formatCents(now.room_cents ?? 0) }] : [{ label: 'Most that may be at risk', value: set(limits?.max_outstanding_cents) }]), { label: 'Limits', value: setText(now) }]} />
            <p className="mt-3 text-sm leading-5 text-app-text-secondary">Only the founder changes these, on the server.</p>
          </Card>;
  const beside = <div className="space-y-5 lg:col-start-2 lg:row-span-2 lg:row-start-1">{next === 'none' ? <>{behind}{reviewing}</> : <>{reviewing}{behind}</>}</div>;
  return (
    <div className="mx-auto max-w-5xl px-4 py-4">
      {back}
      <h1 className="mt-1 text-2xl font-bold tracking-tight text-app-text">Money at risk</h1>
      <p className="mb-5 mt-1 text-sm leading-5 text-app-text-secondary">Every charge counts in full{more ? ` and ${formatCents(more)} more` : ''}, from the moment its card is asked, over all crews together.</p>
      {problem && <div className="mb-5"><Problem>{problem} What you see may be old.</Problem></div>}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-8">
        <div className="lg:col-start-1 lg:row-start-1"><Standing now={now} toReview={next !== 'none'} />{now.gates && now.gates.length > 0 && <div className="mt-5"><Gates gates={now.gates} /></div>}</div>
        {next === 'none' ? <>{list}{beside}</> : <>{beside}{list}</>}
      </div>
    </div>
  );
}
