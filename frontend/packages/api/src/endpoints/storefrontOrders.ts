// ============================================================
// ORDERING FROM A BUSINESS'S PAGE (Wave D, pillar 2): the bag's preview, paying now or at pickup, the buyer's order, and
// the business's order queue. backend/routes/businessOrders.js.
//
//  - Every amount is the server's, in cents with its text. The bag sends items and options, never a price.
//  - Prepaid: the card is authorized when the order is placed and charged when the business accepts it.
//  - One `client_request_id` (UUID) per order, sent again for a retry: the server answers the same order.
//  - `guest_receipt_token` goes in a request's body or the X-Guest-Receipt-Token header. Never in a query or a log.
//  - Shapes the frozen contract leaves open are Wave D's contract addendum, sections O1 to O13.
// ============================================================

import { del, apiRequest, get, patch, post, put } from '../client';
import { uploadAdapter } from '../http';
import type { CatalogItem, PublicCatalogItem } from './businesses';
import type { LoyaltyProgress, LoyaltySummary } from './loyalty';
import type { ResultsRow } from './mailCampaignMoney';

/** What the stock switch answers (team only, so a count is in it). */
export type StockItem = Pick<CatalogItem, 'id' | 'name' | 'is_orderable' | 'in_stock' | 'track_inventory' | 'stock_quantity' | 'modifiers' | 'option_counts'> & { low_stock?: boolean; updated_at?: string };

// ---- An item's options ----

export interface ModifierOption {
  id: string;
  name: string;
  price_delta_cents: number;
  external_id?: string | null;
  /** This one is sold out, the rest of the item isn't. Absent when it can be had. */
  sold_out?: boolean;
}

export interface ModifierGroup {
  id: string;
  name: string;
  required: boolean;
  max_select: number;
  options: ModifierOption[];
}

export type FulfillmentMode = 'pickup' | 'curbside' | 'local_delivery' | 'shipping';
export type OrderPaymentMode = 'prepaid' | 'pay_at_pickup';
export type OrderStatus =
  | 'pending_payment' | 'placed' | 'accepted' | 'preparing' | 'ready' | 'completed'
  | 'declined' | 'cancelled' | 'expired' | 'no_show';

// ---- A business's public page ----

/** `commerce` on GET /api/b/:username; absent from an older server. */
export interface StorefrontCommerce {
  /** The business's own choice: off until it turns ordering on. */
  ordering_enabled: boolean;
  paused_until: string | null;
  open_for_orders_now: boolean;
  prepaid_available: boolean;
  pay_at_pickup_available: boolean;
  pay_at_pickup_cap_cents: number;
  pay_at_pickup_cap_text: string;
  default_prep_minutes: number;
  tax_rate_bps: number;
  pickup_instructions: string | null;
  /** Phase C1: a pickup can be booked for a later time, also while it is closed now (never while paused). Absent from an older server. */
  scheduled_pickup_enabled?: boolean;
  max_schedule_days?: number;
  min_schedule_lead_minutes?: number;
  slot_interval_minutes?: number;
  /** A card order is accepted, and charged, the moment it arrives: it can't be called off after that. Absent from an older server. */
  accepts_at_once?: boolean;
  /** A line for each way beside pickup, in the server's words, while something on the page goes that way. */
  ways?: { kind: string; text: string }[];
  /** Whether the shop takes things back, in short: "No returns". Left out where it never chose. Each item says its own (`returns`). */
  returns_text?: string;
  /** The shop brings orders out to the car, and where to park. Null while it doesn't; absent from an older server. */
  car_side_instructions?: string | null;
  /** Only where one of its locations has words of its own: what counts at each. The two above are its main location's. */
  location_words?: { location_id: string; pickup_instructions: string | null; car_side_instructions: string | null }[];
  /** The items, or what of them can be ordered, couldn't be read this time: not a shop with nothing to sell. */
  catalog_unread?: boolean;
}

/** What an item says of its delivery, while its shop really delivers and brings it. `next`: the first time it can come; ordered until `order_by`. */
export interface ItemDelivery {
  /** "$5.00", or "Free". */
  fee_text: string;
  is_free: boolean;
  free_from_text: string | null;
  min_order_text: string | null;
  next: { text: string; timezone: string; scheduled_for_at: string; order_by: string };
}

/** What an item says of being shipped, while its shop really ships it. `text`: when it leaves, where to, and the rest, in words. */
export interface ItemShipping { fee_text: string; is_free: boolean; text: string }

/** What a shop says of somebody who changes their mind: "Send it back within 30 days". Absent while it hasn't said. */
export interface ReturnRule { days: number; title: string; line: string; /** In a bag or an order: what can't go back. */ cant_line?: string }

/** An item on a shop's page. `stock_unsure`: the shop counted it by hand a while ago, and it may have run out since. */
export type ShopItem = PublicCatalogItem & { stock_unsure?: boolean; /** Where orders are accepted right away, one with this waits for the shop. */ looks_first?: boolean; batch?: ItemBatch; delivery?: ItemDelivery; shipping?: ItemShipping; returns?: ReturnRule; /** "Ships too": only where the shop has more ways than pickup. */ ways_text?: string };

// ---- The business's settings ----

export interface CommerceSettings {
  ordering_enabled: boolean;
  prepaid_enabled: boolean;
  pay_at_pickup_enabled: boolean;
  pay_at_pickup_cap_cents: number;
  pay_at_pickup_cap_text: string;
  default_prep_minutes: number;
  accept_timeout_minutes: number;
  /** Basis points: 850 is 8.5%. */
  tax_rate_bps: number;
  pickup_instructions: string | null;
  /** Orders are brought out to the car, and where to park. Absent from an older server. */
  car_side_enabled?: boolean;
  car_side_instructions?: string | null;
  /** For a shop with several locations: what each one says in place of the two texts above; null where the shop's counts. */
  location_words?: { location_id: string; name: string; is_primary: boolean; pickup_instructions: string | null; car_side_instructions: string | null }[];
  pause_orders_until: string | null;
  paused: boolean;
  auto_accept_prepaid: boolean;
  sms_alert_enabled: boolean;
  /** Whether this server can send the text at all. */
  sms_alert_available: boolean;
  /** Only for someone who may change it. */
  sms_alert_phone_e164?: string | null;
  /** Stripe has turned on the business's charges and payouts. */
  payout_ready: boolean;
  /** `getCommerceSettings` only: what its gift cards still hold and for how many, in words, for whoever may turn card orders off. */
  gift_cards_note?: string;
  prepaid_available: boolean;
  pay_at_pickup_available: boolean;
  /** Phase C1; all five absent from an older server. Times come from the pickup location's opening hours. */
  scheduled_pickup_enabled?: boolean;
  /** 1 to 14. */
  max_schedule_days?: number;
  /** 15 minutes to 4 days. */
  min_schedule_lead_minutes?: number;
  slot_interval_minutes?: 15 | 30 | 60 | number;
  /** "Stop getting requests like this" (tables); absent until somebody has used it. */
  table_requests_off?: boolean;
  /** Null: no limit. */
  max_orders_per_slot?: number | null;
  /** While ordering is on: items on the page people can order, and items that could be but aren't switched on. `items_needing_choices`: an import couldn't bring over their sizes or colors. All absent from an older server, or when they couldn't be counted. */
  orderable_items?: number;
  items_to_turn_on?: number;
  items_needing_choices?: number;
  /** Customers don't see the street: the business works from a home and keeps it private. Absent when unknown or from an older server. */
  address_private?: boolean;
  /** What a customer must have confirmed to pay at pickup. Absent from an older server. */
  pay_at_pickup_needs?: 'home' | 'phone_or_home';
  /** `getCommerceSettings`, and a change of it. Absent from an older server. */
  delivery?: DeliverySettings;
  /** The same of what it sends by a carrier. Absent from an older server. */
  shipping?: ShippingSettings;
  /** `getCommerceSettings` only. Absent from an older server. */
  returns?: ReturnSettings;
  /** catalog.manage, finance.manage, and orders.manage or catalog.manage: what this person may change. */
  can_edit: boolean;
  can_edit_money: boolean;
  can_pause: boolean;
}

/** One day the business delivers. 0 is Sunday; times are "11:00", of the business's own place. */
export interface DeliveryTime { day: number; from: string; to: string }

/** The business's own delivery as it sets it. Null for a stored value that isn't right (then its key is in `wrong`). */
export interface DeliverySettings {
  enabled: boolean;
  fee_cents: number | null;
  /** Null: never free. */
  free_from_cents: number | null;
  /** Null: no smallest order. */
  min_order_cents: number | null;
  max_miles: number | null;
  times: DeliveryTime[] | null;
  /** How long before its time an order has to be in: 60 to 10080. */
  notice_minutes: number | null;
  /** Nothing leaves without a photo of what was packed and the number of its seal. Absent from an older server. */
  seal?: boolean;
  /** Of the items people can order, how many the business brings. Absent when they couldn't be counted. */
  items?: { brought: number; orderable: number };
  /** catalog.edit: may choose them (`chooseBroughtItems`). */
  can_choose_items: boolean;
  /** The keys that were never saved: what stands there is only something to start with. */
  unset: string[];
  wrong: string[];
  /** Whether customers can have something delivered now. */
  delivers: boolean;
  can_turn_on: boolean;
  /** Why it can't be turned on; while it is on, why customers can't get it. In words. */
  why_not: string | null;
}

export type DeliverySettingsPatch = Partial<Pick<DeliverySettings, 'enabled' | 'fee_cents' | 'free_from_cents' | 'min_order_cents' | 'max_miles' | 'times' | 'notice_minutes' | 'seal'>>;

