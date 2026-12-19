'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { Gift } from 'lucide-react';
import type { BusinessPageSource } from '@pantopus/api';
import type { GiftCardOffer } from '@pantopus/api/endpoints/giftCards';
import { keptPurchase } from '@/lib/guestPurchase';

const BuyGiftCard = dynamic(() => import('./BuyGiftCard'), { ssr: false });

/** "Gift cards" on a business's page, while the server says they can be bought there. */
export default function StoreGiftCards({ businessId, businessName, username, offer, getSource }: {
  businessId: string; businessName: string; username: string; offer: GiftCardOffer;
  /** What opened the business's page (`?source=`), for the purchase to say. */
  getSource?: () => BusinessPageSource | null;
}) {
  const [open, setOpen] = useState(false);
  const [returned, setReturned] = useState<string | null>(null);
  // A bank's page came back here: which card it was for, read once and taken out of the address with Stripe's own words.
  useEffect(() => {
    const url = new URL(window.location.href);
    const card = url.searchParams.get('gift_card');
    if (!card || !url.searchParams.has('payment_intent')) return;
    // The bank can come back in another tab (Android): this one takes the purchase over while the address still says so.
    keptPurchase(`gift-card:${businessId}`);
    for (const key of ['gift_card', 'payment_intent', 'payment_intent_client_secret', 'redirect_status']) url.searchParams.delete(key);
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    setReturned(card);
    setOpen(true);
  }, [businessId]);
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-app-border bg-app-surface p-4" data-testid="store-gift-cards">
      <p className="flex min-w-0 items-center gap-3 text-sm text-app-text">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-app-business-bg text-app-business" aria-hidden><Gift className="h-5 w-5" /></span>
        <span className="min-w-0"><span className="block font-semibold">Gift cards</span><span className="block text-app-text-secondary">Give someone an order from {businessName}.</span></span>
      </p>
      <button type="button" onClick={() => { setReturned(null); setOpen(true); }} data-testid="buy-gift-card-open" className="h-10 shrink-0 rounded-lg border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover">Buy a gift card</button>
      {open && <BuyGiftCard businessId={businessId} businessName={businessName} username={username} offer={offer} returned={returned} getSource={getSource} onClose={() => { setOpen(false); setReturned(null); }} />}
    </section>
  );
}
