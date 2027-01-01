'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { storefrontOrders } from '@pantopus/api';
import { orderProblem } from './storeWords';

/** The same way to get help for every address. Never include receipt details in the link. */
export function OrderEmailHelp() {
  return (
    <p className="mt-3 text-sm leading-5 text-app-text-secondary">
      Wrong email or can’t open that inbox? Email{' '}
      <a href="mailto:support@pantopus.com" className="break-words font-semibold text-violet-700 underline underline-offset-2">support@pantopus.com</a>
      . Leave out your order link, codes and card details.
    </p>
  );
}

/** For someone who ordered without an account and lost the email: their links once more. The answer never says whether that address has an order. */
export default function FindMyOrder() {
  const field = useId();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [sent, setSent] = useState<{ title: string; text: string } | null>(null);
  const answer = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (sent) answer.current?.focus(); }, [sent]);

  const send = async () => {
    if (busy) return;
    if (!email.trim()) { setProblem('Enter the email address you ordered with.'); input.current?.focus(); return; }
    setBusy(true);
    setProblem('');
    try {
      setSent(await storefrontOrders.emailOrderLinks(email.trim()));
    } catch (error) {
      setProblem(orderProblem(error).text);
      input.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <div ref={answer} tabIndex={-1} role="status" data-testid="order-links-sent" className="rounded-2xl border border-app-border bg-app-surface p-5 text-left focus:outline-none">
        <h2 className="text-base font-semibold text-app-text">{sent.title}</h2>
        <p className="mt-1 text-sm text-app-text-secondary">{sent.text}</p>
        <p className="mt-2 text-sm text-app-text-secondary">Nothing there? Look in your spam folder, or try another address you may have used.</p>
        <button type="button" onClick={() => setSent(null)} className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-violet-700 hover:underline">Use another address</button>
        <OrderEmailHelp />
      </div>
    );
  }
  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); void send(); }} data-testid="order-links" className="rounded-2xl border border-app-border bg-app-surface p-5 text-left">
      <h2 className="text-base font-semibold text-app-text">Ordered without an account?</h2>
      <p className="mt-1 text-sm text-app-text-secondary">We’ll email you the links to your orders from the last 90 days.</p>
      <label htmlFor={field} className="mb-1.5 mt-4 block text-sm font-semibold text-app-text">Email you ordered with</label>
      <input id={field} ref={input} type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={320} value={email} readOnly={busy}
        aria-describedby={problem ? `${field}-problem` : undefined} aria-invalid={problem ? true : undefined} onChange={(e) => { setEmail(e.target.value); setProblem(''); }}
        className="h-12 w-full rounded-xl border border-app-border-strong bg-app-surface px-3 text-base text-app-text focus:border-violet-600 focus:outline-none focus:ring-2 focus:ring-violet-600/30" />
      {problem && <p id={`${field}-problem`} role="alert" className="mt-2 text-sm text-red-600">{problem}</p>}
      <button type="submit" disabled={busy} className="mt-4 flex h-12 w-full items-center justify-center rounded-xl bg-violet-600 font-semibold text-white hover:bg-violet-700 disabled:opacity-50">
        {busy ? 'Sending…' : 'Email me the links'}
      </button>
      <OrderEmailHelp />
    </form>
  );
}
