'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import type { MyHome, RefusedClaim } from '@pantopus/api';
import { claimAddress, myClaimsQuery } from '@/lib/myHomes';

/** Homes whose household turned down your request to join. */
export const refusedRequests = (homes: MyHome[]) => homes.filter((h) => h.access_kind === 'verification' && h.request?.status === 'rejected'
  && !h.pending_claim_id && h.ownership_status !== 'pending');

/** Claims Pantopus turned down, unless you own that home or are known to live there by now, or your request there says the same. */
export const refusedClaims = (refused: RefusedClaim[], homes: MyHome[]) => refused.filter((claim) => !homes.some((h) => h.id === claim.home_id
  && (h.ownership_status === 'verified' || (claim.claim_type === 'resident' && h.access_kind === 'shared' && !claim.needs_proof))));

const day = (value: string | null | undefined) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString(undefined, { month: 'long', day: 'numeric' }) : null;
};
const BUTTON = 'rounded-lg px-3 py-2 text-sm font-semibold';
const SOLID = `${BUTTON} bg-black text-white hover:bg-gray-900 dark:bg-app-text dark:text-app-surface dark:hover:bg-app-text/90`;
const OUTLINE = `${BUTTON} border border-app-border text-app-text hover:bg-app-hover`;

/** On the page that takes the next document: that the last one wasn't approved, and from when another can be sent, while it waits. */
export function NextDocumentNote({ homeId, claimType, className = '' }: { homeId: string; claimType: 'resident' | 'owner'; className?: string }) {
  const { data } = useQuery(myClaimsQuery());
  const claim = data?.refused?.find((c) => c.home_id === homeId && (c.claim_type === 'resident') === (claimType === 'resident'));
  if (!claim || !(Date.parse(claim.can_claim_again_at) > Date.now())) return null;
  return (
    <p role="status" data-testid="next-document-note" className={`rounded-xl border border-app-border bg-app-surface-sunken px-4 py-3 text-sm text-app-text ${className}`}>
      Your last document for this home wasn’t approved. You can send another document from {day(claim.can_claim_again_at)}.
    </p>
  );
}

/** What was turned down, why, and the way on: on My Homes, where the notice about it leads. */
export default function RefusedHomes({ requests, claims, onRemove }: { requests: MyHome[]; claims: RefusedClaim[]; onRemove: (homeId: string) => void }) {
  if (!requests.length && !claims.length) return null;
  return (
    <section aria-labelledby="refused-heading">
      <h2 id="refused-heading" className="text-xs font-bold uppercase tracking-wide text-app-text-secondary mb-3">Not approved</h2>
      <div className="space-y-4">
        {claims.map((claim) => {
          const { line, city } = claimAddress(claim);
          const resident = claim.claim_type === 'resident';
          const when = day(claim.refused_at);
          const waits = Date.parse(claim.can_claim_again_at) > Date.now();
          return (
            <div key={claim.id} className="rounded-xl border border-app-border bg-app-surface p-5">
              <p className="text-base font-semibold text-app-text break-words">{line}</p>
              <p className="text-sm text-app-text-secondary">{city}</p>
              <p className="mt-3 text-sm text-app-text">
                {resident ? 'Pantopus couldn’t confirm from your document that you live here' : 'Pantopus couldn’t confirm from your document that you own this home'}{when ? ` (${when})` : ''}.
              </p>
              {claim.reason ? <p className="mt-1 whitespace-pre-wrap break-words text-sm text-app-text-secondary">“{claim.reason}”</p> : null}
              {waits ? <p className="mt-3 text-sm font-semibold text-app-text">You can send another document from {day(claim.can_claim_again_at)}.</p> : <div className="mt-4 flex flex-wrap gap-2">
                <Link href={`/app/homes/${claim.home_id}/${resident ? 'verify-residency' : 'claim-owner/evidence'}`} className={SOLID}>Send another document</Link>
              </div>}
            </div>
          );
        })}
        {requests.map((home) => {
          const when = day(home.request?.reviewed_at);
          return (
            <div key={home.id} className="rounded-xl border border-app-border bg-app-surface p-5">
              <p className="text-base font-semibold text-app-text break-words">{home.name || 'Home'}</p>
              <p className="mt-3 text-sm text-app-text">The household didn’t accept your request to join{when ? ` (${when})` : ''}. You can’t see anything of this home.</p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link href={`/app/homes/${home.id}/residency`} className={SOLID}>See what you can do</Link>
                {home.occupancy?.is_active === true ? <button type="button" onClick={() => onRemove(home.id)} className={OUTLINE}>Take it off my list</button> : null}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
