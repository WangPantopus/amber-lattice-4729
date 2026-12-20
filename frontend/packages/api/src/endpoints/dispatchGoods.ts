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
import type { DispatchDTO, DispatchPayment, DispatchPhoto, DispatchWindow, PaymentSheet } from './dispatch';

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
  /** ≤ 3 (as built); `photo_urls` on the first pin. */
  photos?: DispatchPhoto[];
  photo_urls?: string[];
  max_days?: number | null;
  distance_miles?: number | null;
  distance_text?: string | null;
  /** "/app/dispatch/<id>" */
  deep_link?: string | null;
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

export type OfferState = 'waiting' | 'approved_pay_now' | 'yours' | 'not_accepted' | 'withdrawn' | 'expired'
  | 'approved_waiting_payment' | 'accepted' | (string & {});

/** An offer: to its offerer (`can.withdraw / pay`), or to the owner (`from`, `can.approve / decline`). */
export interface Offer {
  /** null for an offer under the floor: answered at once, nothing written. */
  id: string | null;
  state?: OfferState;
  state_text?: string | null;
  made_at?: string | null;
  /** The owner of a paid item: the rail's fee and what they get. */
  fee_cents?: number | null;
  you_get_cents?: number | null;
  you_get_text?: string | null;
  amount_cents?: number | null;
  amount_text?: string | null;
  deposit_cents?: number | null;
  deposit_text?: string | null;
  window?: DispatchWindow | null;
  terms_digest?: string | null;
  pay_by?: string | null;
  /** Only when not accepted: "The seller isn't taking offers at that price." */
  message?: string | null;
  from?: { verified_resident?: boolean; distance_label?: string | null; distance_miles?: number | null; distance_text?: string | null; name?: string | null } | null;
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
  deposit?: {
    cents?: number | null; text?: string | null; state?: string | null; kept_cents?: number | null;
    /** false: kept whole or not at all between the two (no amount field). */
    keep_part?: boolean;
    declined?: boolean;
    proposal?: { kept_cents?: number; kept_text?: string | null; back_text?: string | null; notes?: string | null; at?: string | null; terms_digest?: string | null; media?: DispatchPhoto[] } | null;
  } | null;
}

