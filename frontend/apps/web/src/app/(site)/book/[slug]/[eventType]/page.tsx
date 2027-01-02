// C6 — Date + time slot picker for a chosen event type (public, no auth).
// Server component for SEO + generateMetadata; the interactive picker (calendar,
// timezone C7, no-availability C8) is the client PublicSlotPicker wrapping the
// W0 SlotPicker. Picking a slot hands off to W6 via the …/confirm route.

import type { Metadata } from "next";
import { dateFromToday, readFinishBy, type FinishParams } from "@/components/quotes/zonedTime";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import type { PublicBookingPage } from "@pantopus/types";
import {
  buildBookingEventPath,
  buildBookingPagePath,
} from "@pantopus/utils";
import {
  absoluteMediaUrl,
  buildShareMetadata,
  fetchPublicBooking,
  fetchPublicEventType,
  readFailed,
  summarizeText,
} from "@/lib/publicShare";
import {
  PausedView,
  UnavailableView,
  pillarForOwner,
} from "@/components/scheduling";
import { bookableHere, type PublicEventTypeWithQuestions } from "@/components/scheduling/public/confirm/confirmUtils";
import OtherWays from "@/components/scheduling/public/OtherWays";
import {
  PublicErrorState,
  PublicSlotPicker,
  hostNameFrom,
} from "@/components/scheduling/public/discovery";

type RouteParams = { slug: string; eventType: string };
type DayParams = { preferredDay?: string | string[]; slot?: string; opening?: string };

