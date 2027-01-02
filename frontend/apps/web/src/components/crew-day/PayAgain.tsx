'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import type { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { NotKnown, NotStarted, canFinish, finishSum, saidSince, type SentTap } from './lostTap';
import { Busy, Card, Problem, StateCard, dollars, primaryButton, secondaryButton } from './parts';

/** The yes to one sum on one card, exactly as in the words that were shown beside the tap. */
export const chargeOk = (pay: crewDays.CrewDayPay): crewDays.CrewDayChargeOk => ({ total_cents: pay.total_cents, card_last4: pay.card_last4 });

/** The bank itself said no, or its page couldn't open: nothing went through, and it can be asked again. */
export class BankRefused extends Error {}
/** Whether a try to pay ended without anybody knowing how: no answer at all, or a server that couldn't say. */
export const nobodyKnows = (error: unknown) => { const { status } = apiError(error); return !(error instanceof BankRefused || error instanceof NotStarted) && (error instanceof NotKnown || !status || status >= 500); };
/** The same, with a server that had no time for the press, or had too many: what became of it isn't known either. */
export const noAnswer = (error: unknown) => nobodyKnows(error) || [408, 429].includes(Number(apiError(error).status));
/** Turned away by our own server's limit on presses, in its own words, before any of it was looked at: this one surely never arrived. Any other 429 says nothing of the kind. */
export const turnedAway = (error: unknown) => { const { status, code, message } = apiError(error); return status === 429 && (code === 'TOO_MANY_REQUESTS' || message === 'Too many requests. Please try again shortly.'); };
const NO_ANSWER: Record<SentTap['about'], string> = {
  pay: "We don't know yet whether your payment went through. Please don't pay again. Check again in a moment.",
  hold: "We didn't hear back, so we can't say yet whether this card was taken. Please don't try another one yet.",
  extra: "We didn't hear back, so we can't say yet whether the extra work was added. Please don't answer again yet.",
  date: "We didn't hear back, so we can't say yet whether your visit has its new date. Please don't choose again yet.",
};
/** The request of a tap is still open, here or in another tab. */
export const ON_ITS_WAY = "This is still on its way to us. You don't have to do anything: this page shows what comes of it.";
/** The bank said yes, and the payment or the hold isn't there yet: never "declined". */
const checking = (about: SentTap['about']) => `Your ${about === 'pay' ? 'payment' : 'card'} is being checked. This can take a few minutes.`;
/** The server answered, and the visit still asks for a card. */
const NOT_THROUGH = ({ about, approved }: SentTap) => (about === 'pay'
  ? `${approved === undefined ? "This payment isn't through yet." : "Your bank gave its approval, but this payment isn't through yet."} Finish it, or use another card.`
  : `${approved === undefined ? "The hold on this card isn't there yet." : "Your bank gave its approval, but the hold isn't there yet."} Finish approving it, or use another card.`);
/** What the press to finish may do. Without a sum on the note this page never learned what the bank said. */
const mayTake = ({ about, approved }: SentTap, sum: string) => (about === 'pay'
  ? `Your bank ${approved === undefined ? 'may have said' : 'said'} yes. This may take your payment of ${sum} now.`
  : `Your bank ${approved === undefined ? 'may have approved' : 'approved'} this card for ${sum}. This may hold it now.`);
const UNREADABLE = "This browser kept something about an earlier payment, and it can't be read any more. Please check how your visit stands first.";
const AGAIN: Record<SentTap['about'], string> = { pay: 'pay again', hold: 'try another card', extra: 'answer again', date: 'choose again' };