export interface ItemActions {
  publish?: boolean;
  edit?: boolean;
  unpublish?: boolean;
  unwatch?: boolean;
  answer_window?: boolean;
  resolve_sorted?: boolean;
  resolve_give_back?: boolean;
  propose_deposit?: boolean;
  answer_deposit?: boolean;
  collected?: boolean;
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
/** One step of an item's handoff record. */
export interface ItemProofStep {
  by?: string | null;
  at?: string | null;
  notes?: string | null;
  media?: DispatchPhoto[];
}

export interface ItemDispatch extends Omit<DispatchDTO, 'scope' | 'actions' | 'completion_proof' | 'pending_approval'> {
  scope?: ItemScope | null;
  completion_proof?: { handoff?: ItemProofStep | null; received?: ItemProofStep | null; before?: ItemProofStep | null; after?: ItemProofStep | null } | null;
  /** The owner: a paid item approved and not yet paid for. */
  pending_approval?: { invite_id: string; pay_by?: string | null } | null;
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
  /** Invited / released: whether the item still takes offers (they never read its status). */
  open?: boolean;
  max_days?: number | null;
  /** The rail's holds, one per role (owner and accepted person). */
  payments?: DispatchPayment[];
  /** The approved person, before paying: what they will be asked to hold. */
  to_pay?: { role: string; amount_cents: number; amount_text?: string | null }[];
  actions?: ItemActions & DispatchDTO['actions'];
}

export interface GoodsOptions {
  /** As built: `{ key, label }`; plain keys on the first pin. */
  modes?: ({ key: ItemMode; label: string } | ItemMode)[];
  access_kinds?: { key: string; label: string }[];
  attention_kinds?: { key: string; label: string }[];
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

/** `offer`: own items · `want`: watches · `offers`: items they offered on. */
export const listMine = (params: { side?: 'offer' | 'want' | 'offers'; status?: 'active' | 'closed' | 'drafts'; cursor?: string | null } = {}) =>
  get<{ dispatches?: ItemDispatch[]; items?: ItemDispatch[]; next_cursor?: string | null }>(`${base}/mine`, { ...params, cursor: params.cursor || undefined });

/**
 * "Looking for something?": a want from the person's words alone ("a jogging stroller under $120"). Answers its
 * matches, or the one Demand Watch sentence, and for a borrow `ask_people` (send its prompt through the 2B draft).
 */
export const createWant = (data: { prompt?: string; query?: string; category?: string | null; max_price_cents?: number | null; modes?: ItemMode[]; radius_miles?: number; home_id?: string | null; client_request_id: string }) =>
  post<{ dispatch: ItemDispatch; matches?: ItemCard[]; watch_offer?: WatchOffer | null; ask_people?: { prompt: string; eligible_count?: number; route_mode?: string } | null }>(`${base}/wants`, data);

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

/** `window` one of `slots`; `days` for a rental or a loan. Under the floor: `offer.id` null, `state: 'not_accepted'`. */
export const makeOffer = (id: string, data: { amount_cents?: number | null; window: { start_at: string; end_at: string }; days?: number; client_request_id: string }) =>
  post<{ dispatch?: ItemDispatch; offer: Offer }>(`${one(id)}/offers`, data);
export const withdrawOffer = (id: string) => del<{ offer: Offer }>(`${one(id)}/offers/mine`);

export const approveOffer = (id: string, offerId: string, data: { terms_digest: string; access_instructions?: string | null; client_request_id: string }) =>
  post<{ dispatch: ItemDispatch }>(`${one(id)}/offers/${encodeURIComponent(offerId)}/approve`, data);
export const declineOffer = (id: string, offerId: string) =>
  post<{ dispatch: ItemDispatch }>(`${one(id)}/offers/${encodeURIComponent(offerId)}/decline`, {});

/**
 * The next hold that still wants its card (a sale: the price; a rental: the rent, then the deposit): show it with the
 * existing payment sheet, then call again until `pay` is null (the item is then scheduled).
 */
export const pay = (id: string, data: { terms_digest: string; client_request_id?: string }) =>
  post<{ dispatch?: ItemDispatch; pay: (PaymentSheet & { role?: string }) | null; pays?: { role: string; amount_cents: number; amount_text?: string | null }[]; pay_by?: string | null }>(`${one(id)}/pay`, data);
/** Asks Stripe now when the webhook is late. 409 PAYMENT_NOT_AUTHORIZED while a hold is missing. */
export const payConfirm = (id: string) => post<{ dispatch: ItemDispatch }>(`${one(id)}/pay/confirm`, {});

/** Ends a problem between the two: `sorted` (the payer: it's fine) or `give_back` (the payee: call it off, all back). */
export const resolve = (id: string, outcome: 'sorted' | 'give_back') => post<{ dispatch: ItemDispatch }>(`${one(id)}/resolve`, { outcome });

export type HandoffStep = 'handed_off' | 'picked_up' | 'returned' | 'return_confirmed';
export const handoff = (id: string, data: { step: HandoffStep; media_file_ids?: string[]; notes?: string | null; client_request_id: string }) =>
  post<{ dispatch: ItemDispatch }>(`${one(id)}/handoff`, data);

export const askWindow = (id: string, window: DispatchWindow) => post<{ dispatch: ItemDispatch }>(`${one(id)}/window`, { window });
export const answerWindow = (id: string, data: { approve: true; terms_digest: string } | { approve: false }) =>
  post<{ dispatch: ItemDispatch }>(`${one(id)}/window`, data);

/** The owner keeps the deposit (whole, while `keep_part` is false), with photos here or from the return. */
export const proposeDeposit = (id: string, data: { kept_cents: number; media_file_ids?: string[]; notes?: string | null }) =>
  post<{ dispatch: ItemDispatch }>(`${one(id)}/deposit`, data);
/** The renter: accept (with the proposal's digest), or leave it to the Pantopus team. */
export const answerDeposit = (id: string, data: { accept: true; terms_digest: string } | { accept: false }) =>
  post<{ dispatch: ItemDispatch }>(`${one(id)}/deposit`, data);

export const cancel = (id: string, data: { relist?: boolean; client_request_id: string }) => post<{ dispatch: ItemDispatch }>(`${one(id)}/cancel`, data);
export const refund = (id: string, clientRequestId: string) => post<{ dispatch: ItemDispatch }>(`${one(id)}/refund`, { client_request_id: clientRequestId });
export const attention = (id: string, data: { kind: 'not_as_described' | 'no_show' | 'damaged' | 'not_returned' | 'other'; notes?: string | null; media_file_ids?: string[] }) =>
  post<{ dispatch: ItemDispatch }>(`${one(id)}/attention`, data);

/** A helper collects it for the accepted person (a sale or a giveaway; the owner allows runners). 409 NOBODY_AVAILABLE. */
export const pickupRun = (id: string, clientRequestId: string) =>
  post<{ run: DispatchDTO; dispatch: ItemDispatch }>(`${one(id)}/pickup-run`, { client_request_id: clientRequestId });

/** The runner's view of what to collect: the address only by the item's unlock rule, while the run is on. */
export interface RunnerPickup {
  id: string;
  run_id: string;
  viewer_role?: 'runner' | (string & {});
  area_label?: string | null;
  scope?: { item_specs?: { title?: string; photos?: DispatchPhoto[] } } | null;
  status?: string;
  pickup?: { window?: DispatchWindow | null; unlocks_at?: string | null; handoff_recorded?: boolean } | null;
  address?: import('./dispatch').DispatchAddress | null;
  access?: import('./dispatch').DispatchAccess | null;
  actions?: { collected?: boolean };
}
export const getRunnerPickup = (runId: string) => get<{ pickup: RunnerPickup }>(`${base}/pickup-run/${encodeURIComponent(runId)}`);
export const markCollected = (runId: string) => post<{ pickup: RunnerPickup }>(`${base}/pickup-run/${encodeURIComponent(runId)}/collected`, {});
