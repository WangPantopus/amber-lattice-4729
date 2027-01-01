'use client';

// One row for someone who says they own the home (VERIFY2), in the verify sheet and Place's Identity group: the ID
// check to start, or where it stands. It opens the claim's own page, which has every step.

import { Clock, Home, IdCard, Upload, type LucideIcon } from 'lucide-react';
import type { OwnerCheck } from '@pantopus/api';
import { useQuery } from '@tanstack/react-query';
import { openInfoRequest } from '@/components/homes/ClaimApprovalChecklist';
import { myClaimsQuery } from '@/lib/myHomes';
import { WayRow } from './ConfirmWays';
import { ownerStep } from './ownerCheck';
import { ownerHref } from './version2';
import { OWNER_WORDS, verifiedDay } from './fastVerifyWords';

export default function OwnerRow({ homeId, owner, onOpen, divided = false }: {
  homeId: string; owner: OwnerCheck; onOpen: (href: string) => void; divided?: boolean;
}) {
  const step = ownerStep(owner);
  // A reviewer's own request for more comes before "we'll tell you when it's done".
  const claims = useQuery({ ...myClaimsQuery(), enabled: step === 'person' });
  const asked = claims.data?.claims.some((claim) => claim.id === owner.claim_id && openInfoRequest(claim));
  if (step === 'confirmed') return null;
  const day = verifiedDay(owner.opens_at);
  const row: { icon: LucideIcon; label: string; sub: string; muted?: boolean } = {
    start: owner.id_check_available
      ? { icon: IdCard, label: OWNER_WORDS.idLabel, sub: OWNER_WORDS.idSub }
      : { icon: Upload, label: OWNER_WORDS.uploadLabel, sub: OWNER_WORDS.uploadSub },
    checking: { icon: Clock, label: 'Your owner check', sub: 'This usually takes under a minute.', muted: true },
    waiting: { icon: Home, label: OWNER_WORDS.waitingTitle, sub: day ? `Your owner tools open on ${day}.` : OWNER_WORDS.waitingRest },
    needs_document: { icon: Clock, label: 'Your ownership claim', sub: 'See where it stands and what to add.', muted: true },
    person: { icon: Clock, label: 'Your ownership claim', sub: asked ? 'Pantopus asked for more.' : OWNER_WORDS.withPerson, muted: true },
  }[step];
  return <WayRow {...row} divided={divided} onClick={() => onOpen(ownerHref(homeId, owner.claim_id))} testId="place-owner-check" />;
}
