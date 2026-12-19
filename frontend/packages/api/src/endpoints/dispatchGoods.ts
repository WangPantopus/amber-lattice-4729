// ============================================================
// THINGS, NOT SERVICES (Track A, Real-World Dispatch Stage 2, Sub-Wave 2C): "Snap & Forget" selling, lending and giving
// away, peer rentals with a refundable deposit, a helper picking it up, and a quiet heads-up when something wanted comes
// up. backend/routes/dispatchGoods.js under /api/dispatch/goods. Contract addendum 2C.0–2C.12.
//
//  - Off with dispatch (every route 404s). Paid modes (`item_sale`, `item_rent`) also need the profile's
//    `dispatch.paid_goods`: without it they are simply not offered.
//  - Every field is read as optional; every amount and sentence is the server's.
//  - Before a deal is scheduled and paid nobody but the owner reads the address, the note, the owner's name, the
//    floor, the comparables, other offers or any count (D2-INV-2/3). An offer under the floor is answered kindly and
//    the owner never hears of it.
// ============================================================

import { del, get, patch, post, put } from '../client';
import type { DispatchDTO, DispatchPhoto, DispatchWindow } from './dispatch';

const base = '/api/dispatch/goods';
const one = (id: string) => `${base}/${encodeURIComponent(id)}`;

export type ItemMode = 'item_sale' | 'item_rent' | 'item_borrow' | 'item_free' | (string & {});

export interface ItemSpecs {
  title?: string;
  category?: string;
  condition?: string;
  description?: string | null;
  brand?: string | null;
  model?: string | null;
  dimensions?: { w_in?: number | null; d_in?: number | null; h_in?: number | null; weight_lb?: number | null } | null;
  facts?: { label: string; value: string }[];
  photos?: DispatchPhoto[];
  /** Owner only: local comparables, or null with fewer than three. */
  comps?: { low_cents?: number; median_cents?: number; high_cents?: number; comparable_count?: number; radius_miles?: number; basis?: string | null } | null;
}

export interface PickupWindowRule {
  /** 1..7, Monday..Sunday, in the home's time zone. */
  weekday: number;
  start_local: string;
  end_local: string;
}

export interface ItemTerms {
  ask_cents?: number;
  rent_day_cents?: number;
  deposit_cents?: number;
  max_days?: number;
  verified_only?: boolean;
  allow_runner?: boolean;
  access_kind?: 'porch_pickup' | 'person_present' | (string & {});
  /** Owner only. */
  pickup_windows?: PickupWindowRule[];
  version?: number;
}

export interface ItemWant {
  query?: string;
  category?: string | null;
  max_price_cents?: number | null;
  modes?: ItemMode[];
  radius_miles?: number;
}

/** What a match shows (`ItemCardDTO`): never the owner's name, id or picture, a home or a point. */
export interface ItemCard {
  dispatch_id: string;
  route_mode?: ItemMode;
  title?: string;
  category?: string | null;
  condition?: string | null;
  photo_urls?: string[];
  price_cents?: number | null;
  price_text?: string | null;
  rent_day_cents?: number | null;
  rent_day_text?: string | null;
  deposit_cents?: number | null;
  deposit_text?: string | null;
  area_label?: string | null;
  /** "about 1 mile" */
  distance_label?: string | null;
  verified_owner?: boolean;
}

export interface WatchOffer {
  can_watch?: boolean;
  /** "Nothing like that nearby right now. Want a quiet heads-up when one comes up?" */
  sentence?: string | null;
}

export type OfferState = 'waiting' | 'approved_pay_now' | 'yours' | 'not_accepted' | 'withdrawn' | 'expired' | (string & {});

/** An offer: to its offerer (`can.withdraw / pay`), or to the owner (`from`, `can.approve / decline`). */
export interface Offer {
  id: string;
  state?: OfferState;
  amount_cents?: number | null;
  amount_text?: string | null;
  deposit_cents?: number | null;
  deposit_text?: string | null;
  window?: DispatchWindow | null;
  terms_digest?: string | null;
  pay_by?: string | null;
  /** Only when not accepted: "The seller isn't taking offers at that price." */
  message?: string | null;
  from?: { verified_resident?: boolean; distance_label?: string | null; name?: string | null } | null;
  can?: { withdraw?: boolean; pay?: boolean; offer_again_at?: string | null; approve?: boolean; decline?: boolean };
}

export interface ItemMoney {
  price_cents?: number | null;
  price_text?: string | null;
  deposit_cents?: number | null;
  deposit_text?: string | null;
  fee_cents?: number | null;
  fee_text?: string | null;
  payee_gets_cents?: number | null;
  payee_gets_text?: string | null;
  price_state?: string | null;
  deposit_state?: string | null;
  pay_by?: string | null;
  hold_expires_at?: string | null;
  payout_after?: string | null;
}

