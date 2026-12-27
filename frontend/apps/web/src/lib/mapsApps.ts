/** A place to show outside Pantopus: a point, or the words to look up (an address, a business's name). */
export type MapsPlace = (
  | { latitude: number; longitude: number; name?: string | null }
  | { words: string }
) & { /** Where it is, instead of the way there. */ pinOnly?: boolean };

/**
 * Every way out of Pantopus to a map offers each of these, every time, and picks none for the person (the founder,
 * 2026-12-27). On a phone each link opens its app where there is one.
 */
export function mapsApps(place: MapsPlace): { key: 'apple' | 'google'; label: string; href: string }[] {
  const point = 'words' in place ? null : `${place.latitude},${place.longitude}`;
  const to = encodeURIComponent('words' in place ? place.words : `${place.latitude},${place.longitude}`);
  const name = 'words' in place ? null : place.name;
  const apple = !place.pinOnly ? `daddr=${to}` : point && name ? `ll=${to}&q=${encodeURIComponent(name)}` : `q=${to}`;
  const google = place.pinOnly ? `search/?api=1&query=${to}` : `dir/?api=1&destination=${to}`;
  return [
    { key: 'apple', label: 'Apple Maps', href: `https://maps.apple.com/?${apple}` },
    { key: 'google', label: 'Google Maps', href: `https://www.google.com/maps/${google}` },
  ];
}
