// ============================================================
// PlaceNavRail — the desktop (lg+) section rail for the Place surface.
//
// On wide viewports the dashboard and the group-detail pages share this
// persistent left rail, so moving between Overview ⇄ Today ⇄ Risk … is
// one click instead of a full back-and-forth through the dashboard.
// Hidden below lg — the mobile experience keeps the designed stacked
// pages with the back header.
// ============================================================

'use client';

import { useContext } from 'react';
import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';
import {
  LayoutDashboard,
  Sun,
  House,
  ShieldAlert,
  Users,
  Wallet,
  Landmark,
  BadgeCheck,
  Activity,
  Compass,
  Wrench,
  Scale,
} from 'lucide-react';
import { PlaceHomeContext, placeHomeQuery } from '@/components/archetypes/place';
import { ShimmerBlock } from '@/components/ui/Shimmer';
import { usePrimaryHome } from '@/lib/primaryHome';
import { TAX_APPEAL_PATH, TAX_APPEAL_TITLE } from '@/components/taxAppeal/words';

export interface PlaceNavRailProps {
  /** 'overview' | a detail slug ('today', 'risk', …) | 'pulse'. */
  active: string;
  /** Entries that don't apply to this viewer (a guest has no Money signals). */
  hidden?: string[];
  /** Entries not known yet to apply: a bar keeps their place, so none shows and then goes. */
  unsure?: string[];
}

const NAV_ITEMS: Array<{ key: string; href: string; label: string; icon: LucideIcon }> = [
  { key: 'overview', href: '/app/place', label: 'Overview', icon: LayoutDashboard },
  { key: 'today', href: '/app/place/today', label: 'Today', icon: Sun },
  { key: 'your-home', href: '/app/place/your-home', label: 'Your home', icon: House },
  { key: 'risk', href: '/app/place/risk', label: 'Risk & readiness', icon: ShieldAlert },
  { key: 'block', href: '/app/place/block', label: 'Your block', icon: Users },
  { key: 'money', href: '/app/place/money', label: 'Money signals', icon: Wallet },
  { key: 'tax-appeal', href: TAX_APPEAL_PATH, label: TAX_APPEAL_TITLE, icon: Scale },
  { key: 'civic', href: '/app/place/civic', label: 'Civic', icon: Landmark },
  { key: 'identity', href: '/app/place/identity', label: 'Identity', icon: BadgeCheck },
];

export default function PlaceNavRail({ active, hidden = [], unsure = [] }: PlaceNavRailProps) {
  const switchedHome = useContext(PlaceHomeContext);
  const homeQuery = placeHomeQuery(switchedHome);
  // "Home tools": the page of the home shown here (tasks, members, documents, codes), which only Switch led to before.
  const primary = usePrimaryHome({ enabled: !switchedHome });
  const toolsHome = switchedHome ?? primary.data?.home?.id ?? null;
  return (
    <nav aria-label="Place sections" className="sticky top-[72px] self-start">
      <div className="text-[11px] font-bold tracking-[0.08em] uppercase text-app-text-muted px-3 mb-2">
        Your place
      </div>
      <ul className="flex flex-col gap-0.5">
        {/* Your main home's Today is the Today tab (one Today, 2026-12-03): the rail keeps a Today of its own only
            for another of your homes. */}
        {NAV_ITEMS.filter(({ key }) => !hidden.includes(key) && (key !== 'today' || !!switchedHome)).map(({ key, href, label, icon: Icon }) => {
          const isActive = active === key;
          if (unsure.includes(key) && !isActive) {
            return <li key={key} aria-hidden className="flex h-9 items-center px-3"><ShimmerBlock className="h-3.5 w-28" /></li>;
          }
          return (
            <li key={key}>
              <Link
                href={`${href}${homeQuery}`}
                aria-current={isActive ? 'page' : undefined}
                className={`flex items-center gap-2.5 rounded-[10px] px-3 py-2 text-[13.5px] font-semibold -tracking-[0.005em] transition-colors ${
                  isActive
                    ? 'bg-app-home-bg text-app-home'
                    : 'text-app-text-secondary hover:bg-app-hover hover:text-app-text'
                }`}
              >
                <Icon size={17} strokeWidth={2} className={isActive ? 'text-app-home' : 'text-app-text-muted'} />
                <span className="truncate">{label}</span>
              </Link>
            </li>
          );
        })}
        {toolsHome && !hidden.includes('tools') && (
          <li>
            <Link
              href={`/app/homes/${toolsHome}/dashboard`}
              className="flex items-center gap-2.5 rounded-[10px] px-3 py-2 text-[13.5px] font-semibold -tracking-[0.005em] text-app-text-secondary transition-colors hover:bg-app-hover hover:text-app-text"
            >
              <Wrench size={17} strokeWidth={2} className="text-app-text-muted" />
              <span className="truncate">Home tools</span>
            </Link>
          </li>
        )}
      </ul>
      <div className="mt-3 pt-3 border-t border-app-border-subtle">
        <Link
          href="/app/place/scout"
          aria-current={active === 'scout' ? 'page' : undefined}
          className={`flex items-center gap-2.5 rounded-[10px] px-3 py-2 text-[13.5px] font-semibold -tracking-[0.005em] transition-colors ${
            active === 'scout'
              ? 'bg-app-home-bg text-app-home'
              : 'text-app-text-secondary hover:bg-app-hover hover:text-app-text'
          }`}
        >
          <Compass size={17} strokeWidth={2} className={active === 'scout' ? 'text-app-home' : 'text-app-text-muted'} />
          Before you sign
        </Link>
        {hidden.includes('pulse') ? null : <Link
          href={`/app/place/pulse${homeQuery}`}
          aria-current={active === 'pulse' ? 'page' : undefined}
          className={`flex items-center gap-2.5 rounded-[10px] px-3 py-2 text-[13.5px] font-semibold -tracking-[0.005em] transition-colors ${
            active === 'pulse'
              ? 'bg-app-home-bg text-app-home'
              : 'text-app-text-secondary hover:bg-app-hover hover:text-app-text'
          }`}
        >
          <Activity size={17} strokeWidth={2} className={active === 'pulse' ? 'text-app-home' : 'text-app-text-muted'} />
          Your address today
        </Link>}
      </div>
    </nav>
  );
}
