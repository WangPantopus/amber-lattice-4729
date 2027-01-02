'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, Lock, Store } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { BuyerOrder, GuestOrderOutline } from '@pantopus/api/endpoints/storefrontOrders';
import { OrderEmailHelp } from './FindMyOrder';
import { authPageHref } from '@/lib/auth-utils';
import { stepsOf } from './orderWords';
import { clockTime, orderProblem } from './storeWords';

/**
 * An order placed without an account, before its email is confirmed: the shop and how far the order is, and the six digits that
 * open the rest. `email`: known only in the tab that paid, which asks for the digits by itself; a link never says whose it is.
 */
export default function GuestOrderGate({ order, token, email, claimed, onOpen }: {
  order: GuestOrderOutline;
  token: string;
  email: string;
  claimed: boolean;
  /** `until`: when the proof runs out, by this device's clock. */
  onOpen: (proof: string, until: number, order: BuyerOrder) => void;
}) {
  const field = useId();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'send' | 'check' | null>(null);
  const [problem, setProblem] = useState('');
  const [sent, setSent] = useState(false);
  const [wait, setWait] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (wait <= 0) return undefined;
    const timer = setTimeout(() => setWait((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const send = async (byItself = false) => {
    if (busy) return;
    setBusy('send');
    setProblem('');
    try {
      const { resend_seconds: seconds } = await storefrontOrders.sendGuestDigits(token);
      setSent(true);
      setWait(seconds);
      if (!byItself) input.current?.focus();
    } catch (error) {
      const found = orderProblem(error);
      // Sent a moment ago from this order's page: those digits are the ones to type.
      if (found.code === 'CODE_TOO_SOON') { setSent(true); setWait(60); if (byItself) return; }
      setProblem(found.text);
    } finally {
      setBusy(null);
    }
  };
  const live = !['pending_payment', 'expired', 'cancelled', 'declined'].includes(order.status);
  const asked = useRef(false);
  useEffect(() => {
    if (!email || claimed || !live || asked.current) return;
    asked.current = true;
    void send(true);
    // Once, in the tab that paid.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [email, claimed, live]);

  const check = async (typed: string) => {
    if (busy || typed.length !== 6) return;
    setBusy('check');
    setProblem('');
    try {
      const { guest_proof: proof, guest_proof_seconds: seconds, guest_proof_expires_at: at, order: whole } = await storefrontOrders.checkGuestDigits(token, typed);
      // Twelve hours from now and no later than the moment the server named, unless this device's clock is past that already.
      const left = Date.now() + seconds * 1000;
      const named = Date.parse(at);
      onOpen(proof, named > Date.now() ? Math.min(left, named) : left, whole);
    } catch (error) {
      setProblem(orderProblem(error).text);
      setCode('');
      setBusy(null);
      input.current?.focus();
    }
  };

  const shop = order.business;
  const { steps, at } = stepsOf(order);
  // Collected at the shop after all, or being cancelled: it goes no way that these steps draw.
  const step = order.pickup_proof === 'unconfirmed' || order.delivery?.is_called_off || order.shipping?.is_called_off || order.delivery?.collected ? undefined : at;
  const where = order.delivery || order.shipping ? 'where it goes' : 'where to pick it up';
  const opens = order.status === 'placed' ? `the receipt, ${where}, and cancelling`
    : step === undefined || order.status === 'completed' ? 'the receipt and what happened with the payment' : `the receipt and ${where}`;
  const deadline = order.status === 'placed' ? clockTime(order.accept_deadline_at) : null;
  return (
    <div className="space-y-4" data-testid="guest-order-gate" data-status={order.status}>
      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-app-business-bg text-app-business" aria-hidden>
          {shop.logo_url
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={shop.logo_url} alt="" className="h-full w-full object-cover" />
            : <Store className="h-5 w-5" />}
        </span>
        {shop.username ? <Link href={`/b/${encodeURIComponent(shop.username)}`} className="min-w-0 truncate font-semibold text-app-text hover:underline">{shop.name}</Link>
          : <p className="min-w-0 truncate font-semibold text-app-text">{shop.name}</p>}
      </div>

      <section className="rounded-2xl border border-violet-200 bg-app-business-bg p-5">
        <h1 className="text-2xl font-bold tracking-tight text-app-business" role="status" aria-live="polite">{order.status_text}</h1>
        {deadline && email && <p className="mt-2 text-sm text-app-text">{shop.name} has until {deadline} to accept. If it can’t, nothing is charged.</p>}
        {step !== undefined && (
          <ol className="mt-4 grid grid-cols-4 gap-1.5" aria-label="Where the order is">
            {steps.map((label, index) => {
              const done = step > index;
              const now = step === index;
              return (
                <li key={label} aria-current={now ? 'step' : undefined} className={`text-center text-xs font-semibold ${done || now ? 'text-app-text' : 'text-app-text-muted'}`}>
                  <span className={`mb-1.5 block h-1.5 rounded-full ${done ? 'bg-green-600' : now ? 'bg-violet-600' : 'bg-app-border'}`} aria-hidden />
                  <span className="inline-flex items-center gap-1">{done && <Check className="h-3 w-3 text-green-600" strokeWidth={3} aria-hidden />}{label}</span>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      {claimed ? (
        <section className="rounded-2xl border border-app-border bg-app-surface p-5" data-testid="guest-order-claimed">
          <h2 className="text-base font-semibold text-app-text">This order is saved to an account</h2>
          <p className="mt-1 text-sm text-app-text-secondary">Sign in to that account to see the receipt and {where}.</p>
          <Link href={authPageHref('/login', `/order/${order.id}`)} className="mt-4 inline-flex h-11 items-center rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700">Sign in</Link>
        </section>
      ) : (
        <form className="rounded-2xl border border-app-border bg-app-surface p-5" onSubmit={(e) => { e.preventDefault(); void (sent ? check(code) : send()); }}>
          <h2 className="flex items-center gap-2 text-base font-semibold text-app-text"><Lock className="h-4 w-4 text-app-text-secondary" aria-hidden />{email ? 'Confirm your email to see the rest' : 'Is this your order?'}</h2>
          <p className="mt-1 text-sm text-app-text-secondary">
            {sent ? <>We sent six digits to {email ? <span className="break-words font-medium text-app-text">{email}</span> : 'the email it was ordered with'}. They work for 10 minutes.</>
              : <>We’ll send six digits to {email ? <span className="break-words font-medium text-app-text">{email}</span> : 'the email it was ordered with'}.</>}
            {' '}They open {opens}.
          </p>
          {sent && (
            <div className="mt-4">
              <label htmlFor={field} className="mb-1.5 block text-sm font-semibold text-app-text">Six digits</label>
              <input id={field} ref={input} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} readOnly={busy === 'check'}
                aria-describedby={problem ? `${field}-problem` : undefined} aria-invalid={problem ? true : undefined} data-testid="guest-digits"
                className="h-12 w-full rounded-xl border border-app-border-strong bg-app-surface text-center text-2xl font-bold tracking-[0.35em] tabular-nums text-app-text focus:border-violet-600 focus:outline-none focus:ring-2 focus:ring-violet-600/30"
                onChange={(e) => { const next = e.target.value.replace(/\D/g, '').slice(0, 6); setCode(next); if (next.length === 6) void check(next); }} />
            </div>
          )}
          {problem && <p id={`${field}-problem`} role="alert" className="mt-2 text-sm text-red-600">{problem}</p>}
          <button type="submit" disabled={busy !== null || (sent && code.length !== 6)} data-testid="guest-digits-go"
            className="mt-4 flex h-12 w-full items-center justify-center rounded-xl bg-violet-600 font-semibold text-white hover:bg-violet-700 disabled:opacity-50">
            {sent ? (busy === 'check' ? 'Checking…' : 'Confirm') : busy === 'send' ? 'Sending…' : 'Email me six digits'}
          </button>
          {sent && (
            <button type="button" onClick={() => void send()} disabled={busy !== null || wait > 0} className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-violet-700 hover:underline disabled:text-app-text-secondary disabled:no-underline">
              {wait > 0 ? `Send new digits in ${wait}s` : 'Send new digits'}
            </button>
          )}
          <OrderEmailHelp />
        </form>
      )}
    </div>
  );
}
