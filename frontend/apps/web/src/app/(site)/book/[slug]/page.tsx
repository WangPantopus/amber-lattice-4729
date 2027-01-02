// C5 — Booking landing / booker profile (public, no auth). Server component:
// the page shell is fetched server-side via fetchPublicBooking for SEO +
// generateMetadata (mirrors support-trains/[id]/page.tsx). Slots are fetched
// client-side later (C6). First-class page states are honored: not-found /
// unavailable → W0 UnavailableView; paused / no-event-types → the host profile
// stays visible with an inline state card; 5xx → retryable error.

import type { Metadata } from "next";
import { Moon, CalendarOff } from "lucide-react";
import type { PublicBookingPage } from "@pantopus/types";
import {
  buildBookingPagePath,
  buildBookingPageUrl,
} from "@pantopus/utils";
import {
  absoluteMediaUrl,
  buildShareMetadata,
  fetchPublicBooking,
  readFailed,
  summarizeText,
} from "@/lib/publicShare";
import { webFeatureFlags } from "@/lib/featureFlags";
import { UnavailableView, pillarForOwner } from "@/components/scheduling";
import { bookableHere } from "@/components/scheduling/public/confirm/confirmUtils";
import {
  BookerProfileHeader,
  EventTypeMenu,
  PackageMenu,
  ProfileStateCard,
  PublicBookingFooter,
  PublicErrorState,
  hostNameFrom,
} from "@/components/scheduling/public/discovery";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const result = await fetchPublicBooking(slug);
  const data = result.data as PublicBookingPage | null;

  // Couldn't be read: the page says so and can be tried again. It isn't called gone.
  if (!data && readFailed(result.status)) {
    return { title: "Book a time | Pantopus" };
  }
  if (!data) {
    return {
      title: "Booking page not available | Pantopus",
      description: "This booking link may have been turned off or moved.",
    };
  }

  const page = data.page;
  const name = hostNameFrom(page.title, "a Pantopus host");
  return buildShareMetadata({
    title: page.title ? `Book time with ${page.title}` : "Book a time",
    description: summarizeText(
      page.intro || page.tagline,
      160,
      `Pick a time to meet with ${name}.`,
    ),
    path: buildBookingPagePath(slug),
    image: absoluteMediaUrl(page.avatar_url),
    // The phone apps don't open booking links.
    smartBanner: false,
  });
}

export default async function PublicBookingLandingPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const result = await fetchPublicBooking(slug);
  const data = result.data as PublicBookingPage | null;

  // Hard failures: 5xx is retryable; anything else (404 etc.) = link gone.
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
  const name = hostNameFrom(page.title, "this host");

  if (data.status === "unavailable") {
    return (
      <UnavailableView
        title="This link isn't available"
        message="It may have been turned off or moved. Double-check the link with whoever sent it."
        pillar={pillar}
      />
    );
  }

  const eventTypes = Array.isArray(data.eventTypes) ? data.eventTypes : [];
  // What is paid to book is offered while the server takes the payment.
  const bookable = eventTypes.filter((et) => bookableHere(et, page.owner_type));
  const packages = webFeatureFlags.schedulingPaid ? (data.packages ?? []) : [];
  const isPaused = data.status === "paused";
  const isEmpty = !isPaused && eventTypes.length === 0;

  return (
    <div className="mx-auto w-full max-w-md pb-2">
      <BookerProfileHeader
        page={page}
        pillar={pillar}
        avatarUrl={absoluteMediaUrl(page.avatar_url)}
        pageUrl={buildBookingPageUrl(slug)}
      />

      {isPaused ? (
        <ProfileStateCard
          icon={Moon}
          title="This page isn't taking bookings right now"
          body={`Check back later, or reach out to ${name} directly.`}
        />
      ) : isEmpty ? (
        <ProfileStateCard
          icon={CalendarOff}
          title="No times are set up yet"
          body={`${name} hasn't added any availability. Check back soon.`}
          dashed
        />
      ) : bookable.length === 0 ? (
        <ProfileStateCard icon={CalendarOff} title="Nothing can be booked here yet" body={`Ask ${name} for a time instead.`} dashed />
      ) : (
        <EventTypeMenu slug={slug} eventTypes={bookable} pillar={pillar} />
      )}

      {!isPaused && packages.length > 0 && <PackageMenu slug={slug} packages={packages} />}

      <PublicBookingFooter />
    </div>
  );
}
