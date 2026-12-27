'use client';

import Link from 'next/link';
import { BriefcaseBusiness, HandHelping, ShoppingCart, Tag, type LucideIcon } from 'lucide-react';
import { FIND_ITEM_PATH, FIND_WORK_PATH } from '@/components/deals/paths';
import { useHydrated } from '@/hooks/useHydrated';
import { launchFeatures } from '@/lib/featureFlags';
import { DEAL_KEPT, useDealAgent, useItemDeals } from '@/lib/takenCareOf';

// Buy, sell, hire and find work, one tap from Today (founder, 2026-12-27): four short links right under the Ask bar, each to a
// page that was there and only while that page is on for the person. The two searches start from the person's home, so without
// one they aren't here.

interface Start { id: string; label: string; icon: LucideIcon; href: string }

const BUY: Start = { id: 'buy', label: 'Buy something', icon: ShoppingCart, href: FIND_ITEM_PATH };
/** The form for a new listing, which has "Sell with Pantopus". */
const SELL: Start = { id: 'sell', label: 'Sell something', icon: Tag, href: '/app/marketplace?create=true' };
const HELP: Start = { id: 'help', label: 'Find help', icon: HandHelping, href: '/app/gigs-v2/new' };
const WORK: Start = { id: 'work', label: 'Find work', icon: BriefcaseBusiness, href: FIND_WORK_PATH };

function StartLink({ start: { id, label, icon: Icon, href }, hidden, waiting, stacked }: { start: Start; hidden?: boolean; /** Its room is kept while it isn't known yet whether it is for them. */ waiting: boolean; /** One word a line on a phone, where four share the row. */ stacked: boolean }) {
  const [first, second] = label.split(' ');
  return (
    <Link id={hidden ? `today-start-${id}` : undefined} hidden={hidden} suppressHydrationWarning={hidden} href={href} prefetch={false} data-testid={`today.start.${id}`}
      className={`${waiting ? 'invisible ' : ''}flex min-h-[44px] min-w-0 flex-col items-center justify-start gap-1 rounded-xl border border-app bg-surface px-0 py-2 text-center text-[0.75rem] font-semibold leading-[1.25] text-app-text transition hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500 dark:bg-surface-dark sm:flex-row sm:justify-center sm:gap-1.5 sm:px-2 sm:text-[0.8125rem] [&[hidden]]:hidden`}>
      <Icon className="h-[18px] w-[18px] shrink-0 text-primary-600 dark:text-primary-300" aria-hidden />
      <span className="min-w-0 max-w-full break-words"><span className={stacked ? '[@media(min-width:22.5rem)]:block sm:inline' : undefined}>{first} </span>{second}</span>
    </Link>
  );
}

// The server's page doesn't know the switches: this device's last answers show the two searches before the first paint, as the Ask bar.
const PICK_SCRIPT = `(function(){try{var on=function(k){return k.every(function(n){return localStorage.getItem(n)})};var show=function(id){var e=document.getElementById('today-start-'+id);if(e)e.hidden=false};if(on(${JSON.stringify(DEAL_KEPT.buy)}))show('buy');if(on(${JSON.stringify(DEAL_KEPT.work)}))show('work')}catch(_){}})()`;

/** `home`: whether the person has one; undefined while that is being read, when the two that need one only keep their room. */
export default function TodayStarts({ home }: { home: boolean | undefined }) {
  const hydrated = useHydrated();
  const buy = useItemDeals().on;
  const work = useDealAgent().on;
  const { marketplace, openGigs } = launchFeatures;
  if (!marketplace && !openGigs) return null;
  const searches = home !== false;
  const shown = (on: boolean) => (hydrated ? on : undefined);
  const links = [
    { start: BUY, on: marketplace && searches ? shown(buy) : false },
    { start: SELL, on: marketplace },
    { start: HELP, on: openGigs },
    { start: WORK, on: openGigs && searches ? shown(work) : false },
  ].filter(({ on }) => on !== false);
  return (
    <nav aria-label="Buy, sell, find help or find work" data-testid="today.starts"
      className="grid grid-cols-2 gap-1.5 sm:gap-2 [@media(min-width:22.5rem)]:auto-cols-fr [@media(min-width:22.5rem)]:grid-flow-col [@media(min-width:22.5rem)]:grid-cols-none">
      {links.map(({ start, on }) => <StartLink key={start.id} start={start} hidden={on === undefined} waiting={home === undefined && (start === BUY || start === WORK)} stacked={links.length > 2} />)}
      {hydrated ? null : <script dangerouslySetInnerHTML={{ __html: PICK_SCRIPT }} />}
    </nav>
  );
}
