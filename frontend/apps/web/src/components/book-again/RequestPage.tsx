'use client';

// One private request, as its poster or its helper reads it. Every button comes from `can`; the server alone decides.

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, CalendarClock, CalendarPlus, CalendarX, Check, Clock, Info, Lock, Undo2, Users, X } from 'lucide-react';
import { gigRequests } from '@pantopus/api';
import { CouldNotLoad, FILLED_BUTTON, PageFrame, QUIET_BUTTON, Row, RowList, RowsWaiting } from '@/components/takenCareOf/parts';
import { fromField, otherClock, toField } from '@/components/deals/times';
import { confirmStore } from '@/components/ui/confirm-store';
import { useGigListSession } from '@/hooks/useGigListSession';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { askBeforeLeaving, useBackAsks } from '@/components/takenCareOf/useSettling';
import { askingAdult } from '@/lib/askingAdult';
import { launchFeatures } from '@/lib/featureFlags';
import { useAskBeforeLeaving } from '@/lib/unsaved';
import { CardFact, CardSheet, SumFacts } from './CardAndSums';
import { ENDS_FIRST, ENTER_PRICE, SECONDS, SET_OFF_LATER, bookWords, fits as cardFits, heldWords, isAboutCard, lasts, needsAnother, priceText, tableOf, typedPrice } from './money';
import { CARD, FIELD, Fact, GoodToKnow, Includes, Items, LABEL, Person, Problem, Said, WhenFields } from './parts';
import { publicTaskFrom } from './publicTask';
import { LEAVE, LISTS_KEY, OFFLINE, OVER, UNHELD, dayOf, firstName, lengthOf, momentOf, priceOf, refusalOf, sameTime, whenOf } from './words';

type GigRequest = gigRequests.GigRequest;
type Extra = Omit<Parameters<typeof gigRequests.answerGigRequest>[1], 'version' | 'answer'>;
type Card = gigRequests.GigRequestCard;
/** The card of the poster's next yes, and the way to another one. */
type Paying = { card: Card | null; choose: () => void };
type Send = (answer: gigRequests.GigRequestAnswer, extra?: Extra) => Promise<void>;

/** Where the request stands, and whether a card pays at once there. */
const stepOf = (request: GigRequest): string => `${request.version} ${request.state} ${request.can.includes('pay')}`;

const back = (role?: GigRequest['role']) => (role === 'helper' ? '/app/my-bids' : '/app/my-gigs');

