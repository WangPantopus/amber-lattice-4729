import { useEffect, useId } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { BusinessLocation } from '@pantopus/api';
import { ORDERED_KINDS } from './catalogItemForm';
import { placeName } from './placeNames';

const CONTROL = 'w-full rounded-lg border border-app-strong bg-surface px-3 py-2 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500';

/** The locations a business sells at, its main one first. Undefined until they are read, or for someone who may not see them. */
export function useSellingLocations(businessId: string): BusinessLocation[] | undefined {
  const { data } = useQuery({
    queryKey: ['business-other-locations', businessId],
    queryFn: async () => (await api.businesses.getLocations(businessId)).locations || [],
    enabled: Boolean(businessId),
    retry: false,
  });
  return data?.filter((row) => (row as { location_type?: string }).location_type !== 'mailing_only')
    .sort((a, b) => Number(b.is_primary) - Number(a.is_primary));
}

/** The locations to tick. Every one ticked is every location, the ones opened later too. */
export function PlaceList({ places, value, onChange, disabled }: { places: BusinessLocation[]; value: string[]; onChange: (value: string[]) => void; disabled?: boolean }) {
  return (
    <div className="flex max-h-44 flex-wrap gap-x-5 gap-y-2 overflow-y-auto" data-testid="sold-at-places">
      {places.map((place) => (
        <label key={place.id} className="inline-flex items-center gap-2 text-sm text-app">
          <input type="checkbox" className="h-4 w-4" checked={value.includes(place.id)} disabled={disabled}
            onChange={(e) => onChange(places.map((row) => row.id).filter((id) => (id === place.id ? e.target.checked : value.includes(id))))} />
          {placeName(place)}
        </label>
      ))}
    </div>
  );
}

/** "Sold at": every location, or only some of them. Nothing is drawn for a business with one place. */
export default function SoldAt({ businessId, kind, value, onChange }: {
  businessId: string;
  kind: string;
  /** Null: every location. */
  value: string[] | null;
  onChange: (value: string[] | null) => void;
}) {
  const id = useId();
  const places = useSellingLocations(businessId);
  // A location that was removed since is no longer one it is sold at.
  const known = value && places ? value.filter((one) => places.some((place) => place.id === one)) : value;
  const removed = Boolean(value && known && known.length < value.length);
  useEffect(() => { if (removed) onChange(known); }, [removed, known, onChange]);
  if (!places || (places.length < 2 && !value)) return null;
  return (
    <div data-testid="sold-at">
      <label htmlFor={`${id}-at`} className="block text-sm font-medium text-app-strong mb-1">{ORDERED_KINDS.has(kind) ? 'Sold at' : 'Offered at'}</label>
      <select id={`${id}-at`} value={value ? 'some' : 'all'} onChange={(e) => onChange(e.target.value === 'all' ? null : [])} className={CONTROL}>
        <option value="all">All locations</option>
        <option value="some">Only some locations</option>
      </select>
      {value && (
        <fieldset className="mt-2 rounded-lg border border-app bg-surface p-3">
          <legend className="sr-only">Which locations</legend>
          <PlaceList places={places} value={value} onChange={(next) => onChange(next.length === places.length ? null : next)} />
          {value.length === 0 && <p className="mt-2 text-xs text-app-muted">Tick each location that has it.</p>}
        </fieldset>
      )}
    </div>
  );
}
