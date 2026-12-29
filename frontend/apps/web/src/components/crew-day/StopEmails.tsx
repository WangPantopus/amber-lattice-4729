'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { crewDays, getAuthToken } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { isServerBehind } from '@/lib/optionalRead';
import PublicFrame from './PublicFrame';
import { Busy, Problem, StateCard, primaryButton, secondaryButton } from './parts';

const SUPPORT = 'support@pantopus.com';

/** Where "Stop these emails" leads. Opening it stops nothing, since mail programs look at links too: one tap does, without signing in. */
export default function StopEmails({ token }: { token: string }) {
  const [now, setNow] = useState<crewDays.CrewDayStopEmails | null>(null);
  // No link of ours: nothing to try again.
  const [bad, setBad] = useState<{ title: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const answer = useRef<HTMLDivElement>(null);
  const failed = useCallback((error: unknown) => {
    const { status, message } = apiError(error);
    if (isServerBehind(error)) setProblem((error as Error).message);
    else if (status === 404) setBad({ title: (error as { data?: { title?: string } }).data?.title ?? "This link doesn't work", text: message });
    else setProblem(message);
  }, []);
  const read = useCallback(() => crewDays.readStopEmails(token).then((view) => { setNow(view); setProblem(''); }).catch(failed), [token, failed]);
  useEffect(() => { void read(); }, [read]);
  const [tapped, setTapped] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => setSignedIn(getAuthToken() !== null), []);
  useEffect(() => { if (tapped && (now?.stopped || bad)) answer.current?.focus(); }, [tapped, now, bad]);
  const press = async (what: () => Promise<unknown>) => { if (busy) return; setBusy(true); setProblem(''); await what(); setBusy(false); };
  const stop = () => { setTapped(true); return crewDays.stopEmails(token).then(setNow).catch(failed); };
  return (
    <PublicFrame signInTo={signedIn ? null : '/app/crew-days'}>
      <div className="mx-auto max-w-md space-y-5 px-4 py-6 sm:py-10">
        {bad ? <div ref={answer} tabIndex={-1} className="space-y-3 outline-none"><StateCard heading="h1" tone="neutral" title={bad.title} body={bad.text} /><p className="text-sm leading-5 text-app-text-secondary">Write to <a href={`mailto:${SUPPORT}`} className="font-semibold text-app-link hover:underline">{SUPPORT}</a></p></div>
          : now?.stopped ? <div ref={answer} tabIndex={-1} className="outline-none"><StateCard heading="h1" tone="good" title={now.title} body={now.text} /></div>
          : now ? <><h1 className="text-2xl font-bold leading-tight tracking-tight text-app-text">{now.title}</h1><p className="text-sm leading-5 text-app-text-strong">{now.text}</p><Problem>{problem}</Problem><button type="button" className={primaryButton} disabled={busy} onClick={() => void press(stop)}><Busy on={busy}>{now.button ?? 'Stop these emails'}</Busy></button></>
          : problem ? <><h1 className="text-2xl font-bold leading-tight tracking-tight text-app-text">Stop these emails</h1><Problem>{problem}</Problem><button type="button" className={secondaryButton} disabled={busy} onClick={() => void press(read)}><Busy on={busy}>Try again</Busy></button></>
          : <p role="status" className="py-6 text-center text-sm text-app-text-secondary">Opening…</p>}
      </div>
    </PublicFrame>
  );
}
