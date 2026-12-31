'use client';

// A buyer's own offer on an item, wherever it stands (drawing 32A; contract 07, sections 3.4 and 5): waiting, answered with
// another price, corrected under it by the seller, or accepted. Only its buyer ever sees this.

import { useState } from 'react';
import { dealItems, listings } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import Link from '@/components/takenCareOf/OnlineLink';
import { FILLED_BUTTON, QUIET_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { toast } from '@/components/ui/toast-store';
import Badge from '../Badge';
import ClockNote from '../ClockNote';
import { Caption, FIELDS, InfoCard, Lines, Note, OpenRow, SheetButtons, dollarsOf } from '../parts';
import { momentText } from '../times';
import { hoursPath } from '../hold/paths';
import PurchaseReceipt from '../hold/PurchaseReceipt';
import { useHeld } from '../useHeld';
import { NOT_CONFIRMED, OFFLINE_NOT_SENT, codeOf, isRefusal, reasonOf } from '../words';
import { HandoverCard } from './HandoverPage';
import HoldCard from './HoldCard';

const RED = 'border-red-300 text-red-600';
/** They were asked once more and said no: nothing happened, and nothing is said. */
class NotNow extends Error {}
/** Paid, or on its way: there is nothing to pay any more. */
const PAID: Record<string, string> = { authorized: 'Your card is held. It’s charged only when you confirm that you have it.', paid: 'Paid.', processing: 'Your payment is going through.', refund_pending: 'Your payment is being given back.', refunded: 'Your payment was given back.' };
/** With an hour agreed: when Pantopus holds the card by itself, or why it doesn’t. Without one the server's sentence is a caution about the hour, read before the hold. */
const cardWords = (offer: dealItems.SeenOffer) => (offer.view?.terms?.window ? offer.reservation?.before_hold ?? null : null);
export const wholeCents = (amount: number | null | undefined) => Math.round(Number(amount ?? 0) * 100);

/** Over the listing: it changed under their offer, and only they can say what now; or the seller said yes. */
export function LookAgainCard({ offer, onPress }: { offer: dealItems.SeenOffer; onPress: () => void }) {
  // Accepted: the listing itself is off the shelf now, and this is where the buyer goes on.
  if (!offer.view?.outdated && offer.status === 'accepted') return <div className="mb-6"><InfoCard title={offer.view?.total_cents ? `You agreed on ${dollarsOf(offer.view.total_cents)}` : 'The seller said yes'} line={cardWords(offer) ?? offer.reservation?.pay?.line ?? 'See the day, the hour and what comes next.'} onPress={onPress} badge={offer.badge} testId="myOffer.agreed" /></div>;
  if (!offer.view?.outdated) return null;
  return <div className="mb-6"><InfoCard tone="warn" title="Look at your offer again" line={`${offer.status === 'accepted' ? `The seller said yes${offer.view.total_cents ? ` to ${dollarsOf(offer.view.total_cents)}` : ''}. ` : ''}${offer.view.outdated.line} ${offer.view.outdated.changes.map((one) => one.line).join('. ')}.`} onPress={onPress} testId="myOffer.lookAgain" /></div>;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** What became of an offer that is over. Who else there was is never said, and not that there was somebody when its seller only took it down. */
export function endedWords(offer: dealItems.SeenOffer, forSale: boolean, takenDown: boolean): string {
  const price = offer.view?.total_cents ? `${dollarsOf(offer.view.total_cents)} ` : '';
  if (offer.status === 'declined') return forSale ? `The seller passed on your ${price}offer.` : takenDown ? 'This isn’t for sale any more.' : 'This one went to someone else.';
  return offer.status === 'withdrawn' ? `Your ${price}offer was withdrawn.` : `Your ${price}offer ran out.`;
}
/** Over the listing, once their offer is over: a sale for good, the rest for a week. */
export function EndedOffer({ offer, forSale, takenDown, sellerId }: { offer: dealItems.SeenOffer; forSale: boolean; /** Put away by its seller, or its time ran out: nobody has it. */ takenDown: boolean; sellerId: string | null }) {
  const bought = offer.status === 'completed';
  if (!bought && (offer.status === 'withdrawn' || Date.now() - Date.parse(offer.updated_at) > WEEK_MS)) return null;
  const total = offer.view?.total_cents ? dollarsOf(offer.view.total_cents) : null;
  // A sale whose money went back, or is on its way: the server's own sentence, the one on every list. It is nobody's "It's yours".
  const back = bought && offer.badge?.key === 'canceled' ? offer.badge : null;
  return (
    <div className="mb-6">
      {back ? (
        <InfoCard tone="plain" title={back.line ?? back.label} testId="myOffer.givenBack">
          <span className="flex flex-wrap gap-x-3">{sellerId ? <Link href={`/app/chat/conversation/${encodeURIComponent(sellerId)}`} className={TEXT_BUTTON}>Message the seller</Link> : null}<PurchaseReceipt offer={offer} /></span>
        </InfoCard>
      ) : bought ? (
        <InfoCard tone="good" title="It’s yours" line={total ? `You agreed on ${total}. This sale is done.` : 'This one is done.'} testId="myOffer.bought">
          <span className="flex flex-wrap gap-x-3">{sellerId ? <Link href={`/app/chat/conversation/${encodeURIComponent(sellerId)}`} className={TEXT_BUTTON}>Message the seller</Link> : null}<PurchaseReceipt offer={offer} /></span>
        </InfoCard>
      ) : <InfoCard tone="plain" title={endedWords(offer, forSale, takenDown)} line={forSale ? 'You can make a new one.' : undefined} testId="myOffer.ended">{offer.receipt ? <PurchaseReceipt offer={offer} /> : null}</InfoCard>}
    </div>
  );
}

export default function MyOffer({ listingId, title, offer, zone, sellerId, onSale, open, onClose, onChanged }: {
  listingId: string; title: string; offer: dealItems.SeenOffer; zone: string | null; /** To write to them. */ sellerId: string | null; /** Not while it is kept for somebody else. */ onSale: boolean; open: boolean; onClose: () => void;
  /** Read again: what it says now decides. */
  onChanged: () => Promise<void>;
}) {
  const offline = !useOnlineStatus().isOnline;
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { view, status } = offer;
  const held = useHeld(`${status}:${offer.updated_at}:${view?.outdated ? 1 : 0}`);
  const outdated = view?.outdated ?? null;
  const accepted = status === 'accepted';
  const countered = status === 'countered';
  const price = view?.total_cents ? dollarsOf(view.total_cents) : null;
  const counter = countered ? dollarsOf(wholeCents(offer.counter_amount)) : null;

  const act = async (what: string, send: () => Promise<unknown>, said: string, { close = true, went }: { close?: boolean; /** Whether it did, when only its answer got lost. */ went: (now: dealItems.SeenOffer | null) => boolean }) => {
    if (busy || held) return;
    setBusy(what); setProblem(null);
    try {
      await send();
      toast.success(said);
      if (close) onClose();
    } catch (error) {
      if (error instanceof NotNow) return;
      const now = isRefusal(error) ? null : await dealItems.getSeenOffers(listingId).then((list) => list.offers.find((one) => one.id === offer.id) ?? null, () => undefined);
      if (now !== undefined && !isRefusal(error) && went(now)) { toast.success(said); if (close) onClose(); } else setProblem(isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED);
    } finally {
      await onChanged().catch(() => { /* the page says so itself */ });
      setBusy(null);
    }
  };
  const keep = () => act('keep', () => dealItems.reviewItemOffer(listingId, offer.id, { facts_version: Number(outdated?.facts_version), keep: true }), 'Your offer stays as it is.', { went: (now) => !!now && !now.view?.outdated });
  // At the door the seller is asked first whether they still have it, so nothing is promised before their answer.
  const asksFirst = accepted && offer.reservation?.now?.cancel?.asks_seller === true;
  const back = async () => {
    if (!(await askFirst({ title: accepted ? 'Leave this sale?' : countered && !outdated ? `Say no to ${counter}?` : 'Withdraw your offer?', description: countered && !outdated && !accepted ? `Your own ${price ?? ''} offer is withdrawn with it. You can make a new one.` : asksFirst ? offer.reservation?.now?.cancel?.line ?? '' : accepted ? 'The item goes back on sale, and the seller is told.' : 'The seller can’t accept it any more. You can make a new one.', confirmLabel: countered && !outdated ? 'Say no' : accepted ? 'Leave this sale' : 'Withdraw offer', cancelLabel: countered && !outdated ? 'Not yet' : 'Keep it', variant: 'destructive' }))) return;
    await act('back', () => (accepted ? dealItems.reviewItemOffer(listingId, offer.id, { facts_version: Number(outdated?.facts_version), keep: false }) : listings.withdrawOffer(listingId, offer.id)), asksFirst ? 'We asked the seller first. The listing says what happens next.' : 'Withdrawn.', { went: (now) => !!now && (!['pending', 'countered', 'accepted'].includes(now.status) || now.reservation?.now?.state === 'asked') });
  };
  /** Over what they told Pantopus they'd pay: it is their own limit, so it is asked once and goes through. */
  const yesTo = async () => {
    const termsKey = view?.terms_key;
    try { await listings.acceptOffer(listingId, offer.id, { termsKey }); } catch (error) {
      if (codeOf(error) !== 'OVER_LIMIT') throw error;
      if (!(await askFirst({ title: `Agree to ${counter}?`, description: `${reasonOf(error)} Your search keeps its limit.`, confirmLabel: `Agree to ${counter}`, cancelLabel: 'Not now' }))) throw new NotNow();
      await listings.acceptOffer(listingId, offer.id, { termsKey, overLimit: true });
    }
  };
  const agree = () => act('agree', yesTo, `You agreed on ${counter}.`, { close: false, went: (now) => now?.status === 'accepted' });
  const confirm = offer.checkout?.confirm ?? null;
  const finish = async () => {
    if (!(await askFirst(confirm ? { title: confirm.title, description: confirm.body, confirmLabel: confirm.yes, cancelLabel: confirm.no } : { title: 'Do you have it?', description: 'This ends the sale.', confirmLabel: 'I have it', cancelLabel: 'Not yet' }))) return;
    await act('finish', () => listings.completeTransaction(listingId, offer.id, { confirm }), confirm ? `Paid ${dollarsOf(confirm.total_cents)}. It’s yours.` : 'Done. It’s yours.', { went: (now) => now?.status === 'completed' });
  };
  const heading = outdated ? 'Look at your offer again' : accepted ? (price ? `You agreed on ${price}` : 'It’s yours if you want it') : countered ? `They ask for ${counter}` : 'Waiting for the seller';
  const off = busy !== null || offline || held;
  // With a card held it changes hands on a page of its own; without one it is kept for them, and can be let go for free.
  const kept = accepted && !outdated ? offer.reservation ?? null : null;
  const handover = kept?.now ?? null;
  /** The bank's time for the hold ran out, and it is still kept for them: held again from here (contract 09, section 5.1). */
  const holdEnded = handover?.state === 'hold_ended' ? handover : null;
  /** The one step that is missing (drawing 83A). */
  const pay = handover && !holdEnded ? null : kept?.pay ?? null;
  const byItself = kept ? cardWords(offer) : null;
  /** Pantopus waits for their hours: the way to change them, right under the sentence that says so. */
  const changeHours = kept?.change_hours?.deal_id ? <Link href={hoursPath(kept.change_hours.deal_id, true)} className={TEXT_BUTTON} data-testid="myOffer.changeHours">{kept.change_hours.label}</Link> : null;
  /** The bank is being asked for that hold right now: nothing to pay, and no other way, beside that sentence. */
  const asking = !!byItself && !pay && !handover;
  const [holding, setHolding] = useState(false);
  const letGo = async () => {
    if (!(await askFirst({ title: 'Release this reservation?', description: 'It’s on sale again, and the seller is told. Nothing was charged.', confirmLabel: kept?.cancel?.label ?? 'Release reservation', cancelLabel: 'Keep it', variant: 'destructive' }))) return;
    await act('letGo', () => dealItems.letGo(listingId, offer.id), 'Released. Nothing was charged.', { went: (now) => !!now && now.status !== 'accepted' });
  };
  const chat = sellerId ? `/app/chat/conversation/${encodeURIComponent(sellerId)}` : null;
  const until = accepted && offer.accepted_until ? momentText(new Date(offer.accepted_until), zone).replace(' · ', ' at ') : null;
  return (
    <>
    <DecisionSheet onClose={onClose} opened={!open || holding ? null : {
      kind: 'other', name: `my-offer:${status}:${outdated ? 'again' : 'now'}`, body: (id) => (
        <div className="space-y-3.5" data-testid="myOffer" data-status={status}>
          <div>
            <p className="break-words pr-10 text-[14px] font-semibold text-app-text-secondary">{title}</p>
            <h2 id={id} tabIndex={-1} className="break-words pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{heading}</h2>
            <Badge badge={offer.badge} className="mt-1" />
          </div>
          {outdated ? (
            <>
              {accepted ? <InfoCard tone="plain" title={price ? `You agreed on ${price}` : 'The seller said yes'} testId="myOffer.agreedBefore" /> : null}
              <InfoCard tone="warn" title={outdated.line} />
              <Caption>What changed</Caption>
              <ul className="space-y-2" data-testid="myOffer.changes">{outdated.changes.map((one) => <li key={one.key} className="break-words rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-[15px] font-semibold leading-5 text-app-warning">{one.line}</li>)}</ul>
            </>
          ) : null}
          {countered ? <InfoCard title={`The seller asks for ${counter}, all in.`} line={[offer.counter_message ? `“${offer.counter_message}”` : null, view?.terms?.delivery_cents ? `The delivery in it stays ${dollarsOf(view.terms.delivery_cents)}.` : null].filter(Boolean).join(' ') || undefined} testId="myOffer.counter" /> : null}
          {pay ? (
            <div className="space-y-2.5" data-testid="myOffer.payStep">
              {holdEnded ? <InfoCard tone="warn" title={holdEnded.title} line={holdEnded.line} testId="myOffer.holdEnded" /> : null}
              {byItself ? <InfoCard tone="plain" title={byItself} testId="myOffer.byItself">{changeHours}</InfoCard> : null}
              <p className="px-1 text-[16px] leading-6 text-app-text">{offer.badge ? null : <><strong className="font-bold">{pay.title}</strong><br /></>}{pay.line}</p>
              {kept?.before_hold && !byItself ? <><Note testId="myOffer.beforeHold">{kept.before_hold}</Note>{changeHours}</> : null}
              {offer.checkout?.can_continue === false ? <InfoCard tone="plain" title={PAID[offer.checkout.state] ?? 'We can’t open the card form right now. Try again in a moment.'} status testId="myOffer.pay" />
                : <button type="button" onClick={() => setHolding(true)} disabled={off} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="myOffer.hold">{pay.button}</button>}
              <p className="px-1 text-center text-[14px] leading-5 text-app-text-secondary">{pay.note}</p>
            </div>
          ) : handover ? <HandoverCard listingId={listingId} offer={offer} seller={false} /> : kept?.lead ? <InfoCard tone="plain" title={kept.lead} line={kept.line} testId="myOffer.kept" /> : null}
          <Caption>Your offer</Caption>
          <Lines rows={view?.rows ?? [{ label: 'Payment total', value: price ?? 'Free' }]} testId="myOffer.rows" />
          <ClockNote zone={zone} where="where it is" />
          {offer.message ? <blockquote className="whitespace-pre-line break-words rounded-xl bg-app-surface-sunken p-3.5 text-[15px] leading-6 text-app-text dark:bg-app-surface-raised">{offer.message}</blockquote> : null}
          {pay ? (
            <div className={FIELDS}>
              {chat ? <Link href={chat} className="flex min-h-[52px] items-center justify-between px-3.5 text-[15px] font-semibold text-app-text transition hover:bg-app-hover" data-testid="myOffer.chat">Message the seller<span aria-hidden className="text-app-text-muted">›</span></Link> : null}
              <OpenRow label={pay.other.label} value="" testId="myOffer.other">
                <Note>{pay.other.line}</Note>
                <button type="button" onClick={() => { void finish(); }} disabled={off} className={`w-full ${QUIET_BUTTON}`} data-testid="myOffer.have">{busy === 'finish' ? 'Saving…' : 'I have it'}</button>
              </OpenRow>
              {kept?.cancel ? <button type="button" onClick={() => { void letGo(); }} disabled={off} className="flex min-h-[52px] w-full items-center px-3.5 text-left text-[15px] font-semibold text-red-600 transition hover:bg-app-hover disabled:opacity-50" data-testid="myOffer.letGo">{busy === 'letGo' ? 'Saving…' : kept.cancel.label}</button> : null}
            </div>
          ) : null}
          {accepted && !outdated && !pay ? (
            <>
              {kept?.what_happens && !handover ? <div className="px-1"><h3 className="text-[15px] font-bold leading-6 text-app-text">{kept.what_happens.title}</h3><p className="text-[15px] leading-6 text-app-text-secondary">{kept.what_happens.line}</p></div> : until && !handover ? <Note testId="myOffer.until">It’s held for you until {until}.</Note> : null}
              {price && !handover && !asking ? <Note testId="myOffer.pay">{PAID[offer.checkout?.state ?? ''] ?? 'Payment is a separate step. You can pay by card in the Pantopus app, or agree on another way with the seller in Messages.'}</Note> : null}
            </>
          ) : null}
          {outdated ? <Note>{accepted ? 'Keep it, and you go on as agreed. Until then your card isn’t charged. Leave the sale, and the item is on sale again.' : 'Keep it, and it stays as it is. Withdraw it, and it’s gone; you can make a new one.'}</Note> : null}
          <SheetButtons>
            {problem ? <InfoCard tone="warn" title={problem} status testId="myOffer.problem" /> : null}
            {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
            {outdated ? <button type="button" onClick={() => { void keep(); }} disabled={off} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="myOffer.keep">{busy === 'keep' ? 'Saving…' : 'Keep my offer'}</button>
              : countered && !onSale ? <Note testId="myOffer.notNow">It isn’t on sale now. If it goes back on sale, you can still agree.</Note>
              : countered ? <button type="button" onClick={() => { void agree(); }} disabled={off} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="myOffer.agree">{busy === 'agree' ? 'Saving…' : `Agree to ${counter}`}</button>
                : accepted && !pay ? (
                  <>
                    {confirm && !handover ? <button type="button" onClick={() => { void finish(); }} disabled={off} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="myOffer.have">{busy === 'finish' ? 'Saving…' : confirm.yes}</button> : null}
                    {chat ? <Link href={chat} className={confirm && !handover ? `w-full ${QUIET_BUTTON}` : `min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="myOffer.chat">Message the seller</Link> : null}
                    {confirm || handover || asking ? null : <button type="button" onClick={() => { void finish(); }} disabled={off} className={`w-full ${QUIET_BUTTON}`} data-testid="myOffer.have">{busy === 'finish' ? 'Saving…' : 'I have it'}</button>}
                    {kept?.cancel && !handover ? <button type="button" onClick={() => { void letGo(); }} disabled={off} className={`w-full ${QUIET_BUTTON} ${RED}`} data-testid="myOffer.letGo">{busy === 'letGo' ? 'Saving…' : kept.cancel.label}</button> : null}
                    {kept?.others_see && !handover ? <div className="px-1 pt-1"><h3 className="text-[15px] font-bold leading-6 text-app-text">{kept.others_see.title}</h3><p className="text-[15px] leading-6 text-app-text-secondary">{kept.others_see.line}</p></div> : null}
                  </>
                ) : null}
            {outdated || !accepted ? <button type="button" onClick={() => { void back(); }} disabled={off} className={`w-full ${QUIET_BUTTON} ${RED}`} data-testid="myOffer.back">{busy === 'back' ? 'Saving…' : countered && !outdated ? `Say no to ${counter}` : accepted ? 'Leave this sale' : 'Withdraw offer'}</button> : null}
            <button type="button" onClick={onClose} disabled={busy !== null} className={`w-full justify-center ${TEXT_BUTTON}`}>Close</button>
          </SheetButtons>
        </div>
      ),
    }} />
    {pay ? <HoldCard listingId={listingId} offerId={offer.id} title={title} rows={view?.rows ?? []} pay={pay} warning={byItself ? null : kept?.before_hold} open={open && holding} onClose={() => setHolding(false)} onHeld={() => { toast.success(`${price ?? 'It'} is held on your card. Nothing was charged.`); void onChanged(); }}
      onOver={(words) => { toast.info(words); setHolding(false); onClose(); void onChanged(); }} /> : null}
    </>
  );
}