export default function RequestPage({ requestId }: { requestId: string }) {
  const session = useGigListSession();
  const queryClient = useQueryClient();
  const key = ['gig-request', requestId, session.key];
  const read = useQuery({
    queryKey: key,
    queryFn: async () => (await gigRequests.getGigRequest(requestId)).request,
    enabled: session.active,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: true,
    // The other one, or the bank, may answer while this page is open.
    refetchInterval: (query) => {
      const state = query.state.data?.state ?? '';
      return state === 'holding' ? 5_000 : ['asked', 'suggested', 'unpaid'].includes(state) ? 30_000 : false;
    },
  });
  const [form, setForm] = useState<'suggest' | 'no' | null>(null);
  const [sending, setSending] = useState<gigRequests.GigRequestAnswer | null>(null);
  const [problem, setProblem] = useState('');
  /** Another card than the one it was asked with. */
  const [chosen, setChosen] = useState<Card | null>(null);
  /** The cards are open, for what stood on the page then (`stepOf`). When the request goes on by itself they close: their button would lead elsewhere. */
  const [choosing, setChoosing] = useState<string | null>(null);
  const pressed = useRef(false);
  const { isOnline: online } = useOnlineStatus();
  /** Something is typed into the open form. */
  const [typed, setTyped] = useState(false);
  const request = read.data;
  const shut = () => { setForm(null); setTyped(false); setProblem(''); };
  const closeForm = async () => {
    if (sending || (typed && !(await askBeforeLeaving({ ...LEAVE, variant: 'destructive' })))) return;
    await leave();
    shut();
  };
  const leave = useBackAsks(typed, () => { void closeForm(); });
  useAskBeforeLeaving(typed, LEAVE);

  const send: Send = async (answer, extra) => {
    if (!request || pressed.current || !online) return;
    pressed.current = true;
    setSending(answer);
    setProblem('');
    try {
      const { request: now } = await askingAdult(() => gigRequests.answerGigRequest(requestId, { version: request.version, answer, ...extra }));
      if (!session.isCurrent()) return;
      await leave();
      // A read that began before this answer knows less.
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData(key, now);
      setChosen(null);
      setChoosing(null);
      shut();
      window.scrollTo({ top: 0 });
    } catch (error) {
      if (!session.isCurrent()) return;
      const refused = refusalOf(error);
      let newest = request;
      if (refused.newest) {
        newest = refused.newest;
        queryClient.setQueryData(key, refused.newest);
        // What they typed stays, unless there is nothing left to send it for.
        if (form && !refused.newest.can.includes(form)) { await leave(); setForm(null); setTyped(false); }
      } else if (refused.lost || refused.missing) {
        // The bank may have been asked, and only the answer got lost: what stands now says it.
        const { data: now } = await read.refetch();
        if (!session.isCurrent()) return;
        if (now && now.version !== request.version) { setChosen(null); setChoosing(null); shut(); return; }
        newest = now ?? request;
      }
      setProblem(refused.line);
      if (request.role === 'poster' && isAboutCard(refused.code)) setChoosing(stepOf(newest));
    } finally {
      pressed.current = false;
      setSending(null);
      void queryClient.invalidateQueries({ queryKey: [LISTS_KEY] });
    }
  };

  if (session.retired) return <PageFrame title="Request" back={back()} testId="gig-request"><CouldNotLoad title="Your session changed" body="Reload this page to go on." trying={false} onRetry={() => window.location.reload()} /></PageFrame>;
  const missing = Boolean(read.error) && refusalOf(read.error).missing;
  if (missing || (!request && read.error)) {
    return (
      <PageFrame title="Request" back={back()} testId="gig-request">
        <CouldNotLoad title={missing ? 'This request could not be found' : 'We couldn’t load this request'} body={missing ? 'Only the two people in a request can open it.' : 'Nothing about it has changed.'} trying={read.isFetching} onRetry={() => void read.refetch()} />
      </PageFrame>
    );
  }
  if (!request) return <PageFrame title="Request" back={back()} testId="gig-request"><RowsWaiting label="Loading the request" /></PageFrame>;

  const name = firstName(request.other);
  const helper = request.role === 'helper';
  const open = form && request.can.includes(form) ? form : null;
  const title = open === 'suggest' ? 'Suggest a change' : open === 'no' ? 'Can’t make it'
    : request.state === 'booked' ? (helper ? 'Your visit' : 'Your task') : helper ? `Request from ${name}` : 'Your request';
  const off = sending !== null || !online;
  const shown = online ? problem : OFFLINE;
  const answering = helper && request.state === 'asked' && !open;
  const terms = tableOf(request);
  const pays = request.can.includes('pay');
  // Another card counts only until the yes it is chosen for. From then on, also when that yes came from another tab, it is the one that pays.
  const card = (!pays && request.can.includes('yes') ? chosen : null) ?? request.card ?? null;
  const picking = choosing === stepOf(request) && !helper && terms.price > 0 && (pays || request.can.includes('yes'));
  const wrong = request.unpaid?.line ?? (!card ? null : card.expired ? `${card.name} has expired` : lasts(card, terms) ? null : ENDS_FIRST);
  const paying = { card, choose: () => { setProblem(''); setChoosing(stepOf(request)); } };
  return (
    <PageFrame title={title} back={back(request.role)} onBack={open ? () => void closeForm() : undefined} testId="gig-request" width={answering ? 'max-w-5xl' : 'max-w-2xl'}>
      {open === 'suggest' ? <Suggest request={request} name={name} off={off} sending={sending !== null} problem={shown} onProblem={setProblem} onTyped={setTyped} send={send} />
        : open === 'no' ? <SayNo name={name} off={off} sending={sending !== null} problem={shown} onTyped={setTyped} send={send} />
          : answering ? <Asked request={request} name={name} off={off} sending={sending} problem={shown} send={send} onForm={(next) => { setProblem(''); setForm(next); }} />
            : <Standing request={request} name={name} off={off} sending={picking ? null : sending} problem={picking ? '' : ['asked', 'suggested', 'unpaid'].includes(request.state) ? shown : problem} send={send} paying={paying} />}
      {picking && (
        <CardSheet reason={wrong} problem={shown} without={needsAnother(request) ? request.card?.id : null} chosen={card?.id ?? null} known={request.card ? [request.card] : []}
          button={(one) => (pays ? bookWords(name, terms, one) : 'Use this card')} held={pays ? (one) => heldWords(terms, one, null) : undefined} busy={sending !== null} online={online}
          onUse={(one) => { if (pays) { void send('pay', { card_id: one.id }); return; } setChosen(one); setProblem(''); setChoosing(null); }}
          onClose={() => setChoosing(null)} />
      )}
    </PageFrame>
  );
}

