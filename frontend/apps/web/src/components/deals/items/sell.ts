// "Sell with Pantopus" while it is written (docs/product/deal-agent/07-items-contract.md, sections 8 and 10), and what goes out. A minimum is
// only ever sent to the route that reads the terms back: it isn't kept with the listing's draft, nor in this browser.

import { dealItems, deals } from '@pantopus/api';
import { centsOf } from '../parts';
import { samePermission, type Allowed } from '../Permission';
import { fromField, toField } from '../times';

export interface SellDraft {
  min: string;
  by: string;
  loading: 'buyer' | 'seller' | 'open';
  /** They said who loads, also when it stays open. Until then it is left out, and a remembered preference may stand in. */
  loadingSaid?: boolean;
  strategy: 'fast' | 'balanced' | 'top';
  until: string;
  level: dealItems.ItemLevel;
  aim: string;
  last: string;
  /** With "Handle everything": from which price it may accept one offer. */
  autoFrom: string;
  /** Which fields came from a remembered preference. */
  learned?: deals.Learned[];
}
export const NO_SELL: SellDraft = { min: '', by: '', loading: 'open', strategy: 'balanced', until: '', level: 'assist', aim: '', last: '', autoFrom: '' };
const dollars = (cents: number | null | undefined) => (cents ? String(cents / 100) : '');
const money = (typed: string) => (typed.trim() ? centsOf(typed) : null);

/** `saved`: as it runs now, with its own end and what is still allowed. */
export function sellDraft(terms: dealItems.SellerTerms & { zone?: string }, saved: boolean): SellDraft {
  return {
    min: dollars(terms.min_net_cents), by: toField(terms.by, terms.zone), loading: terms.loading ?? 'open', loadingSaid: saved, strategy: terms.strategy ?? 'balanced', until: saved ? toField(terms.until, terms.zone) : '', level: saved && terms.auto ? 'handle' : terms.level === 'negotiate' ? 'negotiate' : 'assist',
    aim: dollars(terms.target_cents), last: dollars(terms.last_cents), autoFrom: saved ? dollars(terms.auto?.from_cents) : '', learned: terms.learned ?? [],
  };
}
/** `zone`: the clock where the item is, in which the day and the hour were typed. */
export function sellTerms(draft: SellDraft, zone: string | null): dealItems.SellerTerms {
  const from = money(draft.autoFrom);
  // With "Handle everything" it negotiates only from a first offer of their own: a last one alone allows nothing, so it isn't sent.
  return {
    ...(draft.learned?.length ? { learned: draft.learned } : {}), level: draft.level, min_net_cents: money(draft.min), by: fromField(draft.by, zone)?.toISOString() ?? null, ...(draft.loading !== 'open' ? { loading: draft.loading } : draft.loadingSaid ? { loading: null } : {}), strategy: draft.strategy, until: fromField(draft.until, zone)?.toISOString() ?? null,
    ...(draft.level === 'assist' ? {} : { target_cents: money(draft.aim), last_cents: money(draft.aim) || draft.level === 'negotiate' ? money(draft.last) : null }), auto: draft.level === 'handle' && from ? { from_cents: from } : null,
  };
}
export function sellWrong(draft: SellDraft): Partial<Record<'min' | 'aim' | 'last' | 'autoFrom', string>> {
  const bad = (typed: string) => typed.trim() && (centsOf(typed) ?? 0) < 100;
  return {
    ...(bad(draft.min) ? { min: 'Check this amount.' } : {}), ...(draft.level !== 'assist' && bad(draft.aim) ? { aim: 'Check this amount.' } : {}), ...(draft.level !== 'assist' && bad(draft.last) ? { last: 'Check this amount.' } : {}),
    ...(draft.level === 'handle' && bad(draft.autoFrom) ? { autoFrom: 'Check this amount.' } : {}),
  };
}

/**
 * Turns on what was read on the form, once the listing is there: with the same tap, and only if the server says exactly the
 * same about the listing as it is now. Anything else is shown first. Answers whether it is on.
 */
export async function startSelling(listingId: string, terms: dealItems.SellerTerms, shown: Allowed): Promise<boolean> {
  try {
    const now = await dealItems.previewSell(listingId, terms);
    if (!now.card_id || !samePermission(shown, now)) return false;
    await deals.startDeal(now.card_id);
    return true;
  } catch {
    return false;
  }
}

/** Instructions that couldn't be turned on with the listing: its page opens with them. Handed over here, never in an address. */
let handed: { listingId: string; draft: SellDraft; at: number } | null = null;
export const handSelling = (listingId: string, draft: SellDraft) => { handed = { listingId, draft, at: Date.now() }; };
export const takeSelling = (listingId: string) => (handed?.listingId === listingId && Date.now() - handed.at < 60_000 ? handed.draft : null);
export const forgetSelling = () => { handed = null; };
