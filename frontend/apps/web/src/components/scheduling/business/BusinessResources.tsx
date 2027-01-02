"use client";

// Rooms & equipment: what the business has only so many of (a room, chairs, a tool), how many and at which place. A
// service says what it needs in its own settings; then a time is offered only while that is free. Opened from Booking
// settings. Everything a change can't be made because of is the server's answer, with the visits to open.

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Armchair,
  Car,
  ChevronLeft,
  DoorOpen,
  Lock,
  Plus,
  Warehouse,
  Wrench,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import * as api from "@pantopus/api";
import type {
  BusinessResource,
  BusinessResourceList,
  SchedulingOwnerRef,
  VisitInTheWay,
} from "@pantopus/types";
import Link from "@/components/scheduling/OwnerLink";
import { SchedulingOwnerProvider } from "@/components/scheduling/SchedulingOwnerProvider";
import AccessNeeded from "@/components/scheduling/AccessNeeded";
import { decodeError } from "@/components/scheduling/decodeError";
import BottomSheet from "@/components/ui/BottomSheet";
import ErrorState from "@/components/ui/ErrorState";
import { confirmStore } from "@/components/ui/confirm-store";
import { toast } from "@/components/ui/toast-store";
import { useBusinessOwner } from "./owner";
import { VisitsInTheWay, visitsOf } from "./needs";
import {
  BusinessSwitcher,
  Card,
  Group,
  PrimaryButton,
  SettingRow,
  Skeleton,
  Stepper,
} from "./ui";

const ICON: Record<string, LucideIcon> = {
  room: DoorOpen,
  chair: Armchair,
  bay: Warehouse,
  equipment: Wrench,
  vehicle: Car,
};

export const resourcesKey = (businessId: string) =>
  ["business-resources", businessId] as const;

export default function BusinessResources() {
  const biz = useBusinessOwner();
  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <SchedulingOwnerProvider owner={biz.owner ?? undefined}>
            <Link
              href="/app/scheduling/business"
              aria-label="Back"
              className="flex h-8 w-8 items-center justify-center rounded-full text-app-text-secondary transition-colors hover:bg-app-hover"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden />
            </Link>
          </SchedulingOwnerProvider>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-app-business">
              Business
            </p>
            <h1 className="text-xl font-bold text-app-text">
              Rooms &amp; equipment
            </h1>
          </div>
        </div>
        <BusinessSwitcher
          options={biz.options}
          activeId={biz.active?.id ?? null}
          onChange={biz.setActiveId}
        />
      </div>
      {biz.loading ? (
        <Skeleton className="h-44 w-full rounded-2xl" />
      ) : biz.problem ? (
        <AccessNeeded
          problem={biz.problem}
          onRetry={biz.retry}
          above={biz.options.length > 0}
        />
      ) : !biz.owner?.ownerId ? (
        <Card>
          <p className="px-6 py-12 text-center text-sm text-app-text-secondary">
            Rooms and equipment belong to a business. Create or join one first.
          </p>
        </Card>
      ) : (
        <SchedulingOwnerProvider owner={biz.owner}>
          <ResourceList
            key={biz.owner.ownerId}
            owner={biz.owner}
            businessId={biz.owner.ownerId}
          />
        </SchedulingOwnerProvider>
      )}
    </div>
  );
}

