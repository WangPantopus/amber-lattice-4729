'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, MapPin, MessageCircle, Share2 } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { crewDays, getAuthToken } from '@pantopus/api';
import { apiError, requestId } from '@/components/money/money';
import { myHomesQuery } from '@/lib/myHomes';
import EmailCode, { type SentCode } from './EmailCode';
import HomeDetails, { detailsOf, emptyDraft, type HomeDraft } from './HomeDetails';
import StreetPicture from './StreetPicture';
import { Busy, Card, Checks, Chip, CrewLine, Field, Problem, Progress, StateCard, TextArea, TextInput, When, dollars, primaryButton, quietButton, secondaryButton } from './parts';
import { shareInvitation } from './share';
import { dropDraft, keepDraft, readDraft } from './visitExtras';

type Step = 'offer' | 'price' | 'ask' | 'code';
const HASH: Record<Step, string> = { offer: '', price: '#price', ask: '#ask', code: '#code' };

/**
 * One street invitation (pantopus.com/crew-day/<code>), as someone sees it after scanning a door hanger: the service, the
 * crew, the date and the price, then a price for their own home or a question. No account and no card to ask. The steps
 * are this one page, so Back goes from one to the last.
 */
export default function Invitation({ day: given }: { day: crewDays.CrewDayInvitation }) {
  const router = useRouter();
  const [day, setDay] = useState(given);
  const [step, setStep] = useState<Step>('offer');
  const [draft, setDraft] = useState<HomeDraft>(emptyDraft);
  const [ready, setReady] = useState<{ missing: string | null; total: number | null }>({ missing: 'Enter your address, then pick it from the list.', total: null });
  const [person, setPerson] = useState({ name: '', email: '' });
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState<SentCode | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const top = useRef<HTMLDivElement>(null);
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const { code } = day;

  useEffect(() => {
    void crewDays.opened(code).catch(() => {});
    // Read again as whoever is signed in: their own visit, or their own crew's day.
    if (getAuthToken() !== null) crewDays.invitation(code).then(setDay).catch(() => {});
    const back = () => setStep((Object.keys(HASH) as Step[]).find((key) => HASH[key] === window.location.hash) ?? 'offer');
    window.addEventListener('popstate', back);
    // The page was read again (a phone drops a tab while someone reads their email): back to the code, with nothing lost.
    const kept = readDraft(code);
    if (kept) {
      setDraft(kept.draft);
      setPerson(kept.person);
      setMessage(kept.message);
      if (kept.sent && window.location.hash === HASH.code) { setSent(kept.sent); setStep('code'); }
    }
    if (window.location.hash && !(kept?.sent && window.location.hash === HASH.code)) window.history.replaceState(window.history.state, '', window.location.pathname);
    return () => window.removeEventListener('popstate', back);
  }, [code]);

  const signedIn = Boolean(day.viewer);
  const { data: homesReply } = useQuery({ ...myHomesQuery(), enabled: signedIn && step === 'price' });
  const homes = (homesReply?.homes ?? []).flatMap((home) => (home.address ? [{ id: home.id, line: home.address }] : []));
  const go = (next: Step) => {
    setProblem('');
    setStep(next);
    window.history.pushState(window.history.state, '', `${window.location.pathname}${HASH[next]}`);
    top.current?.scrollIntoView();
  };
  // Once their home is known to fit, the name and email stay put while a changed extra is priced again.
  const [fits, setFits] = useState(false);
  const onReady = useCallback((missing: string | null, total: number | null) => { setReady({ missing, total }); if (!missing) setFits(true); }, []);

  const send = async () => {
    if (busy) return;
    const missing = (step === 'price' ? ready.missing : message.trim() ? null : 'Write your question.') ?? (personOk ? null : 'Enter your name and an email address.');
    if (missing) { setProblem(missing); return; }
    setBusy(true);
    setProblem('');
    const what = step === 'ask' ? { message: message.trim() } : detailsOf(draft);
    const who = signedIn ? {} : { name: person.name.trim(), email: person.email.trim() };
    // The same request pressed again is the same request; changed words are a new one.
    const key = JSON.stringify([what, who]);
    if (attempt.current?.key !== key) attempt.current = { key, id: requestId() };
    try {
      const result = await crewDays.start(code, { client_request_id: attempt.current.id, ...what, ...who });
      if (result.booking) { router.push(`/app/crew-days/bookings/${result.booking.id}#reserve`); return; }
      setSent(result.code_sent);
      keepDraft(code, { draft, person, message, sent: result.code_sent });
      go('code');
    } catch (error) {
      setProblem(apiError(error).message);
      const now = apiError(error).code;
      if (now === 'BOOKING_CLOSED') crewDays.invitation(code).then(setDay).catch(() => {});
    }
    setBusy(false);
  };

  const isOpen = day.availability === 'open';
  const canPrice = isOpen || day.availability === 'full';
  const crewName = day.crew?.name ?? 'the crew';
  const mine = day.viewer?.role === 'household' && day.viewer.booking_id ? `/app/crew-days/bookings/${day.viewer.booking_id}` : null;
  const crewSide = day.viewer?.role === 'crew' && day.crew ? `/app/businesses/${day.crew.business_user_id}/crew-days/d/${day.id}` : null;
  const personOk = signedIn || (person.name.trim() && /^\S+@\S+\.\S{2,}$/.test(person.email.trim()));
  const contact = !signedIn && (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Your name">{(p) => <TextInput {...p} autoComplete="name" maxLength={80} value={person.name} disabled={busy} onChange={(e) => setPerson({ ...person, name: e.target.value })} />}</Field>
      <Field label="Email" hint="For your price and updates. No account needed.">{(p) => <TextInput {...p} type="email" inputMode="email" autoComplete="email" maxLength={320} value={person.email} disabled={busy} onChange={(e) => setPerson({ ...person, email: e.target.value })} />}</Field>
    </div>
  );

  const price = day.price_from;
  const actions = (
    <div className="space-y-3">
      {crewSide ? <Link href={crewSide} className={primaryButton}>Open your Crew Day</Link>
        : mine ? <Link href={mine} className={primaryButton}>Open my visit</Link>
          : canPrice ? <button type="button" className={primaryButton} onClick={() => go('price')}>{isOpen ? 'Check my price' : 'Join the waitlist'}<ArrowRight className="h-4 w-4" aria-hidden /></button> : null}
      {canPrice && !crewSide && !mine && <p className="text-center text-[0.8125rem] leading-5 text-app-text-secondary">{day.book_by_line && <strong className="block font-semibold text-app-text">{day.book_by_line}</strong>}No account or card to ask. Pay after the work.</p>}
      <div className="flex flex-wrap justify-center gap-x-1 [&>button]:px-2">
        {!crewSide && !mine && !['cancelled', 'fell_through'].includes(day.availability) && <button type="button" className={quietButton} onClick={() => go('ask')}><MessageCircle className="h-4 w-4" aria-hidden />Ask {crewName}</button>}
        {canPrice && <button type="button" className={quietButton} onClick={() => void shareInvitation(day)}><Share2 className="h-4 w-4" aria-hidden />Share with a neighbor</button>}
      </div>
    </div>
  );

  const heads: Record<Exclude<Step, 'offer'>, string> = { price: isOpen ? 'Check my price' : 'Join the waitlist', ask: `Ask ${crewName}`, code: 'Check your email' };
  return (
    <main className="min-h-screen bg-app text-app-text" ref={top}>
      <header className="border-b border-app-border bg-app-surface"><div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4"><Link href="/" className="text-lg font-bold tracking-tight text-app-text">Pantopus</Link><span className="text-sm font-medium text-app-text-secondary">Crew Day</span></div></header>
      {step === 'offer' ? (
        <div className="mx-auto max-w-5xl lg:px-4 lg:py-8">
          <div className="relative overflow-hidden bg-[#d7eafa] lg:rounded-3xl">
            <StreetPicture className="block h-32 w-full sm:h-48 lg:h-64" />
            <span className="absolute left-4 top-3 inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1.5 text-[0.8125rem] font-semibold text-[#1b425d] shadow-sm"><MapPin className="h-4 w-4" aria-hidden />{day.street_label}, {day.city}</span>
          </div>
          <div className="mx-auto grid max-w-xl grid-cols-1 gap-6 px-4 py-5 lg:max-w-none lg:grid-cols-[minmax(0,1fr)_24rem] lg:gap-10 lg:px-0 lg:py-8">
            <div className="space-y-5">
              <div className="space-y-2">
                <h1 className="text-[1.75rem] font-bold leading-tight tracking-tight sm:text-3xl">{day.service_label}</h1>
                <When>{day.date_text}, {day.window_text}</When>
              </div>
              {day.crew && <CrewLine crew={day.crew} href={day.crew.username ? `/b/${day.crew.username}` : null} />}
              {price?.price_cents && (
                <div>
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="text-[2.25rem] font-bold leading-none tracking-tight tabular-nums">{dollars(price.price_cents)}</span>
                    {price.usual_price_cents && price.save_cents ? <><s className="text-lg text-app-text-secondary"><span className="sr-only">Usually </span>{dollars(price.usual_price_cents)}</s><Chip tone="good">Save {dollars(price.save_cents)}</Chip></> : null}</p>
                  <p className="mt-1.5 text-sm leading-5 text-app-text-secondary">{price.label}{day.tax_included ? ', including tax' : ''}{day.price_options.length > 1 ? '. Other homes get their own price.' : '.'}</p>
                </div>
              )}
              <StateCard tone={day.card.tone} title={day.card.title} body={day.card.body}>{day.card.progress && <Progress {...day.card.progress} />}</StateCard>
              <div className="lg:hidden">{actions}</div>
              <section className="space-y-3"><h2 className="text-lg font-bold">What&apos;s included</h2><Checks items={day.included} />
                {day.excluded.length > 0 && <p className="text-sm leading-5 text-app-text-secondary"><strong className="font-semibold text-app-text">Extra:</strong> {day.excluded.join('. ')}.</p>}
                {day.outside_only && <p className="text-sm leading-5 text-app-text-secondary">Outside only. You don&apos;t need to be home.</p>}
              </section>
              <section className="space-y-2"><h2 className="text-lg font-bold">How it works</h2>
                <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-5 text-app-text-strong marker:font-semibold">
                  <li>Get your own price. Your address stays between you, the crew and Pantopus.</li>
                  <li>Reserve with a card. It&apos;s held 24 to 48 hours before the visit, not charged.</li>
                  <li>Look at the photos after the work. You&apos;re charged when you say it looks good, or a day later if nothing&apos;s wrong.</li>
                </ol>
                <p className="text-sm leading-5 text-app-text-secondary">Cancel free any time before the crew starts. If a neighbor cancels, your price stays the same.</p>
              </section>
            </div>
            <aside className="hidden lg:block"><Card className="sticky top-6">
              <p className="mb-1 text-base font-bold">{canPrice ? 'Your home, your own price' : 'This Crew Day'}</p>
              <p className="mb-4 text-sm leading-5 text-app-text-secondary">{canPrice ? 'Asking doesn\'t reserve a spot.' : day.card.body}</p>{actions}</Card></aside>
          </div>
        </div>
      ) : (
        <div className="mx-auto max-w-xl px-4 py-4 sm:py-8">
          <button type="button" className={`${quietButton} -ml-3`} disabled={busy} onClick={() => window.history.back()}><ArrowLeft className="h-4 w-4" aria-hidden />Back</button>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">{heads[step]}</h1>
          <p className="mb-5 mt-1 text-sm leading-5 text-app-text-secondary">{day.title}, {day.date_text}</p>
          {step === 'price' && (
            <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); void send(); }}>
              <HomeDetails code={code} options={day.price_options} addOns={day.add_ons} homes={homes} draft={draft} onDraft={setDraft} onReady={onReady} disabled={busy} />
              {fits && contact}
              <Problem>{problem}</Problem>
              <button type="submit" className={primaryButton} disabled={busy}><Busy on={busy}>{!isOpen ? 'Join the waitlist' : ready.total !== null || ready.missing ? 'Continue with this price' : 'Request my quote'}</Busy></button>
              <p className="text-center text-[0.8125rem] leading-5 text-app-text-secondary">This doesn&apos;t reserve a spot or use a card.</p>
            </form>
          )}
          {step === 'ask' && (
            <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void send(); }}>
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
      <footer className="mx-auto max-w-5xl px-4 pb-10 pt-2 text-center text-xs leading-5 text-app-text-muted">{crewName === 'the crew' ? 'The crew' : crewName} does the work. Pantopus takes the payment for the crew and helps if something goes wrong.</footer>
    </main>
  );
}
