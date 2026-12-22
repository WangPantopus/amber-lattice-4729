'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useBusinessPendingOrders } from '@/components/nav/ownerBusinesses';
import { businessSectionForPath, businessSectionHref } from './workspaceTabs';
import { useWorkspaceTabs } from './useWorkspaceTabs';

// The Business bar on phone-width web (navigation simplification, spec 3.4): inside a business, its five pillars
// (Home · Orders · Catalog · Money · Customers) replace the Personal bottom bar, each shown only while the person may open
// one of its sections (R5: a counter-only member never sees Money). Orders carries the live count of new orders.
export default function BusinessTabBar({ businessId }: { businessId: string }) {
  const router = useRouter();
  const pathname = usePathname() ?? '';
  const tab = useSearchParams().get('tab');
  const { access, sections } = useWorkspaceTabs(businessId);
  const pillars = sections.filter((row) => row.section.kind === 'pillar');
  const pending = useBusinessPendingOrders(businessId, access?.hasAccess === true && access.permissions.includes('orders.manage'));
  const active = businessSectionForPath(pathname, businessId, tab);
  if (pillars.length === 0) return null;
  return (
    <nav aria-label="Business" data-testid="business-tab-bar"
      className="fixed bottom-0 left-0 right-0 z-40 border-t border-app bg-surface pb-[env(safe-area-inset-bottom)]">
      <ul className="grid" style={{ gridTemplateColumns: `repeat(${pillars.length}, minmax(0, 1fr))` }}>
        {pillars.map((row) => {
          const Icon = row.section.icon;
          const isActive = active === row.section.key;
          const count = row.section.key === 'work' && pending ? pending : 0;
          return (
            <li key={row.section.key} className="min-w-0">
              <button type="button" onClick={() => router.push(businessSectionHref(businessId, row))}
                aria-current={isActive ? 'page' : undefined} aria-label={count ? `${row.section.barLabel}, ${count} new` : undefined}
                data-testid={`business-tab-${row.section.key}`}
                className={`relative flex w-full flex-col items-center gap-0.5 py-2 text-[11px] font-medium leading-none transition-colors ${
                  isActive ? 'text-violet-700 dark:text-violet-300' : 'text-app-text-secondary'
                }`}>
                <Icon className="h-6 w-6" strokeWidth={isActive ? 2.25 : 1.75} aria-hidden />
                <span className="-mb-0.5 max-w-full truncate px-0.5 pb-0.5">{row.section.barLabel ?? row.section.label}</span>
                {count > 0 && (
                  <span aria-hidden className="absolute left-1/2 top-0.5 ml-1 min-w-[18px] rounded-full border-2 border-app-surface bg-red-600 px-1 text-center text-[10px] font-bold leading-[14px] text-white">
                    {count > 99 ? '99+' : count}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
