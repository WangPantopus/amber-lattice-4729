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
// The pilot's days are the ones of the street, wherever staff read this.
const ZONE = 'America/Los_Angeles';
const dayOf = (at: string) => new Date(at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: ZONE });
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: ZONE });
const nextReview = (iso: string | null) => (!iso ? 'No date set' : iso < today() ? `Was due ${day(iso)}` : day(iso));

/** What each charge counts beyond itself. */
const extraOf = (now: Now) => now.extra_cents ?? (now.counted?.[0] ? now.counted[0].risk_cents - now.counted[0].cents : 0);
/** The largest charge that still fits, or null when none does. The server refuses whatever is larger. */
const largest = (now: Now) => { const left = (now.room_cents ?? 0) - extraOf(now); return now.state === 'open' && left > 0 ? left : null; };
const isFullUp = (now: Now) => Boolean(now.limits?.max_outstanding_cents) && now.outstanding_cents >= (now.limits?.max_outstanding_cents ?? 0);

type Next = 'none' | 'write' | 'founder' | 'date';
/** Whose move it is after a stop. A review counts for what had happened when it was written: a dispute or a loss after it needs another. */
function nextOf({ stops = [], review, review_waits_for_founder: waits, limits, loss_cents: loss }: Now): Next {
  if (!stops.length) return 'none';
  if (!review) return 'write';
  const newDispute = stops.some((stop) => stop.disputes?.some((id) => !(review.disputes ?? []).includes(id)));
  const newLoss = stops.some((stop) => stop.key === 'loss') && loss - (review.loss_cents ?? 0) >= (limits?.max_loss_cents ?? 0);
  if (newDispute || newLoss) return 'write';
  return waits ? 'founder' : 'date';
}
const NEXT: Record<Exclude<Next, 'none'>, string> = {
  write: 'Ask the founder what they decide, then write the review.', founder: 'The review is written. It waits for the founder, who opens it again on the server.', date: "The review is written, and the founder's date hasn't come yet.",
};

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
  const body = [now.reasons.join(' ') || (tone === 'good' ? 'Within every limit.' : 'What is left is less than a charge needs.'), now.state === 'open' ? '' : 'Homes that already reserved carry on.',
    next === 'none' ? '' : "Until this is cleared, their visits can't move to a new date."].filter(Boolean).join(' ');
  return (
    <StateCard tone={tone} title={title} body={body}>
      {next !== 'none' && <><p className="text-sm font-semibold leading-5 text-app-text">{NEXT[next]}</p>{toReview && <a href="#crew-day-review" className="mt-1 inline-flex min-h-11 items-center text-sm font-semibold text-app-link hover:underline">Go to the review</a>}</>}
    </StateCard>
  );
}

/** Reads it now, every half minute and on coming back: a stop has to show on a page that was left open. */
function useExposure() {
  const [now, setNow] = useState<Now | null>(null);
  const [problem, setProblem] = useState('');
  const load = useCallback(() => crewDays.adminExposure().then((next) => { setNow(next); setProblem(''); }).catch((error) => setProblem(apiError(error).message)), []);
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
      <Card><Rows rows={[{ label: 'At risk', value: against(now.outstanding_cents, limits?.max_outstanding_cents), strong: true }, { label: 'Lost so far', value: against(now.loss_cents, limits?.max_loss_cents), strong: true },
        { label: isFull(now) ? 'Money set aside' : 'Reserve set aside', value: isFull(now) ? formatCents(now.funding.cents) : set(limits?.reserve_cents) }, { label: 'Next review', value: nextReview(now.next_review) }]} />
        {isFull(now) ? <Link href={HREF} className={`${secondaryButton} mt-3`}>See what counts</Link> : <p className="mt-2 text-xs leading-5 text-app-text-secondary">The limits are set on the server. Nothing here opens paid routes.</p>}</Card>
    </section>
  );
}