function ResourceList({
  owner,
  businessId,
}: {
  owner: SchedulingOwnerRef;
  businessId: string;
}) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: resourcesKey(businessId),
    queryFn: () => api.scheduling.listBusinessResources(owner),
    staleTime: 0,
  });
  const [editing, setEditing] = useState<BusinessResource | "new" | null>(null);
  const list = query.data;

  if (!list)
    return query.isError ? (
      <ErrorState
        message={decodeError(query.error).message}
        onRetry={() => void query.refetch()}
      />
    ) : (
      <Skeleton className="h-44 w-full rounded-2xl" />
    );

  // By place, in the business's own order; one at a place that is closed now still shows, at the end.
  const groups = list.places.map((place) => ({
    ...place,
    items: list.resources.filter((one) => one.location_id === place.id),
  }));
  const known = new Set(list.places.map((place) => place.id));
  const rest = list.resources.filter((one) => !known.has(one.location_id));
  if (rest.length)
    groups.push({ id: "closed", name: "At a place you closed", items: rest });
  const shown = groups.filter((group) => group.items.length);

  return (
    <>
      <p className="px-1 pb-1 text-xs leading-snug text-app-text-secondary">
        List what you have only so many of. Then choose it under “What it needs”
        in a service, and people see only the times it is free. Customers never
        see this list.
      </p>
      {!list.resources.length && (
        <Card className="mt-3">
          <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-app-business-bg text-app-business">
              <DoorOpen className="h-6 w-6" aria-hidden />
            </span>
            <p className="text-base font-semibold text-app-text">
              Nothing listed yet
            </p>
            <p className="max-w-xs text-sm text-app-text-secondary">
              A treatment room, three chairs, one carpet cleaner: whatever two
              visits can’t use at once.
            </p>
          </div>
        </Card>
      )}
      {shown.map((group) => (
        <Group
          key={group.id}
          title={
            shown.length > 1 || list.places.length > 1
              ? group.name
              : "What you have"
          }
        >
          {group.items.map((one, i) => (
            <SettingRow
              key={one.id}
              icon={ICON[one.kind] ?? Wrench}
              iconTone="business"
              label={one.count > 1 ? `${one.name} × ${one.count}` : one.name}
              sub={
                one.needed_by.length
                  ? `For ${one.needed_by.map((s) => s.name).join(", ")}`
                  : "No service needs it yet"
              }
              onClick={list.can_change ? () => setEditing(one) : undefined}
              last={i === group.items.length - 1}
            />
          ))}
        </Group>
      ))}
      {list.can_change ? (
        <PrimaryButton
          icon={Plus}
          className="mt-4"
          onClick={() => setEditing("new")}
        >
          Add a room or equipment
        </PrimaryButton>
      ) : (
        <p className="mt-3 flex items-center gap-1.5 px-1 text-[11px] font-medium text-app-text-muted">
          <Lock className="h-3 w-3" aria-hidden />
          Your role can see this but not change it.
        </p>
      )}
      {editing && (
        <ResourceSheet
          list={list}
          one={editing === "new" ? null : editing}
          owner={owner}
          onClose={() => setEditing(null)}
          onSaved={(next) => {
            client.setQueryData(resourcesKey(businessId), next);
            setEditing(null);
          }}
        />
      )}
    </>
  );
}

const FIELD =
  "w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text focus:outline-none focus:ring-1 focus:ring-violet-500 sm:text-sm";

