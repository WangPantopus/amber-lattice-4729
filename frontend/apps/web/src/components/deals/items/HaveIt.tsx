'use client';

// "Do you have it?" on the buyer's listing page (contract 07, section 5.1): their card is held, and only their own yes, to this
// total, charges it. It stands whenever the server asks it, also without the other new screens: a card sale can't end without it.

import { useState } from 'react';
import { listings, type ListingOffer } from '@pantopus/api';
import { FILLED_BUTTON } from '@/components/takenCareOf/parts';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { toast } from '@/components/ui/toast-store';
import { InfoCard, dollarsOf } from '../parts';
import { NOT_CONFIRMED, isRefusal, reasonOf } from '../words';

export default function HaveIt({ listingId, offer, onChanged }: { listingId: string; offer: ListingOffer; /** Read again: what it says then decides. */ onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = offer.checkout?.confirm;
  if (!confirm) return null;
  const pay = async () => {
    if (busy || !(await askFirst({ title: confirm.title, description: confirm.body, confirmLabel: confirm.yes, cancelLabel: confirm.no }))) return;
    setBusy(true); setProblem(null);
    try {
      await listings.completeTransaction(listingId, offer.id, { totalCents: confirm.total_cents });
      toast.success(`Paid ${dollarsOf(confirm.total_cents)}. It’s yours.`);
    } catch (error) {
      const now = isRefusal(error) ? null : await listings.getListingOffers(listingId).then((list) => list.offers.find((one) => one.id === offer.id) ?? null, () => null);
      if (now?.status === 'completed') toast.success(`Paid ${dollarsOf(confirm.total_cents)}. It’s yours.`); else setProblem(isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED);
    } finally {
      await onChanged().catch(() => { /* the page says so itself */ });
      setBusy(false);
    }
  };
  return (
    <div className="mb-6 space-y-3 rounded-xl border border-app-border bg-app-surface p-4" data-testid="haveIt">
      <div>
        <h2 className="text-[17px] font-bold leading-6 text-app-text">{confirm.title}</h2>
        <p className="mt-0.5 text-[15px] leading-6 text-app-text">{confirm.body}</p>
      </div>
      {problem ? <InfoCard tone="warn" title={problem} status testId="haveIt.problem" /> : null}
      <button type="button" onClick={() => { void pay(); }} disabled={busy} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="haveIt.yes">{busy ? 'Saving…' : confirm.yes}</button>
    </div>
  );
}
