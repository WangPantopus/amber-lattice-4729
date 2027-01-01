// Towns, addresses and ZIP codes anywhere, for Pulse's World view and "Places you follow": the address search answers for
// the United States only, so towns elsewhere ("Kyoto") come from the place search.

import { geo } from '@pantopus/api';

export interface WorldPlace {
  id: string;
  name: string;
  /** What follows the name: its region and country. */
  region: string;
  latitude: number;
  longitude: number;
  /** 'address' for a street address; a town, ZIP code or place otherwise. */
  kind: string;
}

const same = (a: WorldPlace, b: WorldPlace) =>
  a.name.toLowerCase() === b.name.toLowerCase() && Math.abs(a.latitude - b.latitude) < 0.1 && Math.abs(a.longitude - b.longitude) < 0.1;

/** Throws when nothing was found and one of the two couldn't be read: that isn't "no such place". */
export async function findPlaces(q: string, near: { lat: number; lng: number } | null, signal: AbortSignal): Promise<WorldPlace[]> {
  const [addresses, towns] = await Promise.allSettled([
    geo.autocompleteWithAbort(q, signal, near ? { near } : undefined),
    geo.searchPlaces(q, near && { latitude: near.lat, longitude: near.lng }, signal),
  ]);
  const found: WorldPlace[] = [
    ...(addresses.status === 'fulfilled' ? addresses.value.suggestions || [] : []).filter((s) => s.center && (s.center.lat || s.center.lng)).map((s) => ({
      id: s.suggestion_id, name: s.primary_text, region: s.secondary_text || '', latitude: s.center.lat, longitude: s.center.lng, kind: s.kind,
    })),
    ...(towns.status === 'fulfilled' ? towns.value.places || [] : []).filter((p) => p.kind === 'place').map((p) => ({
      id: p.place_id || p.full_address || p.name, name: p.name, region: p.address || '', latitude: p.center.lat, longitude: p.center.lng, kind: p.kind,
    })),
  ];
  const failed = [addresses, towns].find((read) => read.status === 'rejected');
  if (!found.length && failed) throw (failed as PromiseRejectedResult).reason;
  const typed = q.trim().toLowerCase();
  const exact = (p: WorldPlace) => Number(p.kind !== 'address' && p.name.toLowerCase() === typed);
  return found.filter((p, i) => p.name && !found.slice(0, i).some((before) => same(before, p))).sort((a, b) => exact(b) - exact(a));
}