/** What the business sends by a carrier, within its own state, as it sets it. Null for a stored value that isn't right (then its key is in `wrong`). */
export interface ShippingSettings {
  enabled: boolean;
  fee_cents: number | null;
  /** Null: never free. */
  free_from_cents: number | null;
  /** 1 to 10 business days from accepting an order. */
  leaves_within_days: number | null;
  /** "WA": where it ships from, and to. Null while the business has no state. */
  state: string | null;
  items?: { shipped: number; orderable: number };
  can_choose_items: boolean;
  unset: string[];
  wrong: string[];
  /** Whether customers can have something shipped now. */
  ships: boolean;
  can_turn_on: boolean;
  why_not: string | null;
}

export interface ReturnSettings {
  /** 0: no returns. Null: never chosen, and customers read nothing. */
  days: 0 | 14 | 30 | null;
  chosen: boolean;
  postage: 'customer' | 'shop';
  by_mail: boolean;
  in_person: boolean;
  location_id: string | null;
  places: { id: string; name: string | null; address: string }[];
  /** What people can order. `can_change` false: a batch, which never goes back. */
  items: { id: string; name: string; returnable: boolean; can_change: boolean }[];
  customers_read: { title: string; line: string } | null;
  /** The same for each choice, by its days and who pays the postage: "0", "14.customer", "30.shop", "30.none" (no mail). */
  customers_read_if: Record<string, { title: string; line: string }>;
}
export type ReturnSettingsPatch = { days: 0 } | (Pick<ReturnSettings, 'postage' | 'by_mail' | 'in_person' | 'location_id'> & { days: 14 | 30 });

export type ShippingSettingsPatch = Partial<Pick<ShippingSettings, 'enabled' | 'fee_cents' | 'free_from_cents' | 'leaves_within_days'>>;

/** One example order with delivery or shipping settings that aren't saved yet: every amount is the server's, in words. */
export interface DeliveryExample {
  offer_text: string;
  with_offer: boolean;
  counts_text: string;
  /** False: under the smallest order, and `rows` is null. */
  available: boolean;
  free: boolean;
  verdict: string;
  note: string | null;
  rows: { items_text: string; offer_text: string | null; delivery_text?: string; shipping_text?: string; customer_pays_text: string } | null;
  /** Only for someone who may see the business's money. */
  keeps?: { pantopus_label: string; pantopus_text: string; card_text: string; you_keep_text: string; delivery_note?: string; shipping_note?: string; brought_note: string };
}

export type PauseLength = 30 | 60 | 'rest_of_day' | 0;

/** 400 VALIDATION with `field` when something can't be set as it is (ordering with no way to pay, say). */
export type CommerceSettingsPatch = Partial<Pick<CommerceSettings,
  | 'ordering_enabled' | 'prepaid_enabled' | 'pay_at_pickup_enabled' | 'pay_at_pickup_cap_cents' | 'default_prep_minutes'
  | 'accept_timeout_minutes' | 'tax_rate_bps' | 'pickup_instructions' | 'car_side_enabled' | 'car_side_instructions' | 'auto_accept_prepaid' | 'sms_alert_enabled' | 'sms_alert_phone_e164'
  | 'scheduled_pickup_enabled' | 'table_requests_off' | 'max_schedule_days' | 'min_schedule_lead_minutes' | 'slot_interval_minutes' | 'max_orders_per_slot'>> & {
  /** Pauses new orders from now; 0 takes them again. Alone, it needs only orders.manage. */
  pause_minutes?: PauseLength;
  /** Only the keys that change. What decides a charge needs finance.manage. */
  delivery?: DeliverySettingsPatch;
  shipping?: ShippingSettingsPatch;
  /** What a customer may send back, for new orders. Needs finance.manage. */
  returns?: ReturnSettingsPatch;
  /** By location: only the texts that change; null, and the shop's counts there again. */
  location_words?: Record<string, { pickup_instructions?: string | null; car_side_instructions?: string | null }>;
};

// ---- The bag, priced by the server ----

export interface OrderLineInput {
  catalog_item_id: string;
  quantity: number;
  modifier_option_ids?: string[];
  item_note?: string | null;
}

/** What opened the storefront. */
export type OrderWayIn =
  | 'business_page' | 'business_map' | 'search' | 'global_search' | 'business_moment' | 'pulse_reply' | 'mail_coupon' | 'mcp_agent' | 'reorder' | 'direct'
  /** Pantopus's own suggestion (docs/product/autopilot-v2/14-ordering-contract.md, section 5). */
  | 'assistant'
  /** Another shop named beside something sold out: the shop's own page, unless `origin_mark` shows the server named it. */
  | 'elsewhere';

/** Where a delivery goes. Typed, sent with the order and forgotten: never kept in the browser, an address bar or a log. */
export interface DeliveryAddress {
  recipient: string;
  street: string;
  unit?: string;
  city: string;
  state: string;
  zip: string;
  phone?: string;
  /** How to find the door. */
  way_in?: string;
}

/** Why a bag can't be delivered as it is. */
export type DeliveryReason = 'closed' | 'below_minimum' | 'item_not_deliverable' | 'too_far' | 'distance_unknown' | 'tax_undecided' | 'time'
  /** Of one that is shipped. */
  | 'item_not_shippable' | 'other_state' | 'state_unknown';

/** A time the shop brings orders. `scheduled_for_at` and `pickup_window_end_at` go back unchanged with the order. */
export interface DeliverySlot { scheduled_for_at: string; pickup_window_end_at: string; timezone: string; text: string; order_by: string; order_by_text: string }

/** Delivery or shipping for this bag, in the preview of a bag that is brought or sent. */
export interface PreviewFulfillment {
  mode: FulfillmentMode;
  available: boolean;
  reason: DeliveryReason | (string & {}) | null;
  fee_cents: number;
  fee_text: string;
  is_free: boolean;
  /** Null: the shop never brings for free. */
  free_from_cents: number | null;
  remaining_cents: number | null;
  remaining_text: string | null;
  to_minimum_cents: number;
  min_order_cents?: number | null;
  max_miles?: number | null;
  blocked_item_ids: string[];
  /** False: the tax is not in the total yet, and `tax_cents` is null. */
  tax_known: boolean;
  /** Of a delivery. */
  times?: DeliverySlot[];
  /** Of shipping: "Leaves within 2 business days". When it arrives is never said. */
  leaves_text?: string;
  /** What each big item costs more to ship, also when shipping is free. */
  big_items?: { catalog_item_id: string | null; name: string; label?: string; charge_cents: number; charge_text: string }[];
}

/** What this same bag costs each way the shop offers. */
export interface FulfillmentOption {
  mode: FulfillmentMode;
  available: boolean;
  total_cents: number;
  total_text: string;
  tax_known: boolean;
  reason: DeliveryReason | (string & {}) | null;
  /** Of a delivery, about the bag alone: what is missing up to the shop's smallest one, and what of it isn't brought. */
  to_minimum_cents?: number;
  min_order_cents?: number | null;
  blocked_item_ids?: string[];
  /** Of shipping. */
  leaves_text?: string;
}

export interface OrderInput {
  location_id?: string | null;
  fulfillment_mode: FulfillmentMode;
  payment_mode: OrderPaymentMode;
  items: OrderLineInput[];
  /** With `local_delivery` and `shipping`: needed for the order, left out of a preview until there is one. */
  address?: DeliveryAddress;
  /** Prepaid only. */
  tip_cents?: number;
  /** One of the two: the code printed on a coupon this person saved, or the coupon's delivery. Prepaid and signed in only. */
  coupon_code?: string | null;
  offer_delivery_id?: string | null;
  way_in?: OrderWayIn | null;
  /** What the server gave with the shop in a search: it notes that it showed it. Only an order from `elsewhere` depends on it. */
  origin_mark?: string | string[] | null;
  /** Take the person's loyalty reward off (Phase C1): card orders, signed in, and never with a coupon. */
  apply_loyalty_reward?: boolean;
  /** One of the two, on a card order: a gift card this person claimed, or the code of one. */
  gift_card_id?: string | null;
  gift_card_code?: string | null;
  /** A slot of `getPickupSlots`, unchanged: its `start_at` and `end_at`. Left out for an order for now. */
  scheduled_for_at?: string | null;
  pickup_window_end_at?: string | null;
  /** Preview only: the total Pantopus showed for this very bag when it suggested it. */
  seen_total_cents?: number;
}

export type PayAtPickupReason =
  | 'guest_sign_in_required' | 'verification_required' | 'over_cap' | 'open_order_limit' | 'prepaid_required' | 'disabled_by_store';

export interface SelectedModifier {
  group_id: string;
  group_name: string;
  option_id: string;
  option_name: string;
  price_delta_cents: number;
}

export interface PreviewLine {
  catalog_item_id: string;
  name: string;
  unit_price_cents: number;
  modifiers_cents: number;
  selected_modifiers: SelectedModifier[];
  quantity: number;
  line_total_cents: number;
  line_total_text: string;
  in_stock: boolean;
}

// ---- A pickup booked for later (Phase C1) ----

export interface PickupSlot {
  start_at: string;
  end_at: string;
  /** "9:00 AM – 9:15 AM", at the business. */
  label: string;
  /** False: it has as many orders as the business takes. */
  available: boolean;
}

export interface PickupDay {
  /** The date at the business. */
  date: string;
  /** "Tomorrow · Sun Dec 20" */
  label: string;
  slots: PickupSlot[];
}

export interface PickupSlots {
  scheduled_pickup_enabled: boolean;
  timezone: string;
  max_schedule_days: number;
  slot_interval_minutes: number;
  days: PickupDay[];
  /** Only for things of which one is a batch: when all of them can be picked up. `no_shared_time`: never together. */
  pickup_window?: { no_shared_time?: boolean } | null;
}

