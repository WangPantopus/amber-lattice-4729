import { useCallback, useState } from 'react';
import type { DeliveryAddress, DeliverySlot, PreviewFulfillment } from '@pantopus/api/endpoints/storefrontOrders';

export type Way = 'pickup' | 'local_delivery' | 'shipping';
/** The ways it comes to them. */
export type SentWay = Exclude<Way, 'pickup'>;
/** What the server said of the shop's delivery with a refusal. */
type Said = Partial<Pick<PreviewFulfillment, 'min_order_cents' | 'max_miles' | 'to_minimum_cents' | 'blocked_item_ids'>>;
/** Why this bag can't be delivered or shipped: the server's reason, or that they have no home or account it could go to. */
export interface NotDelivered { way: SentWay; reason: string; text: string; said: Said | null }

/** Reasons that are about the home, not the bag: another home might do. */
export const ABOUT_HOME = new Set(['too_far', 'distance_unknown', 'tax_undecided', 'other_state', 'state_unknown']);
/** What is typed beside a home. The rest of it is the home's own. */
export const TYPED = ['recipient', 'phone', 'way_in'] as const;
export type Typed = Partial<Record<(typeof TYPED)[number], string>>;
/** Something of the address that somebody types here, and not the home's own. */
export const isTyped = (field: string): boolean => (TYPED as readonly string[]).includes(field);

/** The field of the address a refusal is about, or null. */
export const addressFieldOf = (error: unknown): string | null => {
  const field = (error as { data?: { field?: unknown } } | null)?.data?.field;
  return typeof field === 'string' && ['address', 'recipient', 'street', 'unit', 'city', 'state', 'zip', 'phone', 'way_in'].includes(field) ? field : null;
};

// Only that it is to be brought, for this tab: closing the bag, or signing in on the way, doesn't quietly make it a pickup. Never where to.
const key = (businessId: string) => `pantopus.bag-way.${businessId}`;
const keptWay = (businessId: string): Way => { try { const kept = window.sessionStorage.getItem(key(businessId)); return kept === 'local_delivery' || kept === 'shipping' ? kept : 'pickup'; } catch { return 'pickup'; } };
export function keepWay(businessId: string, way: Way): void {
  try { if (way === 'pickup') window.sessionStorage.removeItem(key(businessId)); else window.sessionStorage.setItem(key(businessId), way); } catch { /* It opens as a pickup, and says so. */ }
}

/**
 * Whether this bag is picked up or brought, to which home, and when. Where it goes lives only while the bag is open and goes to the server with
 * the bag it is priced for, nowhere else: never into the browser's storage, an address bar, a log or the key of a cached answer. Those get
 * `version`, a count that says no more than "another one".
 */
export function useBagDelivery(businessId: string) {
  const [way, setWay] = useState<Way>(() => keptWay(businessId));
  const [address, keepAddress] = useState<DeliveryAddress | null>(null);
  const [version, setVersion] = useState(0);
  const [typed, setTyped] = useState<Typed>({});
  const [typing, setTyping] = useState(false);
  const [addressProblem, setAddressProblem] = useState<{ field: string; text: string } | null>(null);
  // `own`: they picked it. One that was only the soonest is replaced without a word.
  const [time, setTime] = useState<(DeliverySlot & { own: boolean }) | null>(null);
  const [timeProblem, setTimeProblem] = useState<string | null>(null);
  const [full, setFull] = useState<string[]>([]);
  const [not, setNot] = useState<NotDelivered | null>(null);

  const setAddress = useCallback((next: DeliveryAddress | null) => {
    keepAddress(next);
    setVersion((before) => before + 1);
    setAddressProblem(null);
  }, []);
  /** The server didn't take something of it: it is put right where it was typed. What is the home's own is said beside the home. */
  const refuseAddress = useCallback((field: string, text: string) => { setAddressProblem({ field, text }); if (isTyped(field)) setTyping(true); }, []);
  const pickTime = useCallback((next: DeliverySlot, own = true) => { setTime({ ...next, own }); setTimeProblem(null); }, []);
  /** That time can't be had any more. `text` null: nobody had chosen it, so there is nothing to say. */
  const loseTime = useCallback((text: string | null, start?: string) => {
    setTime(null);
    setTimeProblem(text);
    if (start) setFull((before) => [...before, start]);
  }, []);
  const choose = useCallback((next: Way) => { setWay(next); setNot(null); keepWay(businessId, next); }, [businessId]);
  /** It can't be brought after all: the bag is for pickup, and says why. */
  const cannot = useCallback((next: NotDelivered) => {
    setNot(next);
    setWay('pickup');
    // Adding a home or signing in brings them back to a delivery.
    if (next.reason !== 'needs_home' && next.reason !== 'needs_account') keepWay(businessId, 'pickup');
    if (ABOUT_HOME.has(next.reason)) setAddress(null);
  }, [businessId, setAddress]);
  const forgetNot = useCallback(() => { setNot(null); keepWay(businessId, 'pickup'); }, [businessId]);

  return { way, choose, address, setAddress, version, typed, setTyped, typing, setTyping, addressProblem, refuseAddress, clearProblem: useCallback(() => setAddressProblem(null), []),
    time, pickTime, loseTime, timeProblem, full, not, cannot, forgetNot };
}
export type BagDelivery = ReturnType<typeof useBagDelivery>;
