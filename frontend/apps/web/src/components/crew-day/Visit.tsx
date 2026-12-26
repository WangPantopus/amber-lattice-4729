'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CalendarPlus, Share2 } from 'lucide-react';
import { crewDays, getAuthToken, guestCheckout } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { apiError } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import { saveBlob } from '@/lib/saveBlob';
import { authPageHref } from '@/lib/auth-utils';
import CardForm from './CardForm';
import HomeDetails, { detailsOf, emptyDraft, type HomeDraft } from './HomeDetails';
import PhotoPicker, { type PickedPhoto } from './PhotoPicker';
import Thread from './Thread';
import { calendarFile, keepClaim } from './visitExtras';
import { Busy, Card, Checks, Choice, CrewLine, Field, Photos, Problem, Progress, Rows, StateCard, TextArea, When, dollars, longSheet, primaryButton, quietButton, secondaryButton } from './parts';
import { shareInvitation } from './share';

type Visit = crewDays.CrewDayVisit;
type Sheet = 'reserve' | 'card' | 'details' | 'access' | 'dates' | 'report' | 'leave' | 'drop' | null;

const totalLabel = (tax: number) => <>Total{tax > 0 && <span className="block text-[0.8125rem] font-normal text-app-text-secondary">Includes {dollars(tax)} sales tax</span>}</>;

/** How often an open page looks again: sooner while something is about to happen. */
const EVERY_MS = 20_000;

/**
 * One household's visit: the agreement as it stands, what happens next, whose move it is and by when, and the private
 * conversation. The same page for a guest (`who`: their private link's token) and an account (null). Everything it says
 * and offers is the server's.
 */