/** Why the order can't be placed as it is: a registry code (STORE_PAUSED, OUT_OF_STOCK, PAY_AT_PICKUP_…) and its sentence. */
export interface OrderWarning {
  code: string;
  message: string;
  details?: OrderErrorDetails | null;
}

export interface PreviewLoyalty extends LoyaltyProgress, Pick<LoyaltySummary, 'title' | 'program_kind' | 'target_value' | 'min_order_cents' | 'reward_text' | 'target_text'> {
  applied: boolean;
  discount_cents: number;
  discount_text: string;
  /** "Loyalty reward" */
  label: string | null;
  error: string | null;
  reason?: 'sign_in_required' | 'prepaid_only' | 'no_reward' | 'unavailable' | (string & {}) | null;
  /** This order adds to the card once it is accepted. */
  earns: boolean;
}

export interface PreviewGiftCard {
  applied: boolean;
  /** Only for a card this person claimed. */
  gift_card_id: string | null;
  last4: string | null;
  balance_cents: number | null;
  balance_text: string | null;
  applied_cents: number;
  /** With its minus sign ("-$10.04"), as the discount's. */
  applied_text: string;
  remaining_balance_cents: number | null;
  remaining_balance_text: string | null;
  /** Said where Pantopus collects the sales tax: that, and what, their own card pays. Also the start of `before_you_pay`. */
  tax_text?: string;
  error: string | null;
  reason?: 'not_found' | 'no_balance' | 'prepaid_only' | 'rate_limited' | 'unavailable' | (string & {}) | null;
}

/** Never fails for a state of the business: `valid` is false and `warnings` say why. */
export interface OrderPreview {
  valid: boolean;
  payment_mode?: OrderPaymentMode;
  store_open_now: boolean;
  estimated_prep_minutes: number;
  pickup_instructions: string | null;
  payment_modes_available: {
    prepaid: boolean;
    pay_at_pickup: boolean;
    pay_at_pickup_cap_cents: number;
    pay_at_pickup_cap_text: string;
    pay_at_pickup_eligible: boolean;
    pay_at_pickup_ineligible_reason: PayAtPickupReason | (string & {}) | null;
    /** With `verification_required`: what would open it. Absent from an older server, where only a verified home does. */
    pay_at_pickup_verify_with?: ('phone' | 'home' | (string & {}))[];
  };
  items: PreviewLine[];
  coupon: {
    applied: boolean;
    offer_delivery_id: string | null;
    label: string | null;
    discount_cents: number;
    discount_text: string;
    /** Why it isn't applied, as a sentence and a code (`sign_in_required`, `prepaid_only`, `min_purchase`…). */
    error: string | null;
    reason?: string | null;
  } | null;
  subtotal_cents: number;
  subtotal_text: string;
  discount_cents: number;
  discount_text: string;
  /** Null while it isn't known (a delivery without an address): then it isn't in the total either. */
  tax_cents: number | null;
  tax_text: string | null;
  /** Only for a bag that is brought. */
  fulfillment?: PreviewFulfillment;
  returns?: ReturnRule;
  /** Pickup and delivery, each for this bag. Absent where the shop doesn't bring orders. */
  fulfillment_options?: FulfillmentOption[];
  tip_cents: number;
  tip_text: string;
  platform_buyer_fee_cents: number;
  fee_note?: string;
  total_cents: number;
  total_text: string;
  warnings: OrderWarning[];
  /** The business's loyalty card and what it does for this bag; absent when it has none running. */
  loyalty?: PreviewLoyalty | null;
  /** Only while gift cards are on for the buyer: null when none was sent. */
  gift_card?: PreviewGiftCard | null;
  /** What is left to pay once a gift card is used: the total without one. 0: nothing, and no card is asked for. */
  amount_due_cents?: number;
  amount_due_text?: string;
  payment_required?: boolean;
  /** The slot as the server read it. */
  scheduled_for_at?: string | null;
  pickup_window_end_at?: string | null;
  scheduled_pickup_text?: string | null;
  /** With `seen_total_cents`: the price moved since ("Your ginger bowl is $13.90 now"). */
  changed?: { title: string; line: string | null } | null;
  /** For Pantopus's own suggestion, at a business that accepts by itself: "… you can't cancel after you pay." */
  cancel_line?: string | null;
  /**
   * What happens with their money, until when the shop answers and whether they can cancel, in the server's words: `bag` beside the bag's
   * button, `card` where the card is typed. Null while the pickup time they chose can't be had.
   */
  before_you_pay?: { bag: string; card: string } | null;
}

// ---- An order ----

export interface OrderLine {
  id: string;
  catalog_item_id: string | null;
  name: string;
  quantity: number;
  unit_price_cents: number;
  modifiers_summary: string | null;
  line_total_cents: number;
  line_total_text: string;
  item_note: string | null;
  modifiers_cents?: number;
  /** For "Order again": the options as they were chosen. */
  selected_modifiers?: SelectedModifier[];
  modifier_option_ids?: string[];
}

/** Where the money is, whoever asks: `status` says where the order is. */
export type OrderPaymentState =
  | 'unpaid' | 'authorized' | 'paid' | 'partially_refunded' | 'refunded' | 'released'
  | 'due_at_pickup' | 'collected_at_pickup' | 'not_collected';

/** What bringing or sending an order costs, as it was placed. Every amount and word is the server's. Absent for a pickup. */
export interface OrderFulfillment {
  mode: FulfillmentMode | (string & {});
  /** "Delivery" or "Shipping". */
  label?: string;
  fee_cents: number;
  /** "$5.00", or "Free". */
  fee_text: string;
  is_free: boolean;
  free_from_cents: number | null;
  eligible_cents: number | null;
  /** `label`: "Big item: Garden bed kit". */
  big_items: { catalog_item_id: string | null; name: string; label?: string; charge_cents: number; charge_text: string }[];
}

/** Why it came back. */
export type DeliveryWhy = 'nobody_there' | 'wrong_address' | 'not_taken' | 'not_left' | 'other';
/** To a person, at the door, or collected at the shop after all. */
export type DeliveryHow = 'handed' | 'at_door' | 'collected';

/** Where an order stands that the shop brings itself. */
interface DeliveryCore {
  /** `here`: at the shop. `out`: on its way. `back`: it came back. `done`: delivered. */
  state: 'here' | 'out' | 'back' | 'done' | (string & {});
  left_at: string | null;
  back_at: string | null;
  why: DeliveryWhy | (string & {}) | null;
  why_text: string | null;
  how: DeliveryHow | (string & {}) | null;
  /** "Left at the door" */
  how_text: string | null;
  delivered_at: string | null;
  /** Past the time it was promised for, or a day after it was accepted. */
  is_late: boolean;
  /** Its money is on its way back: nobody brings it any more. */
  is_called_off?: boolean;
  /** What isn't in it, and its money: "$7.99 back", "$7.99 is on its way back". */
  left_out: { items: { line_id: string; name: string; quantity: number }[]; cents: number; money: string; text: string | null }[];
}
/** A photo of an order at the door, without the photo: when it came, and what is said of the place. */
export interface DeliveryProof {
  at: string;
  /** The phone's own time, for one that waited for a connection. */
  taken_at: string | null;
  source: 'camera' | 'upload' | (string & {});
  near: string | null;
  /** "At the address", "Place not shared"; null for one from a browser. */
  near_text: string | null;
}
/** What was packed, and the number it was sealed with. */
export interface DeliverySeal {
  number: string;
  at: string;
  has_photo: boolean;
  said: 'unbroken' | 'broken' | null;
  /** "The seal was unbroken" */
  said_text: string | null;
}
export interface BuyerDelivery extends DeliveryCore {
  /** Once it is delivered. */
  proof?: DeliveryProof | null;
  seal?: DeliverySeal | null;
  /** What to know or do now, in the server's words. */
  line: string | null;
  can_change_address: boolean;
}
export interface QueueDelivery extends DeliveryCore {
  proof?: DeliveryProof | null;
  /** `stands` false: something was left out since. `check`: at the door somebody has to say how it is. */
  seal?: (DeliverySeal & { stands: boolean; check: boolean }) | null;
  /** It can't leave yet: this shop seals what it brings. */
  needs_seal?: boolean;
  /** Sent back as `seen` with the next step, so that an old screen changes nothing. */
  rev: number;
  trips: number;
  /** Who has it, or had it last. */
  by: { id: string; first_name: string } | null;
  has_address: boolean;
  /** The customer changed where it goes, and nobody has left with it since. */
  address_changed?: boolean;
  /** Cancelled while somebody had it with them. */
  to_bring_back?: boolean;
  address_removed_at: string | null;
}

export type Carrier = 'usps' | 'ups' | 'fedex' | 'dhl' | 'other';
export type ShippingWhy = 'undeliverable' | 'refused' | 'wrong_address' | 'damaged' | 'not_sent' | 'other';

/** Where an order stands that the shop sends by a carrier. Nobody looks it up at the carrier: it is what the shop and the customer say. */
interface ShippingCore {
  /** `here`: at the shop. `out`: with the carrier. `back`: it came back. `lost`. `done`: the customer, or Pantopus's staff, said that it arrived. */
  state: 'here' | 'out' | 'back' | 'lost' | 'done' | (string & {});
  leaves_by: string | null;
  /** "Leaves by Tue, Jan 5" */
  leaves_by_text: string | null;
  is_late: boolean;
  shipped_at: string | null;
  carrier: Carrier | (string & {}) | null;
  carrier_name: string | null;
  tracking_number: string | null;
  /** The carrier's own page for it. */
  tracking_url: string | null;
  /** The shop says that the carrier says so: the customer is asked. */
  said_delivered_at: string | null;
  back_at: string | null;
  why: ShippingWhy | (string & {}) | null;
  why_text: string | null;
  lost_at: string | null;
  delivered_at: string | null;
  is_called_off?: boolean;
  left_out: DeliveryCore['left_out'];
}
export interface BuyerShipping extends ShippingCore {
  line: string | null;
  /** "Yes, it arrived" (`confirmArrived`). */
  can_confirm: boolean;
  can_change_address: boolean;
}
export interface QueueShipping extends ShippingCore {
  rev: number;
  trips: number;
  how: string | null;
  has_address: boolean;
  address_changed?: boolean;
  address_removed_at: string | null;
  /** The money goes out 48 hours after the customer says that it arrived. */
  waits_for_buyer?: boolean;
}

