'use client';

import Link from 'next/link';
import { useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import * as api from '@pantopus/api';
import type { InquirySource } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { apiError } from '@/components/money/money';
import { authPageHref } from '@/lib/auth-utils';
import { launchFeatures, webFeatureFlags } from '@/lib/featureFlags';

/**
 * "Ask for a quote": the conversation with the business opens with the words already in the box, unsent; the person
 * adds what they like (and photos) and sends. Back returns to the business's page.
 */
export function AskForQuoteButton({ businessId, itemId, signedIn, className, confirm, getSource }: {
  businessId: string;
  itemId?: string;
  signedIn: boolean;
  className: string;
  /** Whether this viewer may ask, when the page isn't sure yet (it was first read signed out). Throws when it can't tell. */
  confirm?: () => Promise<boolean>;
  /** Where the person opened this from (Wave F), read when they tap. */
  getSource?: () => InquirySource | null;
}) {
  const { ask, busy } = useAskForQuote({ businessId, signedIn, confirm, getSource });
  return (
    <button type="button" onClick={() => void ask(itemId)} disabled={busy} data-testid={itemId ? `ask-quote-${itemId}` : 'ask-quote'} className={className}>
      {busy ? 'Opening…' : 'Ask for a quote'}
    </button>
  );
}

/** What "Ask for a quote" does, for a button drawn elsewhere (the business map's card): `ask(itemId?)`, and whether it is opening. */
export function useAskForQuote({ businessId, signedIn, confirm, getSource }: {
  businessId: string;
  signedIn: boolean;
  confirm?: () => Promise<boolean>;
  /** Where the person opened this from (the Business Map, the business's page…; Wave F), read when they tap. */
  getSource?: () => InquirySource | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [busy, setBusy] = useState(false);
  const ask = async (itemId?: string) => {
    if (!signedIn) { router.push(authPageHref('/login', pathname)); return; }
    setBusy(true);
    if (confirm) {
      const may = await confirm().catch(() => null);
      if (!may) {
        // Not for this viewer (the page takes the button away), or it couldn't be checked.
        toast.error(may === null ? 'We couldn’t check that right now. Please try again.' : 'Asking for a quote isn’t available here.');
        setBusy(false);
        return;
      }
    }
    try {
      const { draft_text: words } = await api.businessQuotes.askForQuote(businessId, itemId, getSource?.() ?? null);
      const params = new URLSearchParams({ ...(words ? { start: words } : {}), returnTo: pathname || '/app/chat' });
      router.push(`/app/chat/conversation/${encodeURIComponent(businessId)}?${params.toString()}`);
    } catch (error) {
      toast.error(apiError(error).message);
      setBusy(false);
    }
  };
  return { ask, busy };
}

/** Only a page of ours: the server's booking link, opened here rather than as another site. */
function ownPath(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const { pathname, search } = new URL(url, 'https://pantopus.com');
    return /^\/book\//.test(pathname) ? `${pathname}${search}` : null;
  } catch { return null; }
}

interface ServiceItem {
  id: string;
  name: string;
  can_ask_quote?: boolean;
  book_url?: string | null;
  booking?: { pay_text?: string | null; pay_now_cents?: number | null } | null;
}

/**
 * Where Book goes, or null. The booking pages have their own switch on the web, and taking money for a booking a second
 * one: while that is off, a service that asks for money isn't booked here, so nobody holds a time they can't pay for.
 */
export function bookPath(item: ServiceItem): string | null {
  if (!launchFeatures.publicScheduling || !webFeatureFlags.scheduling) return null;
  // `pay_text` can also say "Pay after the visit", so it decides only for a server that doesn't send the amount.
  const payNow = item.booking?.pay_now_cents !== undefined ? item.booking.pay_now_cents : item.booking?.pay_text;
  if (payNow && !webFeatureFlags.schedulingPaid) return null;
  return ownPath(item.book_url);
}

/**
 * The page's main Book: the business's booking page, from the first service that books online here (as Android's dock
 * does). Null when none does: the main button is then Ask for a quote.
 */
export function businessBookPath(items: ServiceItem[] | null | undefined): string | null {
  for (const item of items || []) {
    const path = bookPath(item);
    const page = path?.match(/^\/book\/[^/?#]+/)?.[0];
    if (page) return page;
  }
  return null;
}

/** A service's one button: Book where it can be booked online, otherwise Ask for a quote, as the server says. */
export function ServiceAction({ item, businessId, signedIn, canAskQuote, confirm, getSource }: {
  item: ServiceItem;
  businessId: string;
  signedIn: boolean;
  /** The business's own answer: a service's button needs both. */
  canAskQuote: boolean;
  confirm?: () => Promise<boolean>;
  getSource?: () => InquirySource | null;
}) {
  const book = bookPath(item);
  if (book) {
    return (
      <div className="mt-3">
        <Link href={book} className="flex h-10 items-center justify-center rounded-lg bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700"
          data-testid={`book-${item.id}`} aria-label={`Book ${item.name}`}>Book</Link>
        {item.booking?.pay_text && <p className="mt-1 text-center text-xs text-app-text-secondary">{item.booking.pay_text}</p>}
      </div>
    );
  }
  if (!item.can_ask_quote || !canAskQuote) return null;
  return (
    <AskForQuoteButton businessId={businessId} itemId={item.id} signedIn={signedIn} confirm={confirm} getSource={getSource}
      className="mt-3 flex h-10 w-full items-center justify-center rounded-lg border border-violet-200 bg-violet-50 text-sm font-semibold text-violet-700 hover:bg-violet-100 disabled:opacity-60" />
  );
}
