'use client';
import { useEffect, useState } from 'react';
import * as api from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { claimInProgress } from '@/lib/claimInProgress';

interface Left { claims: { id: string }[]; places: { id: string }[] }

const words = (text: string | null | undefined) => (text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * After somebody left a home: what else of theirs still stands at that address, a claim that waits for review and the
 * address saved on Place. Each used to need its own removal, on a page of its own. Nothing when there is none.
 */
export default function StillThere({ homeId, address }: { homeId: string; address: string | null }) {
  const [left, setLeft] = useState<Left | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => {
    let active = true;
    void Promise.allSettled([api.homeOwnership.getMyOwnershipClaims(), api.savedPlaces.getSavedPlaces()]).then(([claims, saved]) => {
      if (!active) return;
      const mine = claims.status === 'fulfilled'
        ? claims.value.claims.filter((claim) => claim.home_id === homeId && claimInProgress(claim.status)) : [];
      const street = words(address ?? mine[0]?.home?.address);
      const places = saved.status === 'fulfilled' && street
        ? saved.value.savedPlaces.filter((place) => `${words(place.label)} `.startsWith(`${street} `)) : [];
      setLeft({ claims: mine, places });
    });
    return () => { active = false; };
  }, [homeId, address]);
  if (done) return <p role="status" className="text-sm">Those are gone too. Nothing of yours is left at that address.</p>;
  if (!left || !(left.claims.length + left.places.length)) return null;
  const end = async () => {
    setBusy(true);
    const answers = await Promise.allSettled([
      ...left.claims.map((claim) => api.homeOwnership.deleteMyOwnershipClaim(homeId, claim.id)),
      ...left.places.map((place) => api.savedPlaces.remove(place.id)),
    ]);
    setBusy(false);
    if (answers.every((answer) => answer.status === 'fulfilled')) { setDone(true); return; }
    toast.error('That didn’t go through. Please try again.');
    const gone = (at: number) => answers[at].status === 'fulfilled';
    setLeft({
      claims: left.claims.filter((_, at) => !gone(at)),
      places: left.places.filter((_, at) => !gone(left.claims.length + at)),
    });
  };
  return (
    <div className="space-y-2 rounded-lg border border-app-border p-3" data-testid="left-home-still-there">
      <p className="text-sm font-semibold">Still there from you</p>
      <ul className="list-disc space-y-1 pl-5 text-sm">
        {left.claims.length > 0 && <li>Your claim on this address, which waits for review</li>}
        {left.places.length > 0 && <li>The address, saved on Place</li>}
      </ul>
      <button type="button" className="rounded-lg border border-app-border px-3 py-2 text-sm font-medium disabled:opacity-50" disabled={busy} onClick={() => void end()}>
        {busy ? 'Ending…' : left.claims.length + left.places.length > 1 ? 'End these too' : 'End this too'}
      </button>
    </div>
  );
}