/** Where an order goes. Only in the one answer that was asked for it: never kept, logged or put in an address bar. */
export interface OrderAddress {
  recipient: string;
  street: string;
  unit?: string;
  city: string;
  state: string;
  zip: string;
  phone?: string;
  /** "Gate code", "leave it on the porch". */
  way_in?: string;
}
export interface OrderAddressAnswer {
  /** Null once it was removed, or while this person may not see it. */
  address: OrderAddress | null;
  kept: boolean;
  state: string | null;
  removed_at: string | null;
}

interface OrderCore {
  id: string;
  order_number: string;
  status: OrderStatus | (string & {});
  payment_mode: OrderPaymentMode;
  fulfillment_mode: FulfillmentMode | (string & {});
  items: OrderLine[];
  subtotal_cents: number;
  subtotal_text: string;
  discount_cents: number;
  discount_text: string;
  tax_cents: number;
  tax_text: string;
  tip_cents: number;
  tip_text: string;
  total_cents: number;
  total_text: string;
  fulfillment?: OrderFulfillment;
  /** What a row says of the money: what came back, or that nothing was charged; absent on an older server. */
  amount_text?: string;
  prep_minutes: number | null;
  ready_by_at: string | null;
  accept_deadline_at: string | null;
  placed_at: string | null;
  accepted_at: string | null;
  ready_at: string | null;
  completed_at: string | null;
  closed_at?: string | null;
  decline_reason: string | null;
  customer_note?: string | null;
  payment_state?: OrderPaymentState | (string & {});
  payment_state_text?: string;
  /** "Waiting for Sunrise Bakery to accept" */
  status_text?: string;
  /** Phase C1: `discount_cents` is a loyalty reward, not a coupon. */
  loyalty_reward_applied?: boolean;
  /** Ended without a pickup: what became of the card, the gift card and the reward that paid for it, as it stands now, in the words of its notice. */
  ended_text?: string;
  /** What the buyer's card was, or will be, charged: the total, less a gift card. */
  amount_due_cents?: number;
  amount_due_text?: string;
  /** Only on an order a gift card helped pay. */
  gift_card?: { last4: string; applied_cents: number; applied_text: string; refunded_cents: number; refunded_text: string | null; /** Where it isn't the gift card first: how a refund goes back. */ refund_text?: string } | null;
  /** Phase C1: an order for later, and when it is picked up ("Sun, Dec 20 · 9:00 AM – 9:15 AM", at the business). */
  is_scheduled?: boolean;
  scheduled_for_at?: string | null;
  pickup_window_end_at?: string | null;
  scheduled_pickup_text?: string | null;
  pickup_timezone?: string | null;
  /** Handed over with the customer's four digits. Absent from an older server. */
  pickup_code_required?: boolean;
  /** How it was picked up: "code", "none" (an order without one) or "unconfirmed": nobody said so, and the clock closed it after a day. */
  pickup_proof?: string | null;
}

/** What became of a refund that the customer's bank sent back (contract 14, 6.1). Every amount and word is the server's; a line without an amount isn't there. */
export interface ReturnedRefund {
  /** `key`: "refunded" (it reached them, or is on its way), "again", "sent_back" or "settled". */
  lines: { key: string; label: string; cents: number; text: string }[];
  note: string | null;
}

/** "Something was wrong" (docs/product/autopilot-v2/14-ordering-contract.md, section 7). Every word is the server's; money that is on its way back is read before any request. */
export interface OrderHelp {
  /** "can_ask", "support", "tell_only", "asked", "agreed", "said_no", "no_answer", "coming_back", "part_back", "on_gift_card", "sent_back", "settled" or "cant_refund". */
  state: string;
  title: string | null;
  line: string | null;
  facts: string[];
  /** None once nothing is left to send to the shop. `words` is null for their own. */
  reasons: { key: string; label: string; words: string | null; /** A field of their own beside its sentence ("What should it have been?"). The shop reads `words`, `answer_starts` and what was typed; only that last part is sent. */ question?: string | null; answer_starts?: string | null; /** For a day after a sealed order was delivered: what was missing is chosen from its items. */ choose_items?: boolean }[];
  /** With "can_ask". */
  ask: { title: string; line: string; seen_by: string; after: string } | null;
  /** "Mill Café has your note". */
  told_line: string | null;
  answer_by: string | null;
  /** What is left to do: "ask_refund", "tell_shop", "take_back_refund", and "write_to_pantopus" with what it is `about`; a client leaves out one it doesn't know. */
  actions: { kind: string; label: string; style: string; id?: string; about?: string }[];
}

export interface ReturnParcel { carrier: string | null; carrier_name: string | null; number: string | null; tracking_url: string | null; at: string }

/** Somebody changed their mind (docs/product/buying-journey/returns/README.md). Every word and amount is the server's. */
export interface OrderReturn {
  /** "rule" (nothing can be asked now), "can_ask", "asked", "accepted", "sent", "refunding", "refunded", "declined", "timed_out", "expired" or "ended". */
  state: string;
  rule: ReturnRule | null;
  title: string | null;
  line: string | null;
  facts: string[];
  progress: { label: string; done: boolean }[];
  items: { name: string; quantity: number }[];
  way?: 'mail' | 'in_person' | (string & {});
  choose: {
    until: string;
    until_text: string;
    reasons: { key: string; label: string }[];
    ways: { key: string; label: string; line: string | null }[];
    not_refunded: string | null;
    /** `back[n - 1]`: what comes back for a count of n. */
    items: { id: string; name: string; quantity: number; back: { goods_cents: number; tax_cents: number; cents: number }[] }[];
  } | null;
  button_text?: string;
  /** Once the shop said yes. Without a place of the shop, only `words`. */
  send_to: { name: string | null; line1: string | null; line2: string | null; text: string | null; words?: string | null } | null;
  carriers?: { key: string; name: string }[];
  sent: ReturnParcel | null;
  refund: { cents?: number; text?: string; of_text?: string | null; words?: string | null } | null;
  has_photo: boolean;
  /** "start_return", "sent", "keep_it" and "write_to_pantopus"; a client leaves out one it doesn't know. */
  actions: { kind: string; label: string; style: string; line?: string; about?: string }[];
}

/** The same return as the shop sees it. Only for someone who may refund. */
export interface QueueReturn {
  id: string;
  state: string;
  title: string;
  line: string | null;
  words: string | null;
  facts: string[];
  items: { name: string; quantity: number; goods_cents: number; goods_text: string }[];
  tax_cents: number;
  /** Null where there is none. */
  tax_text: string | null;
  refund_cents: number;
  refund_text: string;
  /** The shop's own reason, as the customer reads it. */
  refund_words?: string | null;
  sent: ReturnParcel | null;
  has_photo: boolean;
  conditions: { key: string; label: string }[];
  can_restock: boolean;
  restock_text: string | null;
  max_refund_cents?: number;
  max_refund_text?: string;
  refund_note?: string;
  /** "accept_return", "decline_return" and "came_back". */
  actions: { kind: string; label: string; style: string }[];
}

/** The buyer's own order. */
export interface BuyerOrder extends OrderCore {
  /** Only for one the shop brings. */
  delivery?: BuyerDelivery;
  /** Only for one the shop sends by a carrier; never both. */
  shipping?: BuyerShipping;
  /** With `order_help` on: "Paid with Visa ending 4242", "Picked up at 7:42 AM · $6.25", and what can be done when something was wrong. */
  paid_with?: string | null;
  receipt_line?: string | null;
  help?: OrderHelp | null;
  /** Only on the order's own page, for whoever bought it with an account. */
  returns?: OrderReturn;
  /** Only once a bank sent a refund back: these lines in place of the one "Refunded". */
  refund?: ReturnedRefund | null;

  business: {
    id: string;
    name: string;
    username: string | null;
    logo_url: string | null;
    /** Null where the business works from a home. */
    location_address: string | null;
    latitude: number | null;
    longitude: number | null;
    pickup_instructions: string | null;
  };
  can_cancel: boolean;
  can_review: boolean;
  review_paid_badge: boolean;
  /** With `can_review`: send `post` to businessReviews.postReview. */
  review?: { post: Record<string, string>; prompt: string; paid_customer: boolean } | null;
  is_guest?: boolean;
  /** Four digits to say at the counter. Only on the order's own page, once it is ready. Never in a log or an address. */
  pickup_code?: string;
  /** Only on the page of an open order that is brought out to the car. `here_at`: they said they are there; `word`: what to look for. */
  car_side?: { instructions: string | null; can_say_here: boolean; here_at: string | null; word: string | null };
  refunded_cents?: number;
  refunded_text?: string | null;
}

export type QueueAction = 'accept' | 'decline' | 'preparing' | 'ready' | 'completed' | 'no_show' | 'cancel' | 'refund'
  /** For an order with a pickup code: the counter's money, and the handover itself. */
  | 'record_payment' | 'remove_payment' | 'hand_over'
  /** For one the shop brings. */
  | 'delivery_leave' | 'delivery_done' | 'delivery_back' | 'delivery_hand_on' | 'delivery_collected' | 'delivery_leave_out'
  /** For one it sends by a carrier. */
  | 'shipping_ship' | 'shipping_number' | 'shipping_said' | 'shipping_back' | 'shipping_lost';

