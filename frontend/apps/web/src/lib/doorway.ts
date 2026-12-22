// "Order, book & shop" (navigation simplification, spec 2.1b): the one door into local commerce. Every door of the app
// (🔍, "Order & Book" on Today, the menu, the new Pulse's bag, the hub's "Explore local shops") opens it with this address.
//
// It is Discover's list. `view=list` says so because, while the business map is on for a person, a bare `/app/discover` is
// that map (founder, December 9), as it was left: it keeps its address and every link to it. The list opens the map with
// `view=map` on what the list shows, and the map's own "List" comes back to the list with the words and the chips. The list
// keeps its address in step with what it shows (useDiscoverData), so Back and a reload bring it back as it was.

export const DISCOVER_PATH = '/app/discover';

/** The chips over the list: the intent picked (components/discover/doorwayIntents.ts) and "Open now", which the map has too. */
export interface DoorwayChips {
  intent?: string | null;
  openNow?: boolean;
}

function discover(params: Record<string, string | null | undefined>): string {
  const query = Object.entries(params).flatMap(([key, value]) => (value ? [`${key}=${encodeURIComponent(value)}`] : []));
  return `${DISCOVER_PATH}?${query.join('&')}`;
}

/** The list; with words, the search across everything, as the top bar's search opens it. */
export function doorwayHref(words = ''): string {
  const q = words.trim();
  return discover(q ? { q } : { view: 'list' });
}

/** The list with these words looked up among the businesses, and these chips on. */
export function doorwayListHref(words = '', { intent, openNow }: DoorwayChips = {}): string {
  const q = words.trim();
  return discover({ ...(q ? { scope: 'businesses', q } : { view: 'list' }), intent, open: openNow ? '1' : null });
}

/** What the map is opened on from another screen. */
export interface MapOpening extends DoorwayChips {
  words?: string;
  /** A place that isn't on Pantopus, by its listing's id: the map opens at its pin with its card open. */
  place?: string | null;
  /** Where that place is; none for one that only serves an area (its address is never shown). */
  at?: { lat: number; lng: number } | null;
  /** How far away the farthest of what the list shows is, so the map opens wide enough to hold it. */
  miles?: number | null;
}

export function doorwayMapHref({ words = '', place, at, miles, intent, openNow }: MapOpening = {}): string {
  return discover({
    view: 'map',
    q: words.trim(),
    place,
    at: place && at ? `${at.lat},${at.lng}` : null,
    miles: miles ? String(Math.ceil(miles)) : null,
    intent,
    open: openNow ? '1' : null,
  });
}

/** The map at one listing, with its card open: from the list, a search, Pulse. */
export function listingMapHref(
  listing: { id: string; lat: number | null; lng: number | null; serves_area?: boolean },
  opening: Pick<MapOpening, 'words' | 'intent' | 'openNow'> = {},
): string {
  const { lat, lng } = listing;
  return doorwayMapHref({ ...opening, place: listing.id, at: !listing.serves_area && lat != null && lng != null ? { lat, lng } : null });
}

/** What `doorwayMapHref` says; null for any other address. */
export function readMapOpening(params: { get(name: string): string | null }): MapOpening | null {
  if (params.get('view') !== 'map') return null;
  const place = params.get('place');
  const [lat, lng] = (params.get('at') ?? '').split(',').map(Number);
  const miles = Number(params.get('miles'));
  return {
    words: params.get('q')?.trim() ?? '',
    place,
    at: place && lat && lng && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null,
    miles: miles > 0 ? miles : null,
    intent: params.get('intent'),
    openNow: params.get('open') === '1',
  };
}
