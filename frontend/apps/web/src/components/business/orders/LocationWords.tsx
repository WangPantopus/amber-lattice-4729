'use client';

import { useId, useState } from 'react';
import type { CommerceSettings } from '@pantopus/api/endpoints/storefrontOrders';

export type WordsKey = 'pickup_instructions' | 'car_side_instructions';
export type LocationWordsDraft = Record<string, Record<WordsKey, string>>;
type Places = NonNullable<CommerceSettings['location_words']>;

export const locationWordsOf = (places: Places | undefined): LocationWordsDraft =>
  Object.fromEntries((places ?? []).map((place) => [place.location_id, { pickup_instructions: place.pickup_instructions ?? '', car_side_instructions: place.car_side_instructions ?? '' }]));

/** Only the texts that were changed here, so that a colleague's at another location stays. Null when none was. */
export function changedWords(places: Places | undefined, draft: LocationWordsDraft, keys: WordsKey[]) {
  const change: Record<string, Partial<Record<WordsKey, string | null>>> = {};
  for (const place of places ?? []) {
    for (const key of keys) {
      const text = draft[place.location_id]?.[key].trim() || null;
      if (text !== (place[key] ?? null)) change[place.location_id] = { ...change[place.location_id], [key]: text };
    }
  }
  return Object.keys(change).length ? change : null;
}

/** Under the shop's own text: what counts at one of its locations in its place. Only for a shop with several. */
export default function LocationWords({ field, about, places, draft, shop, disabled, problem, onChange }: {
  field: WordsKey;
  /** "Where to park": what the texts say, for whoever hears the fields read out. */
  about: string;
  places: Places;
  draft: LocationWordsDraft;
  /** The shop's text, which counts where a location has none. */
  shop: string;
  disabled: boolean;
  problem: { field?: string; text: string } | null;
  onChange: (locationId: string, text: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(() => places.some((place) => place[field]));
  if (!open) {
    return disabled ? null : <button type="button" onClick={() => setOpen(true)} data-testid={`own-${field}`} className="mt-1 min-h-[44px] text-left text-sm font-semibold text-violet-700 hover:underline">Say something else at one location</button>;
  }
  return (
    <fieldset className="mt-3 space-y-3 rounded-xl border border-app-border p-3" data-testid={`words-${field}`}>
      <legend className="px-1 text-xs font-semibold text-app-text">{about}, by location</legend>
      <p className="text-xs text-app-text-secondary">Leave it empty where the text above is right. Anybody filling a bag can read these.</p>
      {places.map((place) => {
        const wrong = problem?.field === `location_words.${place.location_id}.${field}` ? problem.text : null;
        return (
          <div key={place.location_id}>
            <label htmlFor={`${id}-${place.location_id}`} className="mb-1 block text-xs font-medium text-app-text-secondary">{place.name}</label>
            <textarea id={`${id}-${place.location_id}`} rows={2} maxLength={300} value={draft[place.location_id]?.[field] ?? ''} disabled={disabled} placeholder={shop.trim() ? 'Same as above' : 'Nothing yet'}
              aria-invalid={wrong ? true : undefined} onChange={(event) => onChange(place.location_id, event.target.value)}
              className="w-full resize-none rounded-xl border border-app-border bg-app-surface px-3 py-2 text-base text-app-text disabled:opacity-60 sm:text-sm" />
            {wrong && <p role="alert" className="mt-1 text-xs text-red-600">{wrong}</p>}
          </div>
        );
      })}
    </fieldset>
  );
}