/** With 409 REFUND_STATE_CHANGED: what was refunded since the sheet opened ("Ben refunded $2.00 a moment ago."). `by`: null where it isn't known. */
export interface RefundedSince { cents: number; text: string; by: string | null; line: string }

/** The same order as the business's team sees it: a first name, never more of who it is for. */
export interface QueueOrder extends OrderCore {
  /** Only for one the shop brings. */
  delivery?: QueueDelivery;
  /** Only for one the shop sends by a carrier; never both. */
  shipping?: QueueShipping;
  customer: {
    first_name: string | null;
    is_guest: boolean;
    /** The badge reads "Verified home". */
    verified_home: boolean;
    past_orders_count: number;
  };
  can_refund: boolean;
  /** Only on an order that is brought out to the car: who is there, and what to look for, until it is closed. */
  car_side?: { here_at: string | null; word: string | null };
  /** "The bank sent back $3.00 of Maya's refund. Pantopus is repaying it, so don't refund it again." */
  returned_note?: string | null;
  /** Their customer asks for the money back, or left a note (`note_only`). Only for someone who may refund. */
  refund_ask?: {
    /** "asked", "agreed", "said_no", "no_answer", "cant_refund" or "told". */
    state: string;
    title: string;
    words: string | null;
    line: string | null;
    note_only: boolean;
    /** "A full refund cancels this order." */
    refund_note?: string | null;
    /** While it waits for an answer: "refund" with its `amount_cents` and the request's `ask_id`, and "decline_refund". */
    actions: { kind: string; label: string; style: string; amount_cents?: number; ask_id?: string }[];
  } | null;
  order_return?: QueueReturn;
  /** The shop's own register. `todo`: the order ended, and somebody has to cancel it there. */
  external_sync: { provider: string; external_order_id: string | null; error: string | null; todo?: string | null } | null;
  show_stripe_unlock_prompt: boolean;
  /** What this person may do to it now. `cancel` is declineOrder on an order already accepted. */
  allowed_actions?: (QueueAction | (string & {}))[];
  no_show_available_at?: string | null;
  /** After five wrong codes: until when it can't be handed over. */
  pickup_code_locked_until?: string | null;
  counter_paid_at?: string | null;
  /** Which location it is picked up at ("Downtown, Camas"), for a business with several. Absent from an older server. */
  pickup_place?: string | null;
  /** An order for later: when to start making it, and whether that is still a way off (nothing to do yet). */
  start_prep_at?: string | null;
  scheduled_hold?: boolean;
  accept_seconds_left?: number | null;
  /** Only for someone with finance.view. */
  refunded_cents?: number;
  refunded_text?: string | null;
  /**
   * Over (`picked_up`: whether somebody said it was collected), and paid in part with a punch-card reward: "Give their $5 reward back too" and what it means, for a refund of at
   * least `all_back_cents`, which is all that can still go back. `can_give` is false once the reward has run out.
   */
  reward_back?: { title: string; text: string; can_give: boolean; all_back_cents: number; picked_up?: boolean } | null;
}

/** Where a card is authorized for an order. */
export interface OrderPaymentSheet {
  payment_intent_client_secret: string;
  ephemeral_key_secret: string | null;
  stripe_customer_id: string | null;
  publishable_key: string | null;
}

export interface CreatedOrder {
  order: BuyerOrder;
  /** Null for an order paid at pickup, or one a gift card (or a reward) covers whole: that one is already sent. */
  payment: OrderPaymentSheet | null;
  /** Only for someone without an account: opens the order's page. */
  guest_receipt_token: string | null;
}

/** With an error's `details`, by its `code`. */
export interface OrderErrorDetails {
  total_cents?: number;
  total_text?: string;
  available_at?: string;
  /** `option_id` when one size is short and not the whole item; `options` lists every size that is short. */
  items?: { catalog_item_id: string; name: string; available: number | null; option_id?: string | null; option_name?: string | null;
    options?: { option_id: string | null; option_name: string | null; available: number | null }[] }[];
  resume_at?: string | null;
  cap_cents?: number;
  cap_text?: string;
  /** `ORDER_REQUEST_REUSED`: the order that request made, null when it is somebody else's. */
  order_id?: string | null;
  current_status?: OrderStatus | (string & {});
  /** The same: how that order is paid. */
  payment_mode?: OrderPaymentMode;
  /** The same, to the guest who made it: opens it. */
  guest_receipt_token?: string;
  reason?: string;
  /** The line of the bag whose options have to be chosen again, and which of them is sold out, if that is why. */
  choose_again?: { catalog_item_id: string; modifier_option_ids: string[] };
  option_sold_out?: string;
  sold_out_option_id?: string;
}

const PUBLIC_PAGE = { stayOnUnauthorized: true };
const store = (businessId: string) => `/api/businesses/${encodeURIComponent(businessId)}/orders`;
const order = (orderId: string) => `/api/orders/${encodeURIComponent(orderId)}`;
const guestHeader = (token?: string | null) => (token ? { headers: { 'X-Guest-Receipt-Token': token } } : {});

/** What a guest's link alone shows of their order: the shop, and how far it is. */
export interface GuestOrderOutline {
  id: string;
  status: OrderStatus | (string & {});
  status_text: string;
  /** "unconfirmed" where nobody said that it was picked up. */
  pickup_proof?: string | null;
  payment_mode: OrderPaymentMode;
  placed_at: string | null;
  accept_deadline_at: string | null;
  business: { id: string; name: string; username: string | null; logo_url: string | null };
  /** Only for one the shop brings. */
  delivery?: { state: DeliveryCore['state']; is_called_off: boolean; collected: boolean };
  shipping?: { state: ShippingCore['state']; is_called_off: boolean };
  is_guest: boolean;
}
export type GuestOrderAnswer =
  | { needs_proof: true; order: GuestOrderOutline; claimed?: boolean }
  | { needs_proof?: false; order: BuyerOrder; claimed?: boolean; claim_token?: string; claim_expires_at?: string };

// ---- The buyer ----

export const previewOrder = (businessId: string, data: OrderInput, options?: { signal?: AbortSignal }) =>
  post<OrderPreview>(`${store(businessId)}/preview`, data, { ...PUBLIC_PAGE, ...options });

/**
 * The times a pickup can be booked for, day by day. Anyone may read them; `days` is empty while it can't be booked.
 * `prep_minutes`: what the bag takes to prepare (a preview's `estimated_prep_minutes`), so no time is listed that the
 * order would be refused as too soon; without it, the times an order of the business's usual preparing can have.
 * `items`: what is in the bag, by comma, where one of them is a batch: only the times all of it can have.
 */
export const getPickupSlots = (businessId: string, params: { location_id?: string; days?: number; prep_minutes?: number; items?: string } = {}, options?: { signal?: AbortSignal }) =>
  // Asked afresh: a list half a minute old would offer again the time that just filled up.
  get<PickupSlots>(`/api/businesses/${encodeURIComponent(businessId)}/pickup-slots`, params, { ...PUBLIC_PAGE, ...options, headers: { 'Cache-Control': 'no-cache' } });

/**
 * 409 OUT_OF_STOCK | PRICE_CHANGED | STORE_PAUSED | STORE_CLOSED | BUSINESS_CANNOT_RECEIVE | ORDER_REQUEST_REUSED |
 * COUPON_INVALID | SLOT_UNAVAILABLE | SLOT_FULL | LOYALTY_REWARD_UNAVAILABLE | GIFT_CARD_INVALID | GIFT_CARD_BALANCE_CHANGED, 422 PAY_AT_PICKUP_CAP_EXCEEDED | PAY_AT_PICKUP_LIMIT_REACHED, 403 PAY_AT_PICKUP_* | BLOCKED |
 * UNPUBLISHED_BUSINESS, 400 OWN_BUSINESS | VALIDATION.
 */
export const createOrder = (businessId: string, data: OrderInput & {
  /** After any refusal (4xx) the next try is an order of its own: another id. */
  client_request_id: string;
  expected_total_cents: number;
  /** With a gift card: the `amount_due_cents` last shown. If the card now pays less, GIFT_CARD_BALANCE_CHANGED and nothing is charged. */
  expected_amount_due_cents?: number;
  customer_note?: string | null;
  guest_email?: string | null;
  guest_name?: string | null;
}) => post<CreatedOrder>(store(businessId), data, PUBLIC_PAGE);

/**
 * The server asks Stripe whether the card was authorized; the order is then with the business. Safe to send again.
 * 409 PAYMENT_NOT_AUTHORIZED (not yet: the card form stays) | ORDER_ALREADY_CLOSED (it expired unpaid, or was cancelled).
 */
export const confirmOrderAuth = (orderId: string, guestReceiptToken?: string | null) =>
  post<{ order: BuyerOrder | GuestOrderOutline; needs_proof?: boolean }>(`${order(orderId)}/confirm-auth`, guestReceiptToken ? { guest_receipt_token: guestReceiptToken } : {}, PUBLIC_PAGE);

export const getOrder = (orderId: string) => apiRequest<{ order: BuyerOrder }>('GET', order(orderId), undefined, PUBLIC_PAGE);

/** How a guest's order stands, by the token this browser has for it. */
export const getGuestOutline = (orderId: string, guestReceiptToken: string) =>
  apiRequest<{ order: GuestOrderOutline }>('GET', order(orderId), undefined, { ...PUBLIC_PAGE, ...guestHeader(guestReceiptToken) });

