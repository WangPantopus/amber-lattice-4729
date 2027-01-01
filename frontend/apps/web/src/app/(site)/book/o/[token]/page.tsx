// One-off / single-use booking link (/book/o/:token) — public, no auth.
// Server component: the eventType + link state are fetched server-side
// (fetchPublicOneOff). Expired / used links render the W0 expired state
// (D7); a live link renders the client OneOffLanding (W0 SlotPicker → intake →
// create; 409 + paid checkout handled there). The phone apps don't open these
// links, so nothing here sends people to them.

import type { Metadata } from "next";
import type { PublicOneOff } from "@pantopus/types";
import { fetchPublicOneOff, readFailed } from "@/lib/publicShare";
import PublicErrorState from "@/components/scheduling/public/discovery/PublicErrorState";
import {
  OneOffLanding,
  ResumeLinkBooking,
  StateRouter,
} from "@/components/scheduling/public/edge";

export const metadata: Metadata = {
  title: "Your invite · Pantopus",
  description: "A personal invite to book a time.",
  robots: { index: false, follow: false },
};

export default async function OneOffBookingPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const result = await fetchPublicOneOff(token);
  const data = result.data as PublicOneOff | null;

  if (!data && readFailed(result.status)) return <PublicErrorState status={result.status} />;

  // Invalid / expired / consumed single-use link → first-class expired state.
  if (!data || data.status === "expired" || data.error || !data.eventType) {
    return (
      <>
        <ResumeLinkBooking token={token} />
        <StateRouter
          state="expired"
          message={
            data?.message ||
            "This link is invalid, already used, or expired. Ask your host for a fresh one."
          }
        />
      </>
    );
  }

  return (
    <div>
      <OneOffLanding token={token} eventType={data.eventType} />
    </div>
  );
}
