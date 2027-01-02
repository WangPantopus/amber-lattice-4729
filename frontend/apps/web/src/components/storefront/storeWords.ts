import type { BusinessLocation } from '@pantopus/api';
import type { OrderErrorDetails, StorefrontCommerce } from '@pantopus/api/endpoints/storefrontOrders';
import { apiError } from '@/components/money/money';

/**
 * "2:30 PM", with the day when it isn't today's ("2:30 PM tomorrow", "9:00 AM on Monday"). Null when there is no time.
 * `timeZone`: the business's, where the time is its own; this browser's without it.
 */
export function clockTime(iso: string | null | undefined, now = new Date(), timeZone?: string | null): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const read = (zone: { timeZone?: string }) => {
    const time = at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...zone });
    // "12/20/2026", the date there, read as a day.
    const day = (date: Date) => Date.parse(date.toLocaleDateString('en-US', zone));
    const days = Math.round((day(at) - day(now)) / 86_400_000);
    if (days === 0) return time;
    if (days === 1) return `${time} tomorrow`;
    return `${time} on ${at.toLocaleDateString('en-US', days > 1 && days < 7 ? { weekday: 'long', ...zone } : { month: 'short', day: 'numeric', ...zone })}`;
  };
  if (!timeZone) return read({});
  try {
    return read({ timeZone });
  } catch {
    // A zone this browser doesn't know: its own time, instead of no page.
    return read({});
  }
}

/** "Pacific Time", when this browser's clock reads another time there than here. */
export function otherZone(timezone: string | null | undefined, sample: string | null | undefined): string | null {
  if (!timezone || !sample) return null;
  try {
    const read = (timeZone?: string) => new Intl.DateTimeFormat('en-US', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(new Date(sample));
    if (read(timezone) === read()) return null;
    const name = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'longGeneric' }).formatToParts(new Date(sample)).find((part) => part.type === 'timeZoneName');
    return name?.value ?? timezone;
  } catch {
    return null;
  }
}

export const pausedText = (resumeAt: string | null | undefined) => {
  const back = clockTime(resumeAt);
  return back ? `Not taking orders right now — back at ${back}.` : 'Not taking orders right now.';
};

export const pausedNow = (commerce: StorefrontCommerce) => Boolean(commerce.paused_until) && Date.parse(commerce.paused_until!) > Date.now();

/** What the page says about ordering, for one location: the server's `open_for_orders_now` is the main one's hours, and where to come its words. */
export function commerceAt(shop: StorefrontCommerce, place: BusinessLocation | null): StorefrontCommerce {
  const words = shop.location_words?.find(({ location_id: id }) => id === place?.id);
  const commerce = words ? { ...shop, pickup_instructions: words.pickup_instructions, car_side_instructions: words.car_side_instructions } : shop;
  if (!place || place.is_primary || place.is_open_now === undefined) return commerce;
  const taking = commerce.ordering_enabled && !pausedNow(commerce) && (commerce.prepaid_available || commerce.pay_at_pickup_available);
  return { ...commerce, open_for_orders_now: taking && place.is_open_now !== false };
}

/** How far ahead, in words: "1 hour", "90 min", "24 hours". */
export const noticeText = (minutes: number) => (minutes % 60 ? `${minutes} min` : minutes === 60 ? '1 hour' : minutes > 1440 && minutes % 1440 === 0 ? `${minutes / 1440} days` : `${minutes / 60} hours`);

/** `batch_open`: something on the menu has a pickup time of its own and can be ordered for it, whether the shop is open or not. */
export type ShopCommerce = StorefrontCommerce & { batch_open?: boolean };

/**
 * "Open for orders · Ready in about 15 min", or why not. `prep`: how long this bag takes; null while that isn't known, so that no
 * shorter time is promised first. Without it, the shop's usual.
 */
