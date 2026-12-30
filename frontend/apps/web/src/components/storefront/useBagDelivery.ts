import { useCallback, useState } from 'react';
import type { DeliveryAddress, DeliverySlot, PreviewFulfillment } from '@pantopus/api/endpoints/storefrontOrders';

/** Why this bag can't be delivered: the server's reason and sentence, and what it said of the shop's delivery then. */
export interface NotDelivered { reason: string; text: string; said: PreviewFulfillment | null }

export const NO_ADDRESS: DeliveryAddress = { recipient: '', street: '', unit: '', city: '', state: '', zip: '', phone: '', way_in: '' };
const ADDRESS_FIELDS = new Set(['address', ...Object.keys(NO_ADDRESS)]);
/** Reasons that are about where it goes: the bag itself could be delivered to another address. */
export const ABOUT_ADDRESS = new Set(['too_far', 'distance_unknown', 'tax_undecided']);

/** The field of the address a refusal is about, or null. */
export const addressFieldOf = (error: unknown): string | null => {
  const field = (error as { data?: { field?: unknown } } | null)?.data?.field;
  return typeof field === 'string' && ADDRESS_FIELDS.has(field) ? field : null;
};

/**
 * Whether this bag is picked up or brought, where to, and when. All of it lives only while the bag is open: the address goes to the server
 * with the bag it is priced for and nowhere else. Never into the browser's storage, an address bar, a log or the key of a cached answer: those
 * get `version`, a count that says no more than "another address".
 */
export function useBagDelivery() {
  const [way, setWay] = useState<'pickup' | 'local_delivery'>('pickup');
  const [address, keepAddress] = useState<DeliveryAddress | null>(null);
  const [version, setVersion] = useState(0);
  // What is typed, also while it is put right.
  const [draft, setDraft] = useState<DeliveryAddress>(NO_ADDRESS);
  const [addressProblem, setAddressProblem] = useState<{ field: string; text: string } | null>(null);
  const [time, setTime] = useState<DeliverySlot | null>(null);
  const [timeProblem, setTimeProblem] = useState<string | null>(null);
  const [full, setFull] = useState<string[]>([]);
  const [not, setNot] = useState<NotDelivered | null>(null);

  const setAddress = useCallback((next: DeliveryAddress | null) => {
    keepAddress(next);
    setVersion((before) => before + 1);
    setAddressProblem(null);
    setNot((before) => (before && ABOUT_ADDRESS.has(before.reason) ? null : before));
    if (next) setDraft(next);
  }, []);
  /** The server didn't take it: it is put right where it was typed. */
  const refuseAddress = useCallback((field: string, text: string) => { setAddress(null); setAddressProblem({ field, text }); }, [setAddress]);
  const loseTime = useCallback((text: string, start?: string) => {
    setTime(null);
    setTimeProblem(text);
    if (start) setFull((before) => [...before, start]);
  }, []);
  const pickTime = useCallback((next: DeliverySlot) => { setTime(next); setTimeProblem(null); }, []);
  /** It can't be brought after all: the bag is for pickup again, and says why. */
  const cannot = useCallback((next: NotDelivered) => { setNot(next); setWay('pickup'); }, []);
  const choose = useCallback((next: 'pickup' | 'local_delivery') => { setWay(next); setNot(null); }, []);

  return { way, choose, address, setAddress, version, draft, setDraft, addressProblem, refuseAddress, time, pickTime, loseTime, timeProblem, full, not, cannot, forgetNot: useCallback(() => setNot(null), []) };
}
export type BagDelivery = ReturnType<typeof useBagDelivery>;
