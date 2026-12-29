'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { apiError, formatCents } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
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
/** A date without a time, as it is written. */
const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const moment = (at: string) => new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** What the last check of the money set aside is worth today, in a sentence. */
function fundingText({ good, said_cents: said, verified_on: on, good_until: until }: Full['funding']): string {
  if (good && on && until) return `Checked on ${day(on)}. After ${day(until)} it counts as $0 until somebody checks it again.`;
  if (on && said !== null) return `${formatCents(said)} was checked on ${day(on)}. That check doesn't count today, so it counts as $0.`;
  return 'Nobody has checked it yet, so it counts as $0.';
}
const setText = (now: Full) => (!now.set ? 'Not set' : now.named_set && now.named_set !== now.set ? `The ${now.set} one. The ${now.named_set} one is named, and the checked money doesn't cover it.` : `The ${now.set} one`);

function Standing({ now }: { now: Now }) {
  const [tone, title] = STATE[now.state] ?? STATE.closed;
  return <StateCard tone={tone} title={title} body={`${now.reasons.join(' ') || 'Within every limit.'}${now.state === 'open' ? '' : ' Homes that already reserved carry on.'}`} />;
}

/** What is at risk, short, beside the queue. */
export default function Exposure() {
  const [now, setNow] = useState<Now | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => { crewDays.adminExposure().then(setNow).catch((error) => setProblem(apiError(error).message)); }, []);
  if (problem) return <Problem>{problem}</Problem>;
  if (!now) return <p role="status" className="text-sm text-app-text-secondary">Reading what is at risk…</p>;
  const { limits } = now;
  const waits = now.counted?.filter((one) => one.waits_for_bank).length ?? 0;
  return (
    <section aria-labelledby="crew-day-exposure" className="space-y-3">
      <h3 id="crew-day-exposure" className="text-base font-bold text-app-text">Money at risk</h3>
      <Standing now={now} />
      {waits > 0 && <p className="text-sm font-semibold leading-5 text-app-text">{waits} {waits === 1 ? 'card waits' : 'cards wait'} for a bank&apos;s answer.</p>}
      <Card><Rows rows={[{ label: 'At risk', value: against(now.outstanding_cents, limits?.max_outstanding_cents), strong: true }, { label: 'Lost so far', value: against(now.loss_cents, limits?.max_loss_cents), strong: true },
        { label: isFull(now) ? 'Money set aside' : 'Reserve set aside', value: isFull(now) ? formatCents(now.funding.cents) : set(limits?.reserve_cents) }, { label: 'Next review', value: now.next_review ? day(now.next_review) : 'No date set' }]} />
        {isFull(now) ? <Link href={HREF} className={`${secondaryButton} mt-3`}>See what counts</Link> : <p className="mt-2 text-xs leading-5 text-app-text-secondary">The limits are set on the server. Nothing here opens paid routes.</p>}</Card>
    </section>
  );
}

