'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, Search, X } from 'lucide-react';
import * as api from '@pantopus/api';
import type { GroupPerson } from '@pantopus/api/endpoints/chat';
import { getInitials } from '@pantopus/ui-utils';
import { usernameHandle } from '@pantopus/utils';
import { matchesTyped } from '@/lib/searchText';

/** The people this person may put in a group: their connections and the people in their home. */
export function useGroupPeople(roomId?: string) {
  return useQuery({ queryKey: ['chat', 'group-people', roomId ?? 'new'], queryFn: () => api.chat.getGroupPeople(roomId), staleTime: 0, retry: 1 });
}

export function PersonFace({ name, avatar, size = 'h-10 w-10' }: { name: string; avatar?: string | null; size?: string }) {
  return (
    <span className={`flex ${size} shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary-600 text-xs font-semibold text-white`} aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element -- a small avatar from the store it was uploaded to */}
      {avatar ? <img src={avatar} alt="" loading="lazy" className="h-full w-full object-cover" /> : getInitials(name)}
    </span>
  );
}

/** Finds someone in a list of people by name. Enter only searches: it never sends the form around it. */
export function PeopleSearch({ value, onChange, field }: { value: string; onChange: (value: string) => void; field?: React.Ref<HTMLInputElement> }) {
  return (
    <label className="relative mx-5 my-2 block shrink-0">
      <span className="sr-only">Search by name</span>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-app-text-muted" aria-hidden />
      <input ref={field} type="search" autoCorrect="off" value={value} onChange={(event) => onChange(event.target.value.slice(0, 100))} placeholder="Search by name"
        onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }}
        className="min-h-11 w-full rounded-xl border border-app-border bg-app-surface pl-9 pr-3 text-base text-app-text placeholder:text-app-text-muted focus:border-primary-600 focus:outline-none sm:text-sm" />
    </label>
  );
}

/** Search over those people, any number of them chosen. `room`: how many more the group can take. */
export default function PeoplePicker({ people, chosen, onChange, room, disabled }: {
  people: ReturnType<typeof useGroupPeople>;
  chosen: GroupPerson[];
  onChange: (next: GroupPerson[]) => void;
  room: number;
  disabled?: boolean;
}) {
  const [typed, setTyped] = useState('');
  const all = people.data?.people;
  const shown = useMemo(() => (all ?? []).filter((person) => matchesTyped(typed, person.name, person.username)), [all, typed]);
  const picked = useMemo(() => new Set(chosen.map((person) => person.id)), [chosen]);
  const full = chosen.length >= room;
  const field = useRef<HTMLInputElement>(null);
  const strip = useRef<HTMLUListElement>(null);
  // Whoever was chosen last is in sight.
  useEffect(() => { if (strip.current) strip.current.scrollLeft = strip.current.scrollWidth; }, [chosen.length]);
  const toggle = (person: GroupPerson) => onChange(picked.has(person.id) ? chosen.filter(({ id }) => id !== person.id) : [...chosen, person]);

  if (people.isPending) return <p role="status" className="px-5 py-10 text-center text-sm text-app-text-secondary">Loading people…</p>;
  if (!all) {
    return (
      <p role="alert" className="px-5 py-10 text-center text-sm text-app-text-secondary">
        The people you can add didn&rsquo;t load.{' '}
        <button type="button" onClick={() => void people.refetch()} className="font-semibold text-primary-700 underline">Try again</button>
      </p>
    );
  }
  if (!all.length) {
    return <p className="px-5 py-10 text-center text-sm text-app-text-secondary">You can add your connections and the people in your home. Connect with someone first.</p>;
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* One row, there from the start: names added to it never move the list under a finger. */}
      <div className="flex h-12 shrink-0 items-center pt-2">
        {chosen.length ? (
          <ul ref={strip} aria-label="Chosen" className="flex gap-1.5 overflow-x-auto px-5 [scrollbar-width:none]">
            {chosen.map((person) => (
              <li key={person.id} className="shrink-0">
                <button type="button" disabled={disabled} onClick={() => { toggle(person); field.current?.focus({ preventScroll: true }); }} aria-label={`Take ${person.name} off`}
                  className="flex min-h-9 items-center gap-1 rounded-full bg-primary-50 pl-3 pr-2 text-xs font-semibold text-primary-700 hover:bg-primary-100 disabled:opacity-60">
                  <span className="max-w-40 truncate">{person.name}</span><X className="h-3.5 w-3.5" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="px-5 text-xs text-app-text-secondary">Nobody chosen yet</p>}
      </div>
      <PeopleSearch value={typed} onChange={setTyped} field={field} />
      {full && <p role="status" className="px-5 pb-2 text-xs text-app-text-secondary">A group can have up to {people.data?.limit} people.</p>}
      <ul aria-label="People you can add" className="min-h-0 flex-1 overflow-y-auto pb-2">
        {shown.map((person) => {
          const on = picked.has(person.id);
          const shut = disabled || person.in_group || (full && !on);
          return (
            <li key={person.id} className="[contain-intrinsic-size:auto_56px] [content-visibility:auto]">
              <label className={`flex min-h-14 items-center gap-3 px-5 py-2 ${shut ? 'cursor-default' : 'cursor-pointer hover:bg-app-hover'}`}>
                <PersonFace name={person.name} avatar={person.avatar_url} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-app-text">{person.name}</span>
                  <span className="block truncate text-xs text-app-text-secondary">{person.in_group ? 'In the group' : usernameHandle(person.username)}</span>
                </span>
                <input type="checkbox" className="peer sr-only" checked={on || person.in_group} disabled={shut} onChange={() => toggle(person)} />
                <span aria-hidden className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 peer-focus-visible:ring-2 peer-focus-visible:ring-primary-600 peer-focus-visible:ring-offset-2 ${
                  person.in_group ? 'border-transparent bg-app-surface-sunken text-app-text-muted' : on ? 'border-primary-600 bg-primary-600 text-white' : 'border-app-text-muted'}`}>
                  {(on || person.in_group) && <Check className="h-4 w-4" />}
                </span>
              </label>
            </li>
          );
        })}
        {!shown.length && <li className="px-5 py-8 text-center text-sm text-app-text-secondary">Nobody by that name. You can add your connections and the people in your home.</li>}
      </ul>
    </div>
  );
}
