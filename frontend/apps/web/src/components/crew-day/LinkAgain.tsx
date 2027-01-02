'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ShieldCheck } from 'lucide-react';
import { crewDays, getAuthToken } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { authPageHref } from '@/lib/auth-utils';
import PublicFrame from './PublicFrame';
import { Busy, Card, Field, Problem, StateCard, TextInput, primaryButton, quietButton } from './parts';

/** Why a private link opens nothing any more, in the server's words where it has some. */
export interface GoneLink { why: 'off' | 'ended' | 'account' | 'unknown'; title: string; text: string }

/** Whether this refusal means that the link itself is no good (replaced, ended, taken into an account, or never one). Null for anything else. */
export function goneLink(error: unknown): GoneLink | null {
  const { status, code, message } = apiError(error);
  const title = (error as { data?: { title?: string } })?.data?.title;
  // The server's sentence begins with its title, for a page that shows only one of them.
  const rest = title && message.startsWith(`${title}. `) ? message.slice(title.length + 2) : message;
  if (status === 410 && code === 'LINK_OFF') return { why: 'off', title: title ?? 'This link no longer works', text: rest };
  if (status === 410 && code === 'LINK_ENDED') return { why: 'ended', title: title ?? 'This link has ended', text: rest };
  if (status === 410 && code === 'LINK_IN_ACCOUNT') return { why: 'account', title: title ?? 'This visit is in an account now', text: rest };
  // OTHER_DAY_GONE is about another day it asked for. Its own visit is still there.
  if (status === 404 && code !== 'OTHER_DAY_GONE') return { why: 'unknown', title: "This link doesn't open a visit", text: 'Check that it is the whole link, or ask for a new one.' };
  return null;
}

const SUPPORT = 'support@pantopus.com';

/** Back to a visit without its mail: the address they booked with, and an answer that never says whether it has a visit. */
export default function LinkAgain({ gone = null }: { gone?: GoneLink | null }) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<{ title: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [pressed, setPressed] = useState(false);
  const [lost, setLost] = useState(false);
  const answer = useRef<HTMLDivElement>(null);
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => setSignedIn(getAuthToken() !== null), []);
  // Also when this takes the place of a visit that was open.
  useEffect(() => { if (sent || gone) answer.current?.focus(); }, [sent, gone]);
  const field = () => document.getElementById('link-again')?.querySelector('input')?.focus();
  const looksRight = /^\S+@\S+\.\S+$/.test(email.trim());
  const send = async () => {
    if (busy) return;
    if (!looksRight) { setPressed(true); field(); return; }
    setBusy(true);
    setProblem('');
    try {
      setSent(await crewDays.linkAgain(email.trim()));
    } catch (error) {
      const { status, message } = apiError(error);
      // A server from before this page.
      setProblem(status === 404 ? 'We can\'t send it from here right now. Open the newest email about your visit, or write to us.' : message);
    }
    setBusy(false);
  };
  return (
    <PublicFrame signInTo={signedIn ? null : '/app/crew-days'}>
      <div className="mx-auto max-w-md space-y-5 px-4 py-6 sm:py-10">
        <h1 className="text-2xl font-bold tracking-tight text-app-text">{gone ? 'Your private link' : 'Get back to your visit'}</h1>
        <div ref={answer} tabIndex={-1} className="outline-none empty:hidden">{sent ? <StateCard tone="good" title={sent.title} body={sent.text} /> : gone && <StateCard tone="neutral" title={gone.title} body={gone.why === 'account' && signedIn ? "If it isn't in your list, sign in with the account it was saved to." : gone.text} />}</div>
        {gone?.why === 'account' ? (
          signedIn ? <Link href="/app/crew-days" className={primaryButton}>Your Crew Days</Link> : <Link href={authPageHref('/login', '/app/crew-days')} className={primaryButton}>Sign in</Link>
        ) : (
          <>
            {!sent ? (
              <Card><form id="link-again" noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); void send(); }}>
                <Field label="The email your updates go to" hint="The one you booked with, or the new one if you changed it." error={pressed && !looksRight ? 'Enter your whole email address.' : null}>{(p) => <TextInput {...p} type="email" autoComplete="email" inputMode="email" value={email} placeholder="you@example.com" onChange={(e) => { setProblem(''); setEmail(e.target.value); }} />}</Field>
                <Problem>{problem}</Problem>
                <button type="submit" className={primaryButton} disabled={busy}><Busy on={busy}>Send me my private link</Busy></button>
              </form></Card>
            ) : <button type="button" className={`${quietButton} -ml-3`} onClick={() => { setSent(null); setEmail(''); setPressed(false); setTimeout(field, 0); }}>Use another email address</button>}
            <p className="flex items-start gap-2 text-sm leading-5 text-app-text-secondary"><ShieldCheck className="mt-0.5 h-4 w-4 flex-none" aria-hidden />We never say on this page whether an address has a visit.</p>
            <div className="-ml-3">
              <button type="button" aria-expanded={lost} className={quietButton} onClick={() => setLost(!lost)}>I can&apos;t use that email any more</button>
              {lost && <p className="ml-3 text-sm leading-5 text-app-text-strong">Nobody can move a visit to another address without its link or a code, so that nobody else can take yours. Write to <a href={`mailto:${SUPPORT}`} className="font-semibold text-app-link hover:underline">{SUPPORT}</a>, and a person at Pantopus helps you.</p>}
            </div>
            <p className="text-sm leading-5 text-app-text-secondary">Saved your visit to an account? <Link href={signedIn ? '/app/crew-days' : authPageHref('/login', '/app/crew-days')} className="font-semibold text-app-link hover:underline">{signedIn ? 'Your Crew Days' : 'Sign in'}</Link></p>
          </>
        )}
      </div>
    </PublicFrame>
  );
}
