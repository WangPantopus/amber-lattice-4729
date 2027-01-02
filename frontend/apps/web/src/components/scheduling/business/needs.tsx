"use client";

// What a service needs of the business's rooms and equipment: the choice itself, used by a service's booking sheet and by
// its editor, and the visits that stand in the way of a change. What there is, how many, and every refusal are the
// server's; customers never see any of it.

import { useState } from "react";
import Link from "next/link";
import * as api from "@pantopus/api";
import type {
  SchedulingOwnerRef,
  ServiceNeeds,
  VisitInTheWay,
} from "@pantopus/types";
import BottomSheet from "@/components/ui/BottomSheet";
import { toast } from "@/components/ui/toast-store";
import { decodeError } from "@/components/scheduling/decodeError";
import { schedulingHref } from "@/components/scheduling/schedulingOwner";
import { PrimaryButton, Stepper } from "./ui";

export const RESOURCES_PATH = "/app/scheduling/business/resources";

type Need = ServiceNeeds["needs"][number];

/**
 * What is chosen; null while nobody has chosen yet. A service that moved to another place starts there: saving something
 * else about it must not say "nothing" for its business, or customers would book it without its room.
 */
export type NeedsChoice = Need[] | null;
export const chosenNeeds = (needs: ServiceNeeds | null | undefined): NeedsChoice =>
  needs?.moved ? null : (needs?.needs ?? []);

/** "Room 1, 2 × Chair", or what to show for nothing. */
export function needsSummary(needs: ServiceNeeds): string {
  if (needs.moved) return "Choose again: it’s done at another place now";
  const names = needs.needs.flatMap((need) => {
    const name = needs.resources.find((one) => one.id === need.id)?.name;
    return name ? [need.count > 1 ? `${need.count} × ${name}` : name] : [];
  });
  return names.join(", ") || "Nothing";
}

/** The visits a refusal named, if it named any. */
export function visitsOf(error: unknown): VisitInTheWay[] {
  const visits = (error as { data?: { visits?: VisitInTheWay[] } } | null)?.data
    ?.visits;
  return Array.isArray(visits) ? visits : [];
}

