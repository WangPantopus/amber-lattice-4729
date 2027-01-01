// Where an item is sold, in words, for its customers and for the team.

interface Place { id: string; label?: string | null; address?: string | null; city?: string | null }

/** "Downtown, Camas". */
export const placeName = (place: Place) => {
  const label = place.label?.trim();
  const city = place.city?.trim();
  if (!label) return place.address?.trim() || city || 'this location';
  return city && !label.toLowerCase().includes(city.toLowerCase()) ? `${label}, ${city}` : label;
};

/** "Only at Downtown, Camas", or null for what is sold everywhere (or at places this page doesn't know). */
export function onlyAt(ids: string[] | null | undefined, places: Place[]): string | null {
  if (!ids) return null;
  const at = places.filter((place) => ids.includes(place.id));
  if (at.length === 0 || at.length === places.length) return null;
  if (at.length <= 2) return `Only at ${at.map(placeName).join(' and ')}`;
  return `Only at ${placeName(at[0])} and ${at.length - 1} other locations`;
}