const poster = (request: GigRequest): string => {
  const { other, source, time_zone: zone } = request;
  return [
    other?.verified_home ? 'Verified home' : null,
    source ? `you worked together ${dayOf(source.done_at, zone)}` : null,
    other?.miles != null ? (other.miles < 1 ? 'less than a mile away' : `${other.miles} mi`) : null,
  ].filter(Boolean).join(' · ') || 'You worked together before';
};
const Where = ({ request }: { request: GigRequest }) => (request.same_place ? <Fact label="Where">{request.source ? `Same place as ${dayOf(request.source.done_at, request.time_zone)}` : 'Same place as last time'}</Fact> : null);

/** The helper, before they answer. */
function Asked({ request, name, off, sending, problem, send, onForm }: { request: GigRequest; name: string; /** Nothing can be sent now. */ off: boolean; sending: string | null; problem: string; send: Send; onForm: (form: 'suggest' | 'no') => void }) {
  const { asked, time_zone: zone, can, your_time: fits } = request;
  const when = whenOf(asked, zone);
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <div className="min-w-0 space-y-5">
        <section className={CARD}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[14px]">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary-50 px-3 py-1 font-semibold text-primary-700 dark:bg-primary-950 dark:text-primary-200"><Lock aria-hidden className="h-3.5 w-3.5" />Only you were asked</span>
            {request.answer_by && <span className="text-app-text-secondary">Answer by {momentOf(request.answer_by)}</span>}
          </div>
          <Person person={request.other} line={poster(request)} />
          {request.note && <blockquote className="mt-3 whitespace-pre-line break-words rounded-xl bg-app-surface-sunken px-3 py-2.5 text-[15px] leading-6 text-app-text">“{request.note}”</blockquote>}
        </section>
        <section className={CARD}>
          <h2 className="break-words text-[18px] font-bold text-app-text">{request.title}</h2>
          <p className="mt-1 whitespace-pre-line break-words text-[15px] leading-6 text-app-text-secondary">{request.description}</p>
          <Items items={request.items} />
          <Includes rows={request.includes} mine />
          <dl className="mt-3 divide-y divide-app-border-subtle border-t border-app-border-subtle">
            <Fact label="When">{when}</Fact>
            <Fact label="Takes about">{lengthOf(asked.minutes)}</Fact>
            <Where request={request} />
            {request.sums ? <SumFacts sums={request.sums} name={name} helper /> : <Fact label="Price">{priceOf(asked.price)}</Fact>}
          </dl>
        </section>
        <GoodToKnow answers={request.answers} />
      </div>
      <div className="min-w-0 space-y-4 lg:sticky lg:top-20">
        {fits === 'free' && <Said tone="good" icon={CalendarCheck} title="You’re free then" testId="fits-free">{when}</Said>}
        {fits === 'busy' && <Said tone="warning" icon={CalendarX} title="Your calendar has something then" testId="fits-busy">Free that time first{can.includes('suggest') ? ', or suggest another one' : ''}. {name} isn’t told that you’re busy.</Said>}
        {fits === 'unclear' && <Said tone="plain" icon={CalendarClock} title="Check your own calendar" testId="fits-unclear">We couldn’t tell whether you’re free then.</Said>}
        {asked.price === 0 && <p className="text-[14px] leading-5 text-app-text-secondary">This visit is free: {name} doesn’t pay you for it here. You get the address once you say yes.</p>}
        {asked.price > 0 && <p className="text-[14px] leading-5 text-app-text-strong">{SET_OFF_LATER}</p>}
        {problem && <Problem>{problem}</Problem>}
        {can.includes('yes') && (
          <button type="button" onClick={() => void send('yes')} disabled={off} data-testid="request-yes" className={`w-full ${FILLED_BUTTON}`}>
            {sending === 'yes' ? 'Saying yes…' : asked.price > 0 ? `Accept for ${priceOf(asked.price)}` : 'Accept this free visit'}
          </button>
        )}
        {sending === 'yes' && asked.price > 0 && <p role="status" className="text-center text-[14px] font-semibold text-app-text-strong">{SECONDS}</p>}
        <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
          {can.includes('suggest') && <button type="button" onClick={() => onForm('suggest')} disabled={off} data-testid="request-suggest" className={QUIET_BUTTON}>Suggest a change</button>}
          {can.includes('no') && <button type="button" onClick={() => onForm('no')} disabled={off} data-testid="request-no" className={QUIET_BUTTON}>Can’t make it</button>}
        </div>
      </div>
    </div>
  );
}

