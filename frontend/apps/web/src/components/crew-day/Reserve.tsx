'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Star } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import CardForm from './CardForm';
import { NotKnown, tryOf } from './lostTap';
import { BankRefused, nobodyKnows } from './PayAgain';
import { askAbout, becameOf, dropReserveTap, lostReserveTap, mayAsk, noteReserveTap, onItsWay, type ReserveTap } from './reserveTap';
import { Busy, Card, Checks, Choice, Problem, Rows, StateCard, Term, When, aboveFoot, besidePlus, dollars, footBar, isPriced, priceRows, primaryButton, quietButton, secondaryButton } from './parts';

type Reservable = crewDays.CrewDayReservable;
type Mode = crewDays.CrewDayReserveMode;
type Picked = Record<string, { option: string; extras: string[] }>;
/** What each offer includes, from the street's own page: a home reads the work before it agrees to it. */
export type Scope = Pick<crewDays.CrewDayOfferTerms, 'id' | 'commitment' | 'included' | 'excluded' | 'prep_note' | 'rain_date'>;

const totalOf = (offer: Reservable, { option, extras }: Picked[string]) => (offer.options.find((one) => one.option_id === option)?.price_cents ?? 0) + offer.add_ons.filter((one) => extras.includes(one.id)).reduce((sum, one) => sum + one.price_cents, 0);
const agreeWords = (count: number) => (count > 1 ? `I agree to this for each of these ${count} days.` : 'I agree to this.');

export function Includes({ scope, rain }: { scope: Scope | undefined; /** What the server says of a rain date; undefined where it says nothing. */ rain?: string | null }) {
  if (!scope) return rain ? <Term name="Rain date">{rain}</Term> : null;
  return (
    <div className="space-y-2">
      {scope.included.length > 0 && <Checks items={scope.included} />}
      {scope.excluded.length > 0 && <Term name="Not included">{scope.excluded.join('. ')}.</Term>}
      {scope.prep_note && <Term name="Before the visit">{scope.prep_note}</Term>}
      {rain && <Term name="Rain date">{rain}</Term>}
      {rain === undefined && scope.rain_date && <Term name="Rain date">{scope.rain_date.date_text}, {scope.rain_date.window_text}. If it rains the crew can offer you this day, and you choose it then, or cancel free.</Term>}
    </div>
  );
}

/** Changing a reservation keeps the card that is there: only the words are agreed to anew. */
function SameCard({ label, words, wordIds, permission, busy, problem, onSend, onOther }: { label: string; words: string; wordIds: string; permission: string | null; busy: boolean; problem: string; onSend: () => void; onOther: () => void }) {
  const [agreed, setAgreed] = useState(false);
  const [may, setMay] = useState(false);
  const [pressed, setPressed] = useState(false);
  const box = useRef<HTMLFormElement>(null);
  const open = !agreed || Boolean(permission && !may);
  return (
    <form ref={box} className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (open) { setPressed(true); box.current?.querySelector<HTMLInputElement>('input:not(:checked)')?.focus(); return; } onSend(); }}>
      <Card title="Your card"><p className="text-sm leading-5 text-app-text-strong">{label}. Nothing is held yet.</p><button type="button" className={`${quietButton} -ml-3 mt-1`} disabled={busy} onClick={onOther}>Use another card</button></Card>
      {permission && <Choice type="checkbox" checked={may} onChange={() => setMay(!may)} title={<span className="text-sm font-normal leading-5">{permission}</span>} />}
      <Choice type="checkbox" describedBy={wordIds} checked={agreed} onChange={() => setAgreed(!agreed)} title={<span className="text-sm font-normal leading-5">{words}</span>} />
      <Problem>{problem || (pressed && open ? 'Tick this first, so that we know you read it.' : '')}</Problem>
      <button type="submit" className={primaryButton} disabled={busy}><Busy on={busy}>Change my reservation</Busy></button>
    </form>
  );
}

/**
 * Reserving before any crew has said yes: one crew, or every day that is fine. The home agrees once, to exactly the words that
 * are shown, for each alternative with its own total. The card is saved; nothing is held and nothing is charged by it.
 */