/** Each visit in the way, to open in a new tab: what was being changed here stays. */
export function VisitsInTheWay({
  visits,
  owner,
}: {
  visits: VisitInTheWay[];
  owner: SchedulingOwnerRef;
}) {
  if (!visits.length) return null;
  return (
    <ul
      className="mt-1.5 max-h-40 space-y-1 overflow-y-auto text-sm"
      data-testid="visits-in-the-way"
    >
      {visits.map((visit) => (
        <li key={visit.id}>
          <Link
            href={schedulingHref(`/app/scheduling/bookings/${visit.id}`, owner)}
            target="_blank"
            className="font-semibold text-app-link underline"
          >
            {visit.when}
            {visit.service ? ` · ${visit.service}` : ""}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** How many visits (or classes) what there is allows at once, when that is what limits them. */
function atOnce(
  needs: ServiceNeeds,
  value: Need[],
  isClass: boolean,
): string | null {
  const most = Math.min(
    ...value.map((need) => {
      const one = needs.resources.find((r) => r.id === need.id);
      return one ? Math.floor(one.count / need.count) : 0;
    }),
  );
  if (!Number.isFinite(most) || most < 1) return null;
  return most === 1
    ? `One ${isClass ? "class" : "visit"} at a time, even when more people are free.`
    : `Up to ${most} ${isClass ? "classes" : "visits"} at the same time, even when more people are free.`;
}

export function NeedsPicker({
  needs,
  value,
  onChange,
  owner,
  isClass = false,
  disabled,
}: {
  needs: ServiceNeeds;
  value: NeedsChoice;
  onChange: (next: NeedsChoice) => void;
  owner: SchedulingOwnerRef;
  /** Several people share one start: its words say "class". */
  isClass?: boolean;
  disabled?: boolean;
}) {
  const chosen = value ?? [];
  const place = needs.resources.find((one) => one.id === chosen[0]?.id)
    ?.location_id;
  const note = chosen.length ? atOnce(needs, chosen, isClass) : null;
  const add = (
    <Link
      href={schedulingHref(RESOURCES_PATH, owner)}
      className="inline-block text-sm font-semibold text-app-business hover:underline"
    >
      {needs.resources.length ? "Rooms & equipment" : "Add a room or equipment"}
    </Link>
  );
  if (!needs.available)
    return (
      <p className="text-xs text-app-text-secondary">{needs.why_not}</p>
    );
  return (
    <div className="space-y-1.5" data-testid="needs-picker">
      {needs.moved && (
        <p role="status" className="text-sm text-app-warning">
          This service is done at another place now. Choose what it needs there,
          or “Nothing at this place”, and save. Until then customers see no times.
        </p>
      )}
      {needs.resources.map((one) => {
        const need = chosen.find((n) => n.id === one.id);
        const elsewhere = Boolean(place && place !== one.location_id);
        return (
          <div key={one.id} className="flex min-h-9 items-center gap-3">
            <label className="flex min-w-0 flex-1 items-center gap-2.5 text-sm text-app-text">
              <input
                type="checkbox"
                checked={Boolean(need)}
                disabled={disabled || (elsewhere && !need)}
                onChange={(e) => {
                  const rest = chosen.filter((n) => n.id !== one.id);
                  if (e.target.checked)
                    onChange([...rest, { id: one.id, count: 1 }]);
                  // Taking back the last one isn't saying "nothing" for the new place: that has its own line.
                  else onChange(needs.moved && !rest.length ? null : rest);
                }}
                className="h-4 w-4 shrink-0 accent-violet-600"
              />
              <span className="min-w-0">
                <span className="block break-words">{one.name}</span>
                {(one.count > 1 || one.place) && (
                  <span className="block text-xs text-app-text-secondary">
                    {[one.place, one.count > 1 ? `You have ${one.count}` : ""]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                )}
              </span>
            </label>
            {need && one.count > 1 && (
              <Stepper
                value={need.count}
                min={1}
                max={one.count}
                disabled={disabled}
                ariaLabel={`How many of ${one.name} each ${isClass ? "class" : "visit"} needs`}
                onChange={(count) =>
                  onChange(
                    chosen.map((n) => (n.id === one.id ? { ...n, count } : n)),
                  )
                }
              />
            )}
          </div>
        );
      })}
      {needs.moved && (
        <label className="flex min-h-9 items-center gap-2.5 text-sm text-app-text">
          <input
            type="checkbox"
            checked={value?.length === 0}
            disabled={disabled}
            onChange={(e) => onChange(e.target.checked ? [] : null)}
            className="h-4 w-4 shrink-0 accent-violet-600"
            data-testid="needs-nothing"
          />
          Nothing at this place
        </label>
      )}
      <p className="text-xs text-app-text-secondary">
        {note ? `${note} ` : ""}
        {needs.resources.length
          ? "People see a time only when everything chosen is free. They never see why it isn’t."
          : "If this service needs a room, a chair or a tool you have only so many of, people see only the times it is free."}
      </p>
      {add}
    </div>
  );
}

/** "What it needs" for one service, saved on its own. */
export function NeedsSheet({
  eventTypeId,
  owner,
  needs,
  isClass,
  locked,
  onClose,
  onSaved,
}: {
  eventTypeId: string;
  owner: SchedulingOwnerRef;
  needs: ServiceNeeds;
  isClass: boolean;
  locked: boolean;
  onClose: () => void;
  onSaved: (next: ServiceNeeds) => void;
}) {
  const [value, setValue] = useState(() => chosenNeeds(needs));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{
    message: string;
    visits: VisitInTheWay[];
  } | null>(null);
  const changed =
    value !== null && JSON.stringify(value) !== JSON.stringify(chosenNeeds(needs));

  const save = async () => {
    if (!value) return;
    setBusy(true);
    setProblem(null);
    try {
      const saved = await api.scheduling.setServiceNeeds(
        eventTypeId,
        value,
        owner,
      );
      toast.success("Saved", 1500);
      onSaved(saved.needs);
    } catch (error) {
      setProblem({
        message: decodeError(error).message,
        visits: visitsOf(error),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      open
      onClose={() => {
        if (!busy) onClose();
      }}
      title="What it needs"
      footer={
        locked || !needs.available ? undefined : (
          <div className="space-y-2">
            {problem && (
              <div role="alert" className="text-sm text-app-error">
                {problem.message}
                <VisitsInTheWay visits={problem.visits} owner={owner} />
              </div>
            )}
            <PrimaryButton
              onClick={() => void save()}
              disabled={!changed}
              loading={busy}
            >
              Save
            </PrimaryButton>
          </div>
        )
      }
    >
      {locked && (
        <p className="mb-2 text-sm text-app-text-secondary">
          Your role can see this but not change it.
        </p>
      )}
      <NeedsPicker
        needs={needs}
        value={value}
        onChange={(next) => {
          setProblem(null);
          setValue(next);
        }}
        owner={owner}
        isClass={isClass}
        disabled={locked || busy}
      />
    </BottomSheet>
  );
}
