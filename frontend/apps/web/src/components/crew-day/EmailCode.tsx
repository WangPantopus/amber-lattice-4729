'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { Busy, Field, Problem, TextInput, primaryButton, quietButton } from './parts';

export interface SentCode { booking_id: string; email: string; resend_seconds: number }

/** The six digits emailed to someone without an account. Right: their visit, and the token of its private link. */
export default function EmailCode({ sent, onDone, onBack, intro, button = 'Continue', back = 'Change my details', check: checkOwn, resend: resendOwn }: {
  sent: SentCode; onDone: (token: string, existing: boolean) => void; onBack: () => void;
  /** For a code that isn't a booking's first: its words, and what checking it and sending another one do. Null: no other one from here. */ intro?: ReactNode; button?: string; back?: string; check?: (code: string) => Promise<void>; resend?: (() => Promise<void>) | null;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [note, setNote] = useState('');
  const [wait, setWait] = useState(sent.resend_seconds);
  useEffect(() => {
    if (wait <= 0) return undefined;
    const timer = setTimeout(() => setWait((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);
  const check = async (typed: string) => {
    if (busy || typed.length !== 6) return;
    setBusy(true);
    setProblem('');
    try {
      if (checkOwn) { await checkOwn(typed); return; }
      const result = await crewDays.verifyCode(sent.booking_id, typed);
      onDone(result.token, result.existing);
    } catch (error) {
      setProblem(apiError(error).message);
      setCode('');
      setBusy(false);
    }
  };
  const resend = async () => {
    setProblem('');
    try {
      await (resendOwn ? resendOwn() : crewDays.resendCode(sent.booking_id));
      setNote('We sent a new code.');
      setWait(sent.resend_seconds);
    } catch (error) { setProblem(apiError(error).message); }
  };
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void check(code); }}>
      <p className="text-sm leading-5 text-app-text-strong">{intro ?? <>We emailed a six-digit code to <strong className="break-words text-app-text">{sent.email}</strong>. It confirms your email and opens your private page. Nothing is reserved yet.</>}</p>
      <Field label="Code from your email">
        {(p) => <TextInput {...p} autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} disabled={busy} placeholder="000000"
          className="text-center text-2xl font-bold tracking-[0.35em] tabular-nums" onChange={(e) => { const next = e.target.value.replace(/\D/g, '').slice(0, 6); setCode(next); if (next.length === 6) void check(next); }} />}
      </Field>
      <Problem>{problem}</Problem>
      {note && !problem && <p role="status" className="text-sm text-app-text-secondary">{note}</p>}
      <button type="submit" className={primaryButton} disabled={busy || code.length !== 6}><Busy on={busy}>{button}</Busy></button>
      <div className="flex flex-wrap justify-between gap-2">
        <button type="button" className={quietButton} onClick={onBack} disabled={busy}>{back}</button>
        {resendOwn !== null && <button type="button" className={quietButton} onClick={() => void resend()} disabled={busy || wait > 0}>{wait > 0 ? `Send again in ${wait}s` : 'Send a new code'}</button>}
      </div>
    </form>
  );
}
