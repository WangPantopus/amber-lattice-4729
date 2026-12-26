'use client';

// "Hold $230 on my card" (drawing 83A; 17-founder-review.md, 1.5): the one step that is missing once the seller said yes. The card is typed into
// Stripe's own form. Nothing is charged here: the hold becomes a payment only by the buyer's own yes when they have the thing. The page says
// "held" once the server has read it at the bank, never because this form is done.

import { useCallback, useEffect, useRef, useState } from 'react';
import { dealItems, payments } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import PayWithStripe from '@/components/money/PayWithStripe';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { InfoCard, Lines, Note, dollarsOf, type Line } from '../parts';
import { NOT_LOADED, OFFLINE_NOT_SENT, isRefusal, reasonOf } from '../words';
import { listingPath } from './paths';

const STILL_CHECKING = 'Your bank hasn’t answered yet. Don’t enter your card again: this page changes as soon as we know.';
/** The bank said yes. "Processing" is no answer yet. */
const isHeld = (offer: dealItems.SeenOffer | null) => offer?.checkout?.state === 'authorized';
/** It ended while they were paying. `sent`: the card had been given to the bank already, so there may be a hold. */
const endedWhile = (sent: boolean) => `This offer isn’t open any more. ${sent ? 'If your card was held, the hold is released.' : 'Nothing was held on your card.'}`;
const isOver = (offer: dealItems.SeenOffer | null) => !!offer && offer.status !== 'accepted';

export default function HoldCard({ listingId, offerId, title, rows, pay, warning, open, onClose, onHeld, onOver }: {
  listingId: string; offerId: string; title: string; rows: Line[]; pay: NonNullable<dealItems.ItemReservation['pay']>; /** Read before the hold, where no hour is agreed. */ warning?: string | null; open: boolean; onClose: () => void;
  /** The server has read it at the bank. */ onHeld: () => void; /** The offer isn't accepted any more. Whoever opened this reads it again. */ onOver: (words: string) => void;
}) {
  const offline = !useOnlineStatus().isOnline;
  const [sheet, setSheet] = useState<payments.CardSheet | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState(0);
  const over = useRef(onOver);
  useEffect(() => { over.current = onOver; });
  /** After a refusal: whether there is still something to pay for. */
  const look = useCallback(async () => {
    const offer = await dealItems.getSeenOffers(listingId).then((list) => list.offers.find((one) => one.id === offerId) ?? null, () => null);
    if (isOver(offer)) over.current(endedWhile(false));
  }, [listingId, offerId]);
  useEffect(() => {
    if (!open) return undefined;
    let current = true;
    setSheet(null); setProblem(null);
    payments.beginListingPayment(listingId, offerId).then((next) => { if (current) setSheet(next); }, (error) => { if (!current) return; setProblem(isRefusal(error) ? reasonOf(error) : NOT_LOADED); if (isRefusal(error)) void look(); });
    return () => { current = false; };
  }, [open, listingId, offerId, round, look]);
  /** Asked for a few seconds: the bank's answer reaches the server by itself. */
  const confirm = useCallback(async () => {
    for (let i = 0; i < 8; i += 1) {
      const offer = await dealItems.getSeenOffers(listingId).then((list) => list.offers.find((one) => one.id === offerId) ?? null, () => null);
      // The page with the handover comes a moment after the bank's answer: waited for a little, so that nobody sees the step before it once more.
      if (offer && isHeld(offer) && (offer.reservation?.now?.state === 'held' || i > 2)) return offer;
      if (isOver(offer)) { over.current(endedWhile(true)); throw new Error(endedWhile(true)); }
      await new Promise((done) => { setTimeout(done, 1500); });
    }
    throw new Error(STILL_CHECKING);
  }, [listingId, offerId]);
  return (
    <DecisionSheet onClose={() => { if (!busy) onClose(); }} opened={!open ? null : {
      kind: 'other', name: sheet ? 'hold' : problem ? 'hold-problem' : 'loading', body: (id) => (
        <div className="space-y-3.5" data-testid="holdCard">
          <h2 id={id} tabIndex={-1} className="break-words pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{pay.button}</h2>
          <Lines rows={[{ label: 'For', value: title }, ...rows]} testId="holdCard.rows" />
          <Note>{pay.note}</Note>
          {warning ? <InfoCard tone="plain" title={warning} testId="holdCard.warning" /> : null}
          {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
          {problem ? <InfoCard tone="warn" title={problem} status testId="holdCard.problem"><button type="button" onClick={() => setRound((n) => n + 1)} className={TEXT_BUTTON}>Try again</button></InfoCard>
            : !sheet ? <p role="status" className="py-4 text-center text-[15px] text-app-text-secondary">Opening the card form…</p>
              : <PayWithStripe sheet={{ client_secret: sheet.clientSecret, publishable_key: sheet.publishableKey, quote: { total_text: dollarsOf(sheet.amount) } }} returnUrl={typeof window === 'undefined' ? '' : `${window.location.origin}${listingPath(listingId)}`} payLabel={`Hold ${dollarsOf(sheet.amount)} on my card`} afterDecline="Nothing is held, and nothing was charged."
                  confirm={confirm} onPaid={() => { onHeld(); onClose(); }} onCancel={onClose} onBusy={setBusy} onRefused={() => { void look(); }} />}
        </div>
      ),
    }} />
  );
}