/** The order a guest's link opens: its outline, and all of it with the proof that they read its email. `claim_token` while it can be saved to an account. */
export const openGuestOrder = (guestReceiptToken: string, guestProof?: string | null) =>
  post<GuestOrderAnswer>('/api/orders/guest-receipt', { guest_receipt_token: guestReceiptToken, ...(guestProof ? { guest_proof: guestProof } : {}) }, PUBLIC_PAGE);
/** The links to an address's orders, by email. The answer is the same whether it has any. 422 VALIDATION | 429 RATE_LIMITED. */
export const emailOrderLinks = (email: string) => post<{ title: string; text: string }>('/api/orders/link-again', { email }, PUBLIC_PAGE);
/** Six digits to the email the order was placed with. 429 CODE_TOO_SOON or CODE_TOO_MANY. */
export const sendGuestDigits = (guestReceiptToken: string) =>
  post<{ resend_seconds: number }>('/api/orders/guest-proof/send', { guest_receipt_token: guestReceiptToken }, PUBLIC_PAGE);
/** The digits typed. `guest_proof` opens this order for twelve hours: in a body or a header, never in an address or a log. */
export const checkGuestDigits = (guestReceiptToken: string, code: string) =>
  post<{ guest_proof: string; guest_proof_expires_at: string; guest_proof_seconds: number; order: BuyerOrder }>('/api/orders/guest-proof/check', { guest_receipt_token: guestReceiptToken, code }, PUBLIC_PAGE);

/** Until the business accepts it. 409 ORDER_ALREADY_CLOSED (`details.current_status`). */
export const cancelOrder = (orderId: string, guestReceiptToken?: string | null, guestProof?: string | null) =>
  post<{ order: BuyerOrder | GuestOrderOutline }>(`${order(orderId)}/cancel`,
    guestReceiptToken ? { guest_receipt_token: guestReceiptToken, ...(guestProof ? { guest_proof: guestProof } : {}) } : {}, PUBLIC_PAGE);

const guestKeys = (token?: string | null, proof?: string | null) => (token ? { guest_receipt_token: token, ...(proof ? { guest_proof: proof } : {}) } : {});
/** "I'm here", at the car: once it is ready, on its day. `word`: what to look for, up to 60 characters. 409 NOT_READY, NOT_TODAY or ORDER_ALREADY_CLOSED. */
export const sayHere = (orderId: string, word: string, guestReceiptToken?: string | null, guestProof?: string | null) =>
  post<{ order: BuyerOrder }>(`${order(orderId)}/here`, { word, ...guestKeys(guestReceiptToken, guestProof) }, PUBLIC_PAGE);
/** Tapped too early. */
export const takeBackHere = (orderId: string, guestReceiptToken?: string | null, guestProof?: string | null) =>
  post<{ order: BuyerOrder }>(`${order(orderId)}/not-here`, guestKeys(guestReceiptToken, guestProof), PUBLIC_PAGE);

/** A new pickup code; the one before stops working. */
export const newPickupCode = (orderId: string, guestReceiptToken?: string | null, guestProof?: string | null) =>
  post<{ order: BuyerOrder }>(`${order(orderId)}/pickup-code`,
    guestReceiptToken ? { guest_receipt_token: guestReceiptToken, ...(guestProof ? { guest_proof: guestProof } : {}) } : {}, PUBLIC_PAGE);

const guestHeaders = (token?: string | null, proof?: string | null) => ({ headers: { ...(token ? { 'X-Guest-Receipt-Token': token } : {}), ...(proof ? { 'X-Guest-Proof': proof } : {}) } });
/** Where the order goes, for its proven buyer, while it is kept. */
export const getOrderAddress = (orderId: string, guestReceiptToken?: string | null, guestProof?: string | null) =>
  apiRequest<OrderAddressAnswer>('GET', `${order(orderId)}/address`, undefined, { ...PUBLIC_PAGE, ...guestHeaders(guestReceiptToken, guestProof) });
/** Puts it right while it isn't on its way. 422 VALIDATION (with the `field`) or ANOTHER_PLACE (another building can be another tax), 409 ON_ITS_WAY | ORDER_MOVED_ON | CHANGED_MEANWHILE. */
export const changeOrderAddress = (orderId: string, address: OrderAddress, guestReceiptToken?: string | null, guestProof?: string | null) =>
  put<OrderAddressAnswer>(`${order(orderId)}/address`, address, { ...PUBLIC_PAGE, ...guestHeaders(guestReceiptToken, guestProof) });

/** "Yes, it arrived", of one that was shipped. 409 SHIPPING_MOVED_ON when it stands otherwise by now. */
export const confirmArrived = (orderId: string, guestReceiptToken?: string | null, guestProof?: string | null) =>
  post<{ order: BuyerOrder }>(`${order(orderId)}/arrived`, {}, { ...PUBLIC_PAGE, ...guestHeaders(guestReceiptToken, guestProof) });

/** Asks the shop for the money back, or with `ask: false` only tells it. The same request twice is one. Refusals carry the order as it stands. */
export const askOrderHelp = (orderId: string, data: { reason: string; words: string | null; /** What was missing, where the reason says `choose_items`. */ items?: { id: string; quantity: number }[]; ask: boolean }) =>
  post<{ order: BuyerOrder }>(`${order(orderId)}/help`, data, PUBLIC_PAGE);
/** Until the shop has answered. */
export const takeBackOrderHelp = (orderId: string) => del<{ order: BuyerOrder }>(`${order(orderId)}/help`, undefined, PUBLIC_PAGE);

/** Asks the shop whether something may go back. 409 with the order as it stands, 400 VALIDATION. */
export const askReturn = (orderId: string, data: { items: { id: string; quantity: number }[]; reason: string; words: string | null; way: string }) =>
  post<{ order: BuyerOrder }>(`${order(orderId)}/return`, data, PUBLIC_PAGE);
export const sayReturnSent = (orderId: string, data: { carrier: string | null; number: string | null }) =>
  post<{ order: BuyerOrder }>(`${order(orderId)}/return/sent`, data, PUBLIC_PAGE);
/** They keep it after all. */
export const endReturn = (orderId: string) => del<{ order: BuyerOrder }>(`${order(orderId)}/return`, undefined, PUBLIC_PAGE);
/** The shop's photo of what came back: a link that ends after ten minutes, never kept. */
export const getOwnReturnPhoto = (orderId: string) => get<{ photo_url: string }>(`${order(orderId)}/return/photo`, undefined, PUBLIC_PAGE);

/* "Remind me to order this again" (docs/product/order-again-reminder/api.md). Dates are plain days where the shop is. */
export interface ReorderChoice { every_days: 7 | 14 | 28; weekday: number; ends_on: string }
export interface ReorderReminder extends ReorderChoice { id: string; order_id: string; state: 'on' | 'paused'; next_on: string | null; line: string; next_line: string }
/** Every request about one order answers with this. `can` false: show nothing. */
export interface ReorderReminderAnswer {
  can: boolean;
  /** How the server stood when this was read; it goes back with a choice. */
  version: string | null;
  limit: number;
  everything_paused: boolean;
  offer: { latest_end: string; first_on: Record<string, Record<string, string>> } | null;
  reminder: ReorderReminder | null;
  /** A skip or a resume left no date before the end. */
  ended?: boolean;
}
export type ReorderReminderListed = ReorderReminder & { shop_name: string; what?: string | null };
const reorderReminder = (orderId: string) => `${order(orderId)}/reorder-reminder`;
export const getReorderReminder = (orderId: string) => apiRequest<ReorderReminderAnswer>('GET', reorderReminder(orderId), undefined, PUBLIC_PAGE);
/** Sets it, or changes it. The same choice sent again changes nothing, so a lost answer can be sent once more as it was. */
export const setReorderReminder = (orderId: string, choice: ReorderChoice & { version: string | null }) =>
  post<ReorderReminderAnswer>(reorderReminder(orderId), choice, PUBLIC_PAGE);
export const skipReorderReminder = (orderId: string, nextOn: string | null) =>
  post<ReorderReminderAnswer>(`${reorderReminder(orderId)}/skip`, { next_on: nextOn }, PUBLIC_PAGE);
export const pauseReorderReminder = (orderId: string) => post<ReorderReminderAnswer>(`${reorderReminder(orderId)}/pause`, {}, PUBLIC_PAGE);
export const resumeReorderReminder = (orderId: string) => post<ReorderReminderAnswer>(`${reorderReminder(orderId)}/resume`, {}, PUBLIC_PAGE);
export const endReorderReminder = (orderId: string) => del<ReorderReminderAnswer>(reorderReminder(orderId), undefined, PUBLIC_PAGE);
/** The person's own reminders, soonest first. */
export const listReorderReminders = () => get<{ limit: number; reminders: ReorderReminderListed[] }>('/api/orders/reorder-reminders', undefined, PUBLIC_PAGE);
/** "We can't refund this": the customer reads the note. 409 ALREADY_ANSWERED, with the order. */
export const declineRefundAsk = (businessId: string, orderId: string, note: string | null) =>
  post<{ order: QueueOrder }>(`${store(businessId)}/${encodeURIComponent(orderId)}/refund-ask/decline`, { note });

export interface MyOrdersPage {
  orders: BuyerOrder[];
  next_cursor: string | null;
  active_count?: number;
}
/** Newest first. A checkout that was never paid is not an order, and isn't here. */
export const listMyOrders = (params: { status?: 'active' | 'past' | 'all'; cursor?: string | null; limit?: number } = {}) =>
  get<MyOrdersPage>('/api/orders/mine', { ...params, cursor: params.cursor || undefined });

// ---- The business's queue (orders.manage) ----

