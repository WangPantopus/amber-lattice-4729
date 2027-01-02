"use client";

// A day whose visits can't happen (the weather, somebody ill). The business picks the visits, sees a new time for each, and
// each customer is asked about their own. A visit stays where it is until its customer says yes; the same page then shows
// who answered. Asking is one request per visit: the same one again asks nobody twice.

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock, ChevronLeft } from "lucide-react";
import clsx from "clsx";
import { scheduling } from "@pantopus/api";
import type { BookingSlot, SchedulingOwnerRef } from "@pantopus/types";
import BottomSheet from "@/components/ui/BottomSheet";
import ErrorState from "@/components/ui/ErrorState";
import { ShimmerBlock } from "@/components/ui/Shimmer";
import SlotPicker from "@/components/scheduling/SlotPicker";
import { decodeError } from "@/components/scheduling/decodeError";
import { useBookingNews } from "@/components/scheduling/useBookingNews";
import { useFeatureFlagState } from "@/hooks/useFeatureFlag";
import { askedWords, type AskedTone } from "./askedWords";
import { dayKey, dialable, formatDayDate, formatDayTime, formatTime, inviteeDisplay, viewerTz } from "./format";
import { ownerQueryString } from "./owners";

type Visit = scheduling.DayVisit;
type Times = Record<string, scheduling.SuggestedTime>;

const CARD = "overflow-hidden rounded-2xl border border-app-border bg-app-surface shadow-sm";
const MAIN = "inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-primary-600 px-5 py-3 text-base font-semibold text-white transition hover:bg-primary-700 disabled:opacity-50";
const QUIET = "inline-flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-semibold text-primary-600 hover:bg-app-hover disabled:opacity-50";
const TONE: Record<AskedTone, string> = {
  waiting: "bg-app-warning-bg text-app-warning",
  good: "bg-app-success-bg text-app-success",
  quiet: "bg-app-surface-sunken text-app-text-secondary",
  problem: "bg-app-error-bg text-app-error",
};
/** As many as one answer of the server looks at. */
const MOST = 30;
const STANDING = ["asked", "not_told"];
const DAY = /^\d{4}-\d\d-\d\d$/;

const what = (visit: Visit) => [visit.service_name, visit.price_text].filter(Boolean).join(" · ");
const visits = (n: number) => `${n} ${n === 1 ? "visit" : "visits"}`;

