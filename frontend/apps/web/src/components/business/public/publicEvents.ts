// Where people find a business, counted without who they are (Wave F §4.1, F-INV-2). A tap on the map card or the
// business page's buttons is sent fire-and-forget (it never holds up the call, the route or the page it opens), and a
// visit to /b/:username says where it came from with ?source=, read once and taken out of the address so a copied link
// doesn't carry it on.

import * as api from '@pantopus/api';
import type { BusinessPageSource, BusinessPublicEvent, BusinessPublicEventSource } from '@pantopus/api';

export function trackBusinessTap(businessId: string | null | undefined, event: BusinessPublicEvent, source: BusinessPublicEventSource): void {
  if (!businessId) return;
  api.businesses.sendBusinessPublicEvent(String(businessId), event, source);
}

/** The business's page, saying where the visit came from. */
export function businessPagePath(username: string, source: BusinessPageSource, extra?: Record<string, string>): string {
  const params = new URLSearchParams({ ...(extra || {}), source });
  return `/b/${encodeURIComponent(username)}?${params.toString()}`;
}

/** Adds ?source= to a /b/:username address (one a server built, say); any other address is left as it is. */
export function withPageSource(href: string, source: BusinessPageSource): string {
  if (!/^\/b\/[^/?#]+(?:[?#]|$)/.test(href)) return href;
  const [path, hash = ''] = href.split('#');
  const joiner = path.includes('?') ? '&' : '?';
  return `${path}${joiner}source=${source}${hash ? `#${hash}` : ''}`;
}

/** The visit's source from this page's address (allowlisted), taken out of the address bar. Null when there's none. */
export function takePageSource(): BusinessPageSource | null {
  if (typeof window === 'undefined') return null;
  const url = new URL(window.location.href);
  const raw = url.searchParams.get('source');
  if (raw == null) return null;
  // Pantopus's own suggestion, and another shop named beside something sold out, are the storefront's to read with the rest of the link
  // (storefront/Storefront.tsx). For everything else the visit is a direct one.
  if (raw === 'assistant' || raw === 'elsewhere') return null;
  url.searchParams.delete('source');
  try {
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  } catch { /* the address keeps it; the count is still right */ }
  return api.businesses.isBusinessPageSource(raw) ? raw : null;
}

/** What a tap on the page says of where it came from: the visit's own source, or the page itself when it was opened directly. */
export function tapSourceOf(source: BusinessPageSource | null | undefined): BusinessPublicEventSource {
  return source && source !== 'direct_link' ? source : 'business_page';
}

const CTA_EVENTS = new Set<BusinessPublicEvent>(['cta_call', 'cta_directions', 'cta_website', 'cta_message', 'cta_quote', 'cta_book']);

/**
 * Which button of a business page a click landed on: one marked data-cta, a phone link, a map link, or the Book and
 * Ask for a quote buttons (by their test ids). Null for anything else.
 */
export function ctaEventOf(target: EventTarget | null): BusinessPublicEvent | null {
  const el = (target as Element | null)?.closest?.('a,button') as HTMLAnchorElement | HTMLButtonElement | null;
  if (!el || (el instanceof HTMLButtonElement && el.disabled)) return null;
  const marked = el.getAttribute('data-cta') as BusinessPublicEvent | null;
  if (marked && CTA_EVENTS.has(marked)) return marked;
  const href = el.getAttribute('href') || '';
  if (href.startsWith('tel:')) return 'cta_call';
  if (/^https:\/\/(maps\.google\.com|www\.google\.com\/maps|maps\.apple\.com)/.test(href)) return 'cta_directions';
  const id = el.getAttribute('data-testid') || '';
  if (id === 'business-book' || id.startsWith('book-')) return 'cta_book';
  if (id === 'ask-quote' || id.startsWith('ask-quote-')) return 'cta_quote';
  return null;
}
