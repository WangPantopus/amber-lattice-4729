'use client';

// Which home the travel dates are for, on the page that takes them and on the one that uses them (contract 16). Somebody with one
// home reads its address; with two, it is said above the dates and can be changed: nothing is chosen for them silently.

import { useEffect, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { homes } from '@pantopus/api';
import { FOCUS, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { usePrimaryHome } from '@/lib/primaryHome';
import { myHomesQuery } from '@/lib/myHomes';

type Home = homes.MyHome;
const NOT_LIVING = new Set(['guest', 'service_provider']);
/** "14 Alder Lane, Camas". */
export const homeLine = (home: Pick<Home, 'address' | 'city' | 'name'> | null | undefined): string | null => [home?.address || home?.name, home?.city].filter(Boolean).join(', ') || null;

/** The homes they live at, the one Today shows first. */
export function useMyHomesForDates(enabled = true): { homes: Home[]; shown: Home | null; /** The list is here. */ known: boolean } {
  const primary = usePrimaryHome({ enabled }).data?.home?.id ?? null;
  const read = useQuery({ ...myHomesQuery(), enabled });
  // One they own and don't live in has no occupancy of theirs: the server takes no travel dates for it.
  const mine = (read.data?.homes ?? []).filter((home) => !!home.occupancy && home.access_kind !== 'verification' && !NOT_LIVING.has(home.role_base ?? '')).sort((a, b) => Number(b.id === primary) - Number(a.id === primary));
  return { homes: mine, shown: mine[0] ?? null, known: !!read.data };
}

/** "For 14 Alder Lane, Camas · Change", above the dates. */
export function WhichHome({ homes: all, picked, onPick, disabled = false }: { homes: Home[]; picked: string; onPick: (id: string) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const home = all.find((one) => one.id === picked) ?? all[0];
  useEffect(() => { if (open) document.querySelector<HTMLElement>(`[name="${id}-home"]:checked`)?.focus(); }, [open, id]);
  if (!home) return null;
  if (!open) {
    return (
      <p className="flex flex-wrap items-center gap-x-2 text-[15px] text-app-text" data-testid="travel.home">
        <span className="min-w-0 break-words">For <span className="font-semibold">{homeLine(home)}</span></span>
        <button type="button" onClick={() => setOpen(true)} disabled={disabled} className={TEXT_BUTTON}>Change<span className="sr-only"> which home the dates are for</span></button>
      </p>
    );
  }
  return (
    <fieldset className="min-w-0 space-y-2" data-testid="travel.homes">
      <legend className="mb-1.5 text-[15px] font-semibold text-app-text">Which home are these days for?</legend>
      {all.map((one) => (
        <label key={one.id} className={`flex min-h-[52px] cursor-pointer items-center gap-3 rounded-xl border px-4 py-2.5 text-[15px] font-semibold text-app-text ${FOCUS} ${one.id === home.id ? 'border-primary-600 bg-primary-50' : 'border-app-border-strong bg-app-surface hover:bg-app-hover'}`}>
          <input type="radio" name={`${id}-home`} checked={one.id === home.id} disabled={disabled} onChange={() => onPick(one.id)} className="h-5 w-5 shrink-0 accent-sky-700 dark:accent-sky-400" />
          <span className="min-w-0 break-words">{homeLine(one)}</span>
        </label>
      ))}
    </fieldset>
  );
}
