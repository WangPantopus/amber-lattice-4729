'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, EyeOff, KeyRound, MapPin, MessageCircle, Share2 } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { crewDays, getAuthToken } from '@pantopus/api';
import { apiError, requestId } from '@/components/money/money';
import { myHomesQuery } from '@/lib/myHomes';
import AskLine from './AskLine';
import ByItself, { BothWays } from './ByItself';
import EmailCode, { type SentCode } from './EmailCode';
import HomeDetails, { PriceCard, detailsOf, emptyDraft, type HomeDraft } from './HomeDetails';
import PublicFrame from './PublicFrame';
import ShareSheet from './ShareSheet';
import StreetPicture from './StreetPicture';
import { useShown } from './newest';
import { Busy, Card, Checks, CrewLine, Fact, Field, Problem, Rows, StateCard, Term, TextArea, TextInput, When, aboveFoot, dollars, footBar, primaryButton, quietButton, secondaryButton, toFirstMissing, CreditLine, aboutPrice, isEstimate } from './parts';
import { dropDraft, keepDraft, readDraft, rememberVia, viaOf } from './visitExtras';

/** On the day itself an opening is offered this long after the last answer, and no longer. */
const SURE_MS = 3 * 60_000;
type Step = 'offer' | 'price' | 'contact' | 'ask' | 'code';
const HASH: Record<Step, string> = { offer: '', price: '#price', contact: '#contact', ask: '#ask', code: '#code' };
type Ready = { missing: string | null; total: number | null; answer: crewDays.CrewDayQuoteAnswer | null };

/**
 * One street invitation (pantopus.com/crew-day/<code>), as someone sees it after scanning a door hanger: the service, the
 * the date, the price and the crew, then a price for their own home or a question. No account and no card to ask. The price
 * comes before a name is asked for. The steps are this one page, so Back goes from one to the last.
 */