function Suggest({ request, name, off, sending, problem, onProblem, onTyped, send }: { request: GigRequest; name: string; off: boolean; sending: boolean; problem: string; onProblem: (line: string) => void; onTyped: (typed: boolean) => void; send: Send }) {
  const { asked, time_zone: zone } = request;
  const [start, setStart] = useState(() => toField(asked.start, zone));
  const [minutes, setMinutes] = useState(asked.minutes);
  const [note, setNote] = useState('');
  /** A free visit stays free here. */
  const priced = asked.price > 0;
  const [price, setPrice] = useState(() => priceText(asked.price));
  const from = fromField(start, zone);
  const suggest = () => {
    if (!from) { onProblem('Choose a day and time.'); return; }
    if (from.getTime() <= Date.now()) { onProblem('Choose a time that is still ahead.'); return; }
    const change = { start: from.toISOString(), minutes };
    const amount = priced ? typedPrice(price) : asked.price;
    if (amount === null) { onProblem(ENTER_PRICE); return; }
    if (sameTime(change, asked) && amount === asked.price) { onProblem(priced ? 'Change the time, the length or the price first.' : 'Change the time or the length first.'); return; }
    void send('suggest', { ...change, price: amount, note: note.trim() || null });
  };
  return (
    <div className="space-y-5">
      <p className="text-[15px] leading-6 text-app-text-secondary">You can do this once. {name} says yes or no.</p>
      <section className={CARD}>
        <p className="mb-4 text-[15px] leading-6 text-app-text"><span className="text-app-text-secondary">{name} asked for</span> <strong>{whenOf(asked, zone)}</strong></p>
        <WhenFields start={start} minutes={minutes} zoneName={otherClock(zone, from ?? new Date(asked.start))} onStart={(value) => { setStart(value); onTyped(true); }} onMinutes={(value) => { setMinutes(value); onTyped(true); }} disabled={sending} />
        {priced && (
          <>
            <label className={`mt-4 ${LABEL}`}>
              Your price
              <span className="relative block">
                <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-base text-app-text-secondary">$</span>
                <input value={price} inputMode="decimal" autoComplete="off" maxLength={12} onChange={(e) => { setPrice(e.target.value); onTyped(true); }} disabled={sending} data-testid="suggest-price" className={`${FIELD} pl-7`} />
              </span>
            </label>
            <p className="mt-1.5 text-[13px] leading-5 text-app-text-secondary">This is what {name} pays. What you get of it stands on your request once it is sent.</p>
          </>
        )}
        <label className={`mt-4 ${LABEL}`}>
          A short note (optional)
          <textarea value={note} maxLength={500} rows={3} onChange={(e) => { setNote(e.target.value); onTyped(true); }} disabled={sending} data-testid="suggest-note" className={FIELD} />
        </label>
        <p className="mt-1.5 text-[13px] text-app-text-secondary">{name} reads this.</p>
      </section>
      {problem && <Problem>{problem}</Problem>}
      <button type="button" onClick={suggest} disabled={off} data-testid="suggest-send" className={`w-full ${FILLED_BUTTON}`}>{sending ? 'Sending…' : `Send to ${name}`}</button>
    </div>
  );
}

