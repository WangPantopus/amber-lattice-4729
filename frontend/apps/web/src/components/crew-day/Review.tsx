'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import CardForm from './CardForm';
import { PackageSummary } from './PackageAnswers';
import { APPROVE_SOON, HOLD_GOES, canReserve } from './WalkUp';
import { Busy, Card, Checks, Rows, StateCard, Steps, Term, WhoSees, aboveFoot, besideRound, dollars, estimateNote, primaryButton, priceRows, quietButton, toTheCent } from './parts';

type Visit = crewDays.CrewDayVisit;

/**
 * Everything a household agrees to, together, and the one press that reserves. What went wrong is said here while the
 * price still stands; once there is nothing left to reserve, the visit's own page says why (`onClose`).
 */
export default function Review({ visit, who, read, onVisit, onClose }: { visit: Visit & { quote: NonNullable<Visit['quote']> & { total_cents: number } }; who: crewDays.CrewDayHousehold; /** The visit as it stands now, read by the page behind this one. */ read: () => Promise<{ booking: Visit }>; onVisit: (visit: Visit) => void; onClose: (problem?: string) => void }) {
  const { id, day, quote } = visit;
  // A price before tax has a version too, whether it is of a package or not: it names the tax at this very address.
  const taxAdded = quote.price_convention === 'tax_added';
  const packaged = Boolean(visit.package || day.price_options.some((option) => option.package) || (quote.package_revision != null && !taxAdded));
  // This opaque value ties the displayed option, price and destination together. An older package server cannot confirm that set.
  const revision = quote.package_revision;
  const unverified = (packaged || taxAdded) && ((packaged && !visit.package) || typeof revision !== 'string' || !revision.trim() || !visit.address || !visit.request?.option_id);
  const crewName = day.crew?.name ?? 'the crew';
  // Joining on the day itself: the crew's next arrival, held right now, in the server's own words.
  const walk = visit.walk_up?.state === 'price' ? visit.walk_up : null;
  // Read again while they look for their card: the arrival moves, or nothing fits any more. Never once a card is on its way.
  const joins = useRef(Boolean(walk));
  const sent = useRef(false);
  const left = useRef(onClose);
  left.current = onClose;
  useEffect(() => {
    if (!joins.current) return;
    const timer = setInterval(() => {
      if (sent.current || document.visibilityState !== 'visible') return;
      crewDays.readVisit(id, who).then(({ booking }) => {
        if (sent.current) return;
        onVisit(booking);
        if (!canReserve(booking)) left.current();
      }).catch(() => {});
    }, 15_000);
    return () => clearInterval(timer);
  }, [id, who, onVisit]);
  const address = visit.address ? [visit.address.line, visit.address.unit, visit.address.city, visit.address.state, visit.address.zip].filter(Boolean).join(', ') : null;
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { window.scrollTo({ top: 0 }); title.current?.focus({ preventScroll: true }); }, []);
  // The answer never came: whether it is reserved has to be read before anything is pressed again.
  const [unknown, setUnknown] = useState<'' | 'asking' | 'waiting'>('');

  const readAgain = async () => {
    setUnknown('asking');
    try {
      const { booking } = await read();
      setUnknown('');
      onVisit(booking);
      sent.current = false;
      if (booking.agreement || !canReserve(booking)) onClose(booking.agreement ? '' : 'We don\'t see a reservation, and the price you were looking at is no longer open. This is how your visit stands now.');
    } catch { setUnknown('waiting'); }
  };

  /** Refused, it reads the visit again: a new price is reviewed and ticked anew. Answered by nobody, the visit itself says what happened. */
  const reserve = async (setupId: string) => {
    if (unverified) throw new Error('Check your price and address again before you reserve.');
    sent.current = true;
    try {
      return await crewDays.reserve(id, { quote_no: quote.no, ...(revision ? { package_revision: revision } : {}), total_cents: quote.total_cents, consent: true, ...(quote.permission_text ? { may_arrange: true } : {}), setup_intent_id: setupId }, who);
    } catch (error) {
      const { status, message: said, code } = apiError(error);
      const { was_cents: was, total_cents: total } = (error as { data?: { was_cents?: number; total_cents?: number } })?.data ?? {};
      const message = code === 'TIME_TAKEN' ? `${said} ${HOLD_GOES}` : taxAdded && code === 'QUOTE_CHANGED' && typeof was === 'number' && typeof total === 'number'
        ? `Your total changed. It was ${toTheCent(was)} and is now ${toTheCent(total)}. Nothing was charged. Please look at it and agree again.` : said;
      const changed = code === 'QUOTE_CHANGED' || code === 'NOT_POSSIBLE';
      const now = await read().then((r) => r.booking).catch(() => null);
      if (now?.agreement) return { booking: now };
      if (!now && (!status || changed)) { setUnknown('waiting'); throw error; }
      if (now) onVisit(now);
      // Nothing is left to reserve: no price, or no time today.
      if (now && (!canReserve(now) || changed)) onClose(message);
      sent.current = false;
      throw error;
    }
  };

  /** No card form opens for a price that isn't known or isn't this one any more: the visit says how it stands. */
  const noForm = async (message: string) => {
    const now = await read().then((r) => r.booking).catch(() => null);
    if (now) onVisit(now);
    onClose(message);
  };

  /** The bank said yes, and another home had the last opening, or no hold stands: the visit's page says how it is now. */
  const over = async (message: string) => {
    const now = await crewDays.readVisit(id, who).then((r) => r.booking).catch(() => null);
    if (now) onVisit(now);
    onClose(`${message} ${HOLD_GOES}`);
  };

  return (
    <div className={`mx-auto max-w-xl px-4 pt-3 sm:pt-6 lg:max-w-5xl lg:pb-8 ${who ? '' : besideRound} ${aboveFoot}`}>
      <button type="button" className={`${quietButton} -ml-3`} onClick={() => onClose()}><ArrowLeft className="h-4 w-4" aria-hidden />Your price</button>
      <h1 ref={title} tabIndex={-1} className="mb-5 mt-1 text-2xl font-bold tracking-tight text-app-text outline-none">{walk ? "Hold today's visit" : 'Review and reserve'}</h1>
      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_25rem] lg:gap-10">
        <div className="space-y-5">
          <Card>
            {estimateNote(visit) && <p className="mb-2 text-sm leading-5 text-app-text-strong">{estimateNote(visit)}</p>}
            <Rows rows={[{ label: 'Crew', value: crewName }, ...(address ? [{ label: 'Home', value: address }] : []), ...(walk?.arrives_text ? [{ label: 'Crew arrives', value: walk.arrives_text }, ...(walk.done_by_text ? [{ label: 'Done by', value: walk.done_by_text }] : [])] : [{ label: 'Arrives', value: visit.visit.text }]),
              ...priceRows(quote)]} />
            {walk && <p className="mt-3 text-sm leading-5 text-app-text-secondary">The times are the crew&apos;s estimate. {visit.state.deadline_line && <strong className="font-semibold text-app-text">{visit.state.deadline_line}.</strong>}</p>}
          </Card>
          <section aria-label="What you agree to" className="space-y-3">
            {quote.scope && <p className="text-sm leading-5 text-app-text-strong">{quote.scope}</p>}
            <Checks items={day.included} />
            <div className="space-y-2">
              {day.excluded.length > 0 && <Term name="Extra">{day.excluded.join('. ')}.</Term>}
              {day.prep_note && <Term name="Before the visit">{day.prep_note}</Term>}
              <Term name="Canceling">{quote.cancel_text}</Term>
              {walk ? null : day.rain_date ? <Term name="Rain date">{day.rain_date.text}</Term> : <Term name="Rain">The crew offers new dates. You pick one, or cancel free.</Term>}
            </div>
          </section>
        </div>
        <div className="contents lg:block"><div className="contents lg:sticky lg:top-6 lg:block lg:space-y-4">
          {visit.package && <Card title="Your answers"><PackageSummary scope={visit.package} /></Card>}
          <Card title="When your card is used">
            <div className="space-y-2.5">
              {quote.card_steps?.length ? <Steps steps={quote.card_steps} /> : <p className="text-sm leading-5 text-app-text-strong">{quote.pay_text}</p>}
              {!quote.card_steps?.length && quote.if_short_text && <Term name="If it falls short">{quote.if_short_text}</Term>}
            </div>
          </Card>
          {quote.who_sees && quote.who_sees.length > 0 && <WhoSees lines={quote.who_sees} />}
          {unknown ? (
            <StateCard tone="warn" title="We didn't hear back" body="Your reservation may have gone through. Check before you try again: you can't be reserved twice.">
              <button type="button" className={primaryButton} disabled={unknown === 'asking'} onClick={() => void readAgain()}><Busy on={unknown === 'asking'}>Check my reservation</Busy></button>
            </StateCard>
          ) : unverified ? (
            <StateCard tone="warn" title="Check your price and address again" body="We couldn’t confirm that this price still applies to this home. No card has been requested.">
              <button type="button" className={primaryButton} onClick={() => onClose()}>Back to my visit</button>
            </StateCard>
          ) : (
            <CardForm key={packaged || taxAdded ? JSON.stringify([id, quote.no, quote.total_cents, revision, visit.request?.option_id, address]) : id} page bookingId={id} who={who} revision={taxAdded ? revision ?? undefined : undefined} onNoForm={taxAdded ? (message) => void noForm(message) : undefined} read={read} consent={walk?.consent_text ?? quote.consent_text} permission={quote.permission_text} consentTo={quote.no} note={walk?.text ?? quote.pay_text} button={walk ? `Hold ${dollars(quote.total_cents)} and book` : `Reserve for ${dollars(quote.total_cents)}`} send={reserve} bankNote={walk ? APPROVE_SOON : undefined} onOver={(message) => void over(message)} onDone={(booking) => { onVisit(booking); onClose(); }} />
          )}
        </div></div>
      </div>
    </div>
  );
}
