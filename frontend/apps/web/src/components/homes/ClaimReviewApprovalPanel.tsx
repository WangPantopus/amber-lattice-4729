'use client';

import { CheckCircle2, Clock, Circle, IdCard, FileText, Landmark } from 'lucide-react';
import type { ClaimReviewApproval } from '@pantopus/api';

/** The owner check a claim had (ID and the county's owner of record), when it had one. */
interface OwnerCheck { state: 'waiting' | 'person_review' | 'confirmed'; title: 'matched' | 'no_match' | 'unavailable' | null; opens_at: string | null; objected_at: string | null }
const ownerCheckOf = (approval: ClaimReviewApproval) => (approval as ClaimReviewApproval & { owner_check?: OwnerCheck }).owner_check;

function ownerLine(check: OwnerCheck): { done: boolean; waiting: boolean; title: string; detail: string } {
  const date = check.opens_at ? new Date(check.opens_at).toLocaleDateString(undefined, { month: 'long', day: 'numeric' }) : null;
  if (check.objected_at) return { done: false, waiting: false, title: 'Someone at the home objected', detail: 'The name on the ID matches the county’s owner of record, and someone with access to the home says they don’t own it. Read the case in the address review queue first.' };
  if (check.title === 'matched') {
    return { done: true, waiting: check.state === 'waiting', title: 'Owner of record matches the ID',
      detail: check.state === 'waiting' && date ? `Approved by itself on ${date} unless someone at the home objects. You can also decide now.` : 'The county lists the name on the ID as an owner.' };
  }
  if (check.title === 'no_match') return { done: false, waiting: false, title: 'Owner of record doesn’t match', detail: 'Common with a trust, a company or a recent sale. A document has to show it.' };
  return { done: false, waiting: false, title: 'Owner of record not checked', detail: 'The property-records service couldn’t be asked.' };
}

/** One line for a disabled Approve: what approval is still waiting for. */
export function approvalBlockedReason(approval: ClaimReviewApproval): string | null {
  if (approval.can_approve) return null;
  const identity = !approval.identity_confirmed;
  const proof = approval.proof !== 'verified';
  if (identity && proof) return 'Can’t approve yet: the claimant hasn’t confirmed their identity, and no document has been checked.';
  if (identity) return 'Can’t approve yet: the claimant hasn’t confirmed their identity.';
  return approval.proof === 'pending'
    ? 'Can’t approve yet: check the claimant’s document first.'
    : 'Can’t approve yet: the claimant hasn’t uploaded a document.';
}

function identityLine(approval: ClaimReviewApproval): { done: boolean; waiting: boolean; title: string; detail: string } {
  if (approval.identity_confirmed) {
    return { done: true, waiting: false, title: 'Identity confirmed by Stripe',
      detail: approval.identity_name ? `Name on ID: ${approval.identity_name}. Compare it with the document.` : 'Compare the claimant’s name with the document.' };
  }
  switch (approval.identity) {
    case 'processing': return { done: false, waiting: true, title: 'Identity check in progress', detail: 'Stripe is checking the claimant’s ID.' };
    case 'requires_input': return { done: false, waiting: false, title: 'Identity check didn’t pass', detail: 'The claimant can try again.' };
    case 'started': return { done: false, waiting: false, title: 'Identity not confirmed', detail: 'The claimant started the ID check but hasn’t finished.' };
    default: return { done: false, waiting: false, title: 'Identity not confirmed',
      detail: approval.identity_check_available === false
        ? 'In-app ID checks aren’t set up yet, so confirm who they are yourself before approving.'
        : 'The claimant hasn’t done the ID check yet. They’re asked to on their claim.' };
  }
}

function proofLine(proof: ClaimReviewApproval['proof']): { done: boolean; waiting: boolean; title: string; detail: string } {
  if (proof === 'verified') return { done: true, waiting: false, title: 'Document checked', detail: 'A reviewer verified a document.' };
  if (proof === 'pending') return { done: false, waiting: true, title: 'Document waiting for your check', detail: 'Open the document below and verify it.' };
  return { done: false, waiting: false, title: 'No document yet', detail: 'The claimant hasn’t uploaded one yet.' };
}

/**
 * What approval needs (a confirmed identity and a checked document), as the reviewer sees it. `proof` is the
 * document status for the role being granted when it isn't the claimed one; `identityAttested` is the reviewer's
 * own confirmation, ticked but not saved until they approve.
 */
export default function ClaimReviewApprovalPanel({ approval, proof, identityAttested = false }: {
  approval: ClaimReviewApproval; proof?: ClaimReviewApproval['proof']; identityAttested?: boolean;
}) {
  const identity = identityLine(approval);
  const check = ownerCheckOf(approval);
  const rows = [
    { key: 'identity', icon: IdCard, line: !approval.identity_confirmed && identityAttested
      ? { ...identity, done: true, waiting: false, title: 'You confirmed their identity', detail: 'Saved with the claim when you approve.' } : identity },
    ...(check ? [{ key: 'owner', icon: Landmark, line: ownerLine(check) }] : []),
    // A matching owner of record is the proof itself; no document is asked for beside it.
    ...(check?.title === 'matched' && !proof ? [] : [{ key: 'proof', icon: FileText, line: proofLine(proof ?? approval.proof) }]),
  ];
  return (
    <section data-testid="claim-review-approval">
      <h3 className="text-xs font-bold text-app-text-secondary uppercase tracking-wider mb-2">Before you approve</h3>
      <div className="bg-app-surface border border-app-border rounded-xl divide-y divide-app-border">
        {rows.map(({ key, icon: Icon, line }) => (
          <div key={key} className="flex items-start gap-3 p-3">
            <Icon className="w-5 h-5 text-app-text-muted flex-shrink-0 mt-0.5" aria-hidden />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-app-text">{line.title}</p>
              <p className="text-xs text-app-text-secondary mt-0.5">{line.detail}</p>
            </div>
            {line.done ? <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0" aria-label="Done" />
              : line.waiting ? <Clock className="w-5 h-5 text-sky-600 flex-shrink-0" aria-label="Waiting" />
                : <Circle className="w-5 h-5 text-app-text-muted flex-shrink-0" aria-label="Not done" />}
          </div>
        ))}
      </div>
    </section>
  );
}