export interface ItemRental {
  state?: 'awaiting_payment' | 'ready' | 'out' | 'return_reported' | 'returned' | 'attention' | (string & {});
  days?: number | null;
  pickup_at?: string | null;
  return_due_at?: string | null;
  before_photos?: boolean;
  after_photos?: boolean;
  deposit?: { cents?: number | null; text?: string | null; state?: string | null; kept_cents?: number | null; proposal?: { kept_cents?: number; kept_text?: string | null; notes?: string | null; media?: DispatchPhoto[] } | null } | null;
}

export interface ItemActions {
  publish?: boolean;
  offer?: boolean;
  withdraw?: boolean;
  approve_offer?: boolean;
  pay?: boolean;
  handed_off?: boolean;
  picked_up?: boolean;
  returned?: boolean;
  confirm_return?: boolean;
  refund?: boolean;
  ask_window?: boolean;
  pickup_run?: boolean;
  watch?: boolean;
  cancel?: boolean;
  attention?: boolean;
}

/** The item scope a viewer reads (`scope` on an item dispatch). */
export interface ItemScope {
  schema_version?: number;
  side?: 'offer' | 'want' | (string & {});
  item_specs?: ItemSpecs | null;
  terms?: ItemTerms | null;
  item_want?: ItemWant | null;
}

/** An item dispatch: the base DTO with its item blocks beside it (2C.10). */
export interface ItemDispatch extends Omit<DispatchDTO, 'scope' | 'actions'> {
  scope?: ItemScope | null;
  floor_cents?: number | null;
  floor_text?: string | null;
  offers?: Offer[];
  my_offer?: Offer | null;
  slots?: DispatchWindow[];
  pickup?: { window?: DispatchWindow | null; unlocks_at?: string | null; handoff_recorded?: boolean; proposed_window?: DispatchWindow | null } | null;
  money?: ItemMoney | null;
  rental?: ItemRental | null;
  watch?: { state?: 'off' | 'watching' | 'found' | 'ended' | (string & {}); expires_at?: string | null } | null;
  other_party?: { name?: string | null } | null;
  distance_label?: string | null;
  actions?: ItemActions & DispatchDTO['actions'];
}

export interface GoodsOptions {
  modes?: ItemMode[];
  categories?: { key: string; label: string }[];
  conditions?: { key: string; label: string }[];
  limits?: Record<string, number>;
  paid_goods?: boolean;
}

export const getOptions = () => get<GoodsOptions>(`${base}/options`);

export interface SellingDefaults {
  verified_only?: boolean;
  allow_runner?: boolean;
  access_kind?: 'porch_pickup' | 'person_present' | (string & {});
  pickup_windows?: PickupWindowRule[];
}
export const getSellingDefaults = () => get<{ selling_defaults: SellingDefaults }>(`${base}/selling-defaults`);
export const putSellingDefaults = (data: SellingDefaults) => put<{ selling_defaults: SellingDefaults }>(`${base}/selling-defaults`, data);

/** Photos (1–3, files.upload ids) to a suggested item. Nothing is saved; `ai: 'off'` with the model off or late. */
export const draftFromPhotos = (data: { photo_file_ids: string[]; hint?: string | null; home_id: string }) =>
  post<{ suggested?: ItemSpecs | null; comps?: ItemSpecs['comps']; ai?: 'ok' | 'off' | (string & {}) }>(`${base}/items/draft-from-photos`, data);

export const createItem = (data: { route_mode: ItemMode; home_id: string; item_specs: ItemSpecs & { photo_file_ids?: string[] }; terms?: ItemTerms; client_request_id: string }) =>
  post<{ dispatch: ItemDispatch }>(`${base}/items`, data);

export const editItem = (id: string, data: { item_specs?: ItemSpecs & { photo_file_ids?: string[] }; terms?: ItemTerms }) =>
  patch<{ dispatch: ItemDispatch }>(one(id), data);

/** Opens it to private matching (`floor_cents`: sale only, between $5 and the asking price). 409 PAYOUTS_NOT_READY. */
export const publish = (id: string, data: { floor_cents?: number | null } = {}) => post<{ dispatch: ItemDispatch }>(`${one(id)}/publish`, data);
export const setFloor = (id: string, floorCents: number) => put<{ floor_cents: number }>(`${one(id)}/floor`, { floor_cents: floorCents });
export const unpublish = (id: string) => post<{ dispatch: ItemDispatch }>(`${one(id)}/unpublish`, {});

export const listMine = (params: { side?: 'offer' | 'want'; status?: 'active' | 'closed'; cursor?: string | null } = {}) =>
  get<{ items: ItemDispatch[]; next_cursor?: string | null }>(`${base}/mine`, { ...params, cursor: params.cursor || undefined });

export const getItem = (id: string) => get<{ dispatch: ItemDispatch }>(one(id));

