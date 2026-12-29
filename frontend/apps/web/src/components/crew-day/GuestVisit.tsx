'use client';

import { useCallback, useEffect, useState } from 'react';
import { crewDays, getAuthToken } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import LinkAgain, { goneLink, type GoneLink } from './LinkAgain';
import PublicFrame from './PublicFrame';
import VisitPage from './Visit';
import { keepClaim, moveClaim } from './visitExtras';
import { secondaryButton } from './parts';

/** The key in the address bar: after a change of address it isn't the one this page was built with. */
const inAddress = () => { const found = window.location.pathname.match(/^\/crew-day\/visit\/([^/]+)$/); return found ? decodeURIComponent(found[1]) : null; };

/** A visit opened by its private link (pantopus.com/crew-day/visit/<token>). */
export default function GuestVisit({ token: opened }: { token: string }) {
  // The link's own key, or the one that took its place while the page was open.
  const [token, setToken] = useState(opened);
  const [visit, setVisit] = useState<crewDays.CrewDayVisit | null>(null);
  const [gone, setGone] = useState<GoneLink | string | null>(null);
  const load = useCallback(() => {
    setGone(null);
    const key = inAddress() ?? opened;
    setToken(key);
    crewDays.privateVisit(key).then((r) => setVisit(r.booking)).catch((error) => setGone(goneLink(error) ?? apiError(error).message));
  }, [opened]);
  useEffect(load, [load]);
  const closed = useCallback((why: GoneLink) => { setVisit(null); setGone(why); }, []);
  /** The address bar gets the new link at once: a reload with the old one would open nothing. */
  const replaced = useCallback((next: string) => {
    setGone(null);
    setToken((before) => { moveClaim(before, next); return next; });
    window.history.replaceState(null, '', `/crew-day/visit/${encodeURIComponent(next)}`);
  }, []);
  // An earlier step of this page (its review) still has the link before: Back must not lead to it.
  useEffect(() => {
    const back = () => { const at = inAddress(); if (at && at !== token) window.history.replaceState(null, '', `/crew-day/visit/${encodeURIComponent(token)}${window.location.hash}`); };
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, [token]);
  // Known once the page runs in the browser; signing in from here brings the visit along.
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => setSignedIn(getAuthToken() !== null), []);
  if (gone && typeof gone !== 'string') return <LinkAgain gone={gone} />;
  return (
    <PublicFrame signInTo={signedIn ? null : '/app/crew-days'} onSignIn={visit?.is_guest ? () => keepClaim(token) : undefined} crewName={visit ? visit.day.crew?.name ?? null : undefined}>
      {visit ? <VisitPage first={visit} who={token} onGone={closed} onToken={replaced} /> : (
        <div className="mx-auto max-w-sm space-y-4 px-4 py-16 text-center">
          {gone === null ? <p role="status" className="text-sm text-app-text-secondary">Opening your visit…</p> : <><p role="alert" className="text-sm leading-5 text-app-text">{gone}</p><button type="button" className={secondaryButton} onClick={load}>Try again</button></>}
        </div>
      )}
    </PublicFrame>
  );
}