/** One charge, why it counts and until when. One whose bank hasn't answered stands out: nobody knows whether it holds anything. */
function Counted({ one, lost = false }: { one: crewDays.AdminCrewDayCounted; /** The sum is what was lost on it, not the charge. */ lost?: boolean }) {
  const inside = (
    <><span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><span className="font-semibold text-app-text">{KIND[one.kind] ?? 'Charge'}{lost ? '' : `, ${formatCents(one.cents)}`}</span>{one.waits_for_bank && <Chip tone="warn">{one.claimed_at ? `Asked ${moment(one.claimed_at)}` : 'Asked'}</Chip>}</span>
      <span className="block break-words text-sm leading-5 text-app-text-secondary">{one.why}{one.until ? `, until ${dayOf(one.until)}` : ''}</span></span>
    <span className="flex-none text-right text-sm font-semibold tabular-nums text-app-text"><span className="sr-only">{lost ? 'Lost ' : 'Counts as '}</span>{formatCents(one.risk_cents)}</span></>
  );
  return <li>{one.day_id ? <Link href={`/app/admin/crew-days/d/${one.day_id}${one.booking_id ? `#visit-${one.booking_id}` : ''}`} className="-mx-2 flex min-h-14 items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-app-hover">{inside}<ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden /></Link> : <div className="flex min-h-14 items-center gap-3 py-2.5">{inside}</div>}</li>;
}

const DRAFT = 'crew-day-exposure-review';
/** After a stop: what happened, what changes, what was decided and when to look again. It is written down with today's sums, and opens nothing. */
function ReviewForm({ now, focus, onWritten }: { now: Full; /** Opened by a tap: the first question is next. */ focus: boolean; onWritten: (now: Now) => void }) {
  // Kept in this tab until it is written down: looking up the charge leaves this page.
  const [said, setSaid] = useState<Record<string, string>>(() => { try { return JSON.parse(window.sessionStorage.getItem(DRAFT) || '{}'); } catch { return {}; } });
  useEffect(() => { try { if (Object.values(said).some(Boolean)) window.sessionStorage.setItem(DRAFT, JSON.stringify(said)); else window.sessionStorage.removeItem(DRAFT); } catch { /* It still works on this page. */ } }, [said]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; field?: string } | null>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { if (focus) form.current?.querySelector('textarea')?.focus(); }, [focus]);
  const send = async () => {
    if (busy) return;
    if (said.next_review && said.next_review < today()) { setProblem({ text: '', field: 'next_review' }); toFirstMissing(form.current); return; }
    setBusy(true);
    setProblem(null);
    try {
      const next = await crewDays.adminExposureReview(said);
      setSaid({});
      try { window.sessionStorage.removeItem(DRAFT); } catch { /* Nothing was kept. */ }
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
        <Field key={key} label={question} hint={key === 'next_review' ? undefined : 'Up to 2,000 characters.'} error={key === 'next_review' && problem?.field === key ? 'Pick today or a later date.' : wrong(key)}>{(p) => (key === 'next_review'
          ? <TextInput {...p} type="date" min={today()} value={said[key] ?? ''} disabled={busy} onChange={(e) => setSaid({ ...said, [key]: e.target.value })} />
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
  useEffect(() => { try { if (window.sessionStorage.getItem(DRAFT)) setWriting('again'); } catch { /* Nothing was kept. */ } }, []);
  const back = <Link href="/app/admin/crew-days" className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Street days</Link>;
  if (!now) return <div className="mx-auto max-w-5xl space-y-4 px-4 py-4">{back}{problem ? <><Problem>{problem}</Problem><button type="button" className={`${secondaryButton} !w-auto`} onClick={() => void load()}>Try again</button></> : <p role="status" className="text-sm text-app-text-secondary">Reading what is at risk…</p>}</div>;
  if (!isFull(now)) return <div className="mx-auto max-w-5xl space-y-4 px-4 py-4">{back}<Exposure /></div>;
  const { limits, funding, review } = now;
  const counted = [...now.counted.filter((one) => one.waits_for_bank), ...now.counted.filter((one) => !one.waits_for_bank)];
  const more = extraOf(now);
  const next = nextOf(now);
  const room = largest(now);
  // A review counts from where it stood: after it, the loss may pass the limit once more.
  const past = now.state !== 'closed' && next === 'none' && Boolean(review) && Boolean(limits?.max_loss_cents) && now.loss_cents >= (limits?.max_loss_cents ?? 0);
  // The order somebody reads and tabs through is the order on a phone: after a stop, what to do comes before the long list.
  const list = (
    <div className="space-y-5 lg:col-start-1 lg:row-start-2"><Card title="At risk now">
            <p className="text-2xl font-bold tabular-nums tracking-tight text-app-text">{formatCents(now.outstanding_cents)}<span className="text-base font-medium text-app-text-secondary">{outOf(limits?.max_outstanding_cents)}</span></p>
            <p className="mt-1 text-sm leading-5 text-app-text-strong">{room !== null ? (more ? `Room for one more charge of up to ${formatCents(room)}.` : `${formatCents(room)} left, less what is added to each charge.`) : now.state === 'open' || isFullUp(now) ? 'No room for another charge.' : 'Nothing new is taken, for the reason above.'}</p>
            {counted.length === 0 ? <p className="mt-3 text-sm text-app-text-secondary">Nothing counts right now.</p> : <>
              <ul className="mt-3 divide-y divide-app-border-subtle">{(all ? counted : counted.slice(0, FEW)).map((one) => <Counted key={one.key} one={one} />)}</ul>
              {!all && counted.length > FEW && <button type="button" className={`${quietButton} -ml-3 mt-1`} onClick={() => setAll(true)}>Show all {counted.length}</button>}
              {counted.length >= 200 && <p className="mt-2 text-sm leading-5 text-app-text-secondary">These are the 200 largest. The sum above has all of them.</p>}</>}
          </Card>
          <Card title="Lost so far">
            <p className="text-2xl font-bold tabular-nums tracking-tight text-app-text">{formatCents(now.loss_cents)}<span className="text-base font-medium text-app-text-secondary">{outOf(limits?.max_loss_cents)}</span></p>
            <p className="mt-1 text-sm leading-5 text-app-text-strong">What Pantopus is out of pocket on, added up over the whole pilot. {past ? `Reviewed. Everything new stops again after ${formatCents(Math.max(0, (review?.loss_cents ?? 0) + (limits?.max_loss_cents ?? 0) - now.loss_cents))} more.` : 'At the limit everything new stops.'}</p>
            {now.losses.length > 0 && <ul className="mt-3 divide-y divide-app-border-subtle">{now.losses.map((one) => <Counted key={one.payment_id} lost one={{ key: one.payment_id, kind: one.booking_id ? 'visit' : 'link', booking_id: one.booking_id, day_id: one.day_id, cents: one.cents, risk_cents: one.cents, why: one.dispute ? 'After a bank\'s dispute' : 'After money went back' }} />)}</ul>}
          </Card></div>
  );
  const reviewing = (
    <div id="crew-day-review" tabIndex={-1} className="scroll-mt-20 outline-none"><Card title="Review">
            <div className="space-y-4">
              {next === 'founder' && <StateCard tone="info" title="Waits for the founder" body="A review is written. New reservations stay paused until the founder sets the date they open again, on the server." />}
              {next === 'date' && <StateCard tone="info" title="The founder's date hasn't come yet" body="A review is written, and new reservations open again on that date." />}
              {next === 'write' && <p className="text-sm font-medium leading-5 text-app-text">{review ? 'Something new happened after this review. Ask the founder, then write another.' : NEXT.write} Everything new opens again only after that and the founder&apos;s own date on the server.</p>}
              {review ? (
                <div className="space-y-3 text-sm leading-5"><dl className="space-y-3">{Object.entries(now.review_fields).map(([key, question]) => <div key={key}><dt className="font-semibold text-app-text">{question}</dt><dd className="whitespace-pre-wrap break-words text-app-text-strong">{key === 'next_review' ? nextReview(review.next_review) : String((review as unknown as Record<string, unknown>)[key] ?? '')}</dd></div>)}</dl>
                  <p className="text-app-text-secondary">Written {moment(review.at)}.</p></div>
              ) : next === 'none' && <p className="text-sm leading-5 text-app-text-secondary">No review yet. After a bank&apos;s dispute, or at the loss limit, everything new stops until one is written and the founder opens it again.</p>}
              {writing ? <ReviewForm now={now} focus={writing === 'tapped'} onWritten={(next) => { setNow(next); setWriting(false); setTimeout(() => document.getElementById('crew-day-review')?.focus(), 0); }} /> : <button type="button" className={next === 'write' ? primaryButton : secondaryButton} onClick={() => setWriting('tapped')}>{review ? 'Write a new review' : 'Write the review'}</button>}
            </div>
          </Card></div>
  );
  const behind = <Card title="The money behind it">
            <Rows rows={[{ label: <>Set aside<span className="mt-0.5 block text-[0.8125rem] leading-5 text-app-text-secondary">{fundingText(funding)}</span></>, value: formatCents(funding.cents), wide: true }, { label: 'Protected, never counted on', value: set(limits?.contingency_cents) }, { label: 'Most that may be at risk', value: set(limits?.max_outstanding_cents) }, { label: 'Limits', value: setText(now) }]} />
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
        <div className="lg:col-start-1 lg:row-start-1"><Standing now={now} toReview={next !== 'none'} /></div>
        {next === 'none' ? <>{list}{beside}</> : <>{beside}{list}</>}
      </div>
    </div>
  );
}
