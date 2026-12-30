// W6 · D1 + D2 — the public confirm route (intake → review → checkout → create).
// W6 owns confirm/** ONLY; W5 owns the sibling [eventType]/page.tsx (slot picker)
// that hands off here with ?start&end&tz&duration. Server component for the shell
// + page-state handling (mirrors W5); the interactive ConfirmFlow is the client.
// noindex — a transient step; the canonical surface is the event page.

import type { Metadata } from "next";
import { fitsFinishBy, readFinishBy, writeFinishBy, type FinishParams } from "@/components/quotes/zonedTime";
import { redirect } from "next/navigation";
import { buildBookingEventPath } from "@pantopus/utils";
import type { PublicBookingPage, PublicBookingHost } from "@pantopus/types";
import { fetchPublicBooking, fetchPublicEventType, readFailed } from "@/lib/publicShare";
import {
  PausedView,
  UnavailableView,
  pillarForOwner,
} from "@/components/scheduling";
import { ConfirmFlow } from "@/components/scheduling/public/confirm";
import PublicErrorState from "@/components/scheduling/public/discovery/PublicErrorState";
import { bookableHere } from "@/components/scheduling/public/confirm/confirmUtils";
import type { PublicEventTypeWithQuestions } from "@/components/scheduling/public/confirm";

type RouteParams = { slug: string; eventType: string };
type Search = FinishParams & { start?: string; end?: string; tz?: string; duration?: string; coupon?: string; offer?: string; host?: string; source?: string };

function hostName(
  title: string | null | undefined,
  fallback = "this host",
): string {
  const t = String(title ?? "").trim();
  return t || fallback;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<RouteParams>;
}): Promise<Metadata> {
  const { slug, eventType } = await params;
  const result = await fetchPublicBooking(slug);
  const data = result.data as PublicBookingPage | null;
  const et = (data?.eventTypes ?? []).find((e) => e.slug === eventType);
  const host = hostName(data?.page.title, "a Pantopus host");
  return {
    title: et
      ? `Confirm your ${et.name} with ${host} | Pantopus`
      : "Confirm your booking | Pantopus",
    description: "Add your details and confirm your time.",
    robots: { index: false, follow: false },
  };
}

export default async function ConfirmPage({
  params,
  searchParams,
}: {
  params: Promise<RouteParams>;
  searchParams: Promise<Search>;
}) {
  const { slug, eventType } = await params;
  const sp = await searchParams;
  const [result, asked] = await Promise.all([fetchPublicBooking(slug), fetchPublicEventType(slug, eventType)]);
  const data = result.data as PublicBookingPage | null;

  // The host's questions couldn't be read: a form without them would book without the answers the host asked for.
  if (data && !asked.data && readFailed(asked.status)) return <PublicErrorState status={asked.status} />;

  if (!data) {
    if (readFailed(result.status)) return <PublicErrorState status={result.status} />;
    return (
      <UnavailableView
        title="This link isn't available"
        message="It may have been turned off or moved. Double-check the link with whoever sent it."
      />
    );
  }

  const page = data.page;
  const pillar = pillarForOwner(page.owner_type);
  const host = hostName(page.title);

  if (data.status === "unavailable") {
    return (
      <UnavailableView
        title="This link isn't available"
        message="It may have been turned off or moved. Double-check the link with whoever sent it."
        pillar={pillar}
      />
    );
  }

  if (data.status === "paused") {
    return (
      <PausedView
        title="This page isn't taking bookings right now"
        message={`Check back later, or reach out to ${host} directly.`}
        pillar={pillar}
      />
    );
  }

  const et = (data.eventTypes ?? []).find((e) => e.slug === eventType) as
    | PublicEventTypeWithQuestions
    | undefined;
  if (!et) {
    return (
      <UnavailableView
        title="This time isn't available"
        message="This booking option may have been removed. Try picking another from the host's page."
        pillar={pillar}
      />
    );
  }

  // Nobody holds a time here that the server won't take the payment for.
  if (!bookableHere(et, page.owner_type)) {
    return (
      <UnavailableView
        title="This can't be booked here yet"
        message={`Ask ${host} for a time instead.`}
        pillar={pillar}
      />
    );
  }

  // A saved link can outlast a provider assignment. Do not start intake
  // or reserve a coupon without knowing who the guest chose. The picker
  // checks the current roster and lets the guest explicitly change people.
  const hostId = typeof sp.host === "string" ? sp.host : null;
  const selected = hostId
    ? (asked.data as { hosts?: PublicBookingHost[] } | null)?.hosts?.find((h) => h.id === hostId)
    : null;
  const duration = Number(sp.duration);
  const finish = readFinishBy(sp);
  const start = Date.parse(sp.start ?? "");
  const end = Date.parse(sp.end ?? "");
  const outsideLimit = finish && (end - start !== duration * 60_000 || !fitsFinishBy(start, end, finish));
  if (outsideLimit || (sp.host !== undefined && !selected?.name?.trim())) {
    const params = new URLSearchParams();
    writeFinishBy(params, finish);
    if (hostId) params.set("host", hostId);
    if (sp.coupon && sp.offer) {
      params.set("coupon", sp.coupon);
      params.set("offer", sp.offer);
    }
    if (sp.source === "mcp_agent") params.set("source", sp.source);
    const path = buildBookingEventPath(slug, eventType);
    redirect(params.size ? path + "?" + params.toString() : path);
  }

  return (
    <ConfirmFlow
      slug={slug}
      eventTypeSlug={eventType}
      eventType={{ ...et, questions: (asked.data as PublicEventTypeWithQuestions | null)?.questions }}
      page={page}
      hostName={host}
      startAt={sp.start ?? null}
      endAt={sp.end ?? null}
      initialTz={sp.tz ?? page.timezone ?? ""}
      finish={finish}
      durationMin={Number.isFinite(duration) && duration > 0 ? duration : null}
      host={selected ? { id: selected.id, name: selected.name } : null}
      coupon={sp.coupon && sp.offer ? { redemptionId: sp.coupon, deliveryId: sp.offer } : null}
      source={sp.source === "mcp_agent" ? "mcp_agent" : null}
    />
  );
}
