'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Ban, ChevronRight, Clock, EyeOff, Share2 } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { apiError } from '@/components/money/money';
import { noAnswer } from './PayAgain';
import { toast } from '@/components/ui/toast-store';
import AskLine from './AskLine';
import HomeFit, { Answers, fitText } from './HomeFit';
import Months from './Months';
import PoolOffers from './PoolOffers';
import Reserve from './Reserve';
import ReservedCard from './ReservedCard';
import { askAbout, dropReserveTap, lostReserveTap, mayAsk } from './reserveTap';
import Offers, { OfferTerms } from './Offers';
import OffersBeside, { useOfferOrder } from './OffersBeside';
import { useShown, useTurns } from './newest';
import { Busy, Card, Choice, CrewLine, Fact, Problem, StateCard, Steps, When, besideRound, primaryButton, quietButton, secondaryButton } from './parts';

type Page = crewDays.CrewDayRequestPage;
type Offered = crewDays.CrewDayOffered;

const isNearby = (request: Page['request']): request is crewDays.CrewDayNearbyRequest => 'my_homes' in request;

/** "Count me in" for a street where somebody asked: which home, what it needs and when. It books nothing. */
export function CountMeIn({ request, open, onClose, onDone }: { request: crewDays.CrewDayNearbyRequest; open: boolean; onClose: () => void; onDone: (page: Page) => void }) {
  const free = request.my_homes.filter((home) => !home.joined);
  const [homeId, setHomeId] = useState('');
  const [months, setMonths] = useState<string[]>(request.months);
  const [fit, setFit] = useState<crewDays.CrewDayFit>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const chosen = homeId || free[0]?.id || request.my_homes[0]?.id;
  const send = async () => {
    setBusy(true);
    setProblem('');
    try { onDone(await crewDays.joinRequest(request.id, { ...(chosen ? { home_id: chosen } : {}), months: months.length ? months : ['any'], fit: { days: 'any', ...fit } })); toast.success("You're in. Nothing is booked."); } catch (error) { setProblem(apiError(error).message); }
    setBusy(false);
  };
  return (
    <BottomSheet open={open} onClose={onClose} title="Count me in" subhead="A crew sees what homes need, never whose home it is." tall>
      <form className="space-y-5 pb-4" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        {request.my_homes.length > 1 && <fieldset className="space-y-2"><legend className="mb-1.5 text-sm font-semibold text-app-text">Which home?</legend>{request.my_homes.map((home) => <Choice key={home.id} name="crew-day-interest-home" checked={chosen === home.id} disabled={home.joined} onChange={() => setHomeId(home.id)} title={home.line} detail={home.joined ? 'Already counted in' : null} />)}</fieldset>}
        <HomeFit service={request.service} fit={fit} onFit={setFit} />
        <Months months={months} onMonths={setMonths} />
        <Problem>{problem}</Problem>
        <button type="submit" className={primaryButton} disabled={busy}><Busy on={busy}>Count me in</Busy></button>
        <p className="text-center text-[0.8125rem] leading-5 text-app-text-secondary">No card, no booking, no fee.</p>
      </form>
    </BottomSheet>
  );
}

/** The ended reservation whose note this browser has closed. */
const CLOSED = 'crew-day-reservation-closed';

/** A home's own answers to "nothing fits yet", each a change of its request. */
const CHANGES: Record<string, { label: string; data: Parameters<typeof crewDays.changeRequest>[1]; done: string }> = {
  months: { label: 'Open it', data: { months: ['any'] }, done: 'Saved. Any month suits you now.' },
  neighbors: { label: 'Allow it', data: { neighbors: true }, done: 'Neighbors can count themselves in now.' },
  ask_others: { label: 'Ask them', data: { ask_others: true }, done: 'Other local crews hear about your street now.' },
};

