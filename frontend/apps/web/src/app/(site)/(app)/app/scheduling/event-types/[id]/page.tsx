"use client";

// W2 — Event Types · B2 editor route. `new` → create mode; a UUID → edit mode.
// The editor uses useSearchParams (?duration template preset), so it sits inside
// a Suspense boundary per the Next 15 app-router requirement.

import { Suspense, useEffect } from "react";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { businessAccessQuery } from "@/components/business/useBusinessData";
import { useOwnerRouter } from "@/components/scheduling/OwnerLink";
import { useSchedulingOwner } from "@/components/scheduling/SchedulingOwnerProvider";
import EventTypeForm from "@/components/scheduling/event-types/EventTypeForm";
import { ShimmerBlock } from "@/components/ui/Shimmer";

export default function EventTypeEditorPage() {
  const params = useParams<{ id: string }>();
  const raw = params?.id;
  const id = Array.isArray(raw) ? raw[0] : (raw ?? "new");
  // Making a service for a business needs catalog.edit. Without it the list, which says so, instead of a whole form
  // the server refuses at the end.
  const router = useOwnerRouter();
  const owner = useSchedulingOwner();
  const businessId = id === "new" && owner.ownerType === "business" ? (owner.ownerId ?? null) : null;
  const { data: access } = useQuery({ ...businessAccessQuery(businessId ?? ""), enabled: !!businessId });
  const mayNot = !!businessId && !!access && !(access.isOwner || access.permissions.includes("catalog.edit"));
  useEffect(() => {
    if (mayNot) router.replace("/app/scheduling/event-types");
  }, [mayNot, router]);
  if (mayNot) return <EditorFallback />;

  return (
    <Suspense fallback={<EditorFallback />}>
      <EventTypeForm id={id} />
    </Suspense>
  );
}

function EditorFallback() {
  return (
    <div className="flex flex-col gap-3">
      <ShimmerBlock className="h-9 w-48 rounded-lg" />
      {[0, 1, 2].map((i) => (
        <ShimmerBlock key={i} className="h-36 rounded-2xl" />
      ))}
    </div>
  );
}
