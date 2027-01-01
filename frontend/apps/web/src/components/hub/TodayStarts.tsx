'use client';

import Link from 'next/link';
import { BriefcaseBusiness, HandHelping, ShoppingCart, Tag, type LucideIcon } from 'lucide-react';
import { FIND_ITEM_PATH, FIND_WORK_PATH } from '@/components/deals/paths';
import { useHydrated } from '@/hooks/useHydrated';
import { launchFeatures } from '@/lib/featureFlags';
import { useDealAgent, useItemDeals } from '@/lib/takenCareOf';

// Buy, sell, hire and find work, one tap from Today (founder, 2026-12-27): four short links right under the Ask bar, each to a
// page that was there, and all four for everybody while the Marketplace and Tasks are on. Pantopus's own searches start from the
// person's home: who can't start one yet comes to the Marketplace and to the list of tasks instead.

interface Start { id: string; label: string; icon: LucideIcon; href: string }

function StartLink({ start: { id, label, icon: Icon, href }, stacked }: { start: Start; /** One word a line on a phone, where four share the row. */ stacked: boolean }) {
  const [first, second] = label.split(' ');
  return (
    <Link href={href} prefetch={false} data-testid={`today.start.${id}`}
      className="flex min-h-[44px] min-w-0 flex-col items-center justify-start gap-1 rounded-xl border border-app bg-surface px-0 py-2 text-center text-[0.75rem] font-semibold leading-[1.25] text-app-text transition hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500 dark:bg-surface-dark sm:flex-row sm:justify-center sm:gap-1.5 sm:px-2 sm:text-[0.8125rem]">
      <Icon className="h-[18px] w-[18px] shrink-0 text-primary-600 dark:text-primary-300" aria-hidden />
      <span className="min-w-0 max-w-full break-words"><span className={stacked ? '[@media(min-width:22.5rem)]:block sm:inline' : undefined}>{first} </span>{second}</span>
    </Link>
  );
}

/** `home`: whether the person has one; undefined while that is being read (the search's page says itself what is missing). */
export default function TodayStarts({ home }: { home: boolean | undefined }) {
  // The server's page doesn't know the switches: until this one is alive its links open the two lists.
  const alive = useHydrated();
  const buys = useItemDeals().on && alive && home !== false;
  const works = useDealAgent().on && alive && home !== false;
  const { marketplace, openGigs } = launchFeatures;
  const links: Start[] = [];
  if (marketplace) {
    links.push({ id: 'buy', label: 'Buy something', icon: ShoppingCart, href: buys ? FIND_ITEM_PATH : '/app/marketplace' });
    // The form for a new listing, which has "Sell with Pantopus".
    links.push({ id: 'sell', label: 'Sell something', icon: Tag, href: '/app/marketplace?create=true' });
  }
  if (openGigs) {
    links.push({ id: 'help', label: 'Find help', icon: HandHelping, href: '/app/gigs-v2/new' });
    links.push({ id: 'work', label: 'Find work', icon: BriefcaseBusiness, href: works ? FIND_WORK_PATH : '/app/gigs' });
  }
  if (!links.length) return null;
  return (
    <nav aria-label="Buy, sell, find help or find work" data-testid="today.starts"
      className="grid grid-cols-2 gap-1.5 sm:gap-2 [@media(min-width:22.5rem)]:auto-cols-fr [@media(min-width:22.5rem)]:grid-flow-col [@media(min-width:22.5rem)]:grid-cols-none">
      {links.map((start) => <StartLink key={start.id} start={start} stacked={links.length > 2} />)}
    </nav>
  );
}