/** Nothing matches: `matches` is empty and `watch_offer` carries the one sentence and button to draw (D2-INV-4). */
export const getMatches = (wantId: string) => get<{ matches: ItemCard[]; watch_offer?: WatchOffer | null }>(`${base}/matches`, { want_id: wantId });
export const watch = (wantId: string, data: { radius_miles?: number; max_price_cents?: number | null } = {}) =>
  post<{ dispatch: ItemDispatch }>(`${base}/wants/${encodeURIComponent(wantId)}/watch`, data);
export const stopWatching = (wantId: string) => del<{ dispatch: ItemDispatch }>(`${base}/wants/${encodeURIComponent(wantId)}/watch`);
/** Borrow and free wants: asked of people who opted in to lend (2B). A count only, never who. */
export const askNearby = (wantId: string, data: { window: DispatchWindow; client_request_id: string }) =>
  post<{ dispatch: ItemDispatch; eligible_count?: number; watch_offer?: WatchOffer | null }>(`${base}/wants/${encodeURIComponent(wantId)}/ask-nearby`, data);

/** Answered from the item's own facts only; nothing is stored or sent to the owner. */
export const ask = (id: string, question: string) =>
  post<{ answer?: string | null; answered_from?: 'item_specs' | 'none' | (string & {}) }>(`${one(id)}/questions`, { question });

export const getSlots = (id: string) => get<{ slots: DispatchWindow[] }>(`${one(id)}/slots`);

/** 409 OFFER_TOO_SOON (`details.retry_at`), OFFERS_FULL, OFFER_EXISTS, NOT_OPEN; 403 VERIFICATION_REQUIRED (`details.need`). */
export const makeOffer = (id: string, data: { amount_cents?: number | null; window: DispatchWindow; client_request_id: string }) =>
  post<{ offer: Offer }>(`${one(id)}/offers`, data);
export const withdrawOffer = (id: string) => del<{ offer: Offer }>(`${one(id)}/offers/mine`);

export const approveOffer = (id: string, offerId: string, data: { terms_digest: string; access_instructions?: string | null; client_request_id: string }) =>
  post<{ dispatch: ItemDispatch }>(`${one(id)}/offers/${encodeURIComponent(offerId)}/approve`, data);
export const declineOffer = (id: string, offerId: string) =>
  post<{ dispatch: ItemDispatch }>(`${one(id)}/offers/${encodeURIComponent(offerId)}/decline`, {});

export interface ItemPayment {
  role: 'price' | 'rent_fee' | 'deposit' | (string & {});
  payment_id: string;
  client_secret: string;
  amount_cents: number;
  amount_text?: string | null;
}
/** The holds to authorize by card (each a manual-capture PaymentIntent), then `paySync`. */
export const pay = (id: string, data: { terms_digest: string; client_request_id: string }) =>
  post<{ payments: ItemPayment[]; pay_by?: string | null }>(`${one(id)}/pay`, data);
export const paySync = (id: string) => post<{ dispatch: ItemDispatch }>(`${one(id)}/pay/sync`, {});

export type HandoffStep = 'handed_off' | 'picked_up' | 'returned' | 'return_confirmed';
export const handoff = (id: string, data: { step: HandoffStep; media_file_ids?: string[]; notes?: string | null; client_request_id: string }) =>
  post<{ dispatch: ItemDispatch }>(`${one(id)}/handoff`, data);

export const askWindow = (id: string, window: DispatchWindow) => post<{ dispatch: ItemDispatch }>(`${one(id)}/window`, { window });
export const answerWindow = (id: string, data: { approve: true; terms_digest: string } | { approve: false }) =>
  post<{ dispatch: ItemDispatch }>(`${one(id)}/window`, data);

export const proposeDeposit = (id: string, data: { kept_cents: number; media_file_ids: string[]; notes?: string | null }) =>
  post<{ dispatch: ItemDispatch }>(`${one(id)}/deposit`, data);
export const acceptDeposit = (id: string, termsDigest: string) =>
  post<{ dispatch: ItemDispatch }>(`${one(id)}/deposit`, { accept: true, terms_digest: termsDigest });

export const cancel = (id: string, data: { relist?: boolean; client_request_id: string }) => post<{ dispatch: ItemDispatch }>(`${one(id)}/cancel`, data);
export const refund = (id: string, clientRequestId: string) => post<{ dispatch: ItemDispatch }>(`${one(id)}/refund`, { client_request_id: clientRequestId });
export const attention = (id: string, data: { kind: 'not_as_described' | 'no_show' | 'damaged' | 'not_returned' | 'other'; notes?: string | null; media_file_ids?: string[] }) =>
  post<{ dispatch: ItemDispatch }>(`${one(id)}/attention`, data);

/** A helper collects it for the accepted person (owner allows runners; 2C.8). */
export const pickupRun = (id: string, data: { window: DispatchWindow; drop_home_id: string; client_request_id: string }) =>
  post<{ dispatch: DispatchDTO }>(`${one(id)}/pickup-run`, data);