/** One request, as its home, a neighbor who joined or one who could sees it: where it stands, the offers, and what they may do. */
export default function RequestPage({ id, onBack }: { id: string; onBack: () => void }) {
  const [page, setPage, begin] = useShown<Page | null>(null);
  const order = useOfferOrder(`${id}:${page?.role}`, page && !isNearby(page.request) && page.request.id === id ? page.request.fit_order : null);
  const [gone, setGone] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState('');
  const [sheet, setSheet] = useState<'choose' | 'details' | 'leave' | 'join' | null>(null);
  const [picked, setPicked] = useState<Offered | null>(null);
  const [fit, setFit] = useState<crewDays.CrewDayFit>({});
  const [months, setMonths] = useState<string[]>([]);
  const standing = useRef<HTMLDivElement>(null);
  // The day a crew opened for this request, to say who comes and when before anyone leaves for its page.
  const [opened, setOpened] = useState<crewDays.CrewDayInvitation | null>(null);
  const code = page && !isNearby(page.request) ? page.request.offer?.code ?? null : null;
  useEffect(() => {
    let live = true;
    setOpened(null);
    if (code) crewDays.invitation(code).then((r) => { if (live) setOpened(r); }).catch(() => {});
    return () => { live = false; };
  }, [code]);
  // Reserving before a crew's yes: a page of its own, which the browser's Back leaves again.
  const [reserving, setReserving] = useState<{ offer: string | null } | null>(null);
  const [mine, setMine] = useState<crewDays.CrewDayReserved | null>(null);
  const reservation = page && !isNearby(page.request) ? page.request.reservation ?? null : null;
  const [homes, setHomes] = useState<{ home_id: string; label: string }[]>([]);
  // One read failed and nothing is known yet: the next look, or a tap, tries again.
  const [unread, setUnread] = useState(false);
  const details = useTurns();
  const readMine = useCallback(async () => {
    const wanted = details.begin();
    try {
      const { reservation: read } = await crewDays.readReservation(id);
      if (!wanted()) return;
      setMine(read.mine);
      setHomes(read.homes);
      setUnread(!read.mine);
    } catch {
      if (!wanted()) return;
      setMine(null);
      setHomes([]);
      setUnread(true);
    }
  }, [id, details]);
  // Each look at the request looks at the reservation too: a crew that can't come changes it without another title.
  useEffect(() => {
    if (page && !isNearby(page.request) && page.request.reservation) void readMine();
    else setMine(null);
    return details.settle;
  }, [page, readMine, details]);
  // A yes whose answer got lost is asked about with every look, quietly. Its note goes together with the page that says how it ended.
  useEffect(() => {
    const tap = page && !reserving ? lostReserveTap(id) : null;
    if (!tap) return undefined;
    let here = true;
    void (async () => {
      if (!await mayAsk(tap)) return;
      const { reservation: now, became } = await askAbout(id, tap);
      if (!became || !here) return;
      const next = await crewDays.readRequest(id);
      if (!here) return;
      dropReserveTap(id, tap);
      setMine(now.mine);
      setPage(next);
      if (became === 'not') toast.info(tap.way === 'make' ? "It didn't go through, so you're not reserved. You can reserve again." : "The change didn't go through. This is how your reservation stands.", 10_000);
    })().catch(() => {});
    return () => { here = false; };
  }, [page, reserving, id, setPage]);
  const [closed, setClosed] = useState('');
  const endedId = reservation?.status === 'ended' ? reservation.id : '';
  useEffect(() => { if (endedId) { try { setClosed(window.localStorage.getItem(CLOSED) ?? ''); } catch { /* it shows again */ } } }, [endedId]);
  const closeEnded = () => { setClosed(endedId); try { window.localStorage.setItem(CLOSED, endedId); } catch { /* it shows again */ } standing.current?.focus(); };
  useEffect(() => {
    if (!reserving) return undefined;
    // Something may have been sent before the browser's Back: what stands now is read again.
    const close = () => {
      details.settle();
      setMine(null);
      setHomes([]);
      setReserving(null);
      setGone('');
      setPage(null);
      const turn = begin();
      crewDays.readRequest(id).then(turn.show).catch((error) => {
        if (turn.wanted()) setGone(apiError(error).message);
      });
    };
    window.addEventListener('popstate', close);
    return () => window.removeEventListener('popstate', close);
  }, [reserving, id, begin, setPage, details]);
  const openReserve = (offer: string | null) => { window.history.pushState(window.history.state, '', `${window.location.pathname}${window.location.search}#reserve`); setReserving({ offer }); };
  const working = useRef(false);
  working.current = Boolean(busy) || sheet !== null || reserving !== null;
  /** The request itself isn't there for this person any more. */
  const over = useCallback(() => { setPage(null); setGone("This request isn't open to you any more. It may have ended, or been taken back."); }, [setPage]);
  const read = useCallback(() => {
    if (working.current) return;
    const turn = begin();
    crewDays.readRequest(id).then((now) => { if (!working.current) turn.show(now); }).catch((error) => { if (!turn.wanted()) return; if (apiError(error).status === 404) over(); else setGone((was) => was || apiError(error).message); });
  }, [id, begin, over]);
  useEffect(() => {
    window.scrollTo({ top: 0 });
    read();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') read(); }, 30_000);
    return () => clearInterval(timer);
  }, [read]);

  const run = async (key: string, step: () => Promise<Page>, done?: string, /** Without an answer: whether the request as it stands now shows that this very press arrived. */ arrived?: (now: Page) => boolean) => {
    if (busy) return;
    setBusy(key);
    setProblem('');
    try {
      setPage(await step());
      setSheet(null);
      // What was pressed may be gone: the keyboard goes on from where things stand now.
      if (key === 'choose' || key.startsWith('change')) setTimeout(() => standing.current?.focus(), 350);
      if (done) toast.success(done);
    } catch (error) {
      if (arrived && noAnswer(error)) {
        const now = await crewDays.readRequest(id).catch(() => null);
        if (now) setPage(now);
        if (now && arrived(now)) {
          setSheet(null);
          setTimeout(() => standing.current?.focus(), 350);
          if (done) toast.success(done);
          setBusy('');
          return;
        }
      }
      setProblem(apiError(error).message);
      // Somebody else was first, its time ran out, or the offer isn't there for this home any more: what stands now is shown under the words.
      if ([404, 409].includes(apiError(error).status ?? 0)) { setSheet(null); crewDays.readRequest(id).then(setPage).catch((again) => { if (apiError(again).status === 404) over(); }); }
    }
    setBusy('');
  };
  /** A tap on an offer far down the page: what went wrong is said where one looks. */
  const say = async (key: string, offer: Offered, data: { on?: boolean; first?: boolean }, done: string) => {
    if (busy) return;
    setBusy(key);
    try { setPage(await crewDays.offerWorks(offer.id, data)); toast.success(done); } catch (error) {
      toast.error(apiError(error).message);
      if ([404, 409].includes(apiError(error).status ?? 0)) crewDays.readRequest(id).then(setPage).catch((again) => { if (apiError(again).status === 404) over(); });
    }
    setBusy('');
  };
  const works = (offer: Offered) => void say(`works${offer.id}`, offer, { on: !offer.works }, offer.works ? 'Taken back.' : 'Saved. Nothing is booked.');
  const first = (offer: Offered) => void say(`first${offer.id}`, offer, { first: !offer.works?.first }, offer.works?.first ? 'Saved. Nothing is booked.' : 'Saved as your first choice. Nothing is booked.');
  const leave = async (step: () => Promise<unknown>, done: string) => {
    setBusy('leave');
    setProblem('');
    try { await step(); toast.success(done); onBack(); } catch (error) { setProblem(apiError(error).message); setBusy(''); }
  };
  const share = async () => {
    const url = `${window.location.origin}/app/crew-days?request=${id}`;
    const name = page && !isNearby(page.request) ? `${page.request.service_label} near ${page.request.street_label}` : 'A crew for our street';
    const text = `${name}: count your home in, and compare what crews offer. Nothing is booked.`;
    try {
      if (typeof navigator.share === 'function') { await navigator.share({ title: name, text, url }); return; }
      await navigator.clipboard.writeText(`${text} ${url}`);
      toast.success('Copied. Paste it in a message to a neighbor.');
    } catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) toast.info(url, 15_000); }
  };

  const back = <button type="button" className={`${quietButton} -ml-3`} onClick={onBack}><ArrowLeft className="h-4 w-4" aria-hidden />Your Crew Days</button>;
  if (!page) return <div className="mx-auto max-w-3xl px-4 py-4">{back}{gone ? <div className="space-y-3 py-6"><p role="alert" className="text-sm leading-5 text-app-text">{gone}</p><button type="button" className={`${secondaryButton} !w-auto`} onClick={() => { setGone(''); read(); }}>Try again</button></div> : <p role="status" className="py-6 text-sm text-app-text-secondary">Opening the request…</p>}</div>;

  if (isNearby(page.request)) {
    const { request } = page;
    return (
      <div className="mx-auto max-w-xl space-y-5 px-4 py-4">
        <div>{back}<h1 className="mt-1 text-2xl font-bold leading-tight tracking-tight text-app-text">{request.title}</h1><p className="mt-1 text-sm leading-5 text-app-text-secondary">{request.area_text}</p></div>
        <Card><p className="text-[0.9375rem] leading-6 text-app-text">{request.joined_text ?? request.line}</p>
          {!request.joined && <div className="mt-4 space-y-2"><button type="button" className={primaryButton} onClick={() => setSheet('join')}>Count me in</button><button type="button" className={`${quietButton} w-full`} disabled={Boolean(busy)} onClick={() => void leave(() => crewDays.hideRequest(id), "Hidden. You won't see it again.")}>Not interested</button></div>}</Card>
        <Problem>{problem}</Problem>
        <ul className="space-y-2.5"><Fact icon={EyeOff}>You never see which homes, and they never see yours.</Fact><Fact icon={Ban}>Interest isn&apos;t a reservation. No card, no fee.</Fact></ul>
        <CountMeIn request={request} open={sheet === 'join'} onClose={() => setSheet(null)} onDone={(next) => { setPage(next); setSheet(null); }} />
      </div>
    );
  }

  const { request } = page;
  const can = request.can ?? {};
  // What else a home can do while nothing fits: each is a change of its own request, or an open day.
  const others = (request.alternatives ?? []).filter((one) => (one.key === 'day' ? Boolean(one.code) : page.role === 'starter' && one.key in CHANGES));
  const offers = request.offers ?? [];
  const live = offers.filter((offer) => offer.status !== 'expired');
  const checking = offers.find((offer) => offer.status === 'chosen');
  const paused = page.paid_routes && !page.paid_routes.open ? page.paid_routes.text : null;
  const asking = request.status === 'requested';
  // Its yes is given: the crew's yes makes the visit, and nothing on this page may say that it confirms again.
  const held = reservation !== null && reservation.status !== 'visit' && reservation.status !== 'ended';
  const settled = held || reservation?.status === 'visit';
  if (reserving) {
    return <Reserve requestId={id} homeId={settled && mine ? mine.home_id : null} scopes={request.offers ?? []} start={reserving.offer} onBack={() => window.history.back()}
      onDone={(next) => { setMine(next.mine); if (window.location.hash === '#reserve') window.history.back(); if (['open', 'assigned'].includes(String(next.mine?.status))) toast.success('Reserved. Nothing is held or charged.'); else if (next.mine?.status === 'visit') toast.success('Your visit is booked.'); else toast.info('This is how your reservation stands.'); setTimeout(() => { crewDays.readRequest(id).then(setPage).catch(() => {}); window.scrollTo({ top: 0 }); standing.current?.focus(); }, 300); }} />;
  }
  // A yes whose answer got lost comes first: until it is known what became of it, nothing else can be reserved here.
  const lostYes = lostReserveTap(id) !== null;
  const mayReserve = !lostYes && (!reservation || reservation.status === 'ended') ? (request.offers ?? []).filter((offer) => offer.can.reserve) : [];
  const leaveReserved = async () => {
    if (!mine) return false;
    setBusy('unreserve');
    setProblem('');
    let left = false;
    try {
      const after = (await crewDays.leaveReservation(id, mine.home_id)).reservation.mine;
      left = true;
      toast.success('You left.');
      // Both at once, so that the page never says two things.
      const next = await crewDays.readRequest(id).catch(() => null);
      setMine(after);
      if (next) setPage(next);
      setTimeout(() => standing.current?.focus(), 350);
    } catch (error) { setProblem(apiError(error).message); }
    setBusy('');
    return left;
  };
  const agreedTo = new Set(held ? reservation?.offer_ids ?? mine?.alternatives.map((one) => one.offer_id) : []);
  // Keep open days first in a pool until the home explicitly asks for a different order.
  // The visit that came of a reservation stands at the top already.
  // Nothing else is offered while a yes is lost: a second one could stand beside it.
  const openDays = request.pool && !lostYes ? offers.filter((offer) => offer.open_day && !(reservation?.booking_id && offer.open_day.booking_id === reservation.booking_id)) : [];
  // Once a crew comes, this home isn't looking any more.
  const running = request.pool && !lostYes && reservation?.status !== 'visit' && (!held || mine || reservation?.offer_ids) ? offers.filter((offer) => !offer.open_day && !agreedTo.has(offer.id)) : [];
  const openedDays = openDays.length > 0 && <section className="space-y-3" aria-labelledby="crew-day-open"><h2 id="crew-day-open" tabIndex={-1} className="scroll-mt-20 text-lg font-bold text-app-text">{openDays.length === 1 ? 'A day is open' : 'Days that are open'}</h2><PoolOffers offers={openDays} busy={busy} onWorks={works} onFirst={first} held={held ? (reservation?.status === 'assigned' ? 'assigned' : 'open') : null} /></section>;
  const reserved = openDays.some((offer) => offer.open_day?.booking_id);
  // The day it had may well be open still: that one is booked on its own page, and it comes before any other crew's.
  const toOpenDays = () => { const to = document.getElementById('crew-day-open'); to?.scrollIntoView({ block: 'start' }); to?.focus({ preventScroll: true }); };
  const saidYes = running.some((offer) => offer.works);
  const facts = [request.months_text?.replace(/^./, (c) => c.toUpperCase()), fitText(request.fit)].filter(Boolean).join('. ');
  return (
    <div className={`mx-auto max-w-5xl px-4 py-4 ${besideRound}`}>
      {back}
      <h1 className="mt-1 text-2xl font-bold leading-tight tracking-tight text-app-text">{request.service_label} on {request.street_label}</h1>
      <p className="mb-5 mt-1 text-sm leading-5 text-app-text-secondary">{facts}{facts ? '. ' : ''}{request.offer || openDays.length || settled || lostYes ? '' : 'Interested, not booked.'}</p>
      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start lg:gap-10">
        <div className="space-y-5">
          <div ref={standing} tabIndex={-1} className="space-y-4 outline-none">
            {lostYes && <StateCard tone="warn" title="We don't know yet whether you're reserved" body="We didn't hear back after you pressed the button. Check that before you do anything else here."><button type="button" className={`${primaryButton} mt-2`} onClick={() => openReserve(null)}>Check again</button></StateCard>}
            {endedId && closed !== endedId && reservation && mine?.ended_reason === 'card' ? <StateCard tone="warn" title={reservation.title} body={reservation.text}><div className="mt-2 space-y-2">{!reserved && (openDays.length > 0 || mayReserve.length > 0) && <button type="button" className={primaryButton} onClick={() => (openDays.length ? toOpenDays() : openReserve(mayReserve.length === 1 ? mayReserve[0].id : null))}>Reserve again</button>}<button type="button" className={quietButton} onClick={closeEnded}>Close</button></div></StateCard> : endedId && closed !== endedId && reservation && <div className="rounded-xl bg-app-surface-sunken p-3"><p className="text-sm font-semibold leading-5 text-app-text">{reservation.title}</p><p className="text-sm leading-5 text-app-text-strong">{reservation.text}</p><button type="button" className={`${quietButton} -mb-2 -ml-3`} onClick={closeEnded}>Close</button></div>}
            {settled && mine ? <ReservedCard mine={mine} homeLabel={homes.find((one) => one.home_id === mine.home_id)?.label ?? null} scopes={offers} busy={busy === 'unreserve'} problem={problem} waits={lostYes} onChange={() => openReserve(null)} onLeave={leaveReserved} /> : settled && reservation ? <StateCard tone="info" title={reservation.title} body={reservation.text}>{reservation.booking_id ? <Link href={`/app/crew-days/bookings/${reservation.booking_id}`} className={primaryButton}>Open my visit</Link> : unread ? <button type="button" className={secondaryButton} onClick={() => void readMine()}>See my reservation</button> : undefined}</StateCard> : !lostYes && <StateCard tone={request.offer ? 'good' : checking ? 'info' : live.length ? 'good' : request.status === 'no_crew' ? 'neutral' : can.ask_others || can.renew || can.still_right ? 'warn' : 'info'} title={reserved ? "You've reserved" : openDays.length ? (openDays.length === 1 ? `${openDays[0].crew?.name ?? 'A crew'} opened ${openDays[0].date_text}` : `${openDays.length} days are open`) : request.status_text} body={reserved ? 'Your visit has its own page.' : openDays.length ? 'Check the work and the total, and reserve if you like.' : running.some((offer) => offer.can.works) ? 'Say which days work for you, as many as you like.' : request.answer_note} deadline={can.renew ? request.ends_text : null} />}</div>
          {request.last_no && !checking && !request.offer && !settled && <StateCard tone="neutral" title="That day won't take place" body={request.last_no.text}>{request.last_no.note && <p className="mt-1 text-sm leading-5 text-app-text-strong">“{request.last_no.note}”</p>}</StateCard>}
          <Problem>{problem}</Problem>
          {opened && <Card>{opened.crew && <CrewLine crew={opened.crew} href={opened.crew.username ? `/b/${opened.crew.username}` : null} />}<div className={opened.crew ? 'mt-3' : ''}><When>{opened.date_text}, {opened.window_text}</When></div></Card>}
          {request.offer && (request.offer.booking_id
            ? <Link href={`/app/crew-days/bookings/${request.offer.booking_id}`} className={primaryButton}>Open my visit</Link>
            : <Link href={`/crew-day/${request.offer.code}?via=request`} className={primaryButton}>Check my price</Link>)}
          {(can.ask_others || can.still_right || can.renew) && (
            <div className="space-y-2.5">
              {can.ask_others && !others.some((one) => one.key === 'ask_others') && <button type="button" className={primaryButton} disabled={Boolean(busy)} onClick={() => void run('others', () => crewDays.changeRequest(id, { ask_others: true }), 'Other local crews hear about your street now.')}><Busy on={busy === 'others'}>Ask other crews too</Busy></button>}
              {can.still_right && <button type="button" className={primaryButton} disabled={Boolean(busy)} onClick={() => void run('right', () => crewDays.changeRequest(id, { still_right: true }), 'Thanks. Crews see your request now.')}><Busy on={busy === 'right'}>Yes, still right</Busy></button>}
              {can.renew && <button type="button" className={primaryButton} disabled={Boolean(busy)} onClick={() => void run('renew', () => crewDays.changeRequest(id, { renew: true }), 'It stays open.')}><Busy on={busy === 'renew'}>Keep it open</Busy></button>}
            </div>
          )}
          {others.length > 0 && (
            <Card title={offers.length ? 'None of them fits you?' : 'Other ways to get it done'}><ul className="-mx-2 divide-y divide-app-border-subtle">{others.map((one) => {
              const inside = <><span className="min-w-0 flex-1"><span className="block text-[0.9375rem] font-semibold leading-6 text-app-text">{one.title}</span><span className="block text-sm leading-5 text-app-text-secondary">{one.text}</span></span>{one.key === 'day' ? <ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden /> : <span className="flex-none text-sm font-semibold text-app-link"><Busy on={busy === one.key}>{CHANGES[one.key].label}</Busy></span>}</>;
              const look = 'flex min-h-14 w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500';
              return <li key={`${one.key}${one.code ?? ''}`}>{one.key === 'day' ? <Link href={`/crew-day/${one.code}?via=request`} className={look}>{inside}</Link> : <button type="button" className={look} disabled={Boolean(busy)} onClick={() => void run(one.key, () => crewDays.changeRequest(id, CHANGES[one.key].data), CHANGES[one.key].done)}>{inside}</button>}</li>; })}</ul></Card>
          )}
          {request.next_word && <p className="flex items-start gap-2 px-1 text-sm leading-5 text-app-text-strong"><Clock className="mt-0.5 h-4 w-4 flex-none text-app-text-muted" aria-hidden />{request.next_word.text}</p>}
          {!order.selected && openedDays}
          {running.length > 0 && (
            <section className="space-y-3" aria-labelledby="crew-day-pool">
              <h2 id="crew-day-pool" className="text-lg font-bold text-app-text">{held ? 'Other offers on your street' : openDays.length ? 'Other days on your street' : 'Which days work for you?'}</h2>
              {held ? <p className="text-sm leading-5 text-app-text-secondary">They aren&apos;t part of your reservation. A yes here books nothing.</p> : <p className="text-sm leading-5 text-app-text-secondary">Say yes to as many as you like. {request.pool?.text} A yes books nothing, holds nothing on a card and costs nothing. When a crew opens its day, you confirm the day, the work and the total yourself.{saidYes ? ' Star the one you like best: it is a wish, not a promise.' : ''}</p>}
              {mayReserve.length > 0 && <p className="text-sm font-medium leading-5 text-app-text">“Reserve” is different: it is your yes. We save your card, and when the crew says yes, you have a place.</p>}
              {mayReserve.length > 1 && <Card title="Don't want to wait for one crew?"><p className="text-sm leading-5 text-app-text-strong">Say which of these days are fine, and Pantopus puts you with one of them.</p><button type="button" className={`${secondaryButton} mt-3`} onClick={() => openReserve(null)}>Let Pantopus match me</button></Card>}
              {order.controls}
              <OffersBeside ordered={order.ordered} beside={request.beside} />
              <PoolOffers offers={order.ordered(running)} reasons={order.reasons} busy={busy} onWorks={works} onFirst={first} onReserve={mayReserve.length ? (offer) => openReserve(offer.id) : undefined} />
            </section>
          )}
          {order.selected && openedDays}
          {offers.length > 0 && !request.pool && (
            <section className="space-y-3" aria-labelledby="crew-day-offers">
              <h2 id="crew-day-offers" className="text-lg font-bold text-app-text">{live.length > 1 ? 'Compare the offers' : live.length ? 'The offer' : 'Offers that ended'}</h2>
              {live.length > 0 && !checking && <p className="text-sm leading-5 text-app-text-secondary">{!live.some((offer) => offer.can.choose) && live.some((offer) => offer.can.recommend) ? 'Recommend the one you like. The home that asked chooses first, and nothing is booked by that.' : <>Asking a crew to confirm doesn&apos;t book your visit or anyone else&apos;s.{live.length > 1 ? ' The other offers stay until they end.' : ''}</>}</p>}
              {paused && <StateCard tone="neutral" title="Paid Crew Days aren't open right now" body={paused} />}
              {order.controls}
              <OffersBeside ordered={order.ordered} beside={'beside' in request ? request.beside : null} />
              {live.length > 0 && <AskLine surface="crew_day_request" id={id} label={live.length > 1 ? 'Ask about these offers' : 'Ask about this offer'} question={live.length > 1 ? 'How do these offers differ?' : 'What does this offer include?'} page={`/app/crew-days?request=${id}`} className="-ml-3" />}
              <Offers offers={order.ordered(offers)} reasons={order.reasons} waiting={Boolean(checking)} closed={Boolean(paused)} busy={busy} onChoose={(offer) => { setPicked(offer); setProblem(''); setSheet('choose'); }}
                onChangeMind={(offer) => void run(`change${offer.id}`, () => crewDays.unchooseOffer(offer.id), 'Changed. The offers are open to choose again.')}
                onRecommend={(offer) => void run(`recommend${offer.id}`, () => crewDays.recommendOffer(offer.id, !offer.recommended_by_me))}
                onAskAgain={(offer) => void run(`again${offer.id}`, () => crewDays.askOfferAgain(offer.id), 'Asked. A fresh offer would show here.')} />
            </section>
          )}
        </div>
        <div className="space-y-5">
          {request.steps && request.steps.length > 0 && <Card title="What happened"><Steps steps={request.steps} /></Card>}
          {!request.offer && asking && page.role === 'starter' && can.show_neighbors && (
            <Card title="Nearby"><div className="space-y-3">
              {request.homes_text && <p className="text-sm leading-5 text-app-text-strong">{request.homes_text} near {request.street_label} are interested. Each decides alone.</p>}
              <Choice type="checkbox" checked={Boolean(request.neighbors)} disabled={Boolean(busy)} onChange={() => void run('neighbors', () => crewDays.changeRequest(id, { neighbors: !request.neighbors }))} title="Let neighbors see that a home nearby is interested" detail="Never your name, address or number." />
              {request.neighbors && <button type="button" className={secondaryButton} onClick={() => void share()}><Share2 className="h-4 w-4" aria-hidden />Share this request</button>}
            </div></Card>
          )}
          {page.role === 'joined' && request.homes_text && <Card title="Nearby"><p className="text-sm leading-5 text-app-text-strong">{request.homes_text} near {request.street_label} are interested. You never see which, and they never see yours.</p></Card>}
          {page.role === 'starter' && request.fit && <Answers service={request.service} fit={request.fit} />}
          {page.role === 'starter' && asking && <button type="button" className={secondaryButton} onClick={() => { setFit(request.fit ?? {}); setMonths(request.months); setProblem(''); setSheet('details'); }}>Change my answers</button>}
          {held && (can.withdraw || can.leave) && <p className="px-1 text-sm leading-5 text-app-text-secondary">To take back your request, leave your reservation first.</p>}
          {!held && !lostYes && (can.withdraw || can.leave) && <button type="button" className={`${quietButton} w-full`} onClick={() => { setProblem(''); setSheet('leave'); }}>{can.leave ? "I'm not interested any more" : 'Take back my request'}</button>}
        </div>
      </div>

      <BottomSheet open={sheet === 'choose' && picked !== null} onClose={() => setSheet(null)} title={`Ask ${picked?.crew?.name ?? 'this crew'} to confirm?`} tall>
        {picked && (
          <div className="space-y-4 pb-4">
            <StateCard tone="info" title="Nothing is booked yet" body={`${picked.crew?.name ?? 'The crew'} checks its calendar and says yes or no, usually within a few daytime hours. If it's a yes, the day opens and each home checks its own price and books for itself. No card is used now.`} />
            <When>{picked.date_text}, {picked.window_text}</When>
            <OfferTerms offer={picked} />
            <Problem>{problem}</Problem>
            <button type="button" className={primaryButton} disabled={Boolean(busy)} onClick={() => void run('choose', () => crewDays.chooseOffer(picked.id), `Asked. ${picked.crew?.name ?? 'The crew'} checks its calendar now.`, (now) => !isNearby(now.request) && now.request.offers?.find((one) => one.id === picked.id)?.status === 'chosen')}><Busy on={busy === 'choose'}>Ask them to confirm</Busy></button>
            <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => setSheet(null)}>Not yet</button>
          </div>
        )}
      </BottomSheet>
      <BottomSheet open={sheet === 'details'} onClose={() => setSheet(null)} title="Change my answers" tall>
        <form className="space-y-5 pb-4" onSubmit={(e) => { e.preventDefault(); void run('details', () => crewDays.changeRequest(id, { fit, months: months.length ? months : ['any'] }), 'Saved.'); }}>
          <HomeFit service={request.service} fit={fit} onFit={setFit} />
          <Months months={months} onMonths={setMonths} />
          <Problem>{problem}</Problem>
          <button type="submit" className={primaryButton} disabled={Boolean(busy)}><Busy on={busy === 'details'}>Save</Busy></button>
        </form>
      </BottomSheet>
      <BottomSheet open={sheet === 'leave'} onClose={() => setSheet(null)} title={can.leave ? 'Leave this request?' : 'Take back your request?'}>
        <div className="space-y-4 pb-4">
          <p className="text-sm leading-5 text-app-text-secondary">{reservation?.status === 'visit' ? 'This ends your request only. The visit you reserved stays as it is.' : can.leave ? 'You stop hearing about it. Nothing was booked, and nobody is told.' : request.offer ? "This ends your request only. A visit you reserved stays as it is." : 'Nothing was booked or charged. If neighbors joined, it goes on as theirs, without your note.'}</p>
          <Problem>{problem}</Problem>
          <button type="button" className={primaryButton} disabled={Boolean(busy)} onClick={() => void (can.leave ? leave(() => crewDays.leaveRequest(id), 'You left the request.') : leave(() => crewDays.withdrawRequest(id), 'Taken back.'))}><Busy on={busy === 'leave'}>{can.leave ? 'Leave it' : 'Take it back'}</Busy></button>
          <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => setSheet(null)}>Keep it</button>
        </div>
      </BottomSheet>
    </div>
  );
}
