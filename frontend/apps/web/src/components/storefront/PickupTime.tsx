'use client';

import { useEffect, useRef, useState } from 'react';
import { CalendarClock, Clock } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { storefrontOrders } from '@pantopus/api';
import type { PickupSlot, PickupSlots } from '@pantopus/api/endpoints/storefrontOrders';
import type { BagPickup } from './bag';
import { otherZone } from './storeWords';

const at = (iso: string) => Date.parse(iso);

export const slotsKey = (businessId: string) => ['storefront', 'pickup-slots', businessId] as const;

/**
 * The times this business offers, read while someone is choosing one. `prepMinutes`: what the bag takes to prepare,
 * once a preview has said; the list then leaves out the times this bag would be refused as too soon. `locationId`: whose
 * times, for a business with several places to pick up at. `items`: what is in the bag, where one of them is a batch with a
 * window of its own; `windows`: those windows as the page knows them, so that one the shop moved is asked for anew.
 */
export function usePickupSlots(businessId: string, enabled: boolean, prepMinutes: number | null = null, locationId: string | null = null, items: string | null = null, windows: string | null = null) {
  return useQuery({
    queryKey: [...slotsKey(businessId), locationId, prepMinutes, items, windows],
    queryFn: ({ signal }) => storefrontOrders.getPickupSlots(businessId, {
      ...(prepMinutes ? { prep_minutes: prepMinutes } : {}), ...(locationId ? { location_id: locationId } : {}), ...(items ? { items } : {}),
    }, { signal }),
    enabled: enabled && Boolean(businessId),
    // The list for the bag as it was stays up while the one for the bag as it is now is read.
    placeholderData: (before, query) => (query?.queryKey[slotsKey(businessId).length] === locationId && query.queryKey[slotsKey(businessId).length + 2] === items ? before : undefined),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}

/** A time this bag was refused: the server's list, up to half a minute old, can still offer it. */
export interface LostSlot { start: string; full: boolean; /** When it was refused. */ at: number }

/** How long a refusal outlives the server's list: its half minute, and a little. */
export const LOST_FOR_MS = 35_000;

/** The list without what was refused since: a full time is shown as full, one that passed isn't shown. */
export function withoutLost(slots: PickupSlots | undefined, lost: LostSlot[]): PickupSlots | undefined {
  if (!slots || lost.length === 0) return slots;
  const of = (slot: PickupSlot) => lost.find((one) => at(one.start) === at(slot.start_at));
  const days = slots.days.map((day) => ({ ...day, slots: day.slots.filter((slot) => of(slot)?.full !== false).map((slot) => (of(slot) ? { ...slot, available: false } : slot)) }));
  return { ...slots, days: days.filter((day) => day.slots.length > 0) };
}

export function offeredSlot(slots: PickupSlots | undefined, pickup: BagPickup | null): { slot: PickupSlot; day: string } | null {
  if (!slots || !pickup) return null;
  for (const day of slots.days) {
    const slot = day.slots.find((one) => at(one.start_at) === at(pickup.start));
    if (slot) return slot.available ? { slot, day: day.label } : null;
  }
  return null;
}

/**
 * When to pick the order up: as soon as it is ready, or at a day and time the business offers. The times, their words and
 * whether one is full are the server's; they are the business's own local times.
 */
export default function PickupTime({ closedNow, noTimes, scheduling, onScheduling, slots, times, pickup, onPick, problem, disabled }: {
  /** Nothing can be ordered for now: only a later time can be chosen. */
  closedNow: boolean;
  /** What is said when there is no time to choose; the usual sentence without it. */
  noTimes?: string;
  scheduling: boolean;
  onScheduling: (scheduling: boolean) => void;
  slots: ReturnType<typeof usePickupSlots>;
  /** What `slots` offers now (withoutLost). */
  times: PickupSlots | undefined;
  pickup: BagPickup | null;
  onPick: (pickup: BagPickup | null) => void;
  /** Why the time that was chosen can't be had any more. */
  problem: string | null;
  disabled?: boolean;
}) {
  const days = times?.days ?? [];
  const chosen = offeredSlot(times, pickup);
  const [choosing, setChoosing] = useState(false);
  const [date, setDate] = useState<string | null>(null);
  // Opens on the day of the time already chosen, else on the first one with room.
  const day = days.find((one) => one.date === date)
    ?? days.find((one) => pickup && one.slots.some((slot) => at(slot.start_at) === at(pickup.start)))
    ?? days.find((one) => one.slots.some((slot) => slot.available)) ?? days[0];
  useEffect(() => { if (problem) setChoosing(true); }, [problem]);
  const zone = times ? otherZone(times.timezone, day?.slots[0]?.start_at) : null;
  const picking = scheduling && (choosing || !chosen);
  // The button that was pressed goes as the list opens or closes: the focus goes to what took its place, not out of the bag.
  const box = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current) return;
    const next = box.current?.querySelector<HTMLElement>(picking ? '[data-testid="pickup-slot"][aria-checked="true"], [aria-label="Day"] [aria-checked="true"]' : '[data-testid="pickup-change"]');
    if (!next) return;
    pressed.current = false;
    next.focus();
  }, [picking, chosen]);

  const kind = (later: boolean, label: string, Icon: typeof Clock) => (
    <button type="button" role="radio" aria-checked={scheduling === later} disabled={disabled || (!later && closedNow)} onClick={() => onScheduling(later)}
      data-testid={later ? 'pickup-later' : 'pickup-asap'}
      className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-2 text-center text-xs font-semibold disabled:opacity-50 sm:text-sm ${scheduling === later ? 'bg-app-surface text-app-text shadow-sm' : 'text-app-text-secondary hover:text-app-text'}`}>
      <Icon className="h-4 w-4 shrink-0" aria-hidden /> {label}
    </button>
  );

  return (
    <div ref={box} data-testid="pickup-time">
      <p className="mb-2 text-sm font-semibold text-app-text" id="bag-pickup-time">Pickup time</p>
      <div role="radiogroup" aria-labelledby="bag-pickup-time" className="grid grid-cols-2 gap-1 rounded-xl bg-app-surface-sunken p-1">
        {kind(false, 'As soon as possible', Clock)}
        {kind(true, 'Schedule', CalendarClock)}
      </div>
      {problem && scheduling && <p role="alert" className="mt-2 text-sm font-medium text-amber-700" data-testid="pickup-slot-problem">{problem}</p>}
      {!scheduling ? null : chosen && !picking ? (
        <div className="mt-2 flex items-center justify-between gap-3 rounded-xl border border-violet-200 bg-violet-50 p-3" data-testid="pickup-chosen">
          <p className="min-w-0 text-sm text-app-text">
            <span className="block font-semibold">{chosen.day}</span>
            {chosen.slot.label}{zone ? ` (${zone})` : ''}
          </p>
          <button type="button" disabled={disabled} data-testid="pickup-change" onClick={() => { pressed.current = true; setChoosing(true); }} className="shrink-0 text-sm font-semibold text-violet-700 hover:underline">Change</button>
        </div>
      ) : slots.isPending ? (
        <div className="mt-2 h-32 animate-pulse rounded-xl bg-app-surface-sunken" aria-label="Getting the pickup times" />
      ) : slots.isError && !times ? (
        <p role="alert" className="mt-2 text-sm text-app-text">The pickup times didn’t load. <button type="button" onClick={() => void slots.refetch()} className="font-semibold underline">Try again</button></p>
      ) : !day ? (
        <p className="mt-2 text-sm text-app-text-secondary" data-testid="pickup-no-times">{noTimes ?? 'No pickup times are open in the next few days.'}</p>
      ) : (
        <div className="mt-2 space-y-2">
          <div role="radiogroup" aria-label="Day" className="flex gap-1.5 overflow-x-auto pb-1">
            {days.map((one) => (
              <button key={one.date} type="button" role="radio" aria-checked={one === day} disabled={disabled} onClick={() => setDate(one.date)} data-testid={`pickup-day-${one.date}`}
                className={`h-10 shrink-0 rounded-full border px-3.5 text-xs font-semibold ${one === day ? 'border-violet-600 bg-violet-600 text-white' : 'border-app-border text-app-text hover:bg-app-hover'}`}>{one.label}</button>
            ))}
          </div>
          <div role="radiogroup" aria-label={`Time, ${day.label}`} className="grid max-h-60 grid-cols-2 gap-1.5 overflow-y-auto overscroll-contain rounded-xl border border-app-border-subtle p-1.5">
            {day.slots.map((slot) => {
              const mine = Boolean(pickup) && at(slot.start_at) === at(pickup!.start);
              return (
                <button key={slot.start_at} type="button" role="radio" aria-checked={mine} disabled={disabled || !slot.available} data-testid="pickup-slot" data-start={slot.start_at}
                  onClick={() => { pressed.current = true; onPick({ start: slot.start_at, end: slot.end_at }); setChoosing(false); }}
                  className={`flex min-h-[44px] flex-col items-center justify-center rounded-lg border px-1 text-center text-xs font-semibold tabular-nums ${mine ? 'border-violet-600 bg-violet-50 text-violet-700' : slot.available ? 'border-app-border text-app-text hover:bg-app-hover' : 'border-app-border-subtle text-app-text-muted'}`}>
                  <span className={slot.available ? '' : 'line-through'}>{slot.label}</span>
                  {!slot.available && <span className="font-normal">Full</span>}
                </button>
              );
            })}
          </div>
          {zone && <p className="text-xs text-app-text-secondary">Times are in {zone}, where the business is.</p>}
        </div>
      )}
    </div>
  );
}
