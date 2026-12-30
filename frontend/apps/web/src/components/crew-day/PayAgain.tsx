'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import type { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { Busy, Card, Problem, StateCard, primaryButton, secondaryButton } from './parts';

/** The yes to one sum on one card, exactly as in the words that were shown beside the tap. */
export const chargeOk = (pay: crewDays.CrewDayPay): crewDays.CrewDayChargeOk => ({ total_cents: pay.total_cents, card_last4: pay.card_last4 });

/** The bank itself said no, or its page couldn't open: nothing went through, and it can be asked again. */
export class BankRefused extends Error {}
/** It never left this device: nobody has to find out what became of it. */
export class NotSent extends BankRefused {}
/** Whether a try to pay ended without anybody knowing how: no answer at all, or a server that couldn't say. */
export const nobodyKnows = (error: unknown) => { const { status } = apiError(error); return !(error instanceof BankRefused) && (!status || status >= 500); };
export const NO_ANSWER = "We didn't hear back, so we can't say yet whether you paid. Please don't pay again yet.";
export const NO_ANSWER_EXTRA = "We didn't hear back, so we can't say yet whether the extra work was added. Please don't answer again yet.";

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
export function PayAgain({ pay, busy, onPay, onOther, children }: { pay: crewDays.CrewDayPay; busy: string; onPay: () => void; /** Left out where no other card is offered. */ onOther?: () => void; children?: ReactNode }) {
  return (
    <Card title="Review and pay"><div className="space-y-3">
      <p className="text-sm font-medium leading-5 text-app-text">{pay.text}</p>
      {children}
      <button type="button" className={primaryButton} disabled={Boolean(busy)} onClick={onPay}><Busy on={busy === 'pay'}>{pay.button}</Busy></button>
      {onOther && <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={onOther}>Use another card</button>}
    </div></Card>
  );
}

/** Nobody knows yet whether the payment went through: it is looked up before anything can be pressed again. */
export function PayUnsure({ text, extra = false, busy, onCheck }: { text: string; /** It was about extra work: more is held, and nothing is paid yet. */ extra?: boolean; busy: boolean; onCheck: () => void }) {
  // It takes the place of what was pressed, wherever that was on the page.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollIntoView({ block: 'center' }); box.current?.focus({ preventScroll: true }); }, []);
  return (
    <div ref={box} tabIndex={-1} className="outline-none"><StateCard tone="warn" title={extra ? 'Check before you answer again' : 'Check before you pay again'} body={text}>
      <button type="button" className={secondaryButton} disabled={busy} onClick={onCheck}><Busy on={busy}>{extra ? 'Check again' : 'Check my payment'}</Busy></button>
    </StateCard></div>
  );
}