const REASONS: { key: gigRequests.GigRequestReason; label: string }[] = [
  { key: 'busy', label: 'Busy at that time' }, { key: 'break', label: 'Taking a break' }, { key: 'private', label: 'I’d rather not say' },
];
function SayNo({ name, off, sending, problem, onTyped, send }: { name: string; off: boolean; sending: boolean; problem: string; onTyped: (typed: boolean) => void; send: Send }) {
  const [reason, setReason] = useState<gigRequests.GigRequestReason | null>(null);
  const [note, setNote] = useState('');
  return (
    <div className="space-y-5">
      <fieldset className="space-y-2">
        <legend className="mb-2 text-[15px] font-semibold text-app-text">Tell {name} why, if you like</legend>
        {REASONS.map(({ key, label }) => (
          <label key={key} className={`flex min-h-[48px] cursor-pointer items-center gap-3 rounded-xl border bg-app-surface px-4 text-[15px] text-app-text ${reason === key ? 'border-primary-500 ring-1 ring-primary-500' : 'border-app-border'}`}>
            <input type="radio" name="reason" checked={reason === key} onChange={() => setReason(key)} disabled={sending} className="h-4 w-4 accent-primary-600" />
            {label}
          </label>
        ))}
        {reason === 'private' && <p className="text-[13px] text-app-text-secondary">{name} is told only that you can’t make it.</p>}
      </fieldset>
      <label className={LABEL}>
        Add a note (optional)
        <textarea value={note} maxLength={500} rows={3} onChange={(e) => { setNote(e.target.value); onTyped(Boolean(e.target.value.trim())); }} disabled={sending} data-testid="no-note" className={FIELD} />
      </label>
      {problem && <Problem>{problem}</Problem>}
      <button type="button" onClick={() => void send('no', { ...(reason ? { reason } : {}), note: note.trim() || null })} disabled={off} data-testid="no-send" className={`w-full ${FILLED_BUTTON}`}>{sending ? 'Sending…' : `Tell ${name}`}</button>
    </div>
  );
}

