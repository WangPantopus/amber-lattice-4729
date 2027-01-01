"use client";

// Keep the retained invoice, package and payment tools reachable while
// hiding navigation to scheduling features outside the current launch scope.

import { useEffect, useMemo, useRef, type ReactNode } from "react";
import Link from "@/components/scheduling/OwnerLink";
import { usePathname, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { isLaunchCutPath } from "@/lib/featureFlags";
import {
  BarChart3,
  Bell,
  Boxes,
  Briefcase,
  CalendarCheck,
  CalendarClock,
  CalendarPlus,
  Clock,
  CreditCard,
  FileText,
  Inbox,
  LayoutDashboard,
  Link2,
  Package,
  Radio,
  Search,
  Users,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  SchedulingOwnerProvider,
  useSchedulingOwner,
} from "@/components/scheduling/SchedulingOwnerProvider";
import { ownerFromQuery } from "@/components/scheduling/bookings/owners";
import { businessAccessQuery } from "@/components/business/useBusinessData";
import {
  pillarTokens,
  pillarForOwner,
} from "@/components/scheduling/pillarTokens";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** What a business's team member needs for this page to be of any use; the server refuses its changes without it. */
  needs?: "bookings.manage" | "catalog.edit" | "finance.view" | "owner";
}

interface NavSection {
  title: string;
  items: NavItem[];
}

const BASE = "/app/scheduling";

const SECTIONS: NavSection[] = [
  {
    title: "Overview",
    items: [
      { href: BASE, label: "Hub", icon: LayoutDashboard },
      { href: `${BASE}/booking-page`, label: "Booking page", icon: Link2, needs: "bookings.manage" },
      {
        href: `${BASE}/event-types`,
        label: "Event types",
        icon: CalendarClock,
      },
      { href: `${BASE}/availability`, label: "Availability", icon: Clock },
    ],
  },
  {
    title: "Bookings",
    items: [
      { href: `${BASE}/bookings`, label: "Bookings", icon: Inbox },
      { href: `${BASE}/bookings/search`, label: "Search", icon: Search },
      { href: `${BASE}/waitlist`, label: "Waitlist", icon: Users },
      {
        href: `${BASE}/my-bookings`,
        label: "My bookings",
        icon: CalendarCheck,
      },
    ],
  },
  {
    title: "Business",
    items: [
      { href: `${BASE}/business`, label: "Business", icon: Briefcase },
      { href: `${BASE}/payments`, label: "Payments", icon: CreditCard, needs: "owner" },
      { href: `${BASE}/packages`, label: "Packages", icon: Package, needs: "catalog.edit" },
      { href: `${BASE}/invoices`, label: "Invoices", icon: FileText, needs: "finance.view" },
      { href: `${BASE}/my-packages`, label: "My packages", icon: Boxes },
    ],
  },
  {
    title: "Automation",
    items: [
      { href: `${BASE}/reminders`, label: "Reminders", icon: Bell, needs: "bookings.manage" },
      // Workflows and Templates stay hidden until something sends them:
      // nothing runs a saved workflow or sends a template yet.
      { href: `${BASE}/insights`, label: "Insights", icon: BarChart3 },
    ],
  },
  {
    title: "Settings",
    items: [
      {
        href: `${BASE}/connected-calendars`,
        label: "Connected calendars",
        icon: CalendarPlus,
      },
      { href: `${BASE}/settings/channels`, label: "Channels", icon: Radio },
    ],
  },
];

function isActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  if (href === BASE) return pathname === BASE;
  // Search is a row of its own under Bookings' address: only one of the two is the page.
  if (href === `${BASE}/bookings` && pathname.startsWith(`${BASE}/bookings/search`)) return false;
  return pathname === href || pathname.startsWith(`${href}/`);
}

function SchedulingNav() {
  const pathname = usePathname();
  const owner = useSchedulingOwner();
  const tk = pillarTokens(pillarForOwner(owner.ownerType));
  const businessId = owner.ownerType === "business" ? owner.ownerId ?? "" : "";
  const { data: access } = useQuery({ ...businessAccessQuery(businessId), enabled: !!businessId });
  const may = (item: NavItem) =>
    !item.needs || !businessId || !access || access.isOwner || (item.needs !== "owner" && access.permissions.includes(item.needs));
  // On a phone the rows are one strip: it shows the page you are on, however far along that is.
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = strip.current, here = row?.querySelector('[aria-current="page"]');
    if (!row || !here || row.scrollWidth <= row.clientWidth) return;
    const a = row.getBoundingClientRect(), b = here.getBoundingClientRect();
    row.scrollLeft += b.left - a.left - (a.width - b.width) / 2;
  }, [pathname, access]);

  return (
    <nav aria-label="Scheduling" className="lg:w-60 lg:shrink-0">
      <div className="mb-4 hidden lg:block">
        <h2 className="text-lg font-bold text-app-text-strong">Scheduling</h2>
      </div>

      {/* Mobile: horizontal scroll. Desktop: stacked sections. */}
      <div ref={strip} className="-mx-1 flex gap-1 overflow-x-auto pb-2 lg:mx-0 lg:flex-col lg:gap-0 lg:overflow-visible lg:pb-0">
        {SECTIONS.map((section) => ({ ...section, items: section.items.filter((item) => !isLaunchCutPath(item.href) && may(item)) }))
          .filter((section) => section.items.length > 0)
          .map((section) => (
          <div key={section.title} className="contents lg:block lg:mb-4">
            <p className="hidden lg:mb-1 lg:block lg:px-2 lg:text-[11px] lg:font-semibold lg:uppercase lg:tracking-wide lg:text-app-text-muted">
              {section.title}
            </p>
            {section.items.map((item) => {
              const active = isActive(pathname, item.href);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={clsx(
                    "flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors lg:w-full",
                    active
                      ? clsx(tk.bgSoft, tk.text)
                      : "text-app-text-secondary hover:bg-app-hover hover:text-app-text",
                  )}
                  aria-current={active ? "page" : undefined}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden />
                  {item.label}
                </Link>
              );
            })}
          </div>
        ))}
      </div>
    </nav>
  );
}

export default function SchedulingLayout({
  children,
}: {
  children: ReactNode;
}) {
  // Whose pages these are: the business (or home) the address names, else the person's own.
  const params = useSearchParams();
  const ot = params?.get("ot") ?? null;
  const oid = params?.get("oid") ?? null;
  const owner = useMemo(
    () => ownerFromQuery((key) => (key === "ot" ? ot : oid)),
    [ot, oid],
  );
  return (
    <SchedulingOwnerProvider owner={owner}>
      <div className="mx-auto max-w-6xl px-4 py-6 lg:flex lg:gap-8">
        <SchedulingNav />
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </SchedulingOwnerProvider>
  );
}