export function storeLine(commerce: ShopCommerce, prep: number | null = commerce.default_prep_minutes): { open: boolean; text: string } {
  if (!commerce.ordering_enabled) return { open: false, text: 'Not taking orders right now.' };
  if (pausedNow(commerce)) return { open: false, text: pausedText(commerce.paused_until) };
  if (!commerce.open_for_orders_now && commerce.scheduled_pickup_enabled) return { open: false, text: 'Closed right now. You can schedule a pickup for later.' };
  if (!commerce.open_for_orders_now && commerce.batch_open && (commerce.prepaid_available || commerce.pay_at_pickup_available)) return { open: false, text: 'Closed right now. You can still order what shows a pickup time.' };
  if (!commerce.open_for_orders_now) return { open: false, text: 'Closed for orders right now. You can still fill your bag.' };
  return { open: true, text: `Open for orders${prep ? ` · Ready in about ${prep} min` : ''}` };
}

export interface OrderProblem {
  code: string;
  text: string;
  details?: OrderErrorDetails | null;
}

/**
 * Why this buyer can't pay this order at pickup, from the refusal's code or the preview's reason, and what they can do:
 * paying by card is offered only where the business takes cards, and proving a phone only where the server can check one.
 */
export function pickupText(why: string | null | undefined, capText: string, cardOk: boolean, phoneOk = false): string {
  switch (why) {
    case 'PAY_AT_PICKUP_GUEST_REFUSED': case 'guest_sign_in_required':
      return cardOk ? 'Sign in to pay at pickup, or pay by card now.' : 'Sign in to order: this business takes payment at pickup, from people with an account.';
    case 'PAY_AT_PICKUP_VERIFICATION_REQUIRED': case 'verification_required':
      return `To pay at pickup, verify your ${phoneOk ? 'phone or your home' : 'home'} first.${cardOk ? ' Or pay by card now.' : ''}`;
    case 'PAY_AT_PICKUP_CAP_EXCEEDED': case 'over_cap':
      return `Pay at pickup is up to ${capText}. ${cardOk ? 'Pay by card or trim your bag.' : 'Trim your bag to go on.'}`;
    case 'PAY_AT_PICKUP_LIMIT_REACHED': case 'open_order_limit':
      return `You already have 2 orders to pay for at pickup. Pick one up first${cardOk ? ', or pay by card now' : ''}.`;
    case 'PAY_AT_PICKUP_RESTRICTED': case 'prepaid_required':
      return cardOk ? 'Online card payment is required for this order.' : 'Pay at pickup isn’t available for this order.';
    case 'disabled_by_store': return 'This business takes card payment only.';
    default: return `Pay at pickup isn’t available for this order.${cardOk ? ' Pay by card now.' : ''}`;
  }
}
export const needsVerifying = (why: string | null | undefined) => why === 'PAY_AT_PICKUP_VERIFICATION_REQUIRED' || why === 'verification_required';

/** What to say for each refusal (contract §2). A code this list doesn't have keeps the server's own sentence. */
export function problemText(code: string | undefined, serverText: string, details?: OrderErrorDetails | null): string {
  switch (code) {
    case 'OWN_BUSINESS': return 'You can’t place an order with your own business.';
    case 'BLOCKED': return serverText || 'You can’t order from this business right now.';
    case 'UNPUBLISHED_BUSINESS': return 'This business isn’t open on Pantopus right now.';
    case 'STORE_PAUSED': return pausedText(details?.resume_at);
    case 'PAY_AT_PICKUP_CAP_EXCEEDED': return details?.cap_text ? `Pay at pickup is up to ${details.cap_text.replace(/\.00$/, '')}. Pay by card or trim your bag.` : serverText;
    case 'PAY_AT_PICKUP_GUEST_REFUSED': return 'Sign in to pay at pickup, or pay by card now.';
    case 'PAY_AT_PICKUP_RESTRICTED': return 'Online card payment is required for this order.';
    case 'PRICE_CHANGED': return 'A price changed since you opened your bag. Here is the new total.';
    default: return serverText;
  }
}

/** The same for a call that failed. */
export function orderProblem(error: unknown): OrderProblem & { status?: number } {
  const { code, message, status } = apiError(error);
  const details = (error as { data?: { details?: OrderErrorDetails } } | null)?.data?.details ?? null;
  return { code: code ?? '', text: problemText(code, message, details), details, status };
}