/** What stands now, in one sentence, for the one reading it. */
function words(request: GigRequest, name: string): { tone: 'good' | 'info' | 'plain'; icon: typeof Info; title: string; line: string } {
  const { role, state, ended_by: by, change, agreed, answer, answer_by: until, ended_at: ended, asked, time_zone: zone } = request;
  const helper = role === 'helper';
  const day = (terms: { start: string }) => dayOf(terms.start, zone);
  const mine = by === role;
  switch (state) {
    case 'asked': return { tone: 'info', icon: Clock, title: `Sent to ${name}`, line: `${name} has until ${until ? momentOf(until) : 'the visit'} to answer. Nobody else can see it.` };
    case 'suggested': return helper
      ? { tone: 'info', icon: Clock, title: `You suggested ${change ? whenOf(change, zone) : 'a change'}`, line: `${name} has until ${until ? momentOf(until) : 'the visit'} to answer. Nothing is booked yet. If ${name} says no, this request ends.` }
      : { tone: 'info', icon: CalendarClock, title: `${name} suggests a change`, line: `${until ? `Answer by ${momentOf(until)}. ` : ''}Nothing is booked until you say yes.` };
    case 'holding': return { tone: 'info', icon: Clock, title: 'Not booked yet', line: helper
      ? 'You both said yes, but the money isn’t held yet. Please don’t set off. We’ll tell you when it is.'
      : `You both said yes. We’re asking your bank to hold ${priceOf((change ?? asked).price)}. This can take a few minutes.` };
    case 'unpaid': return { tone: 'info', icon: Info, title: 'Not booked yet', line: helper
      ? 'You both said yes, but the money isn’t held. Please don’t set off. We’ll tell you when it is.'
      : [request.unpaid?.line ?? 'The money isn’t held.', request.can.includes('pay') ? (until ? `You have until ${momentOf(until)}.` : '') : ''].filter(Boolean).join(' ') };
    case 'booked': return { tone: 'good', icon: CalendarCheck, title: helper ? `You’re booked for ${agreed ? whenOf(agreed, zone) : 'this visit'}` : `${name} is booked for ${agreed ? whenOf(agreed, zone) : 'this visit'}`, line: 'It’s an ordinary task of the two of you now. Nobody else can see it.' };
    case 'declined': return helper
      ? { tone: 'plain', icon: X, title: 'You said no', line: `${name} was told. Nothing is booked.` }
      : { tone: 'plain', icon: X, title: `${name} can’t make ${day(asked)}`, line: answer?.note ? `“${answer.note}”` : answer?.reason === 'busy' ? `${name} is busy at that time.` : answer?.reason === 'break' ? `${name} is taking a break.` : 'Nobody is booked.' };
    case 'passed': return helper
      ? { tone: 'plain', icon: X, title: `${name} said no to your change`, line: 'This request has ended. Nothing is booked.' }
      : { tone: 'plain', icon: X, title: change ? `You passed on ${day(change)}` : 'You passed on the change', line: `${name} was told. This request has ended.` };
    case 'no_answer': return mine && !helper
      ? { tone: 'plain', icon: Clock, title: 'You didn’t answer in time', line: `The suggestion ended${ended ? ` ${momentOf(ended)}` : ''}. Nobody is booked.` }
      : mine ? { tone: 'plain', icon: Clock, title: 'This request has ended', line: `It was open until ${ended ? momentOf(ended) : 'its time ran out'}. ${name} may have made other plans.` }
      : { tone: 'plain', icon: Clock, title: `${name} didn’t answer in time`, line: `${helper ? 'This' : 'Your'} request ended${ended ? ` ${momentOf(ended)}` : ''}. Nobody is booked.` };
    case 'not_paid': return { tone: 'plain', icon: X, title: 'Nobody is booked', line: helper
      ? `The money wasn’t held in time. ${whenOf(change ?? asked, zone)} is free again.`
      : 'The money wasn’t held in time. You can ask again.' };
    case 'taken_back': return mine
      ? { tone: 'plain', icon: Undo2, title: helper ? 'You took it back' : 'You took this request back', line: 'Nothing was booked.' }
      : { tone: 'plain', icon: Undo2, title: helper ? `${name} took this request back` : `${name} took it back`, line: 'Nothing was booked.' };
    case 'ended': return { tone: 'plain', icon: Info, title: 'This request has ended', line: 'Nothing is booked.' };
    // A step this page doesn't know yet: it still goes on, and only a newer page can answer it.
    default: return { tone: 'info', icon: Info, title: 'Reload the page to answer this.', line: '' };
  }
}

