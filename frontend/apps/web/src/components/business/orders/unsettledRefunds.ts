// A refund whose answer never came may have gone through. It is kept with its id, for this tab and across a reload, until the
// server has said what became of it: the same id again is the same refund, and another id would be a second one.

export interface SentRefund { id: string; amount_cents: number | null; note: string | null; ask_id?: string; /** What the sheet showed as refunded when it was sent. */ expected_refunded_cents?: number; /** The choice made with it, about the reward the customer used. */ give_reward_back?: boolean }

const PREFIX = 'pantopus.refund.';
const KEPT_FOR_MS = 24 * 60 * 60 * 1000;
// A browser that keeps nothing still has it for as long as the page is open.
const inMemory = new Map<string, SentRefund>();

export function keepRefund(orderId: string, sent: SentRefund): void {
  inMemory.set(orderId, sent);
  try { sessionStorage.setItem(`${PREFIX}${orderId}`, JSON.stringify({ ...sent, at: Date.now() })); } catch { /* In memory then. */ }
}

export function forgetRefund(orderId: string): void {
  inMemory.delete(orderId);
  try { sessionStorage.removeItem(`${PREFIX}${orderId}`); } catch { /* Nothing was kept. */ }
}

export function unsettledRefund(orderId: string): SentRefund | null {
  const here = inMemory.get(orderId);
  if (here) return here;
  try {
    const kept = JSON.parse(sessionStorage.getItem(`${PREFIX}${orderId}`) || 'null') as (SentRefund & { at?: number }) | null;
    if (!kept || typeof kept.id !== 'string' || !(Date.now() - Number(kept.at) < KEPT_FOR_MS)) return null;
    return { id: kept.id, amount_cents: kept.amount_cents ?? null, note: kept.note ?? null, ...(kept.ask_id ? { ask_id: kept.ask_id } : {}),
      ...(typeof kept.expected_refunded_cents === 'number' ? { expected_refunded_cents: kept.expected_refunded_cents } : {}),
      ...(typeof kept.give_reward_back === 'boolean' ? { give_reward_back: kept.give_reward_back } : {}) };
  } catch {
    return null;
  }
}
