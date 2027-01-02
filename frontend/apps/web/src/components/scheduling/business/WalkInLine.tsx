"use client";

// The walk-in line of a shop, for whoever manages its bookings: who waits, in order, who is being served, the wait, and
// closing for today. Calling somebody books them from now; the words, the order and every refusal are the server's.
// Opened from Bookings. A server without the line answers 404, and nothing leads here.

import { useState } from "react";
import NextLink from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronLeft, Plus } from "lucide-react";
import * as api from "@pantopus/api";
import type {
  SchedulingOwnerRef,
  WalkInLine as Line,
  WalkInPerson,
} from "@pantopus/types";
import Link from "@/components/scheduling/OwnerLink";
import { SchedulingOwnerProvider } from "@/components/scheduling/SchedulingOwnerProvider";
import AccessNeeded from "@/components/scheduling/AccessNeeded";
import Dock from "@/components/scheduling/Dock";
import { decodeError } from "@/components/scheduling/decodeError";
import { schedulingHref } from "@/components/scheduling/schedulingOwner";
import BottomSheet from "@/components/ui/BottomSheet";
import ErrorState from "@/components/ui/ErrorState";
import { confirmStore } from "@/components/ui/confirm-store";
import { toast } from "@/components/ui/toast-store";
import { useBusinessOwner } from "./owner";
import {
  BusinessSwitcher,
  Card,
  IconDisc,
  PrimaryButton,
  Skeleton,
  Toggle,
} from "./ui";

export const LINE_PATH = "/app/scheduling/business/line";
const WAITS = [15, 25, 40];
const EVERY_MS = 20_000;
const STATES: Record<string, string> = { here: "Here" };
const SECOND =
  "min-h-11 flex-1 rounded-lg border border-app-border-strong bg-app-surface px-3 text-sm font-semibold text-app-link hover:bg-app-hover disabled:opacity-50";

const lineKey = (businessId: string, place?: string) =>
  ["walk-in-line", businessId, place ?? ""] as const;

/** The way in from Bookings: only once the line was read, so it never leads to a page this server or this person hasn't got. */
export function WalkInLineLink({
  owner,
  className,
}: {
  owner: SchedulingOwnerRef;
  className: string;
}) {
  const line = useQuery({
    queryKey: lineKey(owner.ownerId ?? ""),
    queryFn: () => api.scheduling.getWalkInLine(owner),
    enabled: owner.ownerType === "business" && Boolean(owner.ownerId),
    retry: false,
  }).data;
  if (!line) return null;
  return (
    <NextLink
      href={schedulingHref(LINE_PATH, owner)}
      className={`shrink-0 rounded-xl border border-app-border bg-app-surface px-3 py-2 text-sm font-semibold text-primary-600 hover:bg-app-hover ${className}`}
    >
      Walk-in line{line.waiting ? ` · ${line.waiting}` : ""}
    </NextLink>
  );
}

export default function WalkInLine() {
  const biz = useBusinessOwner();
  return (
    <div className="mx-auto max-w-4xl pb-24">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <SchedulingOwnerProvider owner={biz.owner ?? undefined}>
            <Link
              href="/app/scheduling/bookings"
              className="mb-1 inline-flex items-center gap-1 text-sm font-medium text-app-business hover:underline"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden /> Bookings
            </Link>
          </SchedulingOwnerProvider>
          <h1 className="text-xl font-bold text-app-text">Walk-in line</h1>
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
            A walk-in line belongs to a business. Create or join one first.
          </p>
        </Card>
      ) : (
        <SchedulingOwnerProvider owner={biz.owner}>
          <TheLine
            key={biz.owner.ownerId}
            owner={biz.owner}
            businessId={biz.owner.ownerId}
          />
        </SchedulingOwnerProvider>
      )}
    </div>
  );
}

