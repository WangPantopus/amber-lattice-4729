'use client';

// One offer on a private match (drawing 41, in the order of 17-founder-review.md, 2.2; contract 08, section 5): no face, no name and no message until a pickup is booked, and no counter-offer. Its
// buttons are the server's, and each answer goes exactly where the server says.

import { useState } from 'react';
import { privateItems } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import Link from '@/components/takenCareOf/OnlineLink';
import { FILLED_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { toast } from '@/components/ui/toast-store';
import Badge from '../Badge';
import { Receives } from '../items/YouReceive';
import { Caption, InfoCard, Lines, Note, SheetButtons, dollarsOf } from '../parts';
import { WhyThisOne, priceOf } from '../ResultCard';
import { useHeld } from '../useHeld';
import { NOT_CONFIRMED, OFFLINE_NOT_SENT, isRefusal, reasonOf } from '../words';
import { privatePath } from './handOffer';
import PrivateLabel from './PrivateLabel';

/** What is asked before each answer goes out. */
function question(kind: string, offer: privateItems.SellingOffer, others: boolean) {
  const free = !offer.total_cents;
  if (kind === 'offer_accept') {
    return { title: free ? 'Give it to them?' : `Accept the ${dollarsOf(offer.total_cents)} offer?`, description: free ? `That books the pickup.${others ? ' Everyone else is told.' : ''}` : `They have a day to pay.${others ? ' The other offers stay until then.' : ''}`, confirmLabel: free ? 'Give it to them' : 'Accept', cancelLabel: 'Not yet' };
  }
  return offer.status === 'accepted'
    ? { title: 'Withdraw acceptance?', description: 'They’re told, and can’t pay for it any more. Nothing was charged.', confirmLabel: 'Withdraw acceptance', cancelLabel: 'Keep it', variant: 'destructive' as const }
    : { title: 'Pass on this offer?', description: 'They’re told that you passed, not why.', confirmLabel: 'Pass', cancelLabel: 'Keep it', variant: 'destructive' as const };
}

export default function PrivateOffer({ headingId, item, offer, onChanged, onClose }: { headingId: string; item: privateItems.SellingItem; offer: privateItems.SellingOffer; onChanged: () => Promise<privateItems.Selling | null>; onClose: () => void }) {
  const offline = !useOnlineStatus().isOnline;
  const held = useHeld(`${offer.id}:${offer.status}`);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [price, rest] = offer.card?.price ? [offer.card.price, offer.card.price_note ?? ''] : priceOf(offer.title);
  // With the card, what it says large isn't repeated in small under it.
  const rows = offer.card ? offer.rows.filter((row) => !['Payment total', 'Pickup', 'Offer expires'].includes(row.label)) : offer.rows;
  /** Its pickup is booked: nothing is answered here any more, and the rest is on the thing's own page. */
  const booked = offer.status !== 'pending' && !offer.controls.length;
  const others = item.offers.some((one) => one.id !== offer.id && one.status === 'pending');
  const act = async (control: privateItems.SellingControl) => {
    if (busy || held || !(await askFirst(question(control.kind, offer, others)))) return;
    setBusy(control.kind); setProblem(null);
    const done = control.kind === 'offer_accept' ? (offer.total_cents ? 'Accepted. They have a day to pay.' : 'Done. The pickup is booked.') : offer.status === 'accepted' ? 'Acceptance withdrawn.' : 'Passed.';
    try {
      await privateItems.sendAnswer(control.send);
      toast.success(done);
      await onChanged();
      onClose();
    } catch (error) {
      const now = await onChanged();
      const mine = now?.items.find((one) => one.ref.id === item.ref.id)?.offers.find((one) => one.id === offer.id);
      // Only the answer may have got lost: the list as it is now says what happened.
      const went = now && (control.kind === 'offer_accept' ? !!mine && mine.status !== 'pending' : !mine);
      if (isRefusal(error)) setProblem(reasonOf(error)); else if (went) { toast.success(done); onClose(); } else setProblem(NOT_CONFIRMED);
    } finally {
      setBusy(null);
    }
  };
  return (
    <article className="space-y-4" data-testid="privateOffer" data-status={offer.status}>
      <div>
        <PrivateLabel>{item.audience_line}</PrivateLabel>
        <h2 id={headingId} tabIndex={-1} className="pr-10 text-[34px] font-bold leading-10 tracking-tight text-app-text outline-none [overflow-wrap:anywhere]">{price}{rest ? <span className="text-[16px] font-semibold tracking-normal text-app-text-secondary"> {rest}</span> : null}</h2>
        <Receives money={offer.money} className="!text-[16px]" />
        <Badge badge={offer.badge} className="mb-1 mt-1" />
        {offer.card?.when ? <p className="break-words text-[16px] font-semibold leading-6 text-app-text">{offer.card.when}</p> : null}
        <p className="break-words text-[15px] leading-6 text-app-text-secondary">{[item.title, offer.who_line].filter(Boolean).join(' · ')}</p>
      </div>
      {offer.money ? <section aria-label="Only you see this" className="space-y-2"><Caption>Only you see this</Caption><Lines rows={offer.money.rows} testId="privateOffer.money" /></section> : null}
      {rows.length ? <Lines rows={rows} testId="privateOffer.rows" /> : null}
      {offer.why ? <WhyThisOne testId="privateOffer.why"><p>{offer.why}</p></WhyThisOne> : null}
      {offer.note_line ? <p className="px-1 text-[15px] font-semibold leading-6 text-app-warning">{offer.note_line}</p> : null}
      {/* Once it is booked this is how it stands ("They asked for another pickup time."). Before that it only repeats the hour. */}
      {offer.line && (booked || !offer.card?.when) ? <p className="px-1 text-[16px] font-semibold leading-6 text-app-text" data-testid="privateOffer.line">{offer.line}</p> : null}
      {offer.note ? <p className={`px-1 leading-6 ${offer.status === 'accepted' ? 'text-[16px] text-app-text' : 'text-[15px] text-app-text-secondary'}`} data-testid="privateOffer.note">{offer.note}</p> : null}
      {booked ? null : <Note>A note for the pickup is added on its own page. <Link href={privatePath(item.ref.id)} className={TEXT_BUTTON} data-testid="privateOffer.page">Open it</Link></Note>}
      <SheetButtons>
        {problem ? <InfoCard tone="warn" title={problem} status testId="privateOffer.problem" /> : null}
        {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
        {booked ? <Link href={privatePath(item.ref.id)} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="privateOffer.pickup">See the pickup</Link> : null}
        {offer.controls.map((control) => (
          <div key={control.kind}>
            <button type="button" onClick={() => { void act(control); }} disabled={!control.enabled || busy !== null || offline || held} aria-describedby={control.why ? `${headingId}-${control.kind}` : undefined} data-testid={`privateOffer.${control.kind}`}
              className={control.style === 'filled' ? `min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}` : `w-full justify-center ${TEXT_BUTTON} ${control.style === 'destructive' ? '!text-red-600' : ''}`}>{busy === control.kind ? 'Saving…' : control.label}</button>
            {control.why ? <p id={`${headingId}-${control.kind}`} className="pt-1 text-center text-[14px] leading-5 text-app-warning">{control.why}</p> : null}
          </div>
        ))}
      </SheetButtons>
    </article>
  );
}
