// W15 · G10 — Buy Package (public / customer). Server component for SEO +
// generateMetadata (fetchPublicBooking gives the host identity, pillar, and
// cancellation policy). The interactive checkout is the client BuyPackage.
//
// The package comes from the server (GET /api/public/book/:slug/packages/:id), at
// today's price: never from the link, which may be older than the last price
// change. What is shown is sent with the purchase, and the server refuses another
// price. Everything stays behind schedulingPaid.

import type { Metadata } from "next";
import type {
  PublicBookingPage,
  SchedulingOwnerRef,
  SchedulingOwnerType,
} from "@pantopus/types";
import { webFeatureFlags } from "@/lib/featureFlags";
import { fetchPublicBooking, fetchPublicPackage } from "@/lib/publicShare";
import { UnavailableView, pillarForOwner } from "@/components/scheduling";
import { BuyPackage } from "@/components/scheduling/packages";

type RouteParams = { slug: string; packageId: string };
type Search = {
  owner_type?: string;
  owner_id?: string;
};

function hostName(
  title: string | null | undefined,
  fallback = "this host",
): string {
  const t = String(title ?? "").trim();
  return t || fallback;
}

function ownerTypeOf(raw: string | undefined): SchedulingOwnerType {
  if (raw === "business") return "business";
  if (raw === "home") return "home";
  return "user";
}

function buildOwnerRef(
  ownerType: SchedulingOwnerType,
  ownerId: string | undefined,
): SchedulingOwnerRef {
  if (ownerType === "home" && ownerId) {
    return { ownerType: "home", homeId: ownerId };
  }
  if (ownerType === "business" && ownerId) {
    return { ownerType: "business", ownerId };
  }
  return { ownerType: "user" };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<RouteParams>;
}): Promise<Metadata> {
  const { slug, packageId } = await params;
  const [result, sold] = await Promise.all([fetchPublicBooking(slug), fetchPublicPackage(slug, packageId)]);
  const data = result.data as PublicBookingPage | null;
  const host = hostName(data?.page.title, "a Pantopus host");
  const name = sold.data?.name || "a session package";
  return {
    title: `Buy ${name} from ${host} | Pantopus`,
    description: "Prepay for a bundle of sessions and book any time.",
    robots: { index: false, follow: false },
  };
}

export default async function BuyPackagePage({
  params,
  searchParams,
}: {
  params: Promise<RouteParams>;
  searchParams: Promise<Search>;
}) {
  const [{ slug, packageId }, sp] = await Promise.all([params, searchParams]);

  if (!webFeatureFlags.schedulingPaid) {
    return (
      <UnavailableView
        title="Packages aren't available"
        message="This way of paying isn't enabled yet. Try booking directly instead."
      />
    );
  }

  const [result, sold] = await Promise.all([fetchPublicBooking(slug), fetchPublicPackage(slug, packageId)]);
  const data = result.data as PublicBookingPage | null;

  if (!data) {
    return (
      <UnavailableView
        title={
          result.status >= 500
            ? "Something went wrong"
            : "This link isn't available"
        }
        message="It may have been turned off or moved. Double-check the link with whoever sent it."
      />
    );
  }

  const page = data.page;
  const pillar = pillarForOwner(page.owner_type);
  const host = hostName(page.title);

  if (!sold.data) {
    return (
      <UnavailableView
        title={
          sold.status >= 500
            ? "Something went wrong"
            : "This package isn't available"
        }
        message={
          sold.status >= 500
            ? "We couldn't load this package. Please try again in a moment."
            : `${host} may have stopped selling it, or changed the link.`
        }
        pillar={pillar}
      />
    );
  }

  const ownerType = sp.owner_type
    ? ownerTypeOf(sp.owner_type)
    : page.owner_type;
  const ownerRef = buildOwnerRef(ownerType, sp.owner_id);

  const { name, sessions_count: sessionsCount, price_cents: priceCents, currency, event_type: eventType } = sold.data;
  const eligibleLabel = eventType?.name ?? "Any service from this host";

  // Not what a bank's page added on its way back: the next payment brings its own.
  const fromBank = ["payment_intent", "payment_intent_client_secret", "redirect_status"];
  const qs = new URLSearchParams(
    Object.entries(sp).filter(([k, v]) => v != null && !fromBank.includes(k)) as [string, string][],
  ).toString();
  const returnPath = `/book/${encodeURIComponent(slug)}/packages/${encodeURIComponent(packageId)}${qs ? `?${qs}` : ""}`;

  return (
    <BuyPackage
      packageId={packageId}
      ownerRef={ownerRef}
      name={name}
      sessionsCount={sessionsCount}
      priceCents={priceCents}
      currency={currency}
      ownerName={host}
      ownerSubtitle={page.tagline ?? null}
      pillar={pillar}
      eligibleLabel={eligibleLabel}
      policy={page.cancellation_policy}
      returnPath={returnPath}
    />
  );
}