function Standing({ request, name, off, sending, problem, send, paying }: { request: GigRequest; name: string; off: boolean; sending: string | null; problem: string; send: Send; paying: Paying }) {
  const router = useRouter();
  const { role, state, can, asked, change, agreed, time_zone: zone, source, other } = request;
  const helper = role === 'helper';
  const said = words(request, name);
  const over = OVER.includes(state);
  const unheld = UNHELD.includes(state);
  const known = over || unheld || ['asked', 'suggested', 'booked'].includes(state);
  /** What the two agreed on, booked or not yet. */
  const settled = agreed ?? (unheld || state === 'not_paid' ? change ?? asked : null);
  const choosing = state === 'suggested' && !helper && change;
  const day = change ? new Date(change.start).toLocaleDateString('en-US', { ...(zone ? { timeZone: zone } : {}), weekday: 'long' }) : '';

  const terms = tableOf(request);
  /** The same card can't do it: only another one is offered. */
  const another = needsAnother(request);
  /** A yes to a price needs a card that is good until the visit is over. */
  const wantsCard = Boolean(choosing) && terms.price > 0 && !cardFits(paying.card, terms);
  // Nothing is promised of a card that has expired, ends before the visit is over, or is gone.
  const held = helper ? (unheld ? null : SET_OFF_LATER)
    : !cardFits(paying.card, terms) ? null
    : state === 'asked' ? heldWords(terms, paying.card, `${name} says yes`)
    : state === 'suggested' ? heldWords(terms, paying.card, 'you say yes')
    : state === 'unpaid' && !another ? heldWords(terms, paying.card, null) : null;

  const takeBack = async () => {
    const ok = await confirmStore.open({
      title: unheld && helper ? 'Take back your yes?' : helper ? 'Take back your suggestion?' : 'Take back this request?',
      description: unheld ? `This request ends, and nobody is booked. ${name} is told.` : helper ? `${name}’s first time stays, if there’s still time to answer. You can’t suggest another change.` : `${name} can’t say yes to it any more. You can ask again later.`,
      confirmLabel: 'Take it back', cancelLabel: 'Keep it', variant: 'primary',
    });
    if (ok) await send('take_back');
  };

  return (
    <div className="space-y-5">
      <Said tone={said.tone} icon={said.icon} title={said.title} testId={`request-${state}`}>{said.line}</Said>
      {request.not_held?.line && <Said tone={['later', 'asking'].includes(request.not_held.state) ? 'info' : 'warning'} icon={Info} title={request.not_held.line} testId="request-not-held" />}

      <section className={CARD}>
        {choosing && <div className="mb-3"><Person person={other} line={other?.rating != null ? `${other.rating.toFixed(1)} from ${other.reviews} ${other.reviews === 1 ? 'review' : 'reviews'}` : 'You worked together before'} /></div>}
        <h2 className="break-words text-[17px] font-bold text-app-text">{request.title}</h2>
        {!over && !choosing && <p className="mt-1 whitespace-pre-line break-words text-[14px] leading-5 text-app-text-secondary">{request.description}</p>}
        {!over && <Items items={request.items} />}
        <dl className="mt-2 divide-y divide-app-border-subtle">
          {settled ? <Fact label="When">{whenOf(settled, zone)}</Fact>
            : <Fact label={helper ? `${name} asked for` : over || change ? 'You asked for' : 'When'}>{whenOf(asked, zone)}</Fact>}
          {change && !settled && <Fact label={helper ? 'You suggested' : over ? `${name} suggested` : `${name} can do`}>{whenOf(change, zone)}</Fact>}
          {change?.note && !over && !settled && <Fact label={helper ? 'You wrote' : `${name} wrote`}>“{change.note}”</Fact>}
          <Fact label="Price">{change && !settled && change.price !== asked.price ? `${priceOf(change.price)}, not ${priceOf(asked.price)}` : priceOf((settled ?? asked).price)}</Fact>
          {!over && <Where request={request} />}
          {over && <Fact label="Who saw it">Only you and {other ? name : 'the other person'}</Fact>}
        </dl>
        {request.note && !over && <p className="mt-2 whitespace-pre-line break-words text-[14px] leading-5 text-app-text-secondary">{helper ? `${name} wrote` : 'You wrote'}: “{request.note}”</p>}
      </section>
      {!over && <GoodToKnow answers={request.answers} />}

      {request.sums && known && (
        <section className={CARD} aria-label="The money" data-testid="request-money">
          <dl className="divide-y divide-app-border-subtle">
            <SumFacts sums={request.sums} name={name} helper={helper} />
            {!helper && state !== 'holding' && <Fact label="Held now">$0</Fact>}
            {!helper && <CardFact card={paying.card} onChoose={can.includes('yes') || can.includes('pay') ? paying.choose : undefined} disabled={off} />}
          </dl>
          {held && <p className="mt-2 text-[14px] leading-5 text-app-text-strong" data-testid="request-held">{held}</p>}
        </section>
      )}

      {problem && <Problem>{problem}</Problem>}
      {sending && ['yes', 'pay'].includes(sending) && terms.price > 0 && <p role="status" className="text-[14px] font-semibold text-app-text-strong">{SECONDS}</p>}

      {can.includes('pay') && (
        <div className="grid gap-2 sm:grid-cols-2">
          {another ? <button type="button" onClick={paying.choose} disabled={off} data-testid="request-card" className={FILLED_BUTTON}>{request.card ? 'Choose another card' : 'Choose a card'}</button> : (
            <>
              <button type="button" onClick={() => void send('pay', { card_id: request.card?.id })} disabled={off} data-testid="request-pay" className={FILLED_BUTTON}>{bookWords(name, terms, request.card ?? null)}</button>
              <button type="button" onClick={paying.choose} disabled={off} data-testid="request-other-card" className={QUIET_BUTTON}>Choose another card</button>
            </>
          )}
        </div>
      )}
      {choosing && (
        <>
          <p className="text-[14px] leading-5 text-app-text-secondary">{change.price > 0 ? '' : `If you say yes, ${name} is booked. `}If you say no, this request ends. {name} can suggest only one change.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {can.includes('yes') && wantsCard && <button type="button" onClick={paying.choose} disabled={off} data-testid="change-card" className={FILLED_BUTTON}>{paying.card ? 'Choose another card' : 'Choose a card'}</button>}
            {can.includes('yes') && !wantsCard && <button type="button" onClick={() => void send('yes', change.price > 0 ? { card_id: paying.card?.id } : undefined)} disabled={off} data-testid="change-yes" className={FILLED_BUTTON}>{sending === 'yes' ? 'Booking…' : sameTime(change, asked) ? 'Yes, that works' : `Yes, ${day} works`}</button>}
            {can.includes('no') && <button type="button" onClick={() => void send('no')} disabled={off} data-testid="change-no" className={QUIET_BUTTON}>{sending === 'no' ? 'Saying no…' : 'No, thanks'}</button>}
          </div>
        </>
      )}
      {state === 'asked' && <p className="text-[14px] leading-5 text-app-text-secondary">Nothing is booked until {name} says yes. If {name} can’t, we ask you what’s next. It never becomes a public task by itself.</p>}
      {known && can.includes('take_back') && (
        <button type="button" onClick={() => void takeBack()} disabled={off} data-testid="request-take-back" className={`w-full sm:w-auto ${QUIET_BUTTON}`}>{sending === 'take_back' ? 'Taking it back…' : helper ? 'Take it back' : 'Take back this request'}</button>
      )}

      {state === 'booked' && request.task_id && <button type="button" onClick={() => router.push(`/app/gigs/${request.task_id}`)} data-testid="request-task" className={`w-full sm:w-auto ${FILLED_BUTTON}`}>Open the visit</button>}
      {helper && state === 'no_answer' && request.ended_by === 'helper' && source && (
        <section className={CARD}>
          <h2 className="text-[16px] font-bold text-app-text">Still free then?</h2>
          <p className="mt-0.5 text-[14px] leading-5 text-app-text-secondary">You can write to {name} from your earlier job.</p>
          <button type="button" onClick={() => router.push(`/app/gigs/${source.id}`)} className={`mt-3 w-full sm:w-auto ${QUIET_BUTTON}`}>Open your earlier job</button>
        </section>
      )}

      {over && !helper && (
        <section aria-label="What next?">
          <h2 className="mb-2 px-1 text-[17px] font-bold text-app-text">What next?</h2>
          <RowList>
            {request.can_ask_again && source && <Row look={{ icon: CalendarPlus, tile: 'bg-primary-50 text-primary-700 dark:bg-primary-950 dark:text-primary-200' }} title={`Ask ${name} for another date`} line="Still private" href={`/app/gigs/${source.id}/book-again`} testId="next-again" />}
            {launchFeatures.openGigs && <Row look={{ icon: Users, tile: 'bg-app-surface-sunken text-app-text-secondary' }} title="Look for someone else" line="You review a new public task first" testId="next-public"
              onOpen={() => router.push(publicTaskFrom({ title: request.title, description: request.description, category: request.category, includes: request.includes, start: asked.start, minutes: asked.minutes }))} />}
            <Row look={{ icon: Check, tile: 'bg-app-surface-sunken text-app-text-secondary' }} title="Leave it for now" line="Nothing is charged" href="/app/my-gigs" testId="next-leave" />
          </RowList>
        </section>
      )}
    </div>
  );
}