export type QueueView = 'active' | 'placed' | 'in_progress' | 'ready' | 'completed' | 'scheduled' | 'refund_asks' | 'return_asks';

export interface QueueCounts {
  /** Refunds that are asked for and wait (`order_help`); missing for someone who may not refund. */
  refund_asks?: number;
  /** Returns that wait for the shop. */
  return_asks?: number;
  placed: number;
  in_progress: number;
  ready: number;
  /** Placed or accepted, for a time still to come (they count above too). Absent from an older server. */
  scheduled?: number;
}

/** The live ones oldest first (worked from the top); `completed` is everything closed, newest first; `scheduled` by pickup time. */
export interface QueuePage {
  orders: QueueOrder[];
  /** The whole queue's, whatever was asked for. */
  counts: QueueCounts;
  pending_orders_count?: number;
  next_cursor: string | null;
  commerce_settings?: CommerceSettings;
  /** The server's clock, for the countdowns. */
  server_time?: string;
}

export const listQueue = (businessId: string, params: { status?: QueueView; cursor?: string | null; limit?: number } = {}) =>
  get<QueuePage>(store(businessId), { ...params, cursor: params.cursor || undefined });

const act = (businessId: string, orderId: string, what: string) => `${store(businessId)}/${encodeURIComponent(orderId)}/${what}`;

export const getQueueOrder = (businessId: string, orderId: string) =>
  get<{ order: QueueOrder }>(`${store(businessId)}/${encodeURIComponent(orderId)}`);

/** Takes the order, and charges the card it was placed with. 409 PAYMENT_CAPTURE_FAILED: it still waits for an answer. */
export const acceptOrder = (businessId: string, orderId: string, prepMinutes?: number | null) =>
  post<{ order: QueueOrder }>(act(businessId, orderId, 'accept'), prepMinutes ? { prep_minutes: prepMinutes } : {});

export const setOrderStatus = (businessId: string, orderId: string, status: 'preparing' | 'ready' | 'completed' | 'no_show') =>
  post<{ order: QueueOrder; show_stripe_unlock_prompt?: boolean }>(act(businessId, orderId, 'status'), { status });

/** The four digits the customer said. 422 WRONG_CODE (`details.tries_left`), 429 CODE_LOCKED (`details.locked_until`). */
export const handOverOrder = (businessId: string, orderId: string, code: string) =>
  post<{ order: QueueOrder; show_stripe_unlock_prompt?: boolean }>(act(businessId, orderId, 'hand-over'), { code });
/** Money taken at the counter, or taken off again. The same twice is once. */
export const recordCounterPayment = (businessId: string, orderId: string, paid: boolean) =>
  post<{ order: QueueOrder; show_stripe_unlock_prompt?: boolean }>(act(businessId, orderId, 'counter-payment'), { paid });

/**
 * One step of an order the shop brings: it leaves (`by`: who brings it, else whoever taps), goes to somebody else on the team, comes back, or
 * was delivered. `seen`: the `rev` this screen shows. 409 DELIVERY_MOVED_ON | ORDER_ALREADY_CLOSED, with the `order` as it stands.
 */
export const moveDelivery = (businessId: string, orderId: string, data: { step: 'leave' | 'hand_on' | 'back' | 'done'; seen: number; by?: string; why?: DeliveryWhy; how?: DeliveryHow; /** How the seal is at the door, for one that has one. */ seal?: 'unbroken' | 'broken' }) =>
  post<{ order: QueueOrder }>(act(businessId, orderId, 'delivery'), data);

/**
 * One step of an order the shop sends by a carrier: it is shipped, gets another number, the carrier says it was delivered, it came back, or it was
 * lost. `seen`: the `rev` this screen shows. 409 SHIPPING_MOVED_ON | ORDER_ALREADY_CLOSED, with the `order` as it stands.
 */
export const moveShipping = (businessId: string, orderId: string, data: { step: 'ship' | 'number' | 'said' | 'back' | 'lost'; seen: number; carrier?: Carrier; number?: string; why?: ShippingWhy }) =>
  post<{ order: QueueOrder }>(act(businessId, orderId, 'shipping'), data);

const sendPhoto = (url: string, photo: File, fields: Record<string, string>) => {
  const form = new FormData();
  Object.entries(fields).forEach(([key, value]) => form.append(key, value));
  form.append('photo', photo);
  // At a door the connection is often slow: no limit in total, only on nothing moving.
  return apiRequest<{ order: QueueOrder }>('POST', url, form, { headers: { 'Content-Type': 'multipart/form-data' }, adapter: uploadAdapter });
};
/** Yes, or no with a reason the customer reads. `id`: the return this screen shows; another one is 409. */
export const answerReturn = (businessId: string, orderId: string, data: { id: string; yes: boolean; note?: string }) =>
  post<{ order: QueueOrder }>(act(businessId, orderId, 'return/answer'), data);
/** It is back: refunds it, in all or in part. The same `client_request_id` is one refund. */
export const returnCameBack = (businessId: string, orderId: string, data: { id: string; client_request_id: string; condition: string; restock: boolean; amount_cents: number | null; note: string | null }) =>
  post<{ order: QueueOrder }>(act(businessId, orderId, 'return/came-back'), data);
export const sendReturnPhoto = (businessId: string, orderId: string, photo: File, id: string) => sendPhoto(act(businessId, orderId, 'return/photo'), photo, { id });
export const getReturnPhoto = (businessId: string, orderId: string) => get<{ photo_url: string }>(act(businessId, orderId, 'return/photo'));
/** The photo of an order at the door, while it is on its way: "left at the door" isn't said without one. From a browser nobody knows when or where it was taken, so it is an upload. The same `client_request_id` keeps the one it kept. */
export const sendDeliveryPhoto = (businessId: string, orderId: string, photo: File, data: { client_request_id: string; seen: number }) =>
  sendPhoto(act(businessId, orderId, 'delivery-photo'), photo, { client_request_id: data.client_request_id, seen: String(data.seen), source: 'upload' });
/** Seals an order that is still at the shop. 409 DELIVERY_MOVED_ON where somebody was faster, 400 VALIDATION with the `field`. */
export const sendDeliverySeal = (businessId: string, orderId: string, photo: File, data: { client_request_id: string; seen: number; seen_left_out: number; /** The `at` of the seal this screen showed: another one is somebody's who was faster. */ seen_seal: string | null; number: string }) =>
  sendPhoto(act(businessId, orderId, 'delivery-seal'), photo, { client_request_id: data.client_request_id, seen: String(data.seen), seen_left_out: String(data.seen_left_out), seen_seal: data.seen_seal ?? '', number: data.number });
/** The photos themselves: a link that ends after ten minutes, asked for anew each time and never kept. `place`: where it was taken, for the buyer alone. */
export type DeliveryPhoto = DeliveryProof & { photo_url: string; place?: { latitude: number; longitude: number } | null };
export type DeliverySealPhoto = DeliverySeal & {
  photo_url: string | null;
  sealed_by?: string | null;
  /** What the customer reported missing. `words`: what they added; without items, all they said. */
  report?: { items: { line_id: string; name: string; quantity: number }[]; words: string | null; at: string; asks_money: boolean } | null;
  /** How often, for whoever may manage the shop's money. Shown as it comes. */
  counts?: { by: { text: string } | null; customer: { text: string } | null; note: string } | null;
};
export const getDeliveryPhoto = (businessId: string, orderId: string) => get<DeliveryPhoto>(act(businessId, orderId, 'delivery-photo'));
export const getDeliverySeal = (businessId: string, orderId: string) => get<DeliverySealPhoto>(act(businessId, orderId, 'delivery-seal'));
export const getOwnDeliveryPhoto = (orderId: string, guestReceiptToken?: string | null, guestProof?: string | null) =>
  apiRequest<DeliveryPhoto>('GET', `${order(orderId)}/delivery-photo`, undefined, { ...PUBLIC_PAGE, ...guestHeaders(guestReceiptToken, guestProof) });
export const getOwnDeliverySeal = (orderId: string, guestReceiptToken?: string | null, guestProof?: string | null) =>
  apiRequest<DeliverySealPhoto>('GET', `${order(orderId)}/delivery-seal`, undefined, { ...PUBLIC_PAGE, ...guestHeaders(guestReceiptToken, guestProof) });
/** Who on the team can bring an order. */
export const listDeliveryPeople = (businessId: string) =>
  get<{ people: { id: string; first_name: string; is_you: boolean }[] }>(`/api/businesses/${encodeURIComponent(businessId)}/delivery-people`);
/** Where it goes, while it is being brought. Each look is written down. */
export const showOrderAddress = (businessId: string, orderId: string) => post<OrderAddressAnswer>(act(businessId, orderId, 'address'), {});
/** `seen_left_out`: how often something was left out by what the screen showed; refused where somebody did so meanwhile. */
export interface LeaveOut { items: { id: string; quantity: number }[]; client_request_id: string; seen_left_out: number }
/** What isn't in it: its money goes back, the rest is still brought (orders.manage and finance.manage). The same `client_request_id` finishes the same one. 409 NOTHING_LEFT. */
export const leaveOutOfOrder = (businessId: string, orderId: string, data: LeaveOut) =>
  post<{ order: QueueOrder; refund: { status: 'succeeded' | 'pending' | 'refused'; amount_cents: number; amount_text: string; text?: string } | null }>(act(businessId, orderId, 'left-out'), data);

/** What that would come to; nothing is written and nothing goes back. */
export const previewLeftOut = (businessId: string, orderId: string, data: LeaveOut) =>
  post<{ refund: { amount_cents: number; amount_text: string } }>(act(businessId, orderId, 'left-out'), { ...data, preview: true });