export default function Reserve({ requestId, homeId, scopes, start, onBack, onDone }: { requestId: string; /** The home whose reservation is changed. */ homeId: string | null; scopes: Scope[]; /** The offer it was opened from, or null for "Let Pantopus match me". */ start: string | null; onBack: () => void; onDone: (reservation: crewDays.CrewDayReservation) => void }) {
  const [all, setAll] = useState<crewDays.CrewDayReservation | null>(null);
  const [problem, setProblem] = useState('');
  const [mode, setMode] = useState<Mode>(start ? 'this_crew' : 'match_me');
  const [home, setHome] = useState('');
  const [picked, setPicked] = useState<Picked>({});
  // What was picked for each day, also while it isn't picked: going back to one brings its work and extras back.
  const before = useRef<Picked>({});
  useEffect(() => { Object.assign(before.current, picked); }, [picked]);
  const [first, setFirst] = useState<string | null>(null);
  const [preview, setPreview] = useState<crewDays.CrewDayReservePreview | null>(null);
  // Every new wording is one of its own: a tick given to the one before doesn't count for it.
  const [wording, setWording] = useState(0);
  const [busy, setBusy] = useState(false);
  // A yes nobody has an answer to, also from before a reload. Until it is known what became of it, nothing here can be said yes to.
  const [lost, setLost] = useState<ReserveTap | null>(() => lostReserveTap(requestId));
  const [lookedFor, setLookedFor] = useState('');
  const unsure = lost !== null;
  const [newCard, setNewCard] = useState(false);
  // On its way: leaving the page now wouldn't take it back.
  const [sending, setSending] = useState(false);
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const result = useRef<crewDays.CrewDayReservation | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const usual = (offer: Reservable) => ({ option: (offer.options.find((one) => one.suggested) ?? (offer.options.length === 1 ? offer.options[0] : undefined))?.option_id ?? '', extras: [] as string[] });
  /** `keep`: an offer went while the home was choosing. What it had picked and is still there stays picked. */
  const load = useCallback((keep?: Picked, forHome: string | null = homeId) => {
    setProblem('');
    crewDays.readReservation(requestId, forHome).then(({ reservation }) => {
      setAll(reservation);
      const { mine } = reservation;
      const can = reservation.offers.filter((offer) => offer.can.reserve);
      if (keep) {
        setPicked(Object.fromEntries(Object.entries(keep).filter(([id, { option }]) => can.some((offer) => offer.offer_id === id && offer.options.some((one) => one.option_id === option)))));
        if (!reservation.can.match) setMode('this_crew');
        return;
      }
      setHome(mine?.home_id ?? reservation.home_id ?? forHome ?? reservation.homes[0]?.home_id ?? '');
          const matching = reservation.can.match && (mine?.can.change ? mine.mode === 'match_me' : !start);
      // Changing begins with what was agreed to; a new one with the offer it was opened from, or with every yes there is.
      const from = mine?.can.change ? mine.alternatives.filter((one) => one.state !== 'over').map((one) => one.offer_id) : start ? [start] : can.filter((offer) => offer.works?.yes).map((offer) => offer.offer_id);
      setPicked(Object.fromEntries(can.filter((offer) => from.includes(offer.offer_id)).slice(0, matching ? reservation.most : 1).map((offer) => {
        const agreed = mine?.can.change ? mine.alternatives.find((one) => one.offer_id === offer.offer_id) : undefined;
        const items = agreed?.line_items ?? [];
        const had = agreed?.option_id ?? items.find((item) => item.kind === 'option')?.id;
        const option = offer.options.find((one) => one.option_id === had);
        return [offer.offer_id, option ? { option: option.option_id, extras: (agreed?.add_on_ids ?? items.filter((item) => item.kind !== 'option').map((item) => item.id)).filter((id) => offer.add_ons.some((one) => one.id === id)) } : agreed && offer.options.length > 1 ? { option: '', extras: [] } : usual(offer)];
      })));
      setFirst((mine?.alternatives.find((one) => one.first) ?? null)?.offer_id ?? can.find((offer) => offer.works?.first)?.offer_id ?? null);
      setMode(matching ? 'match_me' : 'this_crew');
    }).catch((error) => setProblem(apiError(error).message));
  }, [requestId, homeId, start]);
  useEffect(() => { window.scrollTo({ top: 0 }); load(); }, [load]);
  // What was pressed to come here is gone: the keyboard and a screen reader go on from the title.
  const ready = all !== null;
  useEffect(() => { if (ready || unsure) { window.scrollTo({ top: 0 }); title.current?.focus({ preventScroll: true }); } }, [ready, unsure]);
  const cardFor = useCallback(() => crewDays.reservationCard(requestId), [requestId]);

  const mine = all?.mine?.can.change ? all.mine : null;
  const ids = Object.keys(picked);
  const choice: crewDays.CrewDayReserveChoice = { mode, home_id: home, options: ids.map((id) => ({ offer_id: id, option_id: picked[id].option, add_on_ids: picked[id].extras, ...(mode === 'match_me' && id === first ? { first: true } : {}) })) };
  const toStep = () => { window.scrollTo({ top: 0 }); requestAnimationFrame(() => title.current?.focus({ preventScroll: true })); };
  const show = (next: crewDays.CrewDayReservePreview | null) => { setPreview(next); setWording((n) => n + 1); };
  // The request owns the current offers and assignment. Throw away the old selection and consent together.
  const changedAssignment = (error: unknown) => {
    const { code, message } = apiError(error);
    if (code !== 'NOT_POSSIBLE') return false;
    if (here.current) {
      show(null);
      setAll(null);
      toast.error(message, 10_000);
      onBack();
    }
    return true;
  };
  const read = async () => {
    if (busy || !all) return;
    if (!ids.length) { setProblem(mode === 'match_me' ? 'Pick at least two days, or reserve one crew.' : 'Pick a crew and day first.'); return; }
    if (mode === 'match_me' && ids.length < 2) { setProblem('Pick at least two days, or reserve one crew.'); return; }
    const open = all.offers.find((offer) => picked[offer.offer_id] && !picked[offer.offer_id].option);
    if (open) { setProblem(`Pick what fits your home at ${open.crew.name}.`); return; }
    setBusy(true);
    setProblem('');
    try { show((await crewDays.previewReservation(requestId, choice)).preview); toStep(); } catch (error) { if (!changedAssignment(error)) setProblem(apiError(error).message); }
    setBusy(false);
  };
  /** What the server says no to: the words moved, or an offer went. Either way nothing was reserved. */
  const refused = (error: unknown) => {
    if (changedAssignment(error)) return;
    const { code } = apiError(error);
    const next = (error as { data?: { preview?: crewDays.CrewDayReservePreview } })?.data?.preview;
    if (code === 'CHANGED' && next) { show(next); toast.info('A price or a day just changed. Read it again before you reserve.', 10_000); toStep(); return; }
    if (['OFFER_ENDED', 'ONE_RESERVATION', 'HAS_VISIT', 'BEING_CHECKED', 'CHANGED'].includes(String(code))) { show(null); load(picked); toast.error(apiError(error).message, 10_000); toStep(); }
  };
  const send = async (setupId: string | null) => {
    if (!preview) throw new Error('Read it first.');
    const data = { ...choice, version: preview.version, consent: true as const };
    if (window.navigator.onLine === false) throw new BankRefused("You're offline. Nothing was sent. Try again once you're connected.");
    const tap = all && noteReserveTap(requestId, mine ? 'change' : 'make', choice, all);
    if (!tap) throw new BankRefused("We couldn't start, and nothing was sent. Reload this page and try again.");
    const number = tap.numbered ? tap.id : undefined;
    setSending(true);
    try {
      const answer = await onItsWay(tap, () => (mine ? crewDays.changeReservation(requestId, { ...data, ...(setupId ? { setup_intent_id: setupId } : {}) }, number) : crewDays.makeReservation(requestId, { ...data, setup_intent_id: setupId as string }, number)));
      // An answer that doesn't say of this very number that it went through is looked up, never shown as a success.
      if (number && becameOf(tap, answer.reservation.mine, answer.try) !== 'went') throw new NotKnown();
      result.current = answer.reservation;
      dropReserveTap(requestId, tap);
    } catch (error) {
      // The server's word about this very number counts more than how its answer looks.
      const became = tryOf(error);
      // An error although it went through is looked up as well.
      const open = became?.id === tap.id ? !became.known || became.outcome === 'done' : nobodyKnows(error);
      if (!open) dropReserveTap(requestId, tap);
      if (!here.current) toast.error(open ? "We don't know whether you're reserved. Look at your request before you try again." : `You're not reserved. ${apiError(error).message}`, 10_000);
      else if (open) setLost(tap); else refused(error);
      throw open ? new NotKnown() : error;
    } finally { setSending(false); }
  };
  const done = () => { if (result.current) onDone(result.current); };
  /** After a lost answer: only that ends it. */
  const checkAgain = async () => {
    if (!lost || busy) return;
    setBusy(true);
    try {
      const { reservation, said, became } = await askAbout(requestId, lost);
      const stands = Boolean(reservation.mine) && reservation.mine?.status !== 'ended';
      if (became || lost.raw !== undefined) { dropReserveTap(requestId, lost); setLost(null); }
      if (became === 'went') onDone(reservation);
      // It never got there: what was read stands here still, to be agreed to once more.
      else if (became === 'not' && !stands) { if (said?.outcome !== 'void') { show(null); load(); } toast.info("It didn't go through, so you're not reserved. You can reserve again.", 10_000); }
      else if (became || lost.raw !== undefined) { show(null); load(); toast.info(became === 'over' ? 'Your reservation moved on meanwhile, so it couldn\'t be changed. This is how it stands.' : !became ? 'This is how your reservation stands.' : became === 'not' ? 'It didn\'t go through. This is how your reservation stands.' : `It went through, and your reservation has ${stands ? 'changed' : 'ended'} since. This is how it stands.`, 10_000); }
      else setLookedFor(said ? 'It\'s still on its way. Check again in a moment. You can\'t be reserved twice.' : 'Nothing of it has arrived yet. It can still be on its way, so please don\'t reserve again. Check again in a moment. You can\'t be reserved twice.');
    } catch { setLookedFor("We couldn't look just now. Check your connection, then check again."); }
    setBusy(false);
  };

  // It looks by itself first, right after an answer got lost and when somebody comes back to one; the button is for looking again.
  const look = useRef(checkAgain);
  look.current = checkAgain;
  const lostId = lost?.id;
  useEffect(() => {
    const tap = lostId ? lostReserveTap(requestId) : null;
    if (tap) void mayAsk(tap).then((may) => { if (may && here.current) void look.current(); });
  }, [lostId, requestId]);

  const back = <button type="button" className={`${quietButton} -ml-3`} disabled={sending} onClick={() => (preview && !unsure ? (show(null), toStep()) : onBack())}><ArrowLeft className="h-4 w-4" aria-hidden />{preview && !unsure ? 'Change my choice' : 'Your street'}</button>;
  const heading = (words: string) => <h1 ref={title} tabIndex={-1} className="mt-1 text-2xl font-bold leading-tight tracking-tight text-app-text outline-none">{words}</h1>;
  if (!all) return <div className="mx-auto max-w-3xl space-y-3 px-4 py-4">{back}{problem ? <><Problem>{problem}</Problem><button type="button" className={`${secondaryButton} !w-auto`} onClick={() => load()}>Try again</button></> : <p role="status" className="py-6 text-sm text-app-text-secondary">Looking at your street…</p>}</div>;
  if (unsure) return <div className="mx-auto max-w-3xl space-y-4 px-4 py-4">{back}{heading("We didn't hear back")}<StateCard tone="warn" title="We don't know whether that worked" body={lookedFor || "We look at your reservation before anything can be sent again. You can't be reserved twice."}><button type="button" className={primaryButton} disabled={busy} onClick={() => void checkAgain()}><Busy on={busy}>Check again</Busy></button></StateCard></div>;
  if (!mine && !all.can.reserve) return <div className="mx-auto max-w-3xl space-y-4 px-4 py-4">{back}{heading('Reserve your visit')}<StateCard tone="neutral" title="Not right now" body={all.why ?? 'None of these days can be reserved at the moment.'} /></div>;

  if (preview) {
    const known = preview.alternatives.every((one) => one.price_convention !== 'tax_added' || isPriced(one));
    const words = agreeWords(preview.alternatives.length);
    // A trip that needs homes isn't sure with the crew's yes: cards that hold decide it.
    const needsHomes = preview.alternatives.some((one) => scopes.find((scope) => scope.id === one.offer_id)?.commitment !== 'guaranteed');
    const wordIds = ['reserve-words', ...preview.alternatives.map((one) => `reserve-words-${one.offer_id}`)].join(' ');
    const homeLabel = all.homes.find((one) => one.home_id === home)?.label;
    // Where the words to agree to already say it, it isn't asked twice.
    const permission = preview.permission_text && !preview.consent_text.includes(preview.permission_text) ? preview.permission_text : null;
    const label = mine && !newCard ? mine.card?.label ?? null : null;
    return (
      <div className={`mx-auto max-w-5xl px-4 pt-4 lg:pb-8 ${aboveFoot}`}>
        {back}{heading(mine ? 'Read this before you change it' : 'Read this before you reserve')}
        <p className="mt-1 text-sm font-medium leading-5 text-app-text">Nothing is held now, and nothing is charged.</p>
        <p className="mb-5 mt-1 text-sm leading-5 text-app-text-strong">{needsHomes ? <>When a crew says yes, you have a place. We don&apos;t ask you again. A trip that needs homes goes ahead only if enough cards can be held before it. If not, nothing is charged.</> : <>{preview.alternatives.length > 1 ? 'As soon as one of these days has a place for you' : 'When the crew says yes'}, the visit is yours. We don&apos;t ask you again.</>}{homeLabel ? <> It is for <span className="font-semibold text-app-text">{homeLabel}</span>.</> : ''}</p>
        <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-start lg:gap-10">
          <div className="space-y-4">
            <ul className="space-y-4">{preview.alternatives.map((one) => (
              <li key={one.offer_id}><Card title={one.crew_name} aside={one.first && preview.alternatives.length > 1 ? <span className="inline-flex items-center gap-1 text-sm font-semibold text-app-text"><Star className="h-4 w-4 flex-none fill-current text-app-link" aria-hidden />My first choice</span> : undefined}>
                <div className="space-y-3"><When>{one.when_text}</When>
                  <Rows rows={priceRows({ ...one, total_cents: one.price_convention === 'tax_added' ? one.total_cents : one.price_cents, items: one.line_items ?? [] })} />
                  <Includes scope={scopes.find((scope) => scope.id === one.offer_id)} rain={one.rain_text} />
                  <p id={`reserve-words-${one.offer_id}`} className="text-sm leading-5 text-app-text-strong">{one.consent_text}</p></div></Card></li>))}</ul>
            <Card title="What you agree to"><p id="reserve-words" className="text-sm leading-6 text-app-text">{preview.consent_text}</p></Card>
          </div>
          <div className="contents lg:block lg:space-y-4"><div className="contents lg:sticky lg:top-6 lg:block lg:space-y-4">
            {!known ? <StateCard tone="warn" title="We can't confirm your total yet" body="We don't know the sales tax for this visit yet, so you can't reserve it now. Nothing was charged." /> : label ? <SameCard key={wording} label={label} words={words} wordIds={wordIds} permission={permission} busy={busy} problem={problem} onOther={() => setNewCard(true)}
              onSend={() => { setBusy(true); setProblem(''); send(null).then(done).catch((error) => { if (!(error instanceof NotKnown)) setProblem(apiError(error).message); }).finally(() => setBusy(false)); }} />
              : <CardForm page bookingId="" who={null} setupFor={cardFor} consent={words} consentIds={wordIds} consentTo={wording} permission={permission} note="We save your card. Nothing is held yet." button={mine ? 'Change my reservation' : 'Reserve'}
                send={async (setupId) => { await send(setupId); return { booking: {} as crewDays.CrewDayVisit }; }} onDone={done} />}
            <p className="text-center text-sm leading-5 text-app-text-secondary">{preview.cancel_text ?? 'You can leave free until the crew starts the work.'}</p>
          </div></div>
        </div>
      </div>
    );
  }

  const pick = (offer: Reservable) => {
    setProblem('');
    if (mode === 'this_crew') { setPicked({ [offer.offer_id]: before.current[offer.offer_id] ?? usual(offer) }); return; }
    if (picked[offer.offer_id]) { const { [offer.offer_id]: _gone, ...rest } = picked; setPicked(rest); if (first === offer.offer_id) setFirst(null); return; }
    if (ids.length >= all.most) { setProblem(`Pick ${all.most} at most.`); return; }
    setPicked({ ...picked, [offer.offer_id]: before.current[offer.offer_id] ?? usual(offer) });
  };
  const change = (id: string, next: Partial<Picked[string]>) => setPicked({ ...picked, [id]: { ...picked[id], ...next } });
  return (
    <div className={`mx-auto max-w-3xl px-4 pt-4 lg:pb-8 ${aboveFoot}`}>
      {back}{heading(mine ? 'Change your reservation' : 'Reserve your visit')}
      <p className="mb-5 mt-1 text-sm font-medium leading-5 text-app-text">Nothing is held now, and nothing is charged.</p>
      <div className="space-y-6">
        {all.can.match && <fieldset className="space-y-2.5"><legend className="mb-2 text-lg font-bold text-app-text">How do you want to reserve?</legend>
          <Choice name="reserve-mode" checked={mode === 'this_crew'} onChange={() => { setProblem(''); setMode('this_crew'); setPicked(ids.length > 1 ? {} : picked); }} title="Reserve one crew" detail="One crew on one day, and no other." />
          <Choice name="reserve-mode" checked={mode === 'match_me'} onChange={() => { setProblem(''); setMode('match_me'); }} title="Let Pantopus match me" detail={`Pick every day that's fine, up to ${all.most}. You get one of them, and no other.`} /></fieldset>}
        {!mine && !all.can.match && all.why && <p className="text-sm leading-5 text-app-text-secondary">{all.why}</p>}
        {all.homes.length > 1 && <fieldset className="space-y-2.5"><legend className="mb-2 text-lg font-bold text-app-text">Which home?</legend>{all.homes.map((one) => <Choice key={one.home_id} name="reserve-home" checked={home === one.home_id} disabled={Boolean(mine)} onChange={() => { setHome(one.home_id); before.current = {}; setPicked({}); setFirst(null); load(undefined, one.home_id); }} title={one.label} />)}</fieldset>}
        <fieldset><legend className="mb-2 text-lg font-bold text-app-text">{mode === 'match_me' ? 'Which days are fine for you?' : 'Which crew and day?'}</legend>
          <ul className="space-y-3">{all.offers.map((offer) => {
            const mineNow = picked[offer.offer_id];
            const name = `${offer.crew.name}, ${offer.date_text}`;
            return (
              <li key={offer.offer_id} className="space-y-3 rounded-2xl border border-app-border bg-app-surface p-3">
                <Choice type={mode === 'match_me' ? 'checkbox' : 'radio'} name="reserve-offer" checked={Boolean(mineNow)} disabled={!offer.can.reserve} onChange={() => pick(offer)} title={name} detail={offer.can.reserve ? `${offer.window_text}. ${offer.needs_text}` : offer.why ?? "This day can't be reserved."} aside={mineNow?.option ? <span className="text-sm font-semibold tabular-nums text-app-text">{dollars(totalOf(offer, mineNow))}</span> : undefined} />
                {mineNow && <div className="space-y-4 px-1 pb-1">
                  {!mineNow.option && <p className="text-sm leading-5 text-app-text-strong">{(() => { const before = mine?.alternatives.find((one) => one.offer_id === offer.offer_id)?.work_text; return before ? `You reserved: ${before}. Pick it again, extras too.` : 'Pick what fits your home. The total follows from it.'; })()}</p>}
                  {offer.options.length > 1 ? <fieldset className="space-y-2"><legend className="mb-1.5 text-sm font-semibold text-app-text">What fits your home?</legend>{offer.options.map((one) => <Choice key={one.option_id} name={`option-${offer.offer_id}`} checked={mineNow.option === one.option_id} onChange={() => change(offer.offer_id, { option: one.option_id })} title={one.label} detail={one.suggested ? 'Fits what you told us' : null} aside={<span className="text-sm tabular-nums text-app-text">{dollars(one.price_cents)}</span>} />)}</fieldset>
                    : <p className="text-sm leading-5 text-app-text-strong">{offer.options[0]?.label}</p>}
                  {offer.add_ons.length > 0 && <fieldset className="space-y-2"><legend className="mb-1.5 text-sm font-semibold text-app-text">Anything else?</legend>{offer.add_ons.map((one) => <Choice key={one.id} type="checkbox" checked={mineNow.extras.includes(one.id)} onChange={() => change(offer.offer_id, { extras: mineNow.extras.includes(one.id) ? mineNow.extras.filter((id) => id !== one.id) : [...mineNow.extras, one.id] })} title={one.label} aside={<span className="text-sm tabular-nums text-app-text">+{dollars(one.price_cents)}</span>} />)}</fieldset>}
                  {mode === 'match_me' && <button type="button" aria-pressed={first === offer.offer_id} aria-label={`My first choice: ${name}`} className={`${quietButton} -ml-2`} onClick={() => setFirst(first === offer.offer_id ? null : offer.offer_id)}><Star className={`h-4 w-4 flex-none ${first === offer.offer_id ? 'fill-current text-app-link' : ''}`} aria-hidden />My first choice</button>}
                </div>}
              </li>
            );
          })}</ul>
          {mode === 'match_me' && ids.length > 1 && <p className="mt-3 text-sm leading-5 text-app-text-secondary">We try your first choice first. It isn&apos;t a promise.</p>}
        </fieldset>
        <div className={`${footBar} ${besidePlus} space-y-2.5`}><Problem>{problem}</Problem><button type="button" className={primaryButton} disabled={busy} onClick={() => void read()}><Busy on={busy}>Next: read and agree</Busy></button></div>
      </div>
    </div>
  );
}