/** One charge, why it counts and until when. One whose bank hasn't answered stands out: nobody knows whether it holds anything. */
function Counted({ one }: { one: crewDays.AdminCrewDayCounted }) {
  const inside = (
    <><span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><span className="font-semibold text-app-text">{KIND[one.kind] ?? 'Charge'}, {formatCents(one.cents)}</span>{one.waits_for_bank && <Chip tone="warn">{one.claimed_at ? `Asked ${moment(one.claimed_at)}` : 'Asked'}</Chip>}</span>
      <span className="block break-words text-sm leading-5 text-app-text-secondary">{one.why}{one.until ? `, until ${day(one.until.slice(0, 10))}` : ''}</span></span>
    <span className="flex-none text-right text-sm font-semibold tabular-nums text-app-text"><span className="sr-only">Counts as </span>{formatCents(one.risk_cents)}</span></>
  );
  return <li>{one.day_id ? <Link href={`/app/admin/crew-days/d/${one.day_id}${one.booking_id ? `#visit-${one.booking_id}` : ''}`} className="-mx-2 flex min-h-14 items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-app-hover">{inside}<ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden /></Link> : <div className="flex min-h-14 items-center gap-3 py-2.5">{inside}</div>}</li>;
}

/** After a stop: what happened, what changes, what was decided and when to look again. It is written down with today's sums, and opens nothing. */
function ReviewForm({ now, onWritten }: { now: Full; onWritten: (now: Now) => void }) {
  const [said, setSaid] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; field?: string } | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const send = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const next = await crewDays.adminExposureReview(said);
      setSaid({});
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
        <Field key={key} label={question} error={key === 'next_review' && problem?.field === key ? 'Pick a date.' : wrong(key)}>{(p) => (key === 'next_review'
          ? <TextInput {...p} type="date" min={new Date().toLocaleDateString('en-CA')} value={said[key] ?? ''} disabled={busy} onChange={(e) => setSaid({ ...said, [key]: e.target.value })} />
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
  const [now, setNow] = useState<Now | null>(null);
  const [problem, setProblem] = useState('');
  const [all, setAll] = useState(false);
  const [writing, setWriting] = useState(false);
  const load = useCallback(() => crewDays.adminExposure().then((next) => { setNow(next); setProblem(''); }).catch((error) => setProblem(apiError(error).message)), []);
  useEffect(() => {
    void load();
    const again = () => { if (document.visibilityState === 'visible') void load(); };
    const timer = setInterval(again, 30_000);
    document.addEventListener('visibilitychange', again);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', again); };
  }, [load]);
  const back = <Link href="/app/admin/crew-days" className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Street days</Link>;
  if (!now) return <div className="mx-auto max-w-5xl space-y-4 px-4 py-4">{back}{problem ? <><Problem>{problem}</Problem><button type="button" className={`${secondaryButton} !w-auto`} onClick={() => void load()}>Try again</button></> : <p role="status" className="text-sm text-app-text-secondary">Reading what is at risk…</p>}</div>;
  if (!isFull(now)) return <div className="mx-auto max-w-5xl space-y-4 px-4 py-4">{back}<Exposure /></div>;
  const { limits, funding, stops, review } = now;
  const counted = [...now.counted.filter((one) => one.waits_for_bank), ...now.counted.filter((one) => !one.waits_for_bank)];
  const more = counted[0] ? counted[0].risk_cents - counted[0].cents : 0;
  const stopped = stops.length > 0;
  return (
    <div className="mx-auto max-w-5xl px-4 py-4">
      {back}
      <h1 className="mt-1 text-2xl font-bold tracking-tight text-app-text">Money at risk</h1>
      <p className="mb-5 mt-1 text-sm leading-5 text-app-text-secondary">Every charge counts in full{more ? ` and ${formatCents(more)} more` : ''}, from the moment its card is asked, over all crews together.</p>
      {problem && <div className="mb-5"><Problem>{problem} What you see may be old.</Problem></div>}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-start lg:gap-8">
        <div className="space-y-5">
          <Standing now={now} />
          <Card title="At risk now">
            <p className="text-2xl font-bold tabular-nums tracking-tight text-app-text">{formatCents(now.outstanding_cents)}<span className="text-base font-medium text-app-text-secondary">{outOf(limits?.max_outstanding_cents)}</span></p>
            <p className="mt-1 text-sm leading-5 text-app-text-strong">{now.state === 'open' ? `Room for ${formatCents(now.room_cents ?? 0)} more.` : 'No room: nothing new is taken.'}</p>
            {counted.length === 0 ? <p className="mt-3 text-sm text-app-text-secondary">Nothing counts right now.</p> : <>
              <ul className="mt-3 divide-y divide-app-border-subtle">{(all ? counted : counted.slice(0, FEW)).map((one) => <Counted key={one.key} one={one} />)}</ul>
              {!all && counted.length > FEW && <button type="button" className={`${quietButton} -ml-3 mt-1`} onClick={() => setAll(true)}>Show all {counted.length}</button>}
              {counted.length >= 200 && <p className="mt-2 text-sm leading-5 text-app-text-secondary">These are the 200 largest. The sum above has all of them.</p>}</>}
          </Card>
          <Card title="Lost so far">
            <p className="text-2xl font-bold tabular-nums tracking-tight text-app-text">{formatCents(now.loss_cents)}<span className="text-base font-medium text-app-text-secondary">{outOf(limits?.max_loss_cents)}</span></p>
            <p className="mt-1 text-sm leading-5 text-app-text-strong">What Pantopus is out of pocket on, added up over the whole pilot. At the limit everything new stops.</p>
            {now.losses.length > 0 && <ul className="mt-3 divide-y divide-app-border-subtle">{now.losses.map((one) => <Counted key={one.payment_id} one={{ key: one.payment_id, kind: one.booking_id ? 'visit' : 'link', booking_id: one.booking_id, day_id: one.day_id, cents: one.cents, risk_cents: one.cents, why: one.dispute ? 'After a bank\'s dispute' : 'After money went back' }} />)}</ul>}
          </Card>
        </div>
        <div className="space-y-5">
          <Card title="The money behind it">
            <Rows rows={[{ label: <>Set aside<span className="mt-0.5 block text-[0.8125rem] leading-5 text-app-text-secondary">{fundingText(funding)}</span></>, value: formatCents(funding.cents), wide: true }, { label: 'Protected, never counted on', value: set(limits?.contingency_cents) }, { label: 'Most that may be at risk', value: set(limits?.max_outstanding_cents) }, { label: 'Limits', value: setText(now) }]} />
            <p className="mt-3 text-sm leading-5 text-app-text-secondary">Only the founder changes these, on the server.</p>
          </Card>
          <Card title="Review">
            <div className="space-y-4">
              {now.review_waits_for_founder && <StateCard tone="info" title="Waits for the founder" body="A review is written. New reservations stay paused until the founder sets the date they open again, on the server." />}
              {stopped && !now.review_waits_for_founder && <p className="text-sm font-medium leading-5 text-app-text">Everything new has stopped. It opens again after a review here and the founder&apos;s own date on the server.</p>}
              {review ? (
                <div className="space-y-3 text-sm leading-5"><dl className="space-y-3">{Object.entries(now.review_fields).map(([key, question]) => <div key={key}><dt className="font-semibold text-app-text">{question}</dt><dd className="whitespace-pre-wrap break-words text-app-text-strong">{key === 'next_review' ? day(review.next_review) : String((review as unknown as Record<string, unknown>)[key] ?? '')}</dd></div>)}</dl>
                  <p className="text-app-text-secondary">Written {moment(review.at)}.</p></div>
              ) : !stopped && <p className="text-sm leading-5 text-app-text-secondary">No review yet. After a bank&apos;s dispute, or at the loss limit, everything new stops until one is written.</p>}
              {writing ? <ReviewForm now={now} onWritten={(next) => { setNow(next); setWriting(false); }} /> : <button type="button" className={stopped && !now.review_waits_for_founder ? primaryButton : secondaryButton} onClick={() => setWriting(true)}>{review ? 'Write a new review' : 'Write the review'}</button>}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
