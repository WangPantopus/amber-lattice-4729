'use client';

// "Review your bid" (screen 02A): what the helper would take home, before anything is sent. Every number and word is the
// server's (POST /bid-preview); "Edit estimate" changes only this helper's own travel numbers, which nobody else sees.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { deals } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { FILLED_BUTTON, FOCUS, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { Caption, FIELD, FIELDS, FieldRow, InfoCard, Lines, Note, SheetButtons, dollarsOf, toneOf } from './parts';
import { NOT_LOADED, OFFLINE_NOT_SENT, codeOf, isRefusal, reasonOf } from './words';

const NO_LENGTH = 'Say how long it takes to see your hourly pay.';

/** The four numbers, as typed. */
export function TripBody({ id, trip, onUse, onBack }: { id: string; trip: deals.Trip; onUse: (trip: deals.Trip) => void; onBack: () => void }) {
  const [typed, setTyped] = useState({ minutes: trip.minutes ? String(trip.minutes) : '', miles: trip.miles ? String(trip.miles) : '', perMile: trip.cents_per_mile ? (trip.cents_per_mile / 100).toFixed(2) : '', other: trip.other_minutes ? String(trip.other_minutes) : '' });
  const number = (text: string) => (text.trim() === '' ? 0 : Number(text));
  const next = { minutes: number(typed.minutes), miles: number(typed.miles), cents_per_mile: Math.round(number(typed.perMile) * 100), other_minutes: number(typed.other) };
  const good = [next.minutes, next.other_minutes].every((n) => Number.isInteger(n) && n >= 0 && n <= 1440) && next.miles >= 0 && next.miles <= 500 && next.cents_per_mile >= 0 && next.cents_per_mile <= 1000;
  const field = (label: string, name: keyof typeof typed, unit: string, before = '') => (
    <FieldRow label={label}>
      {(at) => (
        <span className="flex items-center gap-1.5 text-[15px] text-app-text-secondary">{before ? <span aria-hidden>{before}</span> : null}
          <input id={at} inputMode="decimal" autoComplete="off" placeholder={before ? 'None' : '0'} value={typed[name]} aria-describedby={`${at}-unit`} onChange={(event) => setTyped({ ...typed, [name]: event.target.value.replace(/[^\d.]/g, '') })} className={`w-20 text-right ${FIELD}`} data-testid={`trip.${name}`} />
          <span id={`${at}-unit`}>{unit}</span></span>
      )}
    </FieldRow>
  );
  return (
    <form className="space-y-4" data-testid="trip" onSubmit={(event) => { event.preventDefault(); /* Not the bid form's, behind the sheet. */ event.stopPropagation(); if (good) onUse(next); }}>
      <h2 id={id} tabIndex={-1} className="pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">Your trip</h2>
      <div className={FIELDS}>
        {field('Round-trip time', 'minutes', 'min')}
        {field('Miles there and back', 'miles', 'mi')}
        {field('Cost per mile', 'perMile', 'a mile', '$')}
        {field('Setup and disposal time', 'other', 'min')}
      </div>
      <Note>Only you see this.</Note>
      {good ? null : <InfoCard tone="warn" title="Check these numbers." status />}
      <SheetButtons>
        <button type="submit" disabled={!good} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="trip.use">Use for this bid</button>
        <button type="button" onClick={onBack} className={`w-full justify-center ${TEXT_BUTTON}`}>Back</button>
      </SheetButtons>
    </form>
  );
}

/** Reads the preview for these terms, and again when the trip changes. */
export function useBidPreview(gigId: string, terms: deals.BidTerms | null, trip: deals.Trip | null) {
  const [answer, setAnswer] = useState<deals.BidPreview | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [round, setRound] = useState(0);
  const asked = terms ? JSON.stringify([terms, trip]) : null;
  const latest = useRef({ terms, trip });
  useEffect(() => { latest.current = { terms, trip }; });
  useEffect(() => {
    if (!asked || !latest.current.terms) { setAnswer(null); setError(null); return undefined; }
    let current = true;
    setError(null);
    setAnswer(null);
    deals.previewBid(gigId, latest.current.terms, latest.current.trip).then((next) => { if (current) setAnswer(next); }, (failure) => { if (current) { setAnswer(null); setError(failure); } });
    return () => { current = false; };
  }, [gigId, asked, round]);
  return { answer, error, retry: useCallback(() => setRound((n) => n + 1), []) };
}

export function ReviewBody({ id, offer = false, preview, error, onRetry, onEditTrip, onSend, onEdit, sending, failure }: {
  id: string; /** On a set price it is an offer, not a bid. */ offer?: boolean; preview: deals.BidPreview | null; error: unknown; onRetry: () => void; onEditTrip: () => void; onSend: () => void; onEdit: () => void; sending: boolean; failure: ReactNode;
}) {
  const offline = !useOnlineStatus().isOnline;
  return (
    <div className="space-y-3.5" data-testid="reviewBid">
      <div>
        <p className="pr-10 text-[14px] font-semibold text-app-text-secondary">{offer ? 'Review your offer' : 'Review your bid'}</p>
        <h2 id={id} tabIndex={-1} className="break-words pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{preview?.title ?? (offer ? 'Your offer' : 'Your bid')}</h2>
      </div>
      {error ? (
        <InfoCard tone="warn" title={isRefusal(error) ? reasonOf(error) : NOT_LOADED} status testId="reviewBid.error">
          {isRefusal(error) && codeOf(error) !== 'SCOPE_CHANGED' ? null : <button type="button" onClick={onRetry} className={TEXT_BUTTON}>Try again</button>}
        </InfoCard>
      ) : !preview ? <p role="status" className="px-1 text-[15px] text-app-text-secondary">Working out what you’d take home…</p> : (
        <>
          <Lines rows={preview.work} testId="reviewBid.work" />
          <div className="pt-1"><Caption>{offer ? 'Your offer' : 'Your bid'}</Caption></div>
          <Lines rows={preview.money} testId="reviewBid.money" />
          {preview.rate ? (
            <InfoCard tone={toneOf(preview.rate.tone)} title={preview.rate.title} line={preview.rate.line} testId="reviewBid.rate">
              {preview.least_cents ? <span className="mt-0.5 block text-[14px] font-semibold leading-5 text-app-text">{dollarsOf(preview.least_cents)} or more reaches your minimum.</span> : null}
            </InfoCard>
          ) : <Note testId="reviewBid.noLength">{NO_LENGTH}</Note>}
          {preview.warnings.map((warning) => <InfoCard key={warning.line} tone="warn" title={warning.line} testId={`reviewBid.warning.${warning.kind}`} />)}
          <p className="px-1 text-[14px] leading-5 text-app-text-secondary">{preview.note} <button type="button" onClick={onEditTrip} className={`min-h-[28px] rounded font-semibold text-primary-600 hover:underline ${FOCUS}`} data-testid="reviewBid.editTrip">Edit estimate <span aria-hidden>›</span></button></p>
        </>
      )}
      <SheetButtons>
        {failure}
        {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
        {preview ? <button type="button" onClick={onSend} disabled={sending || offline} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="reviewBid.send">{sending ? 'Sending…' : preview.button}</button> : null}
        <button type="button" onClick={onEdit} disabled={sending} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="reviewBid.edit">{offer ? 'Change it' : 'Edit bid'}</button>
      </SheetButtons>
    </div>
  );
}