function ResourceSheet({
  list,
  one,
  owner,
  onClose,
  onSaved,
}: {
  list: BusinessResourceList;
  one: BusinessResource | null;
  owner: SchedulingOwnerRef;
  onClose: () => void;
  onSaved: (next: BusinessResourceList) => void;
}) {
  const [name, setName] = useState(one?.name ?? "");
  const [kind, setKind] = useState(one?.kind ?? list.kinds[0]?.key ?? "room");
  const [count, setCount] = useState(one?.count ?? 1);
  const [place, setPlace] = useState(
    one?.location_id ?? list.places[0]?.id ?? "",
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{
    message: string;
    visits: VisitInTheWay[];
  } | null>(null);
  const changed =
    !one ||
    name.trim() !== one.name ||
    kind !== one.kind ||
    count !== one.count ||
    place !== one.location_id;

  const run = async (
    act: () => Promise<BusinessResourceList>,
    done: string,
  ) => {
    setBusy(true);
    setProblem(null);
    try {
      const next = await act();
      toast.success(done, 1500);
      onSaved(next);
    } catch (error) {
      setProblem({
        message: decodeError(error).message,
        visits: visitsOf(error),
      });
    } finally {
      setBusy(false);
    }
  };

  const save = () =>
    run(
      () =>
        api.scheduling.saveBusinessResource(
          one?.id ?? null,
          {
            name: name.trim(),
            kind,
            count,
            ...(place ? { location_id: place } : {}),
          },
          owner,
        ),
      one ? "Saved" : "Added",
    );

  const remove = async () => {
    if (!one) return;
    const sure = await confirmStore.open({
      title: `Remove ${one.name}?`,
      description: "It leaves your list. Visits already booked stay booked.",
      confirmLabel: "Remove",
      cancelLabel: "Keep it",
      variant: "destructive",
    });
    if (sure)
      await run(
        () => api.scheduling.removeBusinessResource(one.id, owner),
        "Removed",
      );
  };

  return (
    <BottomSheet
      open
      onClose={() => {
        if (!busy) onClose();
      }}
      title={one ? one.name : "Add a room or equipment"}
      footer={
        <div className="space-y-2">
          {problem && (
            <div role="alert" className="text-sm text-app-error">
              {problem.message}
              <VisitsInTheWay visits={problem.visits} owner={owner} />
            </div>
          )}
          <PrimaryButton
            onClick={() => void save()}
            disabled={!name.trim() || !changed}
            loading={busy}
          >
            {one ? "Save" : "Add"}
          </PrimaryButton>
        </div>
      }
    >
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        <div>
          <label
            htmlFor="resource-name"
            className="mb-1 block text-xs text-app-text-secondary"
          >
            Name
          </label>
          <input
            id="resource-name"
            value={name}
            maxLength={60}
            autoComplete="off"
            placeholder="Treatment room"
            onChange={(e) => {
              setProblem(null);
              setName(e.target.value);
            }}
            className={`${FIELD} placeholder:text-app-text-muted`}
          />
        </div>
        <div>
          <label
            htmlFor="resource-kind"
            className="mb-1 block text-xs text-app-text-secondary"
          >
            What it is
          </label>
          <select
            id="resource-kind"
            value={kind}
            onChange={(e) => setKind(e.target.value)}
            className={FIELD}
          >
            {list.kinds.map((k) => (
              <option key={k.key} value={k.key}>
                {k.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium text-app-text">
              How many you have
            </p>
            <p className="text-xs text-app-text-secondary">
              Count only what is the same. Give a different room its own name.
            </p>
          </div>
          <Stepper
            value={count}
            min={1}
            max={list.max_count}
            ariaLabel="How many you have"
            onChange={(next) => {
              setProblem(null);
              setCount(next);
            }}
          />
        </div>
        {(list.places.length > 1 || (one && one.location_id !== list.places[0]?.id)) && (
          <div>
            <label
              htmlFor="resource-place"
              className="mb-1 block text-xs text-app-text-secondary"
            >
              Where it is
            </label>
            <select
              id="resource-place"
              value={place}
              onChange={(e) => {
                setProblem(null);
                setPlace(e.target.value);
              }}
              className={FIELD}
            >
              {!list.places.some((p) => p.id === place) && (
                <option value={place}>A place you closed</option>
              )}
              {list.places.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {one && (
          <div className="space-y-2 border-t border-app-border pt-3 text-sm text-app-text-secondary">
            {one.needed_by.length > 0 && (
              <p>
                Needed by{" "}
                {one.needed_by.map((service, i) => (
                  <span key={service.event_type_id}>
                    {i > 0 && ", "}
                    <Link
                      href={`/app/scheduling/event-types/${service.event_type_id}`}
                      className="font-semibold text-app-link hover:underline"
                    >
                      {service.name}
                    </Link>
                  </span>
                ))}
                .
              </p>
            )}
            {one.coming_visits > 0 && (
              <p>
                {one.coming_visits === 1
                  ? "1 visit to come holds it."
                  : `${one.coming_visits} visits to come hold it.`}
              </p>
            )}
            <button
              type="button"
              onClick={() => void remove()}
              className="font-semibold text-app-error hover:underline"
            >
              Remove
            </button>
          </div>
        )}
      </fieldset>
    </BottomSheet>
  );
}
