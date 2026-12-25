import type { DiscoverySearchResult, ItemSearchResult } from '@pantopus/api';

// "Order, Book & Shop" (navigation simplification, spec 2.1b): four one-tap intents over the business results and the
// action each business card leads with. Read only from what the search already answers for each business: whether it can be
// ordered from, the items the words matched (whether each can be ordered, is in stock, can be booked), its featured
// catalog items' kinds, its categories and whether it takes tasks. "Open now" is the server's own filter. Nothing here is
// a new read.

export type DoorwayIntent = 'order' | 'book' | 'quote' | 'open';

export const DOORWAY_INTENTS: { key: DoorwayIntent; label: string }[] = [
  { key: 'order', label: 'Order pickup' },
  { key: 'book', label: 'Book a service' },
  { key: 'quote', label: 'Ask for a quote' },
  { key: 'open', label: 'Open now' },
];

const BOOK_KINDS = new Set(['service', 'class', 'membership']);
const BOOK_WORDS = /beauty|salon|barber|hair|nail|fitness|gym|yoga|massage|spa|tutor|lesson|photograph|pet|groom|child|clean|personal/i;
const QUOTE_WORDS = /plumb|electric|handyman|lawn|landscap|moving|mover|home_services|home services|roof|paint|repair|contractor|hvac|construction|remodel|tech/i;

function kinds(result: DiscoverySearchResult): string[] {
  return [...(result.matched_items ?? []).map((item) => item.kind), ...(result.catalog_preview ?? []).map((item) => item.kind)];
}

function categoryText(result: DiscoverySearchResult): string {
  return [...(result.categories ?? []), result.business_type ?? ''].join(' ');
}

/** Only where the server says so: a bakery that takes no orders is still a bakery. No answer is a no. */
export function canOrder(result: DiscoverySearchResult): boolean {
  return result.takes_orders === true || (result.matched_items ?? []).some((item) => item.is_orderable);
}

export function canBook(result: DiscoverySearchResult): boolean {
  return (result.matched_items ?? []).some((item) => item.bookable)
    || kinds(result).some((kind) => BOOK_KINDS.has(kind))
    || BOOK_WORDS.test(categoryText(result));
}

export function canQuote(result: DiscoverySearchResult): boolean {
  return result.accepts_gigs || QUOTE_WORDS.test(categoryText(result)) || kinds(result).includes('service');
}

/** Whether a business fits the intent picked ("Open now" is filtered by the server, so everything shown fits it). */
export function fitsIntent(result: DiscoverySearchResult, intent: DoorwayIntent | null): boolean {
  if (!intent || intent === 'open') return true;
  if (intent === 'order') return canOrder(result);
  if (intent === 'book') return canBook(result);
  return canQuote(result);
}

/** The same for one thing to buy or book. */
export function itemFitsIntent(item: ItemSearchResult, intent: DoorwayIntent | null): boolean {
  if (intent === 'order') return item.is_orderable;
  if (intent === 'book') return item.bookable;
  if (intent === 'quote') return item.can_ask_quote === true;
  return true;
}

/** The action a business card leads with: "Order" (or "Sold out" when every matched item to order is out), "Book", "Ask quote". */
export function leadAction(result: DiscoverySearchResult, intent: DoorwayIntent | null = null): 'Order' | 'Sold out' | 'Book' | 'Ask quote' | null {
  const orderable = (result.matched_items ?? []).filter((item) => item.is_orderable);
  const order = canOrder(result);
  const book = canBook(result);
  const quote = canQuote(result);
  const pick = intent === 'book' && book ? 'book' : intent === 'quote' && quote ? 'quote' : order ? 'order' : book ? 'book' : quote ? 'quote' : null;
  if (pick === 'order') return orderable.length > 0 && orderable.every((item) => !item.in_stock) ? 'Sold out' : 'Order';
  if (pick === 'book') return 'Book';
  if (pick === 'quote') return 'Ask quote';
  return null;
}