export default function MoveDay({ businessId }: { businessId: string }) {
  const owner: SchedulingOwnerRef = { ownerType: "business", ownerId: businessId };
  const router = useRouter();
  const params = useSearchParams();
  const [tz, setTz] = useState(viewerTz);
  const asked = params.get("day");
  const day = asked && DAY.test(asked) ? asked : dayKey(new Date().toISOString(), tz);
  const flag = useFeatureFlagState("booking_new_time");

  const list = useQuery({
    queryKey: ["scheduling", "day", businessId, day, tz],
    queryFn: () => scheduling.getBookingDay(businessId, day, tz).then((r) => r.visits),
    enabled: flag.enabled,
    staleTime: 0,
    retry: false,
  });
  useBookingNews(() => void list.refetch());

  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [times, setTimes] = useState<Times | null>(null);
  const [finding, setFinding] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [changing, setChanging] = useState<Visit | null>(null);
  /** The visit whose customer is being asked now, and how many of how many. */
  const [asking, setAsking] = useState<{ id: string; n: number; of: number } | null>(null);
  /** Why somebody wasn't asked, by visit. */
  const [refused, setRefused] = useState<Record<string, string>>({});

  const rows = list.data ?? [];
  const chosen = rows.filter((visit) => visit.can_ask && picked.has(visit.id));
  const ready = times ? chosen.filter((visit) => times[visit.id]?.new_start_at) : [];
  const busy = finding || Boolean(asking);
  const dayWords = formatDayDate(`${day}T12:00:00Z`, "UTC");

  const startOver = () => {
    setTimes(null);
    setProblem(null);
  };
  const pickDay = (next: string) => {
    if (!DAY.test(next)) return;
    setPicked(new Set());
    setRefused({});
    startOver();
    router.replace(`/app/scheduling/bookings/move-day${ownerQueryString(owner)}&day=${next}`, { scroll: false });
  };
  const toggle = (id: string) => setPicked((now) => {
    const next = new Set(now);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  const find = async () => {
    setFinding(true);
    setProblem(null);
    setRefused({});
    try {
      const { visits: found } = await scheduling.suggestNewTimes(businessId, {
        date: day, tz, visits: chosen.map(({ id, start_at, host_user_id }) => ({ id, start_at, host_user_id })),
      });
      setTimes(Object.fromEntries(found.map((one) => [one.id, one])));
      window.scrollTo({ top: 0 });
    } catch (error) {
      setProblem(decodeError(error).message);
    } finally {
      setFinding(false);
    }
  };

  /** Asks one customer. Null when they were asked; the reason when they weren't, or when that isn't known. */
  const ask = async (visit: Visit, startAt: string) => {
    try {
      await scheduling.proposeReschedule(visit.id, {
        start_at: startAt, reviewed: { start_at: visit.start_at, host_user_id: visit.host_user_id },
      }, owner);
      return null;
    } catch (error) {
      const status = (error as { statusCode?: number } | null)?.statusCode;
      return status && status >= 400 && status < 500 && status !== 408
        ? decodeError(error).message : "We couldn’t tell if the question was sent. Asking again with the same time doesn’t send it twice.";
    }
  };

  const askAll = async () => {
    const failed: Record<string, string> = {};
    for (const [i, visit] of ready.entries()) {
      setAsking({ id: visit.id, n: i + 1, of: ready.length });
      const why = await ask(visit, times![visit.id].new_start_at!);
      if (why) failed[visit.id] = why;
    }
    const now = await list.refetch();
    // Only an answer was lost: the visit itself says that its customer was asked.
    for (const visit of now.data ?? []) {
      if (failed[visit.id] && visit.asked?.state === "asked" && Date.parse(visit.asked.to) === Date.parse(times![visit.id].new_start_at!)) delete failed[visit.id];
    }
    setRefused(failed);
    setPicked(new Set(Object.keys(failed)));
    setAsking(null);
    startOver();
    window.scrollTo({ top: 0 });
  };

  const sendAgain = async (visit: Visit) => {
    setAsking({ id: visit.id, n: 1, of: 1 });
    const why = await ask(visit, visit.asked!.to);
    setRefused((now) => {
      const { [visit.id]: _old, ...rest } = now;
      return why ? { ...rest, [visit.id]: why } : rest;
    });
    await list.refetch();
    setAsking(null);
  };

  const fetchSlots = useCallback(
    async (range: { from: string; to: string; tz: string }) => {
      if (!changing) return [];
      const ref: SchedulingOwnerRef = { ownerType: "business", ownerId: businessId };
      return (await scheduling.getBookingAvailableSlots(changing.id, range, ref)).slots ?? [];
    },
    [changing, businessId],
  );
  const change = (slot: BookingSlot) => {
    if (!changing) return;
    const { id, start_at } = changing;
    setTimes((now) => ({ ...now, [id]: { id, start_at, new_start_at: slot.start, new_end_at: slot.end, reason: null, can_ask: true } }));
    setChanging(null);
  };
  /** Somebody else of this page who was given a time that overlaps with this one's, with the same person. */
  const sameTime = (visit: Visit) => {
    const mine = times?.[visit.id];
    if (!mine?.new_start_at || !mine.new_end_at) return null;
    return ready.find((other) => {
      const theirs = times![other.id];
      return other.id !== visit.id && other.host_user_id === visit.host_user_id
        && Date.parse(theirs.new_start_at!) < Date.parse(mine.new_end_at!) && Date.parse(mine.new_start_at!) < Date.parse(theirs.new_end_at!);
    }) ?? null;
  };

  const waiting = rows.filter((visit) => visit.asked?.state === "asked");
  /** Not asked yet, or moved here since: what "Choose all" takes. */
  const open = rows.filter((visit) => visit.can_ask && ![...STANDING, "kept"].includes(visit.asked?.state ?? ""));
  const answers = rows.some((visit) => visit.asked);

  // An answer, not a fault: asking again wouldn't change it.
  const notMine = !list.data && (list.error as { statusCode?: number } | null)?.statusCode === 403;

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-6">
      {times ? (
        <button type="button" onClick={startOver} disabled={busy} className="-ml-1 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary-600 disabled:opacity-50">
          <ChevronLeft className="h-4 w-4" aria-hidden />
          {dayWords}
        </button>
      ) : (
        <Link href={`/app/scheduling/bookings${ownerQueryString(owner)}`} className="-ml-1 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary-600">
          <ChevronLeft className="h-4 w-4" aria-hidden />
          Bookings
        </Link>
      )}
      <h1 className="text-2xl font-bold text-app-text">{times ? "New times" : "Move a day’s visits"}</h1>

      {!flag.enabled ? (
        flag.isLoading ? <ShimmerBlock className="mt-5 h-40 rounded-2xl" /> : (
          <p className="mt-4 text-sm text-app-text-secondary">This isn’t available yet. You can move each visit from its own page.</p>
        )
      ) : notMine ? (
        <p className="mt-4 text-sm text-app-text-secondary">Only somebody who runs this business’s bookings can move its visits.</p>
      ) : (
        <>
          {!times && (
            <label className="mt-4 block max-w-xs text-sm font-semibold text-app-text">
              Which day?
              <input type="date" value={day} onChange={(e) => pickDay(e.target.value)} disabled={busy}
                className="mt-1.5 block h-11 w-full rounded-lg border border-app-border bg-app-surface px-3 text-base font-normal text-app-text" />
            </label>
          )}

          {list.isPending && <ShimmerBlock className="mt-5 h-56 rounded-2xl" />}
          {list.isError && !list.data && !notMine && <ErrorState message="We couldn’t load this day’s visits." onRetry={() => void list.refetch()} />}
          {list.data && rows.length === 0 && (
            <p className="mt-5 text-sm text-app-text-secondary">No visits on {dayWords}.</p>
          )}

          {list.data && rows.length > 0 && (
            <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]">
              <div>
                {times ? (
                  <ul className={clsx(CARD, "divide-y divide-app-border")}>
                    {chosen.map((visit) => {
                      const time = times[visit.id];
                      const clash = sameTime(visit);
                      return (
                        <li key={visit.id} className="flex flex-wrap items-start gap-x-3 px-4 py-3 sm:flex-nowrap" data-testid={`new-time-${visit.id}`}>
                          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-50 text-primary-600">
                            <CalendarClock className="h-4 w-4" aria-hidden />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="font-semibold text-app-text">{inviteeDisplay(visit.name)}</p>
                            <p className="text-sm text-app-text-secondary">{what(visit)}</p>
                            <p className="text-sm text-app-text-secondary">Now {formatDayTime(visit.start_at, tz)}</p>
                            {time?.new_start_at
                              ? <p className="text-sm font-semibold text-app-text">New {formatDayTime(time.new_start_at, tz)}</p>
                              : <p className="text-sm text-app-error">{time?.reason}</p>}
                            {clash && <p className="text-sm text-app-warning">{inviteeDisplay(clash.name)} has this time too. Pick another for one of them.</p>}
                            {asking?.id === visit.id && <p role="status" className="text-sm text-app-text-secondary">Asking…</p>}
                          </div>
                          <div className="ml-9 flex w-full sm:ml-0 sm:w-auto sm:shrink-0 sm:flex-col sm:items-end">
                            {time?.can_ask && (
                              <button type="button" disabled={busy} onClick={() => setChanging(visit)} className={QUIET} aria-label={`Change ${inviteeDisplay(visit.name)}’s new time`}>
                                {time.new_start_at ? "Change" : "Pick"}
                              </button>
                            )}
                            <button type="button" disabled={busy} className={QUIET} aria-label={`Leave ${inviteeDisplay(visit.name)} out`}
                              onClick={() => { toggle(visit.id); if (chosen.length === 1) startOver(); }}>
                              Leave out
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <>
                    <div className="mb-2 flex min-h-11 items-center justify-between gap-3">
                      <h2 className="font-semibold text-app-text">{answers ? dayWords : "Which visits can’t happen?"}</h2>
                      {open.length > 1 && (
                        <button type="button" disabled={busy} className={QUIET}
                          onClick={() => setPicked(new Set(open.slice(0, MOST).map((visit) => visit.id)))}>
                          Choose all
                        </button>
                      )}
                    </div>
                    <ul className={clsx(CARD, "divide-y divide-app-border")}>
                      {rows.map((visit) => <DayRow key={visit.id} visit={visit} tz={tz} picked={picked.has(visit.id)} busy={busy} owner={owner}
                        why={refused[visit.id]} onToggle={() => toggle(visit.id)} onSendAgain={() => void sendAgain(visit)} />)}
                    </ul>
                  </>
                )}
              </div>

              <div className="space-y-4">
                {times ? (
                  <>
                    <div className={clsx(CARD, "px-4 py-3")}>
                      <p className="font-semibold text-app-text">What happens next</p>
                      <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-app-text-secondary">
                        <li>Each customer is asked about their own visit only. They can take the new time or keep the old one.</li>
                        <li>A visit stays where it is until its customer says yes. Nothing is canceled if nobody answers.</li>
                        <li>Prices and what’s already paid stay the same. Your usual cancellation terms hold.</li>
                        <li>A new time isn’t held. If it’s taken before they say yes, the old time stays and you’re told.</li>
                      </ul>
                    </div>
                    <button type="button" className={MAIN} onClick={() => void askAll()} disabled={busy || ready.length === 0 || ready.some((visit) => sameTime(visit))}>
                      {asking ? `Asking ${asking.n} of ${asking.of}…` : `Ask ${ready.length === 1 ? inviteeDisplay(ready[0].name) : ready.length ? `all ${ready.length}` : "nobody"}`}
                    </button>
                    {ready.length < chosen.length && <p className="text-sm text-app-text-secondary">{visits(chosen.length - ready.length)} without a new time {chosen.length - ready.length === 1 ? "stays as it is" : "stay as they are"}.</p>}
                    <button type="button" className={clsx(QUIET, "w-full")} onClick={startOver} disabled={busy}>Back</button>
                  </>
                ) : (
                  <>
                    {waiting.length > 0 && (
                      <div className="rounded-2xl border border-app-warning-light bg-app-warning-bg px-4 py-3">
                        <p className="font-semibold text-app-text">
                          {waiting.length === 1 ? `${inviteeDisplay(waiting[0].name)} hasn’t answered.` : `${waiting.length} customers haven’t answered.`}
                        </p>
                        <p className="mt-1 text-sm text-app-text-secondary">
                          {waiting.length === 1 ? "The visit stays" : "Their visits stay"} at the old time until they say yes. Nothing is canceled by itself, so call or write if you can’t come.
                        </p>
                      </div>
                    )}
                    {rows.some((visit) => visit.can_ask) && (
                      <>
                        <p className="text-sm text-app-text-secondary">Nothing moves yet. Next you see a new time for each visit.</p>
                        <button type="button" className={MAIN} onClick={() => void find()} disabled={busy || chosen.length === 0 || chosen.length > MOST}>
                          {finding ? "Looking for times…" : chosen.length ? `Find new times for ${chosen.length}` : "Find new times"}
                        </button>
                        {chosen.length > MOST && <p className="text-sm text-app-text-secondary">Choose up to {MOST} at once.</p>}
                      </>
                    )}
                  </>
                )}
                {problem && <p role="alert" className="text-sm text-app-error">{problem}</p>}
              </div>
            </div>
          )}
        </>
      )}

      <BottomSheet open={Boolean(changing)} onClose={() => setChanging(null)} title="Pick a new time">
        {changing && (
          <div className="space-y-3">
            <p className="text-sm text-app-text-secondary">{inviteeDisplay(changing.name)}, now {formatDayTime(changing.start_at, tz)}</p>
            <SlotPicker fetchSlots={fetchSlots} tz={tz} onTzChange={setTz} onPick={change} initialDay={dayKey(times?.[changing.id]?.new_start_at ?? changing.start_at, tz)}
              selected={times?.[changing.id]?.new_start_at ?? null} pillar="business" />
          </div>
        )}
      </BottomSheet>
    </div>
  );
}

function DayRow({ visit, tz, picked, busy, owner, why, onToggle, onSendAgain }: {
  visit: Visit; tz: string; picked: boolean; busy: boolean; owner: SchedulingOwnerRef; why?: string; onToggle: () => void; onSendAgain: () => void;
}) {
  const words = visit.asked && askedWords(visit.asked, visit.start_at, tz);
  const name = inviteeDisplay(visit.name);
  const number = visit.phone ? dialable(visit.phone) : null;
  const reach = Boolean(why) || ["asked", "not_told", "taken", "unanswered", "kept"].includes(visit.asked?.state ?? "");
  const id = `visit-${visit.id}`;
  return (
    <li className="px-4 py-3" data-testid={`day-${visit.id}`}>
      <div className="flex items-start gap-3">
        {visit.can_ask
          ? <input id={id} type="checkbox" checked={picked} disabled={busy} onChange={onToggle} className="mt-1 h-5 w-5 shrink-0 accent-primary-600" />
          : <span className="w-5 shrink-0" aria-hidden />}
        <label htmlFor={visit.can_ask ? id : undefined} className="min-w-0 flex-1">
          <span className="flex items-start justify-between gap-2">
            <span className="min-w-0 font-semibold text-app-text [overflow-wrap:anywhere]">{formatTime(visit.day_start_at, tz)}, {name}</span>
            {words && <span className={clsx("shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold", TONE[words.tone])}>{words.label}</span>}
          </span>
          <span className="block text-sm text-app-text-secondary">{what(visit)}</span>
          {words && <span className="mt-0.5 block text-sm text-app-text-secondary">{words.line}</span>}
          {!visit.can_ask && !words && (
            <span className="block text-sm text-app-text-secondary">{visit.status === "pending" ? "Waiting for your yes. Answer the request first." : "This visit has started."}</span>
          )}
          {why && <span role="alert" className="mt-0.5 block text-sm text-app-error">{why}</span>}
        </label>
      </div>
      {reach && (
        <div className="ml-5 flex flex-wrap gap-x-1">
          {visit.asked?.state === "not_told" && <button type="button" disabled={busy} onClick={onSendAgain} className={QUIET}>Send again</button>}
          {number && <a href={`tel:${number}`} className={QUIET}>Call {name}</a>}
          <Link href={`/app/scheduling/bookings/${visit.id}${ownerQueryString(owner)}`} className={QUIET}>Open the visit</Link>
        </div>
      )}
    </li>
  );
}
