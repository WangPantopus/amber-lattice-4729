'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { storefrontOrders } from '@pantopus/api';
import type { QueueOrder } from '@pantopus/api/endpoints/storefrontOrders';
import { toast } from '@/components/ui/toast-store';
import { clockTime, orderProblem } from '@/components/storefront/storeWords';
import type { TicketChange } from './OrderTicket';

/**
 * Handing over an order that has a pickup code: the counter's money first, recorded once, then the four digits the customer
 * says. Staff never see the code. The server compares it, counts the tries, and closes the order for a while after five.
 */
export default function HandOver({ businessId, order, now, onChanged, onStale }: {
  businessId: string;
  order: QueueOrder;
  now: number;
  onChanged: (change: TicketChange) => void;
  onStale: () => void;
}) {
  const field = useId();
  const input = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [lockedUntil, setLockedUntil] = useState(order.pickup_code_locked_until ?? null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => setLockedUntil(order.pickup_code_locked_until ?? null), [order.pickup_code_locked_until]);
  const may = (action: string) => order.allowed_actions?.includes(action) ?? false;
  const name = order.customer.first_name || 'your customer';
  const locked = lockedUntil !== null && Date.parse(lockedUntil) > now;

  const run = async (work: () => Promise<{ order: QueueOrder; show_stripe_unlock_prompt?: boolean }>, done: string, handsOver = false) => {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      const answer = await work();
      onChanged({ order: answer.order, offerCards: answer.show_stripe_unlock_prompt === true });
      toast.success(done);
    } catch (error) {
      const said = orderProblem(error);
      const saidNo = said.status !== undefined && said.status >= 400 && said.status < 500 && said.status !== 408;
      const until = (said.details as { locked_until?: string } | null)?.locked_until;
      setCode('');
      if (said.code === 'CODE_LOCKED' && until) setLockedUntil(until);
      else if (!handsOver) setProblem(said.text);
      // "Nothing was handed over" only where that is known: with no answer, or the server's own fault, it may have been.
      else setProblem(saidNo ? `${said.text} Nothing was handed over.` : 'We couldn’t tell whether that went through. Check the order before you hand it over.');
      // Somebody else moved it, or only the answer was lost: the ticket shows where it is now.
      if (!saidNo || ['ORDER_ALREADY_CLOSED', 'PAYMENT_NOT_RECORDED', 'NOT_READY'].includes(said.code)) onStale();
      else if (said.code !== 'CODE_LOCKED') input.current?.focus();
    } finally {
      setBusy(false);
    }
  };
  const main = 'flex min-h-[48px] w-full items-center justify-center rounded-xl bg-violet-600 px-4 py-2 text-center text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50';
  const quiet = 'min-h-11 text-left text-sm font-semibold text-violet-700 hover:underline disabled:opacity-50';

  if (may('record_payment') && order.status === 'ready') {
    return (
      <div className="rounded-xl border border-app-border p-3" data-testid="counter-payment">
        <p className="text-sm font-semibold text-app-text">First, take the payment</p>
        <p className="mb-3 mt-0.5 text-sm text-app-text-secondary">Cash or your own card reader. Record it once, then ask for the code.</p>
        <button type="button" disabled={busy} data-testid="record-payment" className={main}
          onClick={() => void run(() => storefrontOrders.recordCounterPayment(businessId, order.id, true), `${order.total_text} recorded for ${order.order_number}.`)}>
          {busy ? 'One moment…' : `Record ${order.total_text} collected`}
        </button>
        {problem && <p role="alert" className="mt-2 text-sm text-red-600">{problem}</p>}
      </div>
    );
  }
  if (!may('hand_over')) return null;
  return (
    <form className="rounded-xl border border-app-border p-3" data-testid="hand-over"
      onSubmit={(e) => { e.preventDefault(); if (code.length === 4) void run(() => storefrontOrders.handOverOrder(businessId, order.id, code), `${order.order_number} is handed over.`, true); }}>
      {locked ? (
        <p role="status" className="text-sm text-app-text" data-testid="code-locked">
          <span className="font-semibold">Too many wrong codes.</span> You can try again at {clockTime(lockedUntil, new Date(now))}. Nothing was handed over.
        </p>
      ) : (
        <>
          <label htmlFor={field} className="mb-1.5 block text-sm font-semibold text-app-text">Pickup code from {name}</label>
          <div className="flex flex-wrap gap-2">
            <input id={field} ref={input} inputMode="numeric" autoComplete="off" maxLength={4} placeholder="4 digits" value={code} readOnly={busy} data-testid="pickup-code-input"
              aria-invalid={problem ? true : undefined} aria-describedby={problem ? `${field}-problem` : undefined}
              onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 4)); setProblem(''); }}
              className="h-12 min-w-0 flex-1 basis-32 rounded-xl border border-app-border-strong bg-app-surface px-3 text-lg font-bold tracking-[0.3em] tabular-nums text-app-text placeholder:text-sm placeholder:font-normal placeholder:tracking-normal placeholder:text-app-text-secondary focus:border-violet-600 focus:outline-none focus:ring-2 focus:ring-violet-600/30" />
            <button type="submit" disabled={busy || code.length !== 4} data-testid="hand-over-go" className={`${main} basis-32 sm:w-auto sm:flex-1`}>{busy ? 'Checking…' : 'Hand over'}</button>
          </div>
          {problem && <p id={`${field}-problem`} role="alert" className="mt-2 text-sm text-red-600">{problem}</p>}
        </>
      )}
      <div className="mt-1 flex flex-wrap items-center gap-x-4">
        <button type="button" className={quiet} aria-expanded={stuck} onClick={() => setStuck((on) => !on)}>They can’t open their code</button>
        {may('remove_payment') && (
          <button type="button" disabled={busy} className={quiet} onClick={() => void run(() => storefrontOrders.recordCounterPayment(businessId, order.id, false), 'The payment was taken off.')}>Remove the {order.total_text} payment</button>
        )}
      </div>
      {stuck && (
        <p className="mt-1 rounded-xl bg-app-surface-sunken p-3 text-sm text-app-text" data-testid="code-help">
          {order.customer.is_guest ? 'Ask them to open the link in their order email and confirm it with the six digits we send there.' : 'Ask them to sign in to Pantopus and open this order.'}
          {' '}The code shows there, and they can get a new one. If that doesn’t work, they can write to Pantopus support. You never see the code.
        </p>
      )}
    </form>
  );
}
