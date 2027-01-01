'use client';

import { useId, useState } from 'react';
import { accountPhone } from '@pantopus/api';
import type { PhoneCodeChannel, PhoneCodeSent, PhoneVerified } from '@pantopus/api/endpoints/accountPhone';
import { CodeBoxes, useCountdown, waitText } from '@/components/business/claim/parts';
import { normalizePhoneToE164, prettyPhone } from '@/lib/phoneNumber';
import { phoneProblem, type PhoneProblem } from './phoneWords';
import { phoneProved } from './usePhoneProof';

/** How long before another code can be asked for. */
const AGAIN_AFTER_S = 30;

const MAIN = 'flex h-12 w-full items-center justify-center rounded-xl bg-violet-600 px-4 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50';
const LINK = 'text-sm font-semibold text-violet-700 hover:underline disabled:no-underline disabled:opacity-50';

/**
 * Proving your own phone in two steps: the number, then the code texted to it, or read out by a call. Drawn inside
 * whatever asked for it (the bag, Account Settings), which holds its way out; `onBusy` says when not to use it.
 */
export default function PhoneSteps({ phone: known = '', why, onVerified, onBusy }: {
  /** The number on the account, to start from. */
  phone?: string;
  /** What it is for, in a sentence. */
  why: string;
  onVerified: (answer: PhoneVerified) => void;
  onBusy?: (busy: boolean) => void;
}) {
  const id = useId();
  const [typed, setTyped] = useState(() => prettyPhone(known));
  const [sent, setSent] = useState<(PhoneCodeSent & { phone: string; channel: PhoneCodeChannel }) | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'sms' | 'call' | 'verify' | null>(null);
  const [problem, setProblem] = useState<PhoneProblem | null>(null);
  // Another code, once the last one had time to arrive; later still after five wrong ones, when a new one couldn't pass.
  const [hold, setHold] = useState({ seconds: 0, since: 0, refused: false });
  const countdown = useCountdown(hold.seconds, hold.since);
  // Drop a cleared pause on the same render instead of flashing the old countdown for one frame.
  const wait = hold.seconds > 0 ? countdown : 0;

  const run = async (what: NonNullable<typeof busy>, work: () => Promise<void>) => {
    if (busy) return;
    setBusy(what);
    onBusy?.(true);
    setProblem(null);
    try {
      await work();
    } catch (error) {
      const refused = phoneProblem(error);
      setProblem(refused);
      if (refused.wait) setHold({ seconds: refused.wait, since: Date.now(), refused: true });
      setCode('');
    } finally {
      setBusy(null);
      onBusy?.(false);
    }
  };

  const send = (channel: PhoneCodeChannel, phone: string) => run(channel, async () => {
    const answer = await accountPhone.startPhoneVerification(phone, channel);
    setCode('');
    setSent({ ...answer, phone, channel });
    setHold({ seconds: AGAIN_AFTER_S, since: Date.now(), refused: false });
  });
  const start = (channel: PhoneCodeChannel) => {
    const phone = normalizePhoneToE164(typed);
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
      setProblem({ code: 'VALIDATION', at: 'phone', text: 'Enter a US phone number, like (360) 555-0142.' });
      return;
    }
    void send(channel, phone);
  };
  const verify = (whole: string) => {
    if (!sent || whole.length !== 6) return;
    void run('verify', async () => {
      const answer = await accountPhone.verifyPhone(sent.phone, whole);
      phoneProved(sent.phone, answer.phone_verified_at);
      onVerified(answer);
    });
  };

  if (!sent) {
    // Enter does what the main button does: a number that can't get texts is called.
    const main: PhoneCodeChannel = problem?.call ? 'call' : 'sms';
    const later = wait > 0 ? ` ${waitText(wait)}` : '';
    return (
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (wait === 0) start(main); }} data-testid="phone-number-step">
        <p className="text-sm text-app-text">{why}</p>
        <div>
          <label htmlFor={id} className="mb-1 block text-sm font-medium text-app-text">Mobile number</label>
          <input id={id} type="tel" inputMode="tel" autoComplete="tel" autoFocus maxLength={30} placeholder="(360) 555-0142" value={typed} disabled={busy !== null}
            aria-invalid={problem?.at === 'phone' || undefined} aria-describedby={problem ? `${id}-problem` : undefined}
            onChange={(event) => { setTyped(event.target.value); setProblem(null); }}
            className="h-12 w-full rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text disabled:opacity-60" />
          {problem && (
            <p id={`${id}-problem`} role="alert" className="mt-1.5 text-sm text-red-600" data-testid="phone-problem" data-code={problem.code}>{problem.text}</p>
          )}
        </div>
        {problem?.call ? (
          <button type="submit" disabled={busy !== null || wait > 0 || !typed.trim()} className={MAIN} data-testid="phone-call-me">{busy ? 'Calling…' : `Call me with the code${later}`}</button>
        ) : (
          <>
            <button type="submit" disabled={busy !== null || wait > 0 || !typed.trim()} className={MAIN} data-testid="phone-text-me">{busy === 'sms' ? 'Sending…' : `Text me a code${later}`}</button>
            <p className="text-center">
              <button type="button" disabled={busy !== null || wait > 0 || !typed.trim()} onClick={() => start('call')} className={LINK} data-testid="phone-call-instead">{busy === 'call' ? 'Calling…' : 'Call me instead'}</button>
            </p>
          </>
        )}
        <p className="text-xs text-app-text-secondary">We send a 6-digit code to this number. Message and data rates may apply. The number is saved to your account.</p>
      </form>
    );
  }

  const minutes = Math.round((sent.expires_in_seconds || 600) / 60);
  const other: PhoneCodeChannel = sent.channel === 'call' ? 'sms' : 'call';
  return (
    <div className="space-y-4" data-testid="phone-code-step">
      <div>
        <h3 className="text-base font-semibold text-app-text">{sent.channel === 'call' ? 'Answer the call' : 'Enter the code'}</h3>
        <p className="mt-1 text-sm text-app-text-secondary">
          {sent.channel === 'call' ? 'We’re calling' : 'We texted a code to'} <span className="font-semibold text-app-text">{sent.masked_phone || prettyPhone(sent.phone)}</span>
          {sent.channel === 'call' ? ' to read you a code.' : '.'} It’s good for {minutes} minutes.
        </p>
      </div>
      <CodeBoxes value={code} onChange={(next) => { setCode(next); setProblem(null); }} invalid={problem?.at === 'code'} disabled={busy !== null} onComplete={verify} />
      {problem && <p role="alert" className="text-sm text-red-600" data-testid="phone-problem" data-code={problem.code}>{problem.text}</p>}
      <button type="button" disabled={busy !== null || code.length !== 6} onClick={() => verify(code)} className={MAIN} data-testid="phone-verify">{busy === 'verify' ? 'Checking…' : 'Verify'}</button>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <button type="button" disabled={busy !== null || wait > 0} onClick={() => void send(sent.channel, sent.phone)} className={LINK} data-testid="phone-again">
          {busy === sent.channel ? 'One moment…' : `${sent.channel === 'call' ? 'Call again' : 'Send a new code'}${wait > 0 ? ` ${waitText(wait)}` : ''}`}
        </button>
        <button type="button" disabled={busy !== null || wait > 0} onClick={() => void send(other, sent.phone)} className={LINK}>
          {busy === other ? 'One moment…' : other === 'call' ? 'Call me instead' : 'Text me instead'}
        </button>
        <button type="button" disabled={busy !== null} onClick={() => {
          setSent(null); setCode(''); setProblem(null);
          // The pause between two codes to one number is over with the number; one the server asked for stays.
          if (!hold.refused) setHold({ seconds: 0, since: Date.now(), refused: false });
        }} className={LINK}>Change the number</button>
      </div>
    </div>
  );
}