function TheLine({
  owner,
  businessId,
}: {
  owner: SchedulingOwnerRef;
  businessId: string;
}) {
  const client = useQueryClient();
  const [place, setPlace] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Said beside what was pressed: the two buttons, or the day's settings below them on a phone.
  const [calling, setCalling] = useState(false);
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const query = useQuery({
    queryKey: lineKey(businessId, place),
    queryFn: () => api.scheduling.getWalkInLine(owner, place),
    staleTime: 0,
    // Somebody else at the shop changes it too. Not under a change of one's own.
    refetchInterval: busy ? false : EVERY_MS,
  });
  const line = query.data;

  if (!line && (query.error as { statusCode?: number } | null)?.statusCode === 403)
    return (
      <ErrorState
        title="Your role can’t open the line"
        message="It shows who is waiting. Ask whoever manages this business’s bookings."
      />
    );
  if (!line)
    return query.isError ? (
      <ErrorState
        message={decodeError(query.error).message}
        onRetry={() => void query.refetch()}
      />
    ) : (
      <Skeleton className="h-44 w-full rounded-2xl" />
    );

  const first = line.people[0];
  const opened = line.people.find((person) => person.id === openId) ?? null;

  /** One change; its answer is the whole line. Refused: the sentence, and the line as it is now. */
  const run = async (
    act: () => Promise<Line>,
    { done, call: byCall = false }: { done?: string; call?: boolean } = {},
  ) => {
    setBusy(true);
    setProblem(null);
    setCalling(byCall);
    await client.cancelQueries({ queryKey: lineKey(businessId, place) });
    try {
      client.setQueryData(lineKey(businessId, place), await act());
      if (done) toast.success(done, 1500);
      return true;
    } catch (error) {
      setProblem(decodeError(error).message);
      void query.refetch();
      return false;
    } finally {
      setBusy(false);
    }
  };

  const call = (person: WalkInPerson) =>
    run(
      () => api.scheduling.callFromWalkInLine(person.id, owner),
      { done: `${person.name} is next.`, call: true },
    );
  const skip = (person: WalkInPerson) =>
    run(
      () => api.scheduling.skipInWalkInLine(person.id, person.line_at, owner),
      { call: true },
    );
  const remove = async (person: WalkInPerson) => {
    const sure = await confirmStore.open({
      title: `Take ${person.name} off the line?`,
      description: "They lose their place. You can add them again, at the end.",
      confirmLabel: "Take off",
      cancelLabel: "Keep their place",
      variant: "destructive",
    });
    if (sure)
      await run(() => api.scheduling.removeFromWalkInLine(person.id, owner));
  };
  const close = async () => {
    const waiting =
      line.waiting === 1
        ? "The person waiting keeps their place."
        : line.waiting
          ? `The ${line.waiting} people waiting keep their place.`
          : "";
    const sure = await confirmStore.open({
      title: "Close the line?",
      description: `Nobody new can join today. ${waiting}`.trim(),
      confirmLabel: "Close for today",
      cancelLabel: "Keep it open",
    });
    if (sure)
      await run(() =>
        api.scheduling.setWalkInLine(
          { location_id: line.place.id, open: false },
          owner,
        ),
      );
  };
  const open = () =>
    run(() =>
      api.scheduling.setWalkInLine(
        { location_id: line.place.id, open: true },
        owner,
      ),
    );
  const setWait = (minutes: number | null) =>
    run(() =>
      api.scheduling.setWalkInLine(
        { location_id: line.place.id, wait_min: minutes },
        owner,
      ),
    );
  // The shop's own number may have been set elsewhere, to one that has no button here.
  const waits =
    line.wait.set_by_shop &&
    line.wait.minutes !== null &&
    !WAITS.includes(line.wait.minutes)
      ? [...WAITS, line.wait.minutes].sort((a, b) => a - b)
      : WAITS;

  // Pinned along the bottom on a phone, so that one tap calls however long the line is; beside it on a wide screen.
  const next = (first || (problem && calling)) && (
    <>
      {problem && calling && !adding && !opened && (
        <p role="alert" className="basis-full text-sm text-app-error">
          {problem}
        </p>
      )}
      {first && (
        <PrimaryButton onClick={() => void call(first)} loading={busy}>
          Call {first.name} next
        </PrimaryButton>
      )}
      {first && line.people.length > 1 && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void skip(first)}
          className={SECOND}
        >
          Skip {first.name}
        </button>
      )}
    </>
  );

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-[3fr_2fr] lg:items-start">
        <div className="min-w-0 space-y-4">
          {line.places.length > 1 && (
            <div>
              <label htmlFor="line-place" className="sr-only">
                Place
              </label>
              <select
                id="line-place"
                value={line.place.id}
                disabled={busy}
                onChange={(e) => {
                  setProblem(null);
                  setPlace(e.target.value);
                }}
                className="w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text sm:text-sm"
              >
                {line.places.map((one) => (
                  <option key={one.id} value={one.id}>
                    {one.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <Card>
            <div className="space-y-3 p-4">
              <div>
                <h2
                  className="text-xl font-bold text-app-text"
                  aria-live="polite"
                >
                  {line.headline}
                </h2>
                <p className="text-sm text-app-text-secondary">
                  {line.wait.set_by_shop
                    ? "You set this wait for today."
                    : "A guess from today’s free times."}
                </p>
              </div>
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between gap-3">
                  <dt className="text-app-text-secondary">{line.day_text}</dt>
                  <dd className="text-app-text">{line.now_text}</dd>
                </div>
                {line.with.map((visit) => (
                  <div
                    key={visit.booking_id}
                    className="flex justify-between gap-3"
                  >
                    <dt className="min-w-0 break-words text-app-text-secondary">
                      {visit.host ? `With ${visit.host}` : "Being served"}
                    </dt>
                    <dd className="min-w-0 text-right">
                      <Link
                        href={`/app/scheduling/bookings/${visit.booking_id}`}
                        className="break-words text-app-link hover:underline"
                      >
                        {visit.name}, since {visit.since_text}
                      </Link>
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </Card>
          {line.people.length > 0 ? (
            <Card>
              <ol className="divide-y divide-app-border">
                {line.people.map((person) => (
                  <li key={person.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setProblem(null);
                        setOpenId(person.id);
                      }}
                      className="flex min-h-[60px] w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-app-hover"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-app-surface-sunken text-sm font-bold text-app-text-strong">
                        {person.number}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-[15px] font-semibold text-app-text">
                          {person.name}
                        </span>
                        <span className="block break-words text-xs text-app-text-secondary">
                          {person.service}, joined {person.joined_text}
                        </span>
                      </span>
                      {STATES[person.state] && (
                        <span className="shrink-0 rounded-full bg-app-success-bg px-2.5 py-0.5 text-xs font-semibold text-app-success">
                          {STATES[person.state]}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ol>
            </Card>
          ) : (
            <Card>
              <p className="px-6 py-8 text-center text-sm text-app-text-secondary">
                Nobody is waiting. Add the next person who comes in.
              </p>
            </Card>
          )}
        </div>
        <div className="min-w-0 space-y-4">
          {next && (
            <div className="hidden flex-wrap gap-2 lg:flex">{next}</div>
          )}
          <Card>
            <div className="space-y-2 p-4" role="group" aria-label="The wait">
              <h2 className="text-[15px] font-semibold text-app-text">
                Change the wait
              </h2>
              <div className="flex flex-wrap gap-2">
                {[...waits, null].map((minutes) => {
                  const on = line.wait.set_by_shop
                    ? line.wait.minutes === minutes
                    : minutes === null;
                  return (
                    <button
                      key={minutes ?? "auto"}
                      type="button"
                      aria-pressed={on}
                      disabled={busy}
                      onClick={() => {
                        if (!on) void setWait(minutes);
                      }}
                      className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-sm ${on ? "border-app-business bg-app-business-bg font-semibold text-app-business" : "border-app-border-strong bg-app-surface text-app-text-strong hover:bg-app-hover"}`}
                    >
                      {on && <Check className="h-3.5 w-3.5" aria-hidden />}
                      {minutes === null ? "Work it out" : `${minutes} min`}
                    </button>
                  );
                })}
              </div>
            </div>
          </Card>
          <Card>
            <div className="flex items-center gap-3 p-4">
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-semibold text-app-text">
                  {line.open ? "Line is open" : "Line is closed for today"}
                </p>
                <p className="text-xs text-app-text-secondary">
                  {line.open
                    ? "You can add people who come in"
                    : "Nobody new can join. Whoever waits keeps their place."}
                </p>
              </div>
              <Toggle
                on={line.open}
                label="Line is open"
                disabled={busy}
                onChange={(next) => void (next ? open() : close())}
              />
            </div>
          </Card>
          {line.open && (
            <Card>
              <button
                type="button"
                disabled={busy || !line.services.length}
                onClick={() => {
                  setProblem(null);
                  setAdding(true);
                }}
                className="flex w-full items-center gap-3 p-4 text-left hover:bg-app-hover disabled:opacity-60"
              >
                <IconDisc icon={Plus} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold text-app-text">
                    Add someone at the door
                  </span>
                  <span className="block text-xs text-app-text-secondary">
                    {line.services.length
                      ? "Just a first name"
                      : "First switch on a service that is done here, for one customer at a time"}
                  </span>
                </span>
              </button>
            </Card>
          )}
          {problem && !calling && !adding && !opened && (
            <p role="alert" className="text-sm text-app-error">
              {problem}
            </p>
          )}
        </div>
        {adding && (
          <AddSheet
            line={line}
            busy={busy}
            problem={problem}
            onClose={() => setAdding(false)}
            onAdd={async (name, service) => {
              const added = await run(
                () =>
                  api.scheduling.addToWalkInLine(
                    {
                      name,
                      event_type_id: service,
                      location_id: line.place.id,
                    },
                    owner,
                  ),
                { done: `${name} is in line.` },
              );
              if (added) setAdding(false);
            }}
          />
        )}
        {opened && (
          <BottomSheet
            open
            onClose={() => {
              if (!busy) setOpenId(null);
            }}
            title={opened.name}
            subhead={`${opened.service}, joined ${opened.joined_text}`}
          >
            <div className="space-y-2">
              {problem && (
                <p role="alert" className="text-sm text-app-error">
                  {problem}
                </p>
              )}
              <PrimaryButton onClick={() => void call(opened)} loading={busy}>
                Call {opened.name} now
              </PrimaryButton>
              <div className="flex flex-wrap gap-2">
                {opened.number < line.people.length && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void skip(opened)}
                    className={SECOND}
                  >
                    Skip
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void remove(opened)}
                  className={SECOND}
                >
                  Take off the line
                </button>
              </div>
            </div>
          </BottomSheet>
        )}
      </div>
      {next && (
        <Dock className="lg:hidden">
          {next}
          {first && line.open && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void close()}
              className={SECOND}
            >
              Close the line
            </button>
          )}
        </Dock>
      )}
    </>
  );
}

function AddSheet({
  line,
  busy,
  problem,
  onClose,
  onAdd,
}: {
  line: Line;
  busy: boolean;
  problem: string | null;
  onClose: () => void;
  onAdd: (name: string, service: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [service, setService] = useState(line.services[0]?.id ?? "");
  const field =
    "w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text focus:outline-none focus:ring-1 focus:ring-violet-500 sm:text-sm";
  return (
    <BottomSheet
      open
      onClose={() => {
        if (!busy) onClose();
      }}
      title="Add someone at the door"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && service && !busy) void onAdd(name.trim(), service);
        }}
      >
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          <div>
            <label
              htmlFor="line-name"
              className="mb-1 block text-xs text-app-text-secondary"
            >
              First name
            </label>
            <input
              id="line-name"
              value={name}
              maxLength={60}
              autoComplete="off"
              aria-describedby="line-name-kept"
              onChange={(e) => setName(e.target.value)}
              className={field}
            />
            <p
              id="line-name-kept"
              className="mt-1 text-xs text-app-text-secondary"
            >
              First name only. It&apos;s gone the day after.
            </p>
          </div>
          <div>
            <label
              htmlFor="line-service"
              className="mb-1 block text-xs text-app-text-secondary"
            >
              What they came for
            </label>
            <select
              id="line-service"
              value={service}
              onChange={(e) => setService(e.target.value)}
              className={field}
            >
              {line.services.map((one) => (
                <option key={one.id} value={one.id}>
                  {one.name}, {one.minutes} min
                </option>
              ))}
            </select>
          </div>
          {problem && (
            <p role="alert" className="text-sm text-app-error">
              {problem}
            </p>
          )}
          <PrimaryButton type="submit" disabled={!name.trim()} loading={busy}>
            Add to the line
          </PrimaryButton>
        </fieldset>
      </form>
    </BottomSheet>
  );
}
