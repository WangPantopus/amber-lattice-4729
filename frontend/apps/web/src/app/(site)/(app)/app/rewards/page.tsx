'use client';

import { useEffect, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, ChevronRight, Gift, Store } from 'lucide-react';
import { getAuthToken } from '@pantopus/api';
import type { GiftCard } from '@pantopus/api/endpoints/giftCards';
import type { LoyaltyCard } from '@pantopus/api/endpoints/loyalty';
import ClaimGiftCard from '@/components/giftCards/ClaimGiftCard';
import { dealText, rewardsText } from '@/components/loyalty/loyaltyWords';
import PunchCard from '@/components/loyalty/PunchCard';
import { useMyGiftCards, useMyLoyaltyCards } from '@/components/loyalty/useRewards';

/** The business's logo and name over one of its cards; a link to its page where it has one. */
function Shop({ shop, under, right, children }: { shop: LoyaltyCard['business']; under?: string; right?: ReactNode; children: ReactNode }) {
  const top = (
    <>
      <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-app-business-bg text-app-business" aria-hidden>
        {shop.logo_url
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={shop.logo_url} alt="" className="h-full w-full object-cover" />
          : <Store className="h-5 w-5" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-app-text">{shop.name}</span>
        {under && <span className="block text-sm font-semibold text-app-business">{under}</span>}
      </span>
      {right}
    </>
  );
  return (
    <div className="rounded-xl border border-app-border bg-app-surface">
      {shop.username
        ? <Link href={`/b/${encodeURIComponent(shop.username)}`} className="flex items-center gap-3 rounded-t-xl p-4 hover:bg-app-hover">{top}<ChevronRight className="h-4 w-4 shrink-0 text-app-text-muted" aria-hidden /></Link>
        : <div className="flex items-center gap-3 p-4">{top}</div>}
      <div className="border-t border-app-border-subtle p-4">{children}</div>
    </div>
  );
}

function Punch({ card }: { card: LoyaltyCard }) {
  const { program } = card;
  return (
    <li data-testid={`loyalty-card-${card.id}`}>
      <Shop shop={card.business} under={card.progress_text}>
        <p className="mb-3 text-sm text-app-text"><span className="font-semibold">{program.title}</span> · {dealText(program)}</p>
        <PunchCard program={program} progress={card} />
        {card.rewards_available > 0 && (
          <p className={`mt-3 flex items-center gap-2 text-sm font-semibold ${program.is_active ? 'text-green-700' : 'text-app-text-secondary'}`}><Gift className="h-4 w-4 shrink-0" aria-hidden /> {rewardsText(card.rewards_available)}: {program.reward_text}</p>
        )}
        {!program.is_active && <p className="mt-2 text-xs text-app-text-secondary">{card.business.name} has this card turned off for now. What you earned is kept.</p>}
      </Shop>
    </li>
  );
}

function Money({ card }: { card: GiftCard }) {
  const empty = card.balance_cents <= 0;
  return (
    <li data-testid={`gift-card-${card.id}`} className={empty ? 'opacity-70' : ''}>
      <Shop shop={card.business} right={<span className="shrink-0 text-base font-bold tabular-nums text-app-text">{card.balance_text}</span>}>
        <p className="text-sm text-app-text-secondary">{empty ? 'All used' : `Left of ${card.initial_text}`} · {card.code_masked}</p>
        {(card.personal_note || card.from_name) && (
          <p className="mt-2 break-words text-sm text-app-text">{card.personal_note && `“${card.personal_note}”`}{card.from_name && <span className="text-app-text-secondary">{card.personal_note ? ' ' : ''}From {card.from_name}</span>}</p>
        )}
      </Shop>
    </li>
  );
}

const HEADING = 'mb-2 text-xs font-bold uppercase tracking-wide text-app-text-secondary';

/** What a person has at businesses: their loyalty cards, with the rewards that are ready, and, while they are on, gift cards. */
export default function RewardsPage() {
  const router = useRouter();
  const signedIn = Boolean(getAuthToken());
  useEffect(() => { if (!signedIn) router.push('/login?redirectTo=%2Fapp%2Frewards'); }, [router, signedIn]);
  const cards = useMyLoyaltyCards();
  const money = useMyGiftCards();
  const none = cards.data === null && money.data === null;
  // A read that failed with nothing to show from before. (Null is an answer: this server, or this person, has none.)
  const cardsFailed = cards.isError && cards.data === undefined;
  const moneyFailed = money.isError && money.data === undefined;
  const tryAgain = () => { if (cards.isError) void cards.refetch(); if (money.isError) void money.refetch(); };
  // A link to the gift cards lands on them once they are here.
  const here = Array.isArray(money.data);
  useEffect(() => { if (here && window.location.hash === '#gift-cards') document.getElementById('gift-cards')?.scrollIntoView(); }, [here]);

  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
      <h1 className="mb-5 text-xl font-bold text-app-text">Rewards</h1>
      {!signedIn || cards.isPending || money.isPending ? (
        <div className="flex min-h-[40vh] items-center justify-center" aria-label="Loading"><div className="h-8 w-8 animate-spin rounded-full border-2 border-violet-600 border-t-transparent" /></div>
      ) : (cardsFailed || moneyFailed) && !Array.isArray(cards.data) && !Array.isArray(money.data) ? (
        // Nothing of either came: the whole page says so.
        <div className="py-16 text-center" role="alert" data-testid="rewards-failed">
          <AlertCircle className="mx-auto mb-3 h-12 w-12 text-app-text-muted" aria-hidden />
          <p className="text-sm text-app-text-secondary">Your rewards didn’t load.</p>
          <button type="button" onClick={tryAgain} className="mt-4 rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700">Try again</button>
        </div>
      ) : none ? (
        <p className="py-16 text-center text-sm text-app-text-secondary">There’s nothing here right now.</p>
      ) : (
        <div className="space-y-8">
          {(cardsFailed || moneyFailed) && (
            // One of the two came. The other is named only when it is the punch cards: gift cards may be off for them.
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-app-text" data-testid="rewards-part-failed">
              <p className="flex min-w-0 items-center gap-2"><AlertCircle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden /> {cardsFailed ? 'Your punch cards didn’t load.' : 'Some of your rewards didn’t load.'}</p>
              <button type="button" onClick={tryAgain} className="font-semibold text-violet-700 hover:underline">Try again</button>
            </div>
          )}
          {Array.isArray(cards.data) && (
            <section aria-labelledby="my-punch-cards">
              <h2 id="my-punch-cards" className={HEADING}>Punch cards</h2>
              {cards.data.length ? <ul className="space-y-3">{cards.data.map((card) => <Punch key={card.id} card={card} />)}</ul> : (
                <div className="rounded-xl border border-app-border bg-app-surface p-8 text-center" data-testid="no-punch-cards">
                  <Gift className="mx-auto mb-2 h-10 w-10 text-app-text-muted" aria-hidden />
                  <p className="text-sm font-semibold text-app-text">No punch cards yet</p>
                  <p className="mt-1 text-sm text-app-text-secondary">When you order by card from a business with a punch card, yours shows up here.</p>
                  <Link href="/app/discover" className="mt-3 inline-block text-sm font-semibold text-violet-700 hover:underline">Find a business</Link>
                </div>
              )}
            </section>
          )}
          {money.data && (
            <section id="gift-cards" aria-labelledby="my-gift-cards" className="scroll-mt-20">
              <h2 id="my-gift-cards" className={HEADING}>Gift cards</h2>
              <div className="space-y-3">
                {money.data.length > 0 && <ul className="space-y-3">{money.data.map((card) => <Money key={card.id} card={card} />)}</ul>}
                <ClaimGiftCard />
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
