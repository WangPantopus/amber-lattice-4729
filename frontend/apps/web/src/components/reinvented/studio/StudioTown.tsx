'use client';

// ============================================================
// "A town" under "Where it shows" (founder 2026-12-26): a card of words only, from someone who shares no location and has
// no connections yet, goes to a town they type and shows as that town's area. The towns are the Census list the server
// carries. A photo or video never offers it: it stays where it was taken.
// ============================================================

import { useEffect, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { moments } from '@pantopus/api';

export type StudioTownPick = { id: string; label: string };

export function StudioTown({ town, onPick }: { town: StudioTownPick | null; onPick: (town: StudioTownPick | null) => void }) {
  const [q, setQ] = useState('');
  const [typed, setTyped] = useState('');
  const listId = useId();
  useEffect(() => {
    const t = window.setTimeout(() => setTyped(q.trim()), 180);
    return () => window.clearTimeout(t);
  }, [q]);
  const towns = useQuery({
    queryKey: ['moments', 'towns', typed.toLowerCase()],
    queryFn: ({ signal }) => moments.towns(typed, signal),
    enabled: typed.length >= 2,
    staleTime: 5 * 60_000,
  });
  const found = typed.length >= 2 ? towns.data?.towns ?? [] : [];
  const pick = (choice: StudioTownPick) => {
    onPick({ id: choice.id, label: choice.label });
    setQ('');
    setTyped('');
  };
  return (
    <>
      <label className="st-field">
        Town or ZIP code
        <input
          autoCorrect="off"
          autoComplete="address-level2"
          value={q}
          maxLength={64}
          placeholder={town ? town.label : 'Type a town or ZIP code'}
          aria-controls={listId}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || !typed) return;
            e.preventDefault();
            if (!towns.isFetching && found.length) pick(found[0]);
          }}
        />
      </label>
      {typed && towns.isError ? (
        <p className="st-note" role="alert">
          Couldn’t look up towns.
          <button type="button" className="st-found-again" onClick={() => void towns.refetch()}>
            Try again
          </button>
        </p>
      ) : found.length ? (
        <ul id={listId} className="st-found" aria-label="Towns found" aria-busy={towns.isFetching}>
          {found.map((choice) => (
            <li key={choice.id}>
              <button type="button" onClick={() => pick(choice)}>
                <strong>{choice.label}</strong>
              </button>
            </li>
          ))}
        </ul>
      ) : typed.length >= 2 && !towns.isFetching && towns.isSuccess ? (
        <p className="st-note" role="status">
          No town by that name.
        </p>
      ) : null}
      <p className="st-note">People near that town see it. It never shows where you are.</p>
    </>
  );
}
