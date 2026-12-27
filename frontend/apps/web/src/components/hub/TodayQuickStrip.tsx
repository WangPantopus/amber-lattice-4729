'use client';

import type { MouseEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { chatFromHere } from '@/lib/chatReturn';
import { CreditCard, Plus, ShoppingBag, Sparkles, type LucideIcon } from 'lucide-react';
import { openCreateSheet } from '@/components/nav/CreateSheet';
import { doorwayHref } from '@/lib/doorway';

// Today's At home, right under the house picture (navigation simplification, spec 2.1): Ask Pantopus, Order & Book, Pay and
// Post one tap away, above every briefing card (none moves or goes). Each opens what already exists: Pantopus AI (about the
// person's home when there is one), Order, book & shop, Pay & Wallet, and Create or ask.

/** A place to go is a link, which works from the page's first paint, before its scripts have started. */
function Pill({ icon: Icon, label, href, onClick, accent = false, testId }: { icon: LucideIcon; label: string; href?: string; onClick?: (event: MouseEvent) => void; accent?: boolean; testId: string }) {
  const look = `flex min-h-[40px] min-w-0 items-center justify-center gap-1.5 rounded-full border px-3 py-2 text-[13px] font-semibold transition ${
    accent
      ? 'border-violet-200 bg-violet-50 text-violet-800 hover:bg-violet-100 dark:border-violet-500/30 dark:bg-violet-900/30 dark:text-violet-200'
      : 'border-app bg-surface text-app-text hover:bg-app-hover dark:bg-surface-dark'
  }`;
  const inside = <><Icon className="h-4 w-4 shrink-0" aria-hidden /><span className="truncate">{label}</span></>;
  return href
    ? <Link href={href} prefetch={false} onClick={onClick} data-testid={testId} className={look}>{inside}</Link>
    : <button type="button" onClick={onClick} data-testid={testId} className={look}>{inside}</button>;
}

export default function TodayQuickStrip({ homeId }: { homeId: string | null }) {
  const router = useRouter();
  const ask = homeId ? `/app/chat/ai-assistant?surface=place&home_id=${encodeURIComponent(homeId)}` : '/app/chat/ai-assistant';
  // Back in the assistant comes back to Today (chatFromHere, at the tap).
  const askFromHere = (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    router.push(chatFromHere(ask));
  };
  return (
    <nav aria-label="Quick actions" className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="today.quickStrip">
      <Pill icon={Sparkles} label="Ask Pantopus" accent href={ask} onClick={askFromHere} testId="today.quick.ask" />
      <Pill icon={ShoppingBag} label="Order & Book" href={doorwayHref()} testId="today.quick.order" />
      <Pill icon={CreditCard} label="Pay" href="/app/wallet" testId="today.quick.pay" />
      <Pill icon={Plus} label="Post" onClick={openCreateSheet} testId="today.quick.post" />
    </nav>
  );
}
