// "Order, book & shop" (navigation simplification, spec 2.1b): the one door into local commerce. Every door of the app
// (🔍, "Order & Book" on Today, the menu, the new Pulse's bag, the hub's "Explore local shops") opens it with this address.
//
// It is Discover's list. `view=list` says so because, while the business map is on for a person, a bare `/app/discover` is
// that map (founder, December 9): the map keeps its address and every link to it, one tap from the list ("Map"), and its
// own "List" comes back here.

const DISCOVER = '/app/discover';

/** The list; with words, the search across everything, as the top bar's search opens it. */
export function doorwayHref(words = ''): string {
  const q = words.trim();
  return q ? `${DISCOVER}?q=${encodeURIComponent(q)}` : `${DISCOVER}?view=list`;
}

/** The list from the map: the words searched there are looked up among the businesses. */
export function doorwayListHref(words = ''): string {
  const q = words.trim();
  return q ? `${DISCOVER}?scope=businesses&q=${encodeURIComponent(q)}` : doorwayHref();
}
