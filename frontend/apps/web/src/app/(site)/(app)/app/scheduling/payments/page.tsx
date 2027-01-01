"use client";

// W14 · Scheduling Payments home — G6 (Stripe Connect & Tax) + G7 (Payouts &
// Earnings), scheduling-scoped. The entire surface sits behind
// webFeatureFlags.schedulingPaid (Stripe TEST mode) and themes to the business
// (violet) pillar. A person's own page has a segmented control, Setup ↔
// Earnings; the cancellation/refund policy editor (G14) is one tap away.
// Opened from a business it is that business's own payout account, the screen
// its Money opens: its bookings are paid into that one, not into the account of
// whoever is signed in.

import { Suspense, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { CalendarX2, ChevronRight, Lock, WalletCards } from "lucide-react";
import clsx from "clsx";
import { PaymentsTab } from "@/components/business/tabs";
import { businessAccessQuery } from "@/components/business/useBusinessData";
import { businessTabHref } from "@/components/business/workspaceTabs";
import BusinessOwnerBoundary from "@/components/scheduling/business/BusinessOwnerBoundary";
import OwnerLink from "@/components/scheduling/OwnerLink";
import { useSchedulingOwner } from "@/components/scheduling/SchedulingOwnerProvider";
import { ShimmerBlock } from "@/components/ui/Shimmer";
import { webFeatureFlags } from "@/lib/featureFlags";
import {
  PayoutsEarnings,
  SchedulingConnectPanel,
} from "@/components/scheduling/payments";

type Tab = "setup" | "earnings";

const TABS: Array<{ key: Tab; label: string }> = [
  { key: "setup", label: "Setup" },
  { key: "earnings", label: "Earnings" },
];

function PaymentsDisabled() {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      <span className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-app-business-bg text-app-business">
        <WalletCards className="h-7 w-7" strokeWidth={1.8} aria-hidden />
      </span>
      <h2 className="mb-1.5 text-base font-semibold text-app-text">
        Paid scheduling is turned off
      </h2>
      <p className="max-w-sm text-sm leading-relaxed text-app-text-secondary">
        Connecting Stripe, payouts, and priced bookings are disabled for this
        workspace. Turn on paid scheduling to set up payments.
      </p>
    </div>
  );
}

function BusinessPayments({ businessId }: { businessId: string }) {
  const { data: access, isError } = useQuery(businessAccessQuery(businessId));
  if (!access && !isError) return <ShimmerBlock className="h-40 rounded-xl" />;
  const seesMoney =
    !access || access.isOwner || access.permissions.includes("finance.view");
  return (
    <div className="space-y-4">
      {access && !access.isOwner ? (
        <p
          role="note"
          className="flex items-center gap-2 rounded-xl border border-app-border bg-app-surface px-4 py-3 text-sm text-app-text-secondary"
        >
          <Lock className="h-4 w-4 shrink-0" aria-hidden />
          Only the business&apos;s owner can open its payout account.
        </p>
      ) : (
        <PaymentsTab businessId={businessId} />
      )}
      {(!access || access.isOwner || access.permissions.includes("bookings.manage")) && (
        <OwnerLink
          href="/app/scheduling/payments/policy"
          data-testid="payments-policy"
          className="flex min-h-[44px] items-center gap-3 rounded-xl border border-app-border bg-app-surface px-4 py-3 transition hover:bg-app-hover"
        >
          <CalendarX2 className="h-5 w-5 shrink-0 text-app-business" strokeWidth={1.8} aria-hidden />
          <span className="flex-1 text-sm font-semibold text-app-text">Cancellation &amp; refund policy</span>
          <ChevronRight className="h-4 w-4 shrink-0 text-app-text-muted" aria-hidden />
        </OwnerLink>
      )}
      {seesMoney && (
        <Link
          href={businessTabHref(businessId, "money")}
          data-testid="payments-see-money"
          className="flex min-h-[44px] items-center gap-3 rounded-xl border border-app-border bg-app-surface px-4 py-3 transition hover:bg-app-hover"
        >
          <WalletCards
            className="h-5 w-5 shrink-0 text-app-business"
            strokeWidth={1.8}
            aria-hidden
          />
          <span className="flex-1 text-sm font-semibold text-app-text">
            See every payment in Money
          </span>
          <ChevronRight
            className="h-4 w-4 shrink-0 text-app-text-muted"
            aria-hidden
          />
        </Link>
      )}
    </div>
  );
}

function PaymentsContent() {
  const [tab, setTab] = useState<Tab>("setup");
  const owner = useSchedulingOwner();

  if (owner.ownerType === "business") {
    return (
      <div className="pb-8">
        <header className="mb-5">
          <h1 className="text-xl font-bold text-app-text">Payments</h1>
          <p className="mt-0.5 text-sm text-app-text-secondary">
            Connect Stripe to take booking payments. They are paid out to the
            business.
          </p>
        </header>
        <BusinessOwnerBoundary>
          {(business) => (
            <BusinessPayments
              key={business.ownerId}
              businessId={business.ownerId!}
            />
          )}
        </BusinessOwnerBoundary>
      </div>
    );
  }

  return (
    <div className="pb-8">
      <header className="mb-5">
        <h1 className="text-xl font-bold text-app-text">Payments</h1>
        <p className="mt-0.5 text-sm text-app-text-secondary">
          Connect Stripe to take booking payments, then track payouts and
          earnings.
        </p>
      </header>

      {/* Segmented control. */}
      <div
        role="tablist"
        aria-label="Payments sections"
        className="mb-5 inline-flex gap-1 rounded-lg bg-app-surface-sunken p-1"
      >
        {TABS.map((t) => {
          const active = t.key === tab;
          return (
            <button
              key={t.key}
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.key)}
              className={clsx(
                "rounded-md px-4 py-2 text-sm font-semibold transition-colors",
                active
                  ? "bg-app-surface text-app-business shadow-sm"
                  : "text-app-text-secondary hover:text-app-text",
              )}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {tab === "setup" ? (
        <SchedulingConnectPanel owner={owner} />
      ) : (
        <PayoutsEarnings owner={owner} />
      )}
    </div>
  );
}

export default function SchedulingPaymentsPage() {
  if (!webFeatureFlags.schedulingPaid) {
    return <PaymentsDisabled />;
  }
  return (
    <Suspense>
      <PaymentsContent />
    </Suspense>
  );
}
