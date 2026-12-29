'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { crewDays, getAuthToken } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import PublicFrame from './PublicFrame';
import VisitPage from './Visit';
import { keepClaim } from './visitExtras';
import { secondaryButton } from './parts';

/** A visit opened by its private link (pantopus.com/crew-day/visit/<token>). */
export default function GuestVisit({ token }: { token: string }) {
  const [visit, setVisit] = useState<crewDays.CrewDayVisit | null>(null);
  const [gone, setGone] = useState<'closed' | string | null>(null);
  const load = useCallback(() => {
    setGone(null);
    crewDays.privateVisit(token).then((r) => setVisit(r.booking)).catch((error) => setGone(apiError(error).status === 404 ? 'closed' : apiError(error).message));
  }, [token]);
  useEffect(load, [load]);
  const closed = useCallback(() => { setVisit(null); setGone('closed'); }, []);
  // Known once the page runs in the browser; signing in from here brings the visit along.
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => setSignedIn(getAuthToken() !== null), []);
  return (
    <PublicFrame signInTo={signedIn ? null : '/app/crew-days'} onSignIn={visit?.is_guest ? () => keepClaim(token) : undefined} crewName={visit ? visit.day.crew?.name ?? null : undefined}>
      {visit ? <VisitPage first={visit} who={token} onGone={closed} /> : (
        <div className="mx-auto max-w-sm space-y-4 px-4 py-16 text-center">
          {gone === null ? <p role="status" className="text-sm text-app-text-secondary">Opening your visit…</p> : gone === 'closed' ? (
            <><h1 className="text-xl font-bold">This link doesn&apos;t open a visit</h1><p className="text-sm leading-5 text-app-text-secondary">If you saved your visit to an account, it&apos;s in Your Crew Days now. Otherwise open the newest email about it.</p><Link href="/app/crew-days" className={secondaryButton}>Your Crew Days</Link></>
          ) : <><p role="alert" className="text-sm leading-5 text-app-text">{gone}</p><button type="button" className={secondaryButton} onClick={load}>Try again</button></>}
        </div>
      )}
    </PublicFrame>
  );
}
