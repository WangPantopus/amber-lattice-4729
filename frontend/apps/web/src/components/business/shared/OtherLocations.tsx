import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { BusinessLocation } from '@pantopus/api';

// Requests at once when the same hours go to many locations.
const AT_ONCE = 4;

/** The business's other places that keep hours, to save the same ones there. */
export function useOtherLocations(businessId: string, locationId: string, enabled: boolean) {
  const { data } = useQuery({
    queryKey: ['business-other-locations', businessId],
    queryFn: async () => (await api.businesses.getLocations(businessId)).locations || [],
    enabled,
    retry: false,
  });
  return (data || []).filter((row) => row.id !== locationId && (row as { location_type?: string }).location_type !== 'mailing_only');
}

const nameOf = (location: BusinessLocation) => [location.label, location.city].filter(Boolean).join(', ') || location.address;

/** Runs `save` for each location, a few at a time. Answers the ones that didn't go through, by name. */
export async function saveAtEach(locations: BusinessLocation[], save: (locationId: string) => Promise<unknown>): Promise<BusinessLocation[]> {
  const failed: BusinessLocation[] = [];
  const queue = [...locations];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      try { await save(next.id); } catch { failed.push(next); }
    }
  }));
  return failed;
}

/** "Saved here and at 3 other locations.", and which ones didn't take it. */
export function savedAtEach(done: number, failed: BusinessLocation[]): { notice: string; error: string } {
  const ok = done - failed.length;
  return {
    notice: ok > 0 ? `Saved here and at ${ok} other ${ok === 1 ? 'location' : 'locations'}.` : 'Saved here.',
    error: failed.length ? `Not saved at ${failed.map(nameOf).join('; ')}. Those are still picked: save again to retry.` : '',
  };
}

/** "Same at my other locations": which ones. Nothing is drawn for a business with one place. */
export default function OtherLocations({ locations, picked, onChange, legend, disabled }: {
  locations: BusinessLocation[];
  picked: Set<string>;
  onChange: (picked: Set<string>) => void;
  legend: string;
  disabled: boolean;
}) {
  if (locations.length === 0) return null;
  const all = locations.every((location) => picked.has(location.id));
  const toggle = (id: string) => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    onChange(next);
  };
  return (
    <fieldset disabled={disabled} className="mt-4 rounded-lg border border-app-border p-3" data-testid="other-locations">
      <legend className="px-1 text-xs font-medium text-app-text-strong">{legend}</legend>
      <div className="flex max-h-44 flex-wrap gap-x-5 gap-y-2 overflow-y-auto">
        {locations.length > 1 && (
          <label className="inline-flex items-center gap-2 text-sm font-medium text-app-text">
            <input type="checkbox" checked={all} onChange={() => onChange(new Set(all ? [] : locations.map((location) => location.id)))} /> All {locations.length}
          </label>
        )}
        {locations.map((location) => (
          <label key={location.id} className="inline-flex items-center gap-2 text-sm text-app-text">
            <input type="checkbox" checked={picked.has(location.id)} onChange={() => toggle(location.id)} /> {nameOf(location)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