/** Also cancels an order already accepted; a paid one is refunded in full, which needs finance.manage. */
export type DeclineReason = 'sold_out' | 'too_busy' | 'closing_soon' | 'other';
export const declineOrder = (businessId: string, orderId: string, data: {
  reason: DeclineReason;
  note?: string;
  /** Marks these sold out too. */
  sold_out_item_ids?: string[];
}) =>
  post<{ order: QueueOrder }>(act(businessId, orderId, 'decline'), data);

export interface OrderRefund {
  id: string;
  status: string;
  amount_cents: number;
  amount_text: string;
  refunded_total_cents: number;
  refunded_total_text: string;
  full: boolean;
  /** The part that went back to a gift card, which is paid back first. */
  gift_card?: { credited_cents: number; credited_text: string } | null;
}

/** finance.manage. No amount refunds all that is left (and a tip); 503 refund_pending is sent again with the same id. */
export const refundOrder = (businessId: string, orderId: string, data: {
  amount_cents?: number | null;
  reason?: string;
  note?: string | null;
  client_request_id: string;
  /** From the customer's request, as its button gave it, and only then. 409 ASK_GONE when it doesn't wait any more: nothing is refunded, and `confirm` is what to ask first. */
  ask_id?: string;
  /** The order's `refunded_cents` as the page showed it. 409 REFUND_STATE_CHANGED, with the `order`, when more was refunded since: nothing goes back. */
  expected_refunded_cents?: number;
  /** The choice on the line of `reward_back`, only where it was shown. Ignored where it doesn't fit. */
  give_reward_back?: boolean;
}) => post<{ order: QueueOrder; refund: OrderRefund }>(act(businessId, orderId, 'refund'), data);

/**
 * "Sold out" and back (orders.manage or catalog.edit). A count starts keeping track of it, null stops; an item whose
 * count ran out stops being counted when it is simply put back in stock. With `option`, only that size or extra. With
 * `seen_quantity`, only if the count is still that: 409 COUNT_CHANGED, with the number it is, when something was sold since.
 */
export const setItemStock = (businessId: string, itemId: string, data: { in_stock: boolean; stock_quantity?: number | null; seen_quantity?: number; option?: { group_id: string; option_id: string } }) =>
  patch<{ item: StockItem }>(`/api/businesses/${encodeURIComponent(businessId)}/catalog/items/${encodeURIComponent(itemId)}/stock`, data);

// ---- One batch: so many of one thing, for one pickup window, until a last moment to order ----

/** What anybody may know of it. Absent on an item without one, and from an older server. */
export interface ItemBatch {
  /** `closed`: its last moment to order has passed. `off`: the shop took it back. */
  state: 'open' | 'closed' | 'off';
  order_until: string;
  pickup_from: string;
  pickup_until: string;
  /** Its times are the shop's clock. */
  timezone: string;
  /** "Order until Fri, Jan 1, 12:00 PM" */
  order_line: string;
  /** "Pickup Sat, Jan 2, 9:00 AM – 12:00 PM" */
  pickup_line: string;
}

/** The same for the shop's own team. */
export interface TeamBatch extends ItemBatch {
  count: number | null;
  /** 1 for the first time this item was offered as a batch. */
  round: number;
  opened_at: string | null;
  closed_at: string | null;
  place_id: string | null;
}

export interface BatchInput {
  /** YYYY-MM-DD and HH:MM, by the shop's clock. */
  pickup_day: string;
  pickup_from: string;
  pickup_until: string;
  order_until_day: string;
  order_until_time: string;
  /** How many can be ordered from now on. Left out, a batch that is open keeps its count. */
  count?: number;
  /** For a batch that is open: how many were left when the shop looked, so what was ordered since isn't given back. */
  left_was?: number | null;
  location_id?: string | null;
  /** The same for a tap that is sent again. */
  request_id?: string;
  /** Whether the shop came by itself (`none`) or because Pantopus asked. */
  prompted?: 'none' | 'pantopus';
  /** Looks only; nothing is saved. */
  preview?: boolean;
}

export interface BatchAnswer {
  batch: TeamBatch | null;
  item: CatalogItem & { batch?: TeamBatch };
  ordered: number;
  orders: number;
  left: number | null;
  pickup_times: { start_at: string; end_at: string; day: string; label: string }[];
  customers_see: Partial<ItemBatch> & { name: string; price_cents: number | null; in_stock: boolean; low_stock: boolean };
  notes: { code: string; text: string }[];
  /** It is saved, and how it stands couldn't be read just now: only `batch` and `item` are there. */
  partial?: boolean;
}

const batchPath = (businessId: string, itemId: string) => `/api/businesses/${encodeURIComponent(businessId)}/catalog/items/${encodeURIComponent(itemId)}/batch`;
export const getItemBatch = (businessId: string, itemId: string) => get<BatchAnswer>(batchPath(businessId, itemId));
/** Offers it, changes the one that is open, or offers it again (catalog.edit). */
export const offerItemBatch = (businessId: string, itemId: string, data: BatchInput) => post<BatchAnswer>(batchPath(businessId, itemId), data);
/** Takes it back; with `ordinary` the item is sold every day again. Orders that are placed stay. */
export const takeBackItemBatch = (businessId: string, itemId: string, ordinary = false) => del<BatchAnswer>(`${batchPath(businessId, itemId)}${ordinary ? '?ordinary=1' : ''}`);

/** What became of a batch, in finished words: drawn as the rows of a mail campaign's results. Money only for whoever may see it. */
export interface BatchResults { version: number; sections: { key: string; title: string; rows: ResultsRow[] }[]; note: string | null }
export const getBatchResults = (businessId: string, itemId: string) => get<BatchResults>(`${batchPath(businessId, itemId)}/results`);

/** One pickup day counted for the shop (orders.manage), in finished words. Without `day` it is the latest one with orders. */
export interface PickupDay { version: number; day: string; today: string; title: string; rows: ResultsRow[]; note: string }
export const getPickupDay = (businessId: string, day?: string | null) =>
  get<PickupDay>(`/api/businesses/${encodeURIComponent(businessId)}/pickup-day${day ? `?day=${encodeURIComponent(day)}` : ''}`);

/** Lets people order these items (catalog.edit; up to 500). One that can't be ordered as it stands by now stays as it is. */
export const makeItemsOrderable = (businessId: string, itemIds: string[]) =>
  post<{ updated: number; commerce_settings: CommerceSettings }>(`/api/businesses/${encodeURIComponent(businessId)}/catalog/items/orderable`, { item_ids: itemIds });

export const chooseReturnableItems = (businessId: string, change: { add: string[]; remove: string[] }) =>
  post<{ updated: number; returns: ReturnSettings }>(`/api/businesses/${encodeURIComponent(businessId)}/catalog/items/returnable`, change);
export const getCommerceSettings = (businessId: string) =>
  get<{ commerce_settings: CommerceSettings }>(`/api/businesses/${encodeURIComponent(businessId)}/commerce-settings`);

export const updateCommerceSettings = (businessId: string, data: CommerceSettingsPatch) =>
  patch<{ commerce_settings: CommerceSettings }>(`/api/businesses/${encodeURIComponent(businessId)}/commerce-settings`, data);

/** Which items the business brings itself: `add` from now on, `remove` not any more (up to 500 each). */
export const chooseBroughtItems = (businessId: string, change: { add: string[]; remove: string[] }) =>
  post<{ updated: number; items: DeliverySettings['items'] | null }>(`/api/businesses/${encodeURIComponent(businessId)}/catalog/items/brought`, change);

/** The same for what it sends by a carrier. */
export const chooseShippedItems = (businessId: string, change: { add: string[]; remove: string[] }) =>
  post<{ updated: number; items: ShippingSettings['items'] | null }>(`/api/businesses/${encodeURIComponent(businessId)}/catalog/items/shipped`, change);
/** What this item costs more to ship, always charged; null: nothing. */
export const setBigItem = (businessId: string, itemId: string, cents: number | null) =>
  patch<{ big_item_cents: number | null }>(`/api/businesses/${encodeURIComponent(businessId)}/catalog/items/${encodeURIComponent(itemId)}/big-item`, { big_item_cents: cents });

export const getShippingExample = (businessId: string, data: Pick<ShippingSettings, 'fee_cents' | 'free_from_cents'> & { with_offer: boolean }) =>
  get<{ example: DeliveryExample }>(`/api/businesses/${encodeURIComponent(businessId)}/commerce-settings/shipping-example`, {
    fee_cents: data.fee_cents, free_from_cents: data.free_from_cents ?? 'none', with_offer: data.with_offer ? 1 : 0,
  });

/** Writes nothing. 400 VALIDATION with `field` ("delivery.fee_cents") for an amount that can't be. */
export const getDeliveryExample = (businessId: string, data: Pick<DeliverySettings, 'fee_cents' | 'free_from_cents' | 'min_order_cents'> & { with_offer: boolean }) =>
  get<{ example: DeliveryExample }>(`/api/businesses/${encodeURIComponent(businessId)}/commerce-settings/delivery-example`, {
    fee_cents: data.fee_cents, free_from_cents: data.free_from_cents ?? 'none', min_order_cents: data.min_order_cents ?? 'none', with_offer: data.with_offer ? 1 : 0,
  });

// ---- Live (Socket.IO) ----

/**
 * `business:order:new` and `business:order:updated`, after `business:orders:join` { businessId } (asked again on every
 * reconnect). The order is built for the whole room: read it again for what one person may do.
 */
export interface QueueOrderEvent {
  order: QueueOrder;
  pending_orders_count: number;
}

/** `order:status`, to the buyer's own room. */
export interface OrderStatusEvent {
  order_id: string;
  order_number: string;
  status: OrderStatus | (string & {});
  ready_by_at: string | null;
  business_name: string;
}
