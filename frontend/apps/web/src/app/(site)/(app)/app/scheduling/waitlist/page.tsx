"use client";

// The host can review a real opening for one person before sending a notice.

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useOwnerRouter } from "@/components/scheduling/OwnerLink";
import { Eye, Plus, Users } from "lucide-react";
import * as api from "@pantopus/api";
import type { EventType, SchedulingOwnerRef, WaitlistEntry } from "@pantopus/types";
import { ShimmerBlock } from "@/components/ui/Shimmer";
import ErrorState from "@/components/ui/ErrorState";
import { ownerFromQuery, ownerKey } from "@/components/scheduling/bookings/owners";
import { pillarForOwner } from "@/components/scheduling/pillarTokens";
import WaitlistManager from "@/components/scheduling/bookings-extras/WaitlistManager";
import WaitlistJoinSheet from "@/components/scheduling/bookings-extras/WaitlistJoinSheet";
import {
  FilterChip,
  PillarBadge,
} from "@/components/scheduling/bookings-extras/ui";

const NEW_EVENT_TYPE = "/app/scheduling/event-types/new";

export default function WaitlistPage() {
  const searchParams = useSearchParams();
  // Honor owner context from the URL (?ot=&oid=); defaults to personal.
  const ownerType = searchParams?.get("ot") ?? null;
  const ownerId = searchParams?.get("oid") ?? null;
  const owner = useMemo(
    () =>
      ownerFromQuery((k) =>
        k === "ot" ? ownerType : k === "oid" ? ownerId : null,
      ),
    [ownerType, ownerId],
  );
  // QueryProvider resets on account changes. Do the same for a change of calendar.
  return <OwnerWaitlist key={ownerKey(owner)} owner={owner} />;
}

function OwnerWaitlist({ owner }: { owner: SchedulingOwnerRef }) {
  const router = useOwnerRouter();
  const pillar = pillarForOwner(owner.ownerType);

  const [phase, setPhase] = useState<"loading" | "error" | "ready">("loading");
  const [eventTypes, setEventTypes] = useState<EventType[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [wlPhase, setWlPhase] = useState<"loading" | "error" | "ready">(
    "loading",
  );
  const [waitlist, setWaitlist] = useState<WaitlistEntry[]>([]);
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    if (phase !== "loading") return;
    let alive = true;
    api.scheduling
      .listEventTypes(owner)
      .then((res) => {
        if (!alive) return;
        const ets = (res.eventTypes ?? []).filter((e) => e.is_active);
        setEventTypes(ets);
        setSelectedId(ets[0]?.id ?? null);
        setPhase("ready");
      })
      .catch(() => {
        if (alive) setPhase("error");
      });
    return () => {
      alive = false;
    };
  }, [owner, phase]);

  useEffect(() => {
    if (!selectedId || wlPhase !== "loading") return;
    let alive = true;
    api.scheduling.getEventTypeWaitlist(selectedId, owner)
      .then((res) => {
        if (!alive) return;
        setWaitlist(res.waitlist ?? []);
        setWlPhase("ready");
      })
      .catch(() => {
        if (alive) setWlPhase("error");
      });
    return () => { alive = false; };
  }, [selectedId, owner, wlPhase]);

  const selected = eventTypes.find((e) => e.id === selectedId) ?? null;

  const refresh = () => setWlPhase("loading");

  return (
    <div>
      <header className="mb-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="mb-2">
              <PillarBadge pillar={pillar} />
            </div>
            <h1 className="text-xl font-bold text-app-text">Waitlist</h1>
            <p className="mt-0.5 text-sm text-app-text-secondary">
              Check an opening before inviting someone. They decide whether to book.
            </p>
          </div>
          {selected && (
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-app-border bg-app-surface px-3.5 py-2 text-sm font-semibold text-app-text transition hover:bg-app-hover"
            >
              <Eye className="h-4 w-4" aria-hidden />
              Preview invitee view
            </button>
          )}
        </div>
      </header>

      {phase === "loading" && (
        <div className="flex flex-col gap-3">
          <ShimmerBlock className="h-9 w-full rounded-full" />
          {[0, 1, 2].map((i) => (
            <ShimmerBlock key={i} className="h-16 rounded-xl" />
          ))}
        </div>
      )}

      {phase === "error" && (
        <ErrorState
          message="We couldn't load your event types."
          onRetry={() => setPhase("loading")}
        />
      )}

      {phase === "ready" && eventTypes.length === 0 && (
        <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
          <span className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-primary-50 text-primary-600">
            <Users className="h-7 w-7" strokeWidth={1.7} aria-hidden />
          </span>
          <h2 className="mb-1.5 text-base font-semibold text-app-text">
            No event types yet
          </h2>
          <p className="mb-5 max-w-xs text-sm text-app-text-secondary">
            Create an event type with limited seats so people can join a
            waitlist when it’s full.
          </p>
          <button
            type="button"
            onClick={() => router.push(NEW_EVENT_TYPE)}
            className="inline-flex items-center gap-2 rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-primary-700"
          >
            <Plus className="h-4 w-4" aria-hidden />
            New event type
          </button>
        </div>
      )}

      {phase === "ready" && eventTypes.length > 0 && (
        <>
          {/* Event-type picker */}
          <div className="mb-5 -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
            {eventTypes.map((et) => (
              <FilterChip
                key={et.id}
                label={et.name}
                active={selectedId === et.id}
                onClick={() => {
                  if (selectedId === et.id) return;
                  setWlPhase("loading");
                  setSelectedId(et.id);
                }}
              />
            ))}
          </div>

          {wlPhase === "loading" && (
            <div className="flex flex-col gap-2">
              {[0, 1, 2].map((i) => (
                <ShimmerBlock key={i} className="h-16 rounded-xl" />
              ))}
            </div>
          )}

          {wlPhase === "error" && selectedId && (
            <ErrorState
              message="We couldn't load this waitlist."
              onRetry={refresh}
            />
          )}

          {wlPhase === "ready" && selected && (
            <WaitlistManager
              key={selected.id}
              owner={owner}
              pillar={pillar}
              eventTypeName={selected.name}
              waitlist={waitlist.filter((row) => row.event_type_id === selected.id)}
              onRefresh={refresh}
              seats={selected.seat_cap ?? 1}
            />
          )}
        </>
      )}

      <WaitlistJoinSheet
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        eventTypeName={selected?.name}
        service={selected ?? undefined}
        pillar={pillar}
        preview
      />
    </div>
  );
}