export default function VisitPage({ first, who, onGone }: { first: Visit; who: crewDays.CrewDayHousehold; onGone?: () => void }) {
  const [visit, setVisit] = useState(first);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const [draft, setDraft] = useState<HomeDraft>(emptyDraft);
  const [missing, setMissing] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [choice, setChoice] = useState('');
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const { id } = visit;
  const { day, state } = visit;
  const crewName = day.crew?.name ?? 'the crew';
  const working = useRef(false);
  working.current = Boolean(busy) || sheet === 'reserve' || sheet === 'card';

  const read = useCallback(async () => {
    if (working.current || document.visibilityState !== 'visible') return;
    try {
      const { booking } = await crewDays.readVisit(id, who);
      if (!working.current) setVisit(booking);
    } catch (error) {
      if (apiError(error).status === 404) onGone?.();
    }
  }, [id, who, onGone]);
  useEffect(() => {
    const timer = setInterval(() => void read(), EVERY_MS);
    const back = () => void read();
    document.addEventListener('visibilitychange', back);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', back); };
  }, [read]);

  /** Runs one step, shows what the server answered, and says what went wrong where the person is looking. */
  const run = async (key: string, step: () => Promise<{ booking: Visit }>, done?: string) => {
    if (busy) return;
    setBusy(key);
    setProblem('');
    try {
      const { booking } = await step();
      setVisit(booking);
      setSheet(null);
      if (done) toast.success(done);
    } catch (error) {
      setProblem(apiError(error).message);
      if (['CHANGED', 'QUOTE_CHANGED', 'DEADLINE_PASSED', 'QUOTE_EXPIRED'].includes(String(apiError(error).code))) crewDays.readVisit(id, who).then((r) => setVisit(r.booking)).catch(() => {});
    } finally { setBusy(''); }
  };
  /** Sends the reservation. Refused, it reads the visit again: a new price is reviewed and ticked anew, and with nothing left to reserve the page says why. */
  const reserve = async (quote: NonNullable<Visit['quote']>, setupId: string) => {
    try {
      return await crewDays.reserve(id, { quote_no: quote.no, total_cents: quote.total_cents, consent: true, setup_intent_id: setupId }, who);
    } catch (error) {
      const now = await crewDays.readVisit(id, who).then((r) => r.booking).catch(() => null);
      if (now) setVisit(now);
      if (now && !now.quote) { setSheet(null); setProblem(apiError(error).message); }
      throw error;
    }
  };
  // Straight from the code or the price check: the review opens by itself, with everything they need to decide.
  useEffect(() => {
    if (window.location.hash !== '#reserve') return;
    window.history.replaceState(window.history.state, '', window.location.pathname);
    if (first.actions.some((action) => action.key === 'reserve')) setSheet('reserve');
  }, [first]);
  const open = (next: Sheet) => {
    setProblem('');
    if (next === 'details') setDraft({ ...emptyDraft, typed: visit.address?.line ?? '', address: visit.address, kept: Boolean(visit.address), optionId: visit.request?.option_id ?? '', addOnIds: visit.request?.add_on_ids ?? [], note: visit.request?.note ?? '' });
    if (next === 'access') setNote(visit.access.note ?? '');
    if (next === 'report') { setNote(''); setPhotos([]); setChoice(visit.problem?.status === 'open' ? visit.problem.kind : ''); }
    if (next === 'dates') setChoice(visit.proposal?.dates[0]?.date ?? '');
    setSheet(next);
  };
  const receipt = async () => {
    if (!visit.receipt) return;
    if (visit.receipt.path) { window.location.assign(visit.receipt.path); return; }
    setBusy('receipt');
    try {
      if (visit.receipt.token) saveBlob(await guestCheckout.receiptPdf('invoice', visit.receipt.invoice_id, visit.receipt.token), 'pantopus-receipt.pdf');
    } catch (error) { setProblem(apiError(error).message); }
    setBusy('');
  };

  // What each action does. One this page doesn't know is left out.
  const doing: Record<string, () => void> = {
    check_price: () => open('details'), edit_details: () => open('details'), reserve: () => open('reserve'), fix_card: () => open('card'), access: () => open('access'), pick_date: () => open('dates'),
    report: () => open('report'), add_to_report: () => open('report'), leave: () => open('leave'), receipt: () => void receipt(),
    cancel_dates: () => open('drop'),
    gate_ready: () => void run('gate_ready', () => crewDays.gateReady(id, who), 'We told the crew.'),
    looks_good: () => void run('looks_good', () => crewDays.looksGood(id, who)),
    approve_extra: () => visit.extra && void run('approve_extra', () => crewDays.answerExtra(id, { id: visit.extra!.id, approve: true, total_cents: visit.extra!.total_cents }, who)),
    decline_extra: () => visit.extra && void run('decline_extra', () => crewDays.answerExtra(id, { id: visit.extra!.id, approve: false, total_cents: visit.extra!.total_cents }, who)),
    ask_another_day: () => document.getElementById('crew-day-thread')?.scrollIntoView({ behavior: 'smooth' }),
  };
  const actions = visit.actions.filter((action) => doing[action.key]);
  const share = (
    <button key="share" type="button" className={visit.day.card ? primaryButton : `${secondaryButton} !w-auto flex-1`} onClick={() => void shareInvitation(day)}><Share2 className="h-4 w-4" aria-hidden />Share with a neighbor</button>
  );
  const button = (action: crewDays.CrewDayAction) => (
    <button key={action.key} type="button" disabled={Boolean(busy)} onClick={doing[action.key]} className={action.style === 'primary' ? primaryButton : action.style === 'secondary' ? secondaryButton : `${quietButton} w-full`}><Busy on={busy === action.key}>{action.label}</Busy></button>
  );
  const claimable = who && getAuthToken() !== null;
  const claim = async () => {
    if (!who) return;
    setBusy('claim');
    try {
      window.location.replace(`/app/crew-days/bookings/${(await crewDays.claim(who)).booking_id}`);
    } catch (error) { setProblem(apiError(error).message); setBusy(''); }
  };
  const { quote, agreement, work } = visit;
  const items = quote?.items ?? agreement?.items ?? [];
  const total = quote?.total_cents ?? agreement?.total_cents ?? null;
  const tax = quote?.tax_cents ?? agreement?.tax_cents ?? 0;
  const address = visit.address ? [visit.address.line, visit.address.city].filter(Boolean).join(', ') : null;

  return (
    <div className="mx-auto grid max-w-5xl grid-cols-1 gap-5 px-4 py-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-8 lg:py-8">
      <div className="space-y-5">
        <div>
          <p className="text-sm font-semibold text-app-text-secondary">{day.street_label}, {day.city}</p>
          <h1 className="mt-0.5 text-2xl font-bold leading-tight tracking-tight text-app-text">{day.title}</h1>
          <div className="mt-2">{visit.visit.off ? <p className="text-sm font-medium text-app-text-secondary"><s>{visit.visit.text}</s></p> : <When>{visit.visit.text}</When>}</div>
        </div>
        <StateCard tone={state.tone} title={state.title} body={state.body} deadline={state.deadline_line}>{day.card?.progress && <><p className="mb-1.5 text-sm font-semibold text-app-text">{day.card.title}</p><Progress {...day.card.progress} /></>}</StateCard>
        {work && <Card title="The finished work"><div className="space-y-3"><Photos photos={work.photos} label="Photo of the finished work" lead /><p className="text-sm leading-5 text-app-text-strong">{work.summary}</p></div></Card>}
        {visit.problem && <Card title="Your report"><p className="text-sm font-semibold text-app-text">{visit.problem.kind_label}</p><p className="mt-1 whitespace-pre-wrap text-sm leading-5 text-app-text-strong">{visit.problem.note}</p><div className="mt-3"><Photos photos={visit.problem.photos} label="Photo from your report" /></div>{visit.problem.outcome_text && <p className="mt-3 rounded-xl bg-app-surface-sunken p-3 text-sm leading-5 text-app-text">{visit.problem.outcome_text}</p>}</Card>}
        {!sheet && <Problem>{problem}</Problem>}
        {day.card && day.can_share && <div className="space-y-1.5">{share}<p className="text-center text-[0.8125rem] leading-5 text-app-text-secondary">Only the public invitation is shared.</p></div>}
        {actions.length > 0 && <div className="space-y-2.5">{actions.map((action) => (action.key === 'approve_extra' && visit.extra
          ? <div key={action.key} className="space-y-1.5">{button(action)}<p className="px-1 text-[0.8125rem] leading-5 text-app-text-secondary">{visit.extra.hold_text}</p></div> : button(action)))}</div>}
        {total !== null && (
          <Card title={agreement ? 'Your agreement' : 'Your price'}>
            <Rows rows={[...(address ? [{ label: 'Your home', value: address }] : []), ...items.map((item) => ({ label: item.label, value: dollars(item.price_cents) })), { label: totalLabel(tax), value: dollars(total), strong: true }, ...(agreement ? [{ label: agreement.card_text, value: agreement.card_status }] : [])]} />
            {(quote?.scope || agreement?.scope) && <p className="mt-3 text-sm leading-5 text-app-text-strong">{quote?.scope || agreement?.scope}</p>}
          </Card>
        )}
        <Card title="What's included"><Checks items={day.included} />{day.excluded.length > 0 && <p className="mt-3 text-sm leading-5 text-app-text-secondary"><strong className="font-semibold text-app-text">Extra:</strong> {day.excluded.join('. ')}.</p>}
          {day.prep_note && !work && <p className="mt-3 text-sm leading-5 text-app-text-secondary"><strong className="font-semibold text-app-text">Before the visit:</strong> {day.prep_note}</p>}</Card>
        {visit.request && ['price_pending', 'waitlisted'].includes(visit.status) && (
          <Card title="Photos for your price">
            <p className="mb-3 text-sm leading-5 text-app-text-secondary">Optional. They help the crew price your home. Only the crew and Pantopus see them.</p>
            <PhotoPicker label="Add photos" max={3} photos={visit.request.photos} send={(file) => crewDays.uploadVisitPhoto(id, file, 'request', who)} onPhotos={(next) => void run('photos', () => crewDays.setPhotos(id, next.map((p) => p.path), who))} />
          </Card>
        )}
      </div>
      <div className="space-y-5">
        {day.crew && <Card><CrewLine crew={day.crew} href={day.crew.username ? `/b/${day.crew.username}` : null} /></Card>}
        <div id="crew-day-thread" className="scroll-mt-4"><Card title={`Messages with ${crewName}`}><Thread items={visit.thread} side="household" other={crewName} canWrite={visit.can_message} onSend={async (text) => setVisit((await crewDays.sendMessage(id, text, who)).booking)} /></Card></div>
        {(visit.calendar || (day.can_share && !day.card)) && (
          <div className="flex flex-wrap gap-2">
            {visit.calendar && <button type="button" className={`${secondaryButton} !w-auto flex-1`} onClick={() => saveBlob(calendarFile(visit), 'crew-day.ics')}><CalendarPlus className="h-4 w-4" aria-hidden />Add to calendar</button>}
            {day.can_share && !day.card && share}
          </div>
        )}
        {visit.status === 'paid' && !visit.is_guest && (
          <Choice type="checkbox" checked={visit.remind_next_season} onChange={() => void run('remind', () => crewDays.remindNextSeason(id, !visit.remind_next_season, who))} title="Remind me next season" detail="We ask first. Nothing is ever booked for you." />
        )}
        {who && agreement && (
          <Card title="Keep this in one place">
            <p className="mb-3 text-sm leading-5 text-app-text-secondary">This page is private to whoever has its link. With a free Pantopus account, your visits and receipts are together. Use {visit.contact?.email}.</p>
            {claimable ? <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => void claim()}><Busy on={busy === 'claim'}>Save this visit to my account</Busy></button>
              : <div className="flex gap-2"><Link className={secondaryButton} href={authPageHref('/register', '/app/crew-days')} onClick={() => keepClaim(who)}>Create an account</Link><Link className={secondaryButton} href={authPageHref('/login', '/app/crew-days')} onClick={() => keepClaim(who)}>Sign in</Link></div>}
          </Card>
        )}
      </div>

      <BottomSheet open={sheet === 'reserve' && Boolean(quote)} onClose={() => setSheet(null)} title="Review your reservation" tall fill className={longSheet}>
        {quote && (
          <div className="space-y-4 pb-4">
            <Rows rows={[{ label: 'Crew', value: crewName }, { label: 'Address', value: address }, { label: 'Date', value: visit.visit.text }, ...quote.items.map((item) => ({ label: item.label, value: dollars(item.price_cents) })),
              { label: totalLabel(quote.tax_cents), value: dollars(quote.total_cents), strong: true }]} />
            {quote.scope && <p className="text-sm leading-5 text-app-text-strong">{quote.scope}</p>}
            <Checks items={day.included} />
            <ul className="space-y-1.5 text-sm leading-5 text-app-text-secondary">
              {day.prep_note && <li><strong className="font-semibold text-app-text">Before the visit:</strong> {day.prep_note}</li>}
              {day.excluded.length > 0 && <li><strong className="font-semibold text-app-text">Extra:</strong> {day.excluded.join('. ')}.</li>}
              <li><strong className="font-semibold text-app-text">Paying:</strong> {quote.pay_text}</li>
              <li><strong className="font-semibold text-app-text">Cancelling:</strong> {quote.cancel_text}</li>
              {quote.if_short_text && <li><strong className="font-semibold text-app-text">If it falls short:</strong> {quote.if_short_text}</li>}
            </ul>
            <CardForm bookingId={id} who={who} consent={quote.consent_text} consentTo={quote.no} button={`Reserve for ${dollars(quote.total_cents)}`}
              send={(setupId) => reserve(quote, setupId)}
              onDone={(booking) => { setVisit(booking); setSheet(null); window.scrollTo({ top: 0 }); }} />
          </div>
        )}
      </BottomSheet>
      <BottomSheet open={sheet === 'card'} onClose={() => setSheet(null)} title={visit.status === 'payment_failed' ? 'Pay with another card' : 'Update your card'} subhead={agreement?.card_change_text} tall fill className={longSheet}>
        <div className="pb-4"><CardForm bookingId={id} who={who} button={visit.status === 'payment_failed' ? `Pay ${dollars(total ?? 0)}` : 'Use this card'} send={(setupId) => crewDays.changeCard(id, { setup_intent_id: setupId }, who)} onDone={(booking) => { setVisit(booking); setSheet(null); }} /></div>
      </BottomSheet>
      <BottomSheet open={sheet === 'details'} onClose={() => setSheet(null)} title={visit.request ? 'Change my details' : 'Check my price'} tall fill className={longSheet}>
        <form className="space-y-5 pb-4" onSubmit={(e) => { e.preventDefault(); if (missing) { setProblem(missing); return; } void run('details', () => crewDays.setDetails(id, detailsOf(draft), who)); }}>
          <HomeDetails code={day.code} options={day.price_options} addOns={day.add_ons} draft={draft} onDraft={setDraft} onReady={setMissing} disabled={Boolean(busy)} />
          <Problem>{problem}</Problem>
          <button type="submit" className={primaryButton} disabled={Boolean(busy)}><Busy on={busy === 'details'}>Continue</Busy></button>
        </form>
      </BottomSheet>
      <BottomSheet open={sheet === 'access'} onClose={() => setSheet(null)} title="Access instructions">
        <form className="space-y-4 pb-4" onSubmit={(e) => { e.preventDefault(); void run('access', () => crewDays.setAccess(id, note.trim(), who), note.trim() ? 'Saved for the crew.' : 'Removed.'); }}>
          <Field label="Gate, pets, parking" hint="Only the people on the route see this, from the evening before. It's deleted when the work is done.">{(p) => <TextArea {...p} autoFocus maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="The side gate will be unlocked." />}</Field>
          <Problem>{problem}</Problem>
          <button type="submit" className={primaryButton} disabled={Boolean(busy) || (!note.trim() && !visit.access.note)}><Busy on={busy === 'access'}>{note.trim() || !visit.access.note ? 'Save instructions' : 'Remove instructions'}</Busy></button>
        </form>
      </BottomSheet>
      <BottomSheet open={sheet === 'dates' && Boolean(visit.proposal)} onClose={() => setSheet(null)} title="Pick a date" subhead={visit.proposal ? `Same ${dollars(agreement?.total_cents ?? 0)}. Answer by ${visit.proposal.deadline_text}.` : undefined}>
        {visit.proposal && (
          <div className="space-y-3 pb-4">
            {visit.proposal.dates.map((d) => <Choice key={d.date} name="crew-day-date" checked={choice === d.date} onChange={() => setChoice(d.date)} title={d.date_text} detail={d.window_text} />)}
            <Problem>{problem}</Problem>
            <button type="button" className={primaryButton} disabled={Boolean(busy) || !choice} onClick={() => void run('dates', () => crewDays.pickDate(id, visit.proposal!.id, choice, who), 'New date saved at the same price.')}><Busy on={busy === 'dates'}>Book this date</Busy></button>
            <button type="button" className={`${quietButton} w-full`} disabled={Boolean(busy)} onClick={doing.cancel_dates}>None of these, cancel free</button>
          </div>
        )}
      </BottomSheet>
      <BottomSheet open={sheet === 'report'} onClose={() => setSheet(null)} title={visit.problem?.status === 'open' ? 'Add to your report' : "What's wrong?"} subhead={visit.status === 'paid' ? 'Pantopus support takes it from here.' : 'The charge waits while Pantopus support looks into it. Only your home is paused.'} tall>
        <form className="space-y-4 pb-4" onSubmit={(e) => { e.preventDefault(); void run('report', () => crewDays.reportProblem(id, { kind: choice, note: note.trim(), photo_paths: photos.map((p) => p.path) }, who)); }}>
          {visit.problem?.status !== 'open' && <div className="space-y-2" role="radiogroup" aria-label="What went wrong">{visit.problem_kinds.map((kind) => <Choice key={kind.key} name="crew-day-problem" checked={choice === kind.key} onChange={() => setChoice(kind.key)} title={kind.label} />)}</div>}
          <Field label="What happened?" hint={`${crewName} sees this too, so they can put it right.`}>{(p) => <TextArea {...p} rows={4} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          <PhotoPicker label="Add photos" max={4} photos={photos} onPhotos={setPhotos} send={(file) => crewDays.uploadVisitPhoto(id, file, 'problem', who)} />
          <Problem>{problem}</Problem>
          <button type="submit" className={primaryButton} disabled={Boolean(busy) || !note.trim() || !choice}><Busy on={busy === 'report'}>{visit.problem?.status === 'open' ? 'Add to my report' : visit.status === 'paid' ? 'Send my report' : 'Report and pause the charge'}</Busy></button>
        </form>
      </BottomSheet>
      <BottomSheet open={sheet === 'leave' || (sheet === 'drop' && Boolean(visit.proposal))} onClose={() => setSheet(null)} title={agreement ? 'Cancel your visit?' : 'Close your request?'}>
        <div className="space-y-3 pb-4">
          <p className="text-sm leading-5 text-app-text-strong">You pay nothing. {agreement ? 'Your spot is released, any card hold is let go, and nobody else\'s price changes.' : 'You can ask again while booking is open.'}</p>
          <Problem>{problem}</Problem>
          <button type="button" className={primaryButton} disabled={Boolean(busy)} onClick={() => void run('leave', () => (sheet === 'drop' ? crewDays.pickDate(id, visit.proposal!.id, 'cancel', who) : crewDays.leave(id, who)))}><Busy on={busy === 'leave'}>{agreement ? 'Yes, cancel free' : 'Yes, close it'}</Busy></button>
          <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => setSheet(null)}>{agreement ? 'Keep my visit' : 'Keep it open'}</button>
        </div>
      </BottomSheet>
    </div>
  );
}