export default function Invitation({ day: given }: { day: crewDays.CrewDayInvitation }) {
  const router = useRouter();
  const [day, setDay, begin] = useShown(given);
  const [step, setStep] = useState<Step>('offer');
  const [draft, setDraft] = useState<HomeDraft>(emptyDraft);
  const [ready, setReady] = useState<Ready>({ missing: 'Enter your address, then pick it from the list.', total: null, answer: null });
  const [person, setPerson] = useState({ name: '', email: '' });
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState<SentCode | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [sharing, setSharing] = useState(false);
  // Somebody who has a visit here already, asking for a second home of theirs.
  const [another, setAnother] = useState(false);
  // Somebody pressed on while something was missing: each field then says so.
  const [pressed, setPressed] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const { code } = day;

  // Whether a visit still fits today changes by the minute: read again while somebody looks at it. An ordinary day is read again once its booking closes.
  const onTheDay = Boolean(day.today);
  // When this page was last answered, and what time it is for it: what isn't sure any more isn't offered, also while a reading hangs.
  const answered = useRef(0);
  const [lapsed, setLapsed] = useState(false);
  const closesAt = !onTheDay && ['open', 'full'].includes(day.availability) ? Date.parse(day.booking_closes_at) : null;
  const look = useCallback(() => { const turn = begin(); return crewDays.invitation(code).then((now) => { if (turn.show(now)) answered.current = Date.now(); }).catch(() => {}); }, [code, begin]);
  useEffect(() => {
    if (step !== 'offer' || (!onTheDay && closesAt === null)) { setLapsed(false); return undefined; }
    answered.current ||= Date.now();
    const over = () => (closesAt === null ? Date.now() - answered.current > SURE_MS : Date.now() >= closesAt);
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      setLapsed(over());
      if (onTheDay || over()) void look().then(() => setLapsed(over()));
    };
    const timer = setInterval(tick, 60_000);
    const atEnd = closesAt === null ? undefined : setTimeout(tick, Math.min(2 ** 31 - 1, Math.max(0, closesAt - Date.now())));
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(timer); clearTimeout(atEnd); document.removeEventListener('visibilitychange', tick); };
  }, [onTheDay, closesAt, step, look]);

  useEffect(() => {
    rememberVia(code);
    void crewDays.opened(code).catch(() => {});
    // Read again as whoever is signed in: their own visit, or their own crew's day.
    if (getAuthToken() !== null) crewDays.invitation(code).then(begin().show).catch(() => {});
    const back = () => setStep((Object.keys(HASH) as Step[]).find((key) => HASH[key] === window.location.hash) ?? 'offer');
    window.addEventListener('popstate', back);
    // The page was read again (a phone drops a tab while someone reads their email): back to the code, with nothing lost.
    const kept = readDraft(code);
    if (kept) {
      setDraft({ ...emptyDraft, ...kept.draft });
      setPerson(kept.person);
      setMessage(kept.message);
      if (kept.sent && window.location.hash === HASH.code) { setSent(kept.sent); setStep('code'); }
    }
    // The price is worked out again before the name and email count.
    const again = kept && [HASH.price, HASH.contact].includes(window.location.hash);
    if (again) { setStep('price'); window.history.replaceState(window.history.state, '', `${window.location.pathname}${HASH.price}`); }
    else if (window.location.hash && !(kept?.sent && window.location.hash === HASH.code)) window.history.replaceState(window.history.state, '', window.location.pathname);
    return () => window.removeEventListener('popstate', back);
  }, [code, begin]);

  const signedIn = Boolean(day.viewer);
  const { data: homesReply } = useQuery({ ...myHomesQuery(), enabled: signedIn && step === 'price' });
  const homes = (homesReply?.homes ?? []).flatMap((home) => (home.address ? [{ id: home.id, line: home.address }] : []));
  // Somebody with one home, and no visit here yet: the price starts with that home, until they pick another address. Once only.
  const only = homes.length === 1 && !day.viewer?.booking_id ? homes[0].id : null;
  const startedWith = useRef(false);
  useEffect(() => {
    if (!only || startedWith.current) return;
    startedWith.current = true;
    setDraft((now) => (now.homeId || now.typed || now.address || now.kept ? now : { ...now, homeId: only, answers: day.packages?.said.find((one) => one.home_id === only)?.answers }));
  }, [only, day.packages]);
  const go = (next: Step) => {
    setProblem('');
    setPressed(false);
    setStep(next);
    window.history.pushState(window.history.state, '', `${window.location.pathname}${HASH[next]}`);
    window.scrollTo({ top: 0 });
  };
  // Each step says its name to someone who doesn't see it change.
  const shown = useRef(step);
  useEffect(() => { if (shown.current !== step) title.current?.focus({ preventScroll: true }); shown.current = step; }, [step]);
  const onReady = useCallback((missing: string | null, total: number | null, answer: Ready['answer']) => setReady({ missing, total, answer }), []);

  const send = async () => {
    if (busy) return;
    const missing = (step === 'price' || step === 'contact' ? ready.missing : message.trim() ? null : 'Write your question.') ?? (personOk ? null : 'Enter your name and an email address.');
    if (missing) { setProblem(missing); setPressed(true); toFirstMissing(form.current); return; }
    setBusy(true);
    setProblem('');
    const what = step === 'ask' ? { message: message.trim() } : detailsOf(draft);
    const who = signedIn ? {} : { name: person.name.trim(), email: person.email.trim() };
    // The same request pressed again is the same request; changed words are a new one.
    const key = JSON.stringify([what, who]);
    if (attempt.current?.key !== key) attempt.current = { key, id: requestId() };
    try {
      const result = await crewDays.start(code, { client_request_id: attempt.current.id, ...what, ...who, via: viaOf(code) });
      if (result.booking) { router.push(`/app/crew-days/bookings/${result.booking.id}#reserve`); return; }
      setSent(result.code_sent);
      keepDraft(code, { draft, person, message, sent: result.code_sent });
      go('code');
    } catch (error) {
      setProblem(apiError(error).message);
      const now = apiError(error).code;
      if (now === 'BOOKING_CLOSED') crewDays.invitation(code).then(begin().show).catch(() => {});
      // The last opening went while they were typing: the invitation says so, and what they can do.
      if (now === 'NO_TIME_TODAY') {
        const fresh = await crewDays.invitation(code).catch(() => null);
        if (fresh && !fresh.today?.open) { setDay(fresh); setStep('offer'); window.history.replaceState(window.history.state, '', window.location.pathname); window.scrollTo({ top: 0 }); }
      }
    }
    setBusy(false);
  };

  // The crew is on the street today and takes homes as they come: a price now, and a visit as soon as the card is held.
  // While nothing paid is taken nobody can join, whatever time is left.
  const today = day.paid_routes?.open === false ? null : day.today ?? null;
  const joins = Boolean(today?.open);
  const isOpen = joins || day.availability === 'open';
  const canPrice = (isOpen || (day.availability === 'full' && !today)) && !lapsed;
  // Nobody outside the crew reads how many homes have joined. A server from before that rule still sends it.
  const counted = day.card.progress?.needed;
  const card: Pick<crewDays.CrewDayInvitation['card'], 'tone' | 'title' | 'body'> = lapsed ? (onTheDay ? { tone: 'neutral', title: "We can't check today's openings right now", body: 'This page tries again by itself. Check your connection.' } : { tone: 'neutral', title: 'Booking has closed', body: `It closed ${day.booking_closes_text}.` }) : today ? { tone: joins ? 'good' : 'warn', title: today.title, body: today.text } : counted ? { ...day.card, title: `Goes ahead with ${counted} homes`, body: `If it falls short${day.decide_by_text ? ` by ${day.decide_by_text}` : ''}, you pay nothing.` } : day.card;
  const options = joins ? day.price_options.filter((one) => today?.option_ids.includes(one.id)) : day.price_options;
  // Nobody can come and look first today.
  const addOns = joins ? day.add_ons.filter((one) => !one.needs_look) : day.add_ons;
  const waitlist = !isOpen || options.some((option) => option.id === (ready.answer?.fit?.option_id ?? draft.optionId) && option.open === false);
  const crewName = day.crew?.name ?? 'the crew';
  const mine = day.viewer?.role === 'household' && day.viewer.booking_id ? `/app/crew-days/bookings/${day.viewer.booking_id}` : null;
  const crewSide = day.viewer?.role === 'crew' && day.crew ? `/app/businesses/${day.crew.business_user_id}/crew-days/d/${day.id}` : null;
  const emailOk = /^\S+@\S+\.\S{2,}$/.test(person.email.trim());
  const personOk = signedIn || (person.name.trim() && emailOk);
  /** From the price: someone signed in is known already, anyone else says how to reach them first. */
  const next = () => {
    if (ready.missing) { setProblem(ready.missing); setPressed(true); toFirstMissing(form.current); return; }
    if (signedIn) { void send(); return; }
    keepDraft(code, { draft, person, message, sent: null });
    go('contact');
  };
  const contact = !signedIn && (
    <div className="space-y-4">
      <Field label="Your name" error={pressed && !person.name.trim() ? 'Enter your name.' : null}>{(p) => <TextInput {...p} autoComplete="name" maxLength={80} value={person.name} disabled={busy} onChange={(e) => setPerson({ ...person, name: e.target.value })} />}</Field>
      <Field label="Email" hint="Your price, visit updates and receipt go here. No account needed." error={pressed && !emailOk ? 'Enter an email address, like name@example.com.' : null}>{(p) => <TextInput {...p} type="email" inputMode="email" autoComplete="email" maxLength={320} value={person.email} disabled={busy} onChange={(e) => setPerson({ ...person, email: e.target.value })} />}</Field>
    </div>
  );

  // A home with its visit has its own agreed price there: the day's list price isn't theirs any more.
  const reserved = day.viewer?.role === 'household' && Boolean(day.viewer.reserved);
  const price = day.price_from;
  const several = day.price_options.length > 1;
  const estimate = isEstimate(price) || day.price_options.some(isEstimate);
  const withTax = day.tax_included && !estimate ? 'including tax' : '';
  // A card that only reassures is one line beside the price; one that counts homes or says the day is over stands out.
  const calledOff = ['cancelled', 'fell_through'].includes(day.availability);
  const plain = isOpen && !lapsed && !today && day.card.tone === 'good' && !counted;
  const paused = day.paid_routes && !day.paid_routes.open ? day.paid_routes.text : null;
  const actions = (
    <Card className="space-y-3">
      {!canPrice && !crewSide && !mine && <ByItself way={day.by_itself} back={`/crew-day/${code}`} signedIn={signedIn} main />}
      {crewSide ? <Link href={crewSide} className={primaryButton}>Open your Crew Day</Link>
        : mine && !another ? <><Link href={mine} className={primaryButton}>Open my visit</Link>{canPrice && day.viewer?.booking_ids && <button type="button" className={secondaryButton} onClick={() => { setAnother(true); go('price'); }}>Check another home</button>}</>
          : canPrice ? <button type="button" className={primaryButton} onClick={() => go('price')}>{isOpen ? 'Check my price' : 'Join the waitlist'}</button> : <Link href={signedIn ? (today ? '/app/crew-days/ask' : '/app/crew-days') : '/crew-day'} className={!day.by_itself && (calledOff || (today && signedIn)) ? primaryButton : secondaryButton}>{!signedIn ? 'How Crew Days work' : today ? 'Ask for another day' : 'Your Crew Days'}</Link>}
      {canPrice && !crewSide && !mine && <p className="text-center text-sm leading-6 text-app-text-secondary">{signedIn ? '' : 'No account needed. '}No card needed to {isOpen ? 'check' : 'join'}.{day.book_by_line && <strong className="block font-semibold text-app-text">{day.book_by_line}</strong>}</p>}
      <div className="flex flex-wrap gap-2.5 empty:hidden">
        {!crewSide && !mine && !calledOff && <button type="button" className={`${secondaryButton} !w-auto min-w-[min(9rem,100%)] flex-1`} onClick={() => go('ask')}><MessageCircle className="h-4 w-4" aria-hidden />Ask the crew</button>}
        {canPrice && <button type="button" className={`${secondaryButton} !w-auto min-w-[min(7rem,100%)] flex-1`} onClick={() => setSharing(true)}><Share2 className="h-4 w-4" aria-hidden />Share</button>}
      </div>
      {canPrice && !crewSide && !mine && <ByItself way={day.by_itself} back={`/crew-day/${code}`} signedIn={signedIn} />}
      {/* A home with a visit asks there. Of a day only for people with the link, Ask can't say anything: the server knows. This address has the invitation's code, so Ask doesn't lead back here. */}
      {day.viewer?.may_ask && !crewSide && !mine && <AskLine surface="crew_day" id={day.id} label="Ask about this Crew Day" question="What do I get, and until when?" page={null} className="w-full" />}
      {!signedIn && !crewSide && !mine && <p className="text-center text-sm leading-5 text-app-text-secondary">Already booked? <Link href="/crew-day/visit/find" className="inline-flex min-h-11 items-center font-semibold text-app-link hover:underline">Get back to your visit</Link></p>}
    </Card>
  );

  const heads: Record<Exclude<Step, 'offer'>, string> = { price: isOpen ? 'Check my price' : 'Join the waitlist', contact: 'How we reach you', ask: `Ask ${crewName}`, code: 'Check your email' };
  const backs: Record<Exclude<Step, 'offer'>, string> = { price: 'Invitation', contact: 'My price', ask: 'Invitation', code: 'Back' };
  const column = 'contents lg:flex lg:min-w-0 lg:flex-col lg:gap-6';
  return (
    <PublicFrame signInTo={signedIn ? null : `/crew-day/${code}`} crewName={day.crew?.name ?? null}>
      {step === 'offer' ? (
        <div className="mx-auto flex max-w-xl flex-col gap-5 px-4 py-4 sm:py-6 lg:grid lg:max-w-5xl lg:grid-cols-[minmax(0,1fr)_25rem] lg:items-start lg:gap-10 lg:py-8">
          <div className={column}>
            <div className="order-1 space-y-5">
              <div className="relative overflow-hidden rounded-2xl bg-[#d7eafa]">
                <StreetPicture className="block h-36 w-full sm:h-48 lg:h-52" />
                <span className="absolute left-3 top-3 inline-flex max-w-[calc(100%-1.5rem)] items-center gap-1.5 rounded-full bg-white/90 px-3 py-1.5 text-[0.8125rem] font-semibold leading-5 text-[#1b425d] shadow-sm"><MapPin className="h-4 w-4 flex-none" aria-hidden />{day.street_label}, {day.city}</span>
              </div>
              <div className="space-y-1.5">
                <h1 ref={title} tabIndex={-1} className="text-[1.75rem] font-bold leading-tight tracking-tight outline-none sm:text-3xl">{day.service_label}</h1>
                <When>{day.date_text}, {day.window_text}</When>
                {today && <p className="text-[0.9375rem] font-medium leading-6 text-app-text-strong">{today.until_text}</p>}
              </div>
              <div className="space-y-1.5 empty:hidden">
                {!calledOff && !reserved && price?.price_cents ? (
                  <p className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1"><span className="text-[2rem] font-bold leading-9 tracking-tight tabular-nums">{estimate ? aboutPrice(price.price_cents) : <>{several && 'From '}{dollars(price.price_cents)}</>}</span>
                    {withTax && <span className="text-base text-app-text-secondary">{withTax}</span>}</p>
                ) : isOpen && !reserved && <p className="text-xl font-bold leading-8">The crew prices each home</p>}
                {estimate && !calledOff && !reserved && <p className="text-sm leading-5 text-app-text-strong">Sales tax depends on your address. You see your exact total before you reserve.</p>}
                {isOpen && !reserved && <BothWays price={price} of={several ? price?.label : null} />}
                {!reserved && day.credit && <CreditLine credit={day.credit} />}
                {plain && <p className="text-[0.9375rem] font-medium leading-6">{card.title}. {card.body}</p>}
              </div>
              {/* Whether one more fits is nothing to somebody who has a visit or a price already: their own page says how it stands. */}
              {!plain && !(today && mine) && <StateCard tone={card.tone} title={card.title} body={card.body} />}
              {paused && <StateCard tone="neutral" title="Reserving isn't open right now" body={paused} />}
              {day.crew && <CrewLine crew={day.crew} href={day.crew.username ? `/b/${day.crew.username}` : null} />}
            </div>
            {!calledOff && (day.included.length > 0 || day.excluded.length > 0 || day.prep_note || day.outside_only) && <Card title="What's included" className="order-4">
              <Checks items={day.included} />
              <div className="mt-3 space-y-2">
                {day.excluded.length > 0 && <Term name="Extra">{day.excluded.join('. ')}.</Term>}
                {day.prep_note && <Term name="Before the visit">{day.prep_note}</Term>}
                {day.outside_only && <p className="text-sm leading-5 text-app-text-secondary">Outside only. You don&apos;t need to be home.</p>}
              </div>
            </Card>}
          </div>
          <div className={column}>
            <div className="order-2">{actions}</div>
            {!calledOff && !reserved && (several || day.add_ons.length > 0) && (
              <Card title={withTax ? 'Prices including tax' : 'Prices'} className="order-3">
                <Rows rows={[...day.price_options.map((o) => ({ label: o.open === false ? `${o.label} · Full for now. You can join the waitlist.` : o.label, value: o.price_cents === null ? 'Private quote' : isEstimate(o) ? aboutPrice(o.price_cents) : dollars(o.price_cents) })), ...day.add_ons.map((o) => ({ label: o.label, value: o.price_cents === null ? 'Private quote' : `+${dollars(o.price_cents)}` }))]} />
              </Card>
            )}
            {canPrice && <Card title={joins ? 'Canceling and paying' : 'Rain, canceling and paying'} className="order-5">
              <div className="space-y-2.5">
                {joins ? null : day.rain_date ? <Term name="Rain date">{day.rain_date.text}</Term> : <Term name="Rain">The crew offers new dates. You pick one, or cancel free.</Term>}
                <Term name="Canceling">Free until the crew starts. If a neighbor cancels, your price stays the same.</Term>
                <Term name="Paying">{joins ? 'Your card is held as you book.' : day.hold_text ?? 'Your card is held 24 to 48 hours before the visit, or right away if you book closer to the day.'} It&apos;s charged after the work, once you&apos;ve had time to look.</Term>
              </div>
            </Card>}
            {!calledOff && <p className="order-6"><Link href="/crew-day" className="inline-flex min-h-11 items-center text-sm font-semibold text-app-text-secondary hover:text-app-text hover:underline">What&apos;s a Crew Day?</Link></p>}
          </div>
        </div>
      ) : (
        <div className={`mx-auto max-w-xl px-4 pt-3 sm:pt-6 lg:pb-8 ${aboveFoot} ${step === 'price' || step === 'contact' ? 'lg:max-w-5xl' : ''}`}>
          <button type="button" className={`${quietButton} -ml-3`} disabled={busy} onClick={() => window.history.back()}><ArrowLeft className="h-4 w-4" aria-hidden />{backs[step]}</button>
          <h1 ref={title} tabIndex={-1} className="mt-1 text-2xl font-bold tracking-tight outline-none">{heads[step]}</h1>
          <p className="mb-5 mt-1 text-sm leading-5 text-app-text-secondary">{day.service_label} on {day.street_label}, {day.date_text}</p>
          {step === 'price' && (
            <form ref={form} noValidate className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_25rem] lg:gap-10" onSubmit={(e) => { e.preventDefault(); next(); }}>
              <HomeDetails code={code} packages={day.packages} options={options} addOns={addOns} homes={homes} draft={draft} onDraft={(changed) => { setDraft(changed); setProblem(''); }} onReady={onReady} disabled={busy} showPrice={false} pressed={pressed} />
              <div className="contents lg:block"><div className="contents lg:sticky lg:top-6 lg:block lg:space-y-4">
                {ready.answer && <PriceCard answer={ready.answer} />}
                {ready.answer && isOpen && waitlist && <p className="text-sm leading-5 text-app-text-secondary">Full for now. You can join the waitlist.</p>}
                <div className={`${footBar} space-y-2`}>
                  <Problem>{problem}</Problem>
                  <div className="flex items-center gap-4">
                    {ready.total !== null && !ready.missing && <p className="flex-none text-xl font-bold leading-6 tabular-nums">{dollars(ready.total)}{withTax && <span className="block text-[0.8125rem] font-normal leading-4 text-app-text-secondary">{withTax}</span>}</p>}
                    <button type="submit" className={primaryButton} disabled={busy}><Busy on={busy}>{signedIn && waitlist ? 'Join the waitlist' : signedIn && ready.answer?.needs_look ? 'Request my quote' : 'Continue'}</Busy></button>
                  </div>
                  <p className="text-center text-[0.8125rem] leading-5 text-app-text-secondary">No card needed yet. This doesn&apos;t reserve a spot.</p>
                </div>
              </div></div>
            </form>
          )}
          {step === 'contact' && (
            <form ref={form} noValidate className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_25rem] lg:gap-10" onSubmit={(e) => { e.preventDefault(); void send(); }}>
              {contact}
              <div className="contents lg:block lg:space-y-4">
                <Card title="Who sees your address">
                  <ul className="space-y-2.5">
                    <Fact icon={MapPin}>{draft.share ? <>{crewName} while they work out your price, because you share it, and again shortly before your visit.</> : joins ? <>{crewName}, once your card is held and the visit is yours. Pantopus uses it to check the street.</> : <>{crewName}, only once your visit is booked and near. Pantopus uses it to check the street.</>}</Fact>
                    <Fact icon={KeyRound}>Gate codes wait until after you book. Only the people working the route see them.</Fact>
                    <Fact icon={EyeOff}>Neighbors never see your address, your price or that you booked.</Fact>
                  </ul>
                </Card>
                <div className={`${footBar} space-y-2`}>
                  <Problem>{problem}</Problem>
                  <button type="submit" className={primaryButton} disabled={busy}><Busy on={busy}>{waitlist ? 'Join the waitlist' : ready.answer?.needs_look ? 'Request my quote' : 'Continue'}</Busy></button>
                  <p className="text-center text-[0.8125rem] leading-5 text-app-text-secondary">We email you a code. Nothing is reserved yet.</p>
                </div>
              </div>
            </form>
          )}
          {step === 'ask' && (
            <form ref={form} noValidate className="space-y-5" onSubmit={(e) => { e.preventDefault(); void send(); }}>
              <Field label="Your question">{(p) => <TextArea {...p} autoFocus rows={4} maxLength={1000} value={message} disabled={busy} placeholder="Do I need to be home for the visit?" onChange={(e) => setMessage(e.target.value)} />}</Field>
              {contact}
              <Problem>{problem}</Problem>
              <button type="submit" className={primaryButton} disabled={busy}><Busy on={busy}>Send my question</Busy></button>
              <p className="text-center text-[0.8125rem] leading-5 text-app-text-secondary">Private between you and {crewName}. Only an approved quote can set a price.</p>
            </form>
          )}
          {step === 'code' && (sent ? <EmailCode sent={sent} onBack={() => window.history.back()} onDone={(token) => { dropDraft(code); router.replace(`/crew-day/visit/${token}#reserve`); }} />
            : <button type="button" className={secondaryButton} onClick={() => go('offer')}>Start again</button>)}
        </div>
      )}
      <ShareSheet day={day} open={sharing} onClose={() => setSharing(false)} />
    </PublicFrame>
  );
}
