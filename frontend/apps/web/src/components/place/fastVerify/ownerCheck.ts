'use client';

// An owner's ID and title check on their claim (VERIFY2): what to show for each state, starting it, and reading it
// again while Stripe and the county record are being asked. The answer is kept with the home's verify-options and the
// person's claims, so every screen says the same thing.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { ClaimInfoRequest, OwnerCheck, VerifyOptions } from '@pantopus/api';
import { openInfoRequest } from '@/components/homes/ClaimApprovalChecklist';
import { invalidateVerifyOptions, verifyOptionsKey } from './useVerifyOptions';
import { identityPage } from './version2';
import { myClaimsQuery, type MyClaimsReply } from '@/lib/myHomes';
import { verifiedDay } from './fastVerifyWords';

export type OwnerStep = 'start' | 'checking' | 'waiting' | 'needs_document' | 'person' | 'confirmed';

/** What an owner's screens show. */
export function ownerStep(owner: OwnerCheck): OwnerStep {
  switch (owner.state) {
    case 'id_processing':
    case 'checking_title': return 'checking';
    case 'waiting': return 'waiting';
    case 'confirmed': return 'confirmed';
    case 'person_review': return owner.needs_document ? 'needs_document' : 'person';
    default: return 'start';
  }
}

/**
 * The short label on a claim's chip and Place's banner; null where today's label still says it best. `hasDocument`: a deed or bill is
 * already with the claim.
 */
export function ownerLabel(owner: OwnerCheck, hasDocument: boolean): string | null {
  switch (ownerStep(owner)) {
    case 'start': return owner.id_check_available && !hasDocument ? 'ID check needed' : null;
    case 'checking': return owner.state === 'checking_title' ? 'Checking the county record' : 'Checking your ID';
    case 'waiting': return owner.opens_at ? `Opens ${verifiedDay(owner.opens_at)}` : 'Confirmed';
    case 'needs_document': return 'Document needed';
    case 'person': return 'With a person at Pantopus';
    default: return null;
  }
}

/** A deed or bill is with the claim (the ID check isn't one). */
export function claimHasDocument(claim: { has_evidence?: boolean | null; approval?: { proof?: string } | null } | null | undefined): boolean {
  return claim?.approval?.proof ? claim.approval.proof !== 'missing' : claim?.has_evidence === true;
}

/**
 * An owner claim's ID and title check, sent with the claim while the switch is on; null otherwise, and while a reviewer's own request
 * for more waits on the person, which comes first everywhere.
 */
export const claimOwnerCheck = (claim: { claim_type: string; owner?: OwnerCheck | null; info_request?: ClaimInfoRequest | null }): OwnerCheck | null =>
  (claim.claim_type === 'owner' && !openInfoRequest(claim) ? api.homeVerify.readOwnerCheck(claim.owner) : null);

const same = (a: string | undefined, b: string) => String(a ?? '').toLowerCase() === b.toLowerCase();

/** Files the owner claim when there is none yet, then answers Stripe's page (null while Stripe already has the check). */
export async function startOwnerIdCheck(homeId: string, claimId: string | null, sessionScope?: string): Promise<{ claimId: string; url: string | null }> {
  let id = claimId;
  if (!id) {
    try {
      id = (await api.homeOwnership.submitOwnershipClaim(homeId, { claim_type: 'owner', method: 'doc_upload' }, sessionScope)).claim?.id ?? null;
    } catch (failure) {
      // One of their own may be open already, filed from another tab or phone.
      const { claims } = await api.homeOwnership.getMyOwnershipClaims(sessionScope).catch(() => ({ claims: [] }));
      id = claims.find((claim) => same(claim.home_id, homeId) && claim.claim_type === 'owner' && claim.status === 'under_review')?.id ?? null;
      if (!id) throw failure;
    }
  }
  if (!id) throw new Error('Your claim could not be saved. Please try again.');
  const { verification_url: url } = await api.homeOwnership.startClaimIdentityCheck(homeId, id);
  return { claimId: id, url: identityPage(url) };
}

const EVERY_MS = 3000;
const ROUNDS = 10;

/**
 * Reads the claim's check again every 3 seconds, for up to 30, while it is on its way (`active`), and at once when
 * the person just came back from Stripe (`returned`).
 */
export function useOwnerCheckProgress({ homeId, claimId, active, returned = false, onOwner }: {
  homeId: string; claimId: string | null; active: boolean; returned?: boolean; onOwner?: (owner: OwnerCheck) => void;
}) {
  const told = useRef(onOwner);
  useEffect(() => { told.current = onOwner; }, [onOwner]);
  const queryClient = useQueryClient();
  const [round, setRound] = useState(0);
  // The answer after Stripe hasn't come yet: the kept one is from before the ID was taken.
  const [catchingUp, setCatchingUp] = useState(returned && !!claimId);
  const [unreadable, setUnreadable] = useState(false);
  const [slow, setSlow] = useState(false);
  const watching = !!claimId && (active || catchingUp);
  useEffect(() => {
    if (!watching || !claimId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setSlow(false);
    const read = async (n: number) => {
      let closed = false;
      const answer = await api.homeOwnership.getClaimIdentityCheck(homeId, claimId).catch((failure: { statusCode?: number } | null) => {
        closed = failure?.statusCode === 404;
        return null;
      });
      if (stopped) return;
      // The claim isn't open any more (approved meanwhile, or taken back): the home's own answer says which.
      if (closed) { setCatchingUp(false); void invalidateVerifyOptions(queryClient, homeId); return; }
      const owner = answer ? api.homeVerify.readOwnerCheck(answer.owner) : null;
      if (owner) {
        setUnreadable(answer?.approval?.identity === 'requires_input');
        queryClient.setQueryData<VerifyOptions | null>(verifyOptionsKey(homeId), (kept) => (kept ? { ...kept, owner } : kept));
        queryClient.setQueryData<MyClaimsReply>(myClaimsQuery().queryKey, (kept) => (kept
          ? { ...kept, claims: kept.claims.map((claim) => (claim.id === claimId ? { ...claim, owner, approval: answer?.approval ?? claim.approval } : claim)) } : kept));
        told.current?.(owner);
        if (owner.state !== 'id_processing' && owner.state !== 'checking_title') { setCatchingUp(false); return; }
      }
      if (n + 1 < ROUNDS) timer = setTimeout(() => { void read(n + 1); }, EVERY_MS);
      else { setCatchingUp(false); setSlow(true); }
    };
    void read(0);
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [watching, claimId, homeId, round, queryClient]);
  const again = useCallback(() => { setCatchingUp(true); setRound((n) => n + 1); }, []);
  return { catchingUp, unreadable, slow, again };
}