// A suggested work day belongs to the provider's calendar. It never describes an instant or a held slot.
function preferredDayFor({ preferredDay: day, slot, opening }: DayParams, zone?: string | null) {
  if (!zone || slot !== undefined || opening !== undefined || typeof day !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const at = Date.parse(day);
  if (!Number.isFinite(at) || new Date(at).toISOString().slice(0, 10) !== day) return null;
  try {
    // Never substitute the server clock if a provider's time zone is invalid.
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    const today = dateFromToday(0, zone);
    // Two years is the largest service horizon. The slots read enforces the actual, often shorter one.
    return day >= today && at - Date.parse(today) <= 730 * 86_400_000 ? day : null;
  } catch {
    return null;
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<RouteParams>;
}): Promise<Metadata> {
  const { slug, eventType } = await params;
  const result = await fetchPublicBooking(slug);
  const data = result.data as PublicBookingPage | null;

  // Only the public menu can authorize a preview. A direct link may be unlisted.
  const et = data?.status === "active" && data.page?.slug === slug && Array.isArray(data.eventTypes)
    ? data.eventTypes.find((e) => e.slug === eventType) : null;
  if (!data || !et) {
    return {
      title: "Pick a time | Pantopus",
      description: null,
      robots: { index: false, follow: false },
      referrer: "no-referrer",
    };
  }

  const host = hostNameFrom(data.page.title, "a Pantopus host");
  return buildShareMetadata({
    title: `${et.name} with ${host}`,
    description: summarizeText(
      et.description || data.page.intro,
      160,
      `Pick a time to meet with ${host}.`,
    ),
    path: buildBookingEventPath(slug, eventType),
    image: absoluteMediaUrl(data.page.avatar_url),
    // The phone apps don't open booking links.
    smartBanner: false,
  });
}

export default async function PublicSlotPickerPage({
  params,
  searchParams,
}: {
  params: Promise<RouteParams>;
  searchParams: Promise<DayParams & { host?: string | string[]; minutes?: string | string[] } & FinishParams>;
}) {
  const { slug, eventType } = await params;
  const query = await searchParams;
  const { host: requestedHost } = query;
  if (requestedHost !== undefined) {
    const namedTime = query.opening !== undefined || query.minutes !== undefined;
    const exact = typeof query.opening === "string" && typeof query.minutes === "string"
      && /^\d{1,4}$/.test(query.minutes)
      && Object.keys(query).every((key) => ["host", "opening", "minutes"].includes(key));
    // Next returns repeated parameters as arrays. A malformed provider choice must never open as Anyone.
    if (typeof requestedHost !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(requestedHost)
      || (namedTime && !exact)) {
      return <UnavailableView title="Check this booking link" message="Open the original link to check the provider and time." />;
    }
  }
  const finish = readFinishBy(query);
  const result = await fetchPublicBooking(slug);
  const data = result.data as PublicBookingPage | null;

  if (!data?.page || data.page.slug !== slug) {
    if (readFailed(result.status)) return <PublicErrorState status={result.status} />;
    return (
      <UnavailableView
        title="This link isn't available"
        message="It may have been turned off or moved. Double-check the link with whoever sent it."
      >
        <OtherWays slug={slug} eventType={eventType} />
      </UnavailableView>
    );
  }

  const page = data.page;
  const preferredDay = page.owner_type === "business" ? preferredDayFor(query, page.timezone) : null;
  const pillar = pillarForOwner(page.owner_type);
  const host = hostNameFrom(page.title, "this host");

  if (data.status !== "active" && data.status !== "paused") {
    return (
      <UnavailableView
        title="This link isn't available"
        message="It may have been turned off or moved. Double-check the link with whoever sent it."
        pillar={pillar}
      >
        <OtherWays slug={slug} eventType={eventType} />
      </UnavailableView>
    );
  }

  if (data.status === "paused") {
    return (
      <PausedView
        title="This page isn't taking bookings right now"
        message={`Check back later, or reach out to ${host} directly.`}
        pillar={pillar}
      >
        <OtherWays slug={slug} eventType={eventType} />
      </PausedView>
    );
  }

  if (!Array.isArray(data.eventTypes)) return <PublicErrorState />;
  const listed = data.eventTypes.find((e) => e.slug === eventType);
  let et = listed;
  if (!listed) {
    // Unlisted services are absent from the menu. Resolve only this exact link.
    const detail = await fetchPublicEventType(slug, eventType);
    if (readFailed(detail.status)) return <PublicErrorState status={detail.status} />;
    const direct = detail.data as (PublicEventTypeWithQuestions & { hosts?: unknown }) | null;
    if (direct?.id && direct.slug === eventType) {
      // The active service includes its question list, even when empty. A paused read omits it.
      if (!Array.isArray(direct.questions)) return <PublicErrorState />;
      const { questions: _questions, hosts: _hosts, ...service } = direct;
      et = service;
    }
  }
  if (!et) {
    return (
      <UnavailableView
        title="This time isn't available"
        message="This booking option may have been removed. Try picking another from the host's page."
        pillar={pillar}
      >
        <OtherWays slug={slug} eventType={eventType} />
      </UnavailableView>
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

  return (
    <div className="mx-auto w-full max-w-md">
      <div className="flex h-12 items-center border-b border-app-border bg-app-surface px-2">
        <Link
          href={buildBookingPagePath(slug)}
          aria-label="Back to the booking page"
          className="flex h-9 w-9 items-center justify-center rounded-lg text-app-text hover:bg-app-hover"
        >
          <ChevronLeft className="h-5 w-5" aria-hidden />
        </Link>
        <h1 className="flex-1 text-center text-[15px] font-semibold text-app-text">
          Pick a time
        </h1>
        <span className="h-9 w-9" aria-hidden />
      </div>

      <div className="px-4 py-3">
        <PublicSlotPicker
          key={JSON.stringify([et.id, Boolean(listed), requestedHost, preferredDay, finish])}
          listed={Boolean(listed)}
          initialFinish={finish}
          preferredDay={preferredDay}
          requestedHost={requestedHost?.toLowerCase() ?? null}
          placeTimezone={page.timezone}
          slug={slug}
          eventTypeSlug={eventType}
          eventType={et}
          hostName={host}
          pillar={pillar}
        />
      </div>
    </div>
  );
}