/** The bank asks the household itself: once more, or another card. */
export function BankAsks({ pay = null, note = '', busy, problem, onAsk, onOther }: { /** What hangs on it. */ note?: string; /** The sum and the card, where they are known. */ pay?: { sum: string; card: string } | null; busy: boolean; problem: string; onAsk: () => void; /** Left out where no other card is offered. */ onOther?: () => void }) {
  return (
    <div className="space-y-3">
      <StateCard tone="info" title="Your bank wants to check it's you" body={`Approve ${pay ? `${pay.sum} on ${pay.card}` : 'it'} in your bank's app or page, then come back here.${note && ` ${note}`}`} />
      <Problem>{problem}</Problem>
      <button type="button" className={primaryButton} disabled={busy} onClick={onAsk}><Busy on={busy}>{busy ? 'Waiting for your bank' : pay ? `Ask my bank again for ${pay.sum}` : 'Ask my bank again'}</Busy></button>
      {onOther && <button type="button" className={secondaryButton} disabled={busy} onClick={onOther}>Use another card</button>}
    </div>
  );
}

/** A payment that waits for its household: what the tap does, in the server's words, and the way to another card. */
export function PayAgain({ pay, busy, onPay, onOther, children }: { pay: crewDays.CrewDayPay; busy: string; onPay: () => void; /** Left out where no other card is offered. */ onOther?: () => void; /** Right above the button. */ children?: ReactNode }) {
  return (
    <Card title="Review and pay"><div className="space-y-3">
      <p className="text-sm font-medium leading-5 text-app-text">{pay.text}</p>
      {children}
      <button type="button" className={primaryButton} disabled={Boolean(busy)} onClick={onPay}><Busy on={busy === 'pay'}>{pay.button}</Busy></button>
      {onOther && <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={onOther}>Use another card</button>}
    </div></Card>
  );
}

/** Nobody knows yet what became of a tap, or it is over and something else is still being asked: it is looked up before anything can be pressed again. */
export function PayUnsure({ tap, visit, text, busy, onCheck, onOther }: { tap: SentTap; visit: crewDays.CrewDayVisit; /** The server's sentence, where it has one. */ text: string | null; busy: boolean; /** `finish`: the button named the sum that the bank approved, and may take or hold it. */ onCheck: (finish: boolean) => void; /** Another card, offered once the server answered the press to finish, or the visit was read anew at a press, and it still asks for one. */ onOther?: () => void }) {
  const finish = text !== ON_ITS_WAY && canFinish(tap, visit);
  const said = text || finish ? null : saidSince(tap, visit);
  const sum = dollars(finishSum(tap, visit) ?? 0);
  // Without an answer the hold or the payment may stand already, so nothing else is offered.
  const other = finish && ['hold', 'pay'].includes(tap.about) && (tap.answered || (tap.reread && !tap.numbered)) && visit.actions.some((action) => action.key === 'fix_card') ? onOther : undefined;
  // It takes the place of what was pressed, wherever that was on the page.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollIntoView({ block: 'center' }); box.current?.focus({ preventScroll: true }); }, []);
  return (
    <div ref={box} tabIndex={-1} className="outline-none"><StateCard tone="warn" title={said ? said.title : other ? (tap.about === 'pay' ? "Your payment isn't through yet" : 'Your card still needs approval') : `${tap.ended ? 'One moment' : 'Check'} before you ${AGAIN[tap.about]}`} body={said ? said.body : tap.ended ? `${text ? `${text} ` : ''}Something about this visit is still being checked. Please don't ${AGAIN[tap.about]} yet.` : text ?? (tap.raw !== undefined ? UNREADABLE : other ? NOT_THROUGH(tap) : finish ? checking(tap.about) : NO_ANSWER[tap.about])}>
      {finish && <p className="mb-3 text-sm font-medium leading-5 text-app-text">{mayTake(tap, sum)}</p>}
      <button type="button" className={secondaryButton} disabled={busy} onClick={() => onCheck(finish)}><Busy on={busy}>{finish ? (tap.about === 'pay' ? 'Finish the approved payment' : 'Finish approving the card') : tap.about === 'pay' ? 'Check my payment' : 'Check again'}</Busy></button>
      {other && <button type="button" className={`${secondaryButton} mt-3`} disabled={busy} onClick={other}>Use another card</button>}
    </StateCard></div>
  );
}
