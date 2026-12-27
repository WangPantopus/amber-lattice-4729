'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import * as api from '@pantopus/api';
import type { ProfileLinkCard } from '@pantopus/api';
import { LinkCardView } from '@/components/profile/sources/PieceView';
import { extractApiError } from '@/lib/auth-utils';
import { tellLinkProof } from '@/lib/linkProof';

type Ended = { piece: string | null; card: ProfileLinkCard | null; error: string | null };

const ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

// One finish a visit: the ticket works once, and React may run the effect twice.
let visit: { address: string; ended: Promise<Ended> } | null = null;

function finishVisit(): Promise<Ended> {
  const address = window.location.search;
  if (visit && (!address || visit.address === address)) return visit.ended;
  const params = new URLSearchParams(address);
  const piece = ID.test(params.get('piece') || '') ? params.get('piece') : null;
  const link = ID.test(params.get('link') || '') ? params.get('link') : null;
  // The ticket is used now, so it doesn't stay in the address or the history.
  window.history.replaceState(window.history.state, '', window.location.pathname);
  const ended = !piece || !link
    ? Promise.resolve<Ended>({ piece: null, card: null, error: 'There is nothing to finish here. Open a piece on your Work to prove a link is yours.' })
    : api.profilePage.finishLinkSignIn(piece, link, params.get('ticket') || '').then<Ended, Ended>(
      (card) => { tellLinkProof({ link, card, error: null }); return { piece, card, error: null }; },
      (err) => {
        const error = extractApiError(err, 'Couldn’t finish. Nothing changed. Start it again from the piece.');
        tellLinkProof({ link, card: null, error });
        return { piece, card: null, error };
      },
    );
  visit = { address, ended };
  return ended;
}

/** Back from the site a link is on (board 11): finishes proving the page, says how it ended, and opens the piece. */
export default function LinkProofPage() {
  const [ended, setEnded] = useState<Ended | null>(null);
  useEffect(() => {
    let live = true;
    void finishVisit().then((value) => { if (live) setEnded(value); });
    return () => { live = false; };
  }, []);
  const proven = Boolean(ended?.card);
  return (
    <main className="max-w-xl mx-auto px-4 sm:px-6 py-10 flex flex-col gap-4 text-app">
      <h1 className="text-[1.5rem] leading-8 font-bold">{!ended ? 'Checking the page' : proven ? 'The page is proven yours' : 'Not proven yet'}</h1>
      <p role="status" className="text-[1.0625rem] leading-6 text-app-secondary">
        {!ended ? 'One moment…' : proven ? 'The card shows as Seen on your Work.' : ended.error}
      </p>
      {ended?.card ? <LinkCardView link={ended.card} /> : null}
      {ended ? (
        <div className="flex flex-col items-start gap-2">
          <Link href={ended.piece ? `/app/profile?piece=${ended.piece}` : '/app/profile'} className="min-h-[3rem] px-5 inline-flex items-center rounded-xl bg-primary-600 text-[1.0625rem] font-semibold text-white hover:bg-primary-700">
            {ended.piece ? 'Open the piece' : 'Open your profile'}
          </Link>
          {ended.piece ? <p className="text-[0.8125rem] leading-[1.125rem] text-app-muted">Still changing the piece in another tab? Close this one and go on there.</p> : null}
        </div>
      ) : null}
    </main>
  );
}
