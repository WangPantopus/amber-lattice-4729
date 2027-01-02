'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Share2, Store, X } from 'lucide-react';
import * as api from '@pantopus/api';
import BookAgainButton from '@/components/book-again/BookAgainButton';
import { shareBusinessInvite } from '@/lib/businessInvite';
import { launchFeatures } from '@/lib/featureFlags';
import RepeatVisitPreview, { type VisitReceipt } from './RepeatVisitPreview';

/**
 * After a finished task (docs/product/business-catalog-v2, Step 6b): the helper is offered a business page of their
 * own, and the person they helped can send them a link to one from their own phone. The iPhone and Android apps show
 * the same two cards.
 */
const DISMISS_KEY = 'pantopus.wave4.gigPromptDismissed';

interface FinishedGig extends VisitReceipt {
  category?: unknown;
  exact_city?: unknown;
  exact_state?: unknown;
}

export default function GigBusinessPrompts({ gig, isOwner, isWorker }: { gig: FinishedGig; isOwner: boolean; isWorker: boolean }) {
  if (isWorker) return <HelperPageCard gig={gig} />;
  // Their own yes to the work comes first: before it, this card would ask whether they loved it.
  if (isOwner && gig.owner_confirmed_at && gig.acceptedBy && gig.acceptedBy.type !== 'business') return (
    <>
      <InviteHelperCard name={gig.acceptedBy.displayName || ''} />
      {launchFeatures.openGigs && gig.id && gig.owner_confirmed_at && <BookAgainButton gigId={gig.id} />}
      {launchFeatures.openGigs && <RepeatVisitPreview receipt={gig} />}
    </>
  );
  return null;
}

function HelperPageCard({ gig }: { gig: FinishedGig }) {
  const [eligible, setEligible] = useState(false);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return window.localStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (dismissed) return;
    let active = true;
    // Someone who has a business page already isn't asked. A failed check shows nothing.
    api.businesses
      .getBusinessOwnerPrompt()
      .then((res) => {
        if (active && res?.show_gig_prompt) setEligible(true);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [dismissed]);

  if (dismissed || !eligible) return null;

  // What they did and the town they did it in; never a street.
  const query = new URLSearchParams({ source: 'gig_complete' });
  const fill = { category: gig.category, city: gig.exact_city, state: gig.exact_state };
  for (const [key, value] of Object.entries(fill)) if (typeof value === 'string' && value.trim()) query.set(key, value.trim());

  const dismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // It stays closed until the page is opened again.
    }
  };

  return (
    <div
      className="bg-app-surface rounded-xl border border-indigo-200 dark:border-indigo-500/30 p-5"
      data-testid="wave4-gig-business-prompt"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
            <Store className="w-5 h-5" />
          </span>
          <div>
            <p className="font-semibold text-app-text">Offer this to more people nearby?</p>
            <p className="text-sm text-app-text-secondary mt-0.5">
              Create your free Pantopus business page in 60 seconds so people nearby can find and hire you.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss"
          className="p-1 text-app-text-muted hover:text-app-text rounded-md"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <Link
        href={`/app/business/new?${query.toString()}`}
        className="w-full mt-3 px-4 py-2.5 bg-indigo-600 text-white rounded-lg font-medium hover:bg-indigo-700 transition inline-flex items-center justify-center text-sm"
      >
        Create free business page
      </Link>
    </div>
  );
}

function InviteHelperCard({ name }: { name: string }) {
  return (
    <div className="bg-app-surface rounded-xl border border-app-border p-4 flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-app-text">Loved their work?</p>
        <p className="text-xs text-app-text-secondary">
          Send them a free link so people nearby can find and hire them on Pantopus.
        </p>
      </div>
      <button
        type="button"
        onClick={() => shareBusinessInvite(name)}
        className="flex-shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-app-border bg-app-surface-raised text-xs font-semibold text-app-text hover:bg-app-hover transition"
      >
        <Share2 className="w-3.5 h-3.5" /> Invite
      </button>
    </div>
  );
}
