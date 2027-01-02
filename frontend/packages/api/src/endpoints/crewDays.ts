// ============================================================
// CREW DAY: one street invitation, each household's private booking, and the crew's day (docs/product/crew-day/README.md).
// backend/routes/crewDays.js, under /api/crew-days; Pantopus's own page under /api/admin/street-days.
//
//  - Every state, action, deadline and sentence is the server's (services/crewDay/words.js). Draw them as they come, in
//    the order they come, and leave out an action this client doesn't know.
//  - Amounts are whole cents, tax included, and are never added up here.
//  - A household is its signed-in account, or whoever holds its private link. The link's token goes only in the
//    X-Crew-Day-Token header: never in a call's address, a log or analytics.
// ============================================================

import { apiRequest, del, get, patch, post, put } from '../client';

const base = '/api/crew-days';
const id = encodeURIComponent;

export type Tone = 'good' | 'info' | 'warn' | 'neutral';
export interface CrewDayAction { key: string; label: string; style: 'primary' | 'secondary' | 'quiet' }
export interface CrewDayState {
  key: string; tone: Tone; title: string; body: string;
  who: 'you' | 'crew' | 'household' | 'pantopus' | null;
  /** The whole line, verb and all: "Reserve by Thu, Dec 31 at 8 AM". */
  deadline_at: string | null; deadline_line: string | null;
}
export interface CrewDayCrew {
  business_user_id: string; name: string; username: string | null; avatar_url: string | null; verified: boolean;
  rating: { average: number; count: number } | null;
}
export interface CrewDayOption {
  package?: CrewDayPackageName;
  open?: boolean;
  id: string; label: string; needs_look: boolean; price_cents: number | null;
  /** The crew's own catalog price for the same work, and what this saves. */
  usual_price_cents?: number; save_cents?: number;
}
export interface CrewDayOffer {
  id: string; code: string; title: string; service: string; service_label: string; street_label: string; city: string; region: string; timezone: string;
  service_date: string; window_start: string; window_end: string; date_text: string; window_text: string;
  booking_closes_at: string; booking_closes_text: string;
  commitment: 'guaranteed' | 'conditional'; confirmed: boolean; min_homes: number | null; decide_by: string | null; decide_by_text: string | null;
  /** The minimum is counted in cards that hold, so enough homes alone don't decide it yet. Left out by an older server. */
  decided_by_cards?: boolean;
  included: string[]; excluded: string[]; outside_only: boolean; prep_note: string | null; reply_hours: number; tax_included: boolean;
  price_from: CrewDayOption | null; price_options: CrewDayOption[]; add_ons: CrewDayOption[];
  /** The date the crew would offer if it rains. Each home still chooses it or cancels free. */
  rain_date?: { date: string; window_start: string; window_end: string; date_text: string; window_text: string; text: string } | null;
  /** When a home's card is held on this day, as one sentence. Not sent by an older server. */
  hold_text?: string | null;
}
/** Whether a visit still fits while the crew is on the street (`open`), and for which homes. */
export interface CrewDayToday { open: boolean; title: string; text: string; until_text: string; option_ids: string[] }
/** A home joining on the day itself. No hold, no visit: `asking` has its card asked, and the crew sees nothing of it yet. */
export interface CrewDayWalkUp { state: 'price' | 'asking' | 'joined' | 'closed'; /** Once it has joined: whether anybody is before it. */ title?: string | null; total_cents?: number | null; card_text?: string | null; arrives_text: string | null; done_by_text: string | null; text: string; consent_text?: string | null }
/** Whether homes may join on the day itself. `why`: what the crew has to do first. */
export interface CrewDayWalkUps { on: boolean; spare_minutes: number; can_change: boolean; title: string; text: string; why: string | null }
/** How a day is doing, for homes and the public: it changes at 9 AM and 5 PM, never when somebody joins. Left out by an older server. */
export interface CrewDayStanding { key: string; label: string; text: string }
export interface CrewDayInvitation extends CrewDayOffer {
  packages?: { questions: CrewDayQuestion[]; said: { home_id: string; answers: CrewDayAnswers }[]; text: string } | null;
  /** Null or left out where the day isn't about joining today. */ today?: CrewDayToday | null;
  availability: 'open' | 'full' | 'closed' | 'cancelled' | 'fell_through' | 'done';
  card: { tone: Tone; title: string; body: string; progress: { committed: number; needed: number } | null };
  /** Never shown: homes and the public read a status, not a number. */ spots_left: number | null; standing?: CrewDayStanding | null; crew: CrewDayCrew | null; share_url: string; book_by_line: string | null;
  viewer: { role: 'crew' | 'household' | 'none'; booking_id: string | null; /** Every visit of this person on the day. */ booking_ids?: string[]; /** A visit of their own stands on this day: not a question, a price or the waitlist. */ reserved?: boolean; /** Ask may tell this person about the day: not for one only for people with the link. */ may_ask?: boolean } | null;
  paid_routes?: CrewDayPaidRoutes;
}
export interface CrewDayNearby extends Omit<CrewDayOffer, 'price_options' | 'add_ons' | 'included' | 'excluded'> { crew: CrewDayCrew | null; standing?: CrewDayStanding | null }

export interface CrewDayAddress { line: string; unit?: string; city: string | null; state: string | null; zip: string | null; latitude?: number; longitude?: number }
export interface CrewDayPhoto { path: string; url: string }
export interface CrewDayPhotoOut { paths: string[]; /** The only photo of its report. */ only: string[] }
/** Extra work that waits for the household's yes. Count down from `expires_at` less `server_now`, never this device's clock. */
export interface CrewDayExtra {
  id: string; description: string; amount_cents: number; total_cents: number;
  minutes?: number | null; photos?: CrewDayPhoto[]; /** What the card is asked for: the added work and its tax alone. */ additional_cents?: number; additional_tax_cents?: number;
  remind_at?: string | null; expires_at?: string | null; expires_text?: string | null; server_now?: string;
}
/** How the last proposal ended, until there is another. */
export interface CrewDayExtraLast { id: string; status: 'approved' | 'declined' | 'withdrawn' | 'expired'; description: string; amount_cents: number | null; minutes: number | null; ended_at: string; text: string }
/** One line of what happened and what comes next. */
export interface CrewDayStep { key?: string; title: string; text: string | null; state: 'done' | 'now' | 'next' | 'failed' }
/** Who reads what about a home, and from when. */
export interface CrewDaySees { key: string; text: string }
/** An extra a home took, and where its money stands. The amount is null for somebody who sees none. */
export interface CrewDayTaken { id: string; label: string; state: 'held' | 'saved' | 'attention' | 'charged' | 'released'; state_text: string; amount_cents: number | null }
export type CrewDayStopReason = 'hurt' | 'unsafe' | 'we_broke' | 'wrong_home' | 'time' | 'weather' | 'other';
/** Work that stopped at one home, as its crew or support reads it. */
export interface CrewDayStop {
  reason: CrewDayStopReason; reason_text: string; at: string; at_text: string; urgent: boolean; /** Support said that work may go on. */ cleared: boolean; told_text: string; hold_text: string | null;
  /** What was written about somebody hurt is support's alone. */ note: string | null; photos?: CrewDayPhoto[]; report: { done: string[]; note: string | null; photos: CrewDayPhoto[]; at_text: string } | null;
}
/** What stands beside a tap that asks the card anew: the sum, the card and what becomes of the earlier hold. Show `text` and `button` as they come. */
export interface CrewDayFirstPayment { card_brand: string | null; card_last4: string | null; text: string }
export interface CrewDayPay { with?: 'pay' | 'looks_good' | 'answer'; total_cents: number; card_last4: string | null; card_text: string; button: string; text: string }
/** "This person read this sum and this card." Only ever sent with a `text` that was shown; without it nothing is charged. */
export interface CrewDayChargeOk { total_cents: number; card_last4: string | null }
/** One thing asked of the other side as a step of its own. `actions` is empty for whoever can't answer. */
export interface CrewDayAsk { id: string; kind: 'photo' | 'address' | 'date'; by: 'crew' | 'household'; /** `moving`: agreed, and it waits until the bank has let the first hold go. */ state: 'open' | 'offered' | 'moving' | 'answered' | 'refused' | 'ended' | 'taken_back'; title: string; text: string | null; note: string | null; ends_text: string | null; answer_text: string | null; actions: CrewDayAction[];
  /** Another day: those the home named, what the crew agreed to, and, beside a yes that lets the card be held again, its sentence. */
  dates?: { date: string; part: 'morning' | 'afternoon' | 'any'; date_text: string; part_text: string }[]; crew_note?: string | null; offer?: { date: string; window_start: string; window_end: string; text: string } | null; card?: { total_cents: number; card_last4: string | null; text: string } | null }
/** What a day cost the crew, by its own word: for whoever sees its money. */
export interface CrewDayOwnCosts { work_cents: number | null; trip_cents: number | null; minutes: number | null; note: string | null }
/** Homes whose share nobody can say yet, outside the sums it stands beside. `all`: no share there is known, so those sums are 0 and mean nothing. It speaks only for the page it came with. */
export interface CrewDayWorking { homes: number; text: string; all?: boolean }
export interface CrewDayResult {
  /** Left out by an older server. */ working?: CrewDayWorking | null;
  id: string; /** Whose day it is. */ business_user_id?: string; title: string; street_text: string; date: string; date_text: string; homes: number; homes_text: string; /** Nobody has paid yet. */ estimate: boolean; /** False while anything can still change. */ settled: boolean;
  net_cents: number; /** What the crew itself pays on; what Pantopus collected is in no sum here. */ tax_cents: number; /** Who reports and pays it, in words. Left out by an older server. */ tax_note?: string | null; before_costs_cents: number; own_costs: CrewDayOwnCosts & { text: string }; /** Null without costs. */ left_cents: number | null; result_cents: number; result_text: string; result_line: string;
  crew_minutes: number | null; minutes_text: string | null; per_hour_cents: number | null; notes: string[];
  /** What else the day was worth; all left out by an older server. Null or missing: nobody said or measured it. */ tries?: { homes: number; returns: number; text: string } | null; between?: { minutes: number; text: string } | null;
  given?: { key: string; cents: number; homes: number; text: string }[]; fees?: { text: string; homes: number }[];
  /** The day beside one more stop and staying home; `compare_text` instead while the crew hasn't said what the day cost. */ compare?: { key: 'route' | 'one_stop' | 'stay_home'; cents: number; per_hour_cents: number | null; text: string }[] | null; compare_text?: string | null;
  /** What isn't in these numbers, in words. */ assumed?: string[];
}
/** Settled days of one season together. */
export interface CrewDaySeason { key: string; label: string; days: number; homes: number; result_cents: number; per_hour_cents: number | null; text: string }
export interface CrewDayStatementHome {
  /** "Moved to Tue, Jan 12", or null. */ moved_text?: string | null;
  /** A stand-in that opens nothing where `homes_open` is false; may be left out there, as `visit_text` is. */ id?: string; /** "Home A": never a name or an address. */ label: string; visit_text?: string; state?: string | null; basis_text: string | null; paid_cents: number | null; refunded_cents: number; fee_cents: number | null; card_fee_cents: number | null; net_cents: number | null; tax_cents: number | null; /** Sales tax Pantopus keeps back and sends on itself, in neither fee nor `net_cents`. Left out by an older server. */ tax_withheld_cents?: number | null;
  /** False: an estimate. */ final: boolean; /** Whether it is in the lines. */ counted: boolean; /** What it leaves is still being worked out: `state` says so, and there are no amounts. */ working?: boolean; payout: { key: 'none' | 'waiting' | 'paused' | 'disputed' | 'sent'; text: string; at: string | null };
}
/** The lines add up to `net` to the cent; nothing is added up by a client. What is taken off is negative. */
export interface CrewDayStatement {
  /** Left out by an older server. `state.text` or `open.text` says its sentence already. */ working?: CrewDayWorking | null;
  /** False: this reader may see the day's money and not its homes, so nothing leads to a home. Left out by an older server: they open. */ homes_open?: boolean;
  /** Why the crew's money takes longer than usual; null or left out when it doesn't. */ payout_note?: string | null;
  title: string; visit_text: string; state: { key: 'estimate' | 'waiting' | 'on_its_way' | 'paid_out' | 'delayed'; title: string; amount_cents: number; text: string }; lines: { key: string; label: string; amount_cents: number }[];
  tax: { amount_cents: number; text: string } | null; delayed: { amount_cents: number; text: string; /** Empty where the homes don't open. */ homes?: string[] | null } | null; /** Homes that haven't paid, in no line. */ open: { homes: number; amount_cents: number; text: string } | null; homes: CrewDayStatementHome[];
}
/** What a home needs to ask for another day; null when it can't. `card_text` stands beside that tap. */
export interface CrewDayCanAskDate { /** Which days a crew of the pilot can take; null: any. */ days_text?: string | null; hours_text?: string | null; until_text: string; first_date: string; last_date: string; card_text: string; total_cents: number; card_last4: string | null }
/** What is being done about a report, as this reader may see it. */
export interface CrewDayCase {
  /** The visit's own number, the same for a later report too. Shown as it comes. */ case_no?: string | null; /** Whose turn it is; null once it is closed. */ next?: { who: 'you' | 'crew' | 'household' | 'pantopus'; text: string; by_text: string | null } | null; /** Who has it at Pantopus; null while both sides settle it alone. */ owner_text?: string | null; /** For staff: who at Pantopus has it. */ owner?: { name: string; since_text: string | null; you: boolean } | null; /** For staff: that they would decide on their own decision. A warning, nothing is refused. */ own_appeal_text?: string | null;
  offer?: {
    id: string; kind: 'finish' | 'lower_price' | 'explain'; /** `checking`: outside the usual hours, so Pantopus first says whether somebody is on duty. `no_cover`: nobody is. The household sees neither. */ status: 'open' | 'accepted' | 'declined' | 'replaced' | 'checking' | 'no_cover'; total_cents: number | null; tax_cents: number | null; /** Taken off, or given back where it was paid. */ back_cents: number | null;
    visit_text: string | null; note: string | null; photos: CrewDayPhoto[]; answer_by_text: string | null; /** What Pantopus wrote when nobody is on duty then. */ cover_note?: string | null; you_keep_cents?: number; /** Beside a yes that also pays. */ pay?: CrewDayPay | null;
    /** For the home, and only while the offer is open: whether its yes and its no can be given now. Left out by an older server. */ can_accept?: boolean; can_decline?: boolean;
  } | null;
  /** An agreed visit to put it right. */
  return?: { /** Nobody at Pantopus is on duty for it yet. */ unsure_text?: string | null; status: 'booked' | 'reported'; visit_text: string; note: string | null; photos: CrewDayPhoto[] } | null;
  history?: { at: string; at_text: string; who: 'you' | 'crew' | 'household' | 'pantopus'; text: string }[];
  can?: { answer: boolean; help: boolean; appeal: boolean; propose: boolean; lower_price: boolean; finish_done: boolean; /** Whether a day to finish may be offered; left out by an older server. */ finish?: boolean; /** The report was a mistake, and nobody has added or decided anything yet. */ withdraw?: boolean; /** For staff: nobody has it yet, or it can go to somebody else. */ take?: boolean; hand_over?: boolean; /** For staff: say whether somebody is on duty for a return visit. */ cover?: boolean };
  /** For the crew: when it may offer to come back, and the hours it begins with, null without any. Left out by an older server. */ return_days?: { first: string; /** The last day itself. */ until: string; window_start: string | null; window_end: string | null; text: string | null; /** What each day begins with, and whether the household is asked at once. */ dates?: { date: string; window_start: string; window_end: string; hours_text: string; at_once: boolean }[] | null };
  /** True, and there only then: the reader's own side has appealed. Left out by an older server. */ my_appeal?: boolean;
  with_support?: boolean; money_text?: string | null; original_total_cents?: number | null;
}
export interface CrewDayThreadItem {
  id: string; at: string; from: 'you' | 'crew' | 'household' | 'pantopus'; kind: 'message' | 'quote' | 'extra' | 'update'; text: string | null;
  quote?: { no: number; total_cents: number; tax_cents: number; listed: boolean; accepted_at: string | null; current: boolean };
  extra?: { id: string; amount_cents: number; total_cents: number; open: boolean };
}
export interface CrewDayLine { kind: string; id: string; label: string; price_cents: number }
/** What a home would pay, asked before anyone gives a name. */
export type CrewDayAnswers = Record<string, CrewDayQuestion['options'][number]['value']>;
export interface CrewDayPackageFit {
  outcome: 'standard' | 'extended' | 'ask' | 'estimate' | 'no';
  package: CrewDayPackageName | null;
  missing: string[];
  reasons: string[];
}
export interface CrewDayPackage {
  package: CrewDayPackageName;
  label: string;
  answers: { key: string; ask: string; label: string | null; value: CrewDayAnswers[string] }[];
  reasons: string[];
}
export interface CrewDayQuoteAnswer {
  fit?: CrewDayPackageFit & { option_id: string | null; text: string | null };
  in_area: boolean; price_cents: number | null; tax_cents: number; needs_look: boolean; line_items?: (Omit<CrewDayLine, 'price_cents'> & { price_cents: number | null })[]; message: string | null }
/** Whether anybody can reserve just now. Closed: `text` says so in words, and asking still works. Left out by an older server: open. */
export interface CrewDayPaidRoutes { open: boolean; text: string | null }
export interface CrewDayDates {
  id: string; reason: string; note: string | null; deadline_at: string; deadline_text: string;
  dates: { date: string; window_start: string; window_end: string; date_text: string; window_text: string }[];
}
export interface CrewDayOtherDay {
  code: string; date: string; date_text: string; window_start: string; window_end: string; window_text: string;
  total_cents: number; price_text: string; same_price: boolean;
  hold: 'kept' | 'again' | 'now' | 'later'; card_text: string;
  /** What the home agrees to with this day: the same words as `card_text`. */ yes: CrewDayYesTerms;
  text: string;
}
/** A household's own page. */
export interface CrewDayVisit {
  package?: CrewDayPackage | null;
  bank?: ({ state: CrewDayDebit['state'] | 'can_choose'; account: string | null; text: string; can_change: boolean; shown?: string; total_cents?: number }) | null;
  /** Null or left out unless it is joining on the day itself. */ walk_up?: CrewDayWalkUp | null;
  id: string; status: string; is_guest: boolean; contact: { name: string; email: string; /** The address with most of it hidden, and when it was proven. */ email_text?: string; verified_text?: string | null; can_change_email?: boolean; /** How long the private link works, once the visit is over. */ link_text?: string | null;
    /** A code is on its way to another address; the old one stays in use until it is entered. */ email_change?: { email_text: string; expires_text: string | null; resend_seconds: number } | null } | null;
  day: CrewDayOffer & { status: string; crew: CrewDayCrew | null; share_url: string; can_share: boolean; card: CrewDayInvitation['card'] | null; /** Null once the day is confirmed. */ standing?: CrewDayStanding | null };
  state: CrewDayState; actions: CrewDayAction[];
  visit: { date: string; window_start: string; window_end: string; text: string; starts_at: string; ends_at: string; off: boolean; eta_text: string | null };
  address: CrewDayAddress | null; address_shared?: boolean; can_share_address?: boolean;
  request: { option_id: string; add_on_ids: string[]; label: string; note: string | null; photos: CrewDayPhoto[] } | null;
  quote: { no: number; package_revision?: string | null; total_cents: number; tax_cents: number; items: CrewDayLine[]; scope: string | null; expires_at: string; expires_text: string; compare?: CrewDayCompare | null; usual_price_cents?: number;
    consent_text: string; pay_text: string; cancel_text: string; if_short_text: string | null;
    card_steps?: CrewDayStep[] | null; who_sees?: CrewDaySees[] | null; /** The words beside the tick that lets them arrange the work. */ permission_text?: string | null } | null;
  stop?: { reason_text: string; at_text: string; hold_text: string | null } | null; /** Damage the crew found before it started. */ existing_damage?: { note: string; photos: CrewDayPhoto[] } | null;
  steps?: CrewDayStep[] | null; who_sees?: CrewDaySees[] | null;
  agreement: { total_cents: number; tax_cents: number; items: CrewDayLine[]; scope: string | null; accepted_at: string | null; consent_text: string | null; card_text: string; card_status: string; card_change_text: string;
    /** The first hold and each extra's own. `card_text`: the card this very hold is on. Null where there is none to name, and left out by an older server: then no card is named, never the agreement's `card_text`, which can be another card, or two. */ holds?: { label: string; amount_cents: number; state_text: string; card_text?: string | null }[] } | null;
  extra: (CrewDayExtra & { hold_text: string; /** Whether the no can be given now. Left out by an older server. */ can_decline?: boolean }) | null; extra_last?: CrewDayExtraLast | null;
  /** The taps that take a number of the app's own. Left out by an older server, and until numbers are switched on. */ tries?: string[];
  /** For each way that is offered now. Left out by an older server. */ yes?: (Partial<Record<CrewDayYesWay, CrewDayYesTerms>> & { /** Picking one of the crew's dates: one for each, by its date. */ new_date?: Record<string, CrewDayYesTerms> }) | null;
  /** Another date for the same visit, at the same total. */
  instead?: CrewDayOtherDay[] | null;
  /** What was asked as a step of its own, open ones first. */ asks?: CrewDayAsk[] | null; can_ask_date?: CrewDayCanAskDate | null;
  proposal: (CrewDayDates & { /** What picking a date does to the card. */ card_text?: string | null }) | null;
  /** Null while the hold that stands can be taken; left out by an older server. */ pay?: CrewDayPay | null;
  /** Only while it is paid: an earlier payment did it, and the card that was given after it wasn't used. The sentence is shown as it is. */ first_payment?: CrewDayFirstPayment;
  /** It is certain that no payment of this visit is open. Left out means that nobody knows, never that one is. */ no_payment_open?: true;
  /** The bank itself said, at this reading, that the open payment waits for the home: the same press on `pay` goes on with it. */ payment_needs_approval?: true;
  /** The bank said yes to the open payment, and it isn't taken yet: the same press on `pay` takes it. */ payment_approved?: true;
  access: { note: string | null; gate_ready_at: string | null };
  work: CrewDayProof & { summary: string; photos: CrewDayPhoto[]; done_at: string; /** Null where nothing is charged by itself. */ charge_due_at: string | null; received_text?: string | null } | null;
  problem: ({ status: string; kind: string; kind_label: string; note: string | null; photos: CrewDayPhoto[]; due_at: string; resolution: string | null; outcome_text: string | null } & CrewDayCase) | null;
  problem_kinds: { key: string; label: string }[];
  /** A guest's receipt opens with its own token (guestCheckout.receiptPdf); an account's at `path`. */
  receipt: { path: string | null; invoice_id: string; token?: string } | null;
  /** Every payment of the visit, the first one included. */
  receipts?: { label: string; amount_cents: number; path: string | null; invoice_id: string; token?: string; /** The document has a credit memo for what went back. Left out by an older server, or where it can't be read now. */ credit_memos?: boolean }[];
  refunded_cents: number; remind_next_season: boolean; /** The same switch with its date; null once it went out, left out by an older server. */ reminder?: CrewDayReminder | null; /** Whether this crew may write when it is back near; null while anything on the visit waits. */ hear_again?: { on: boolean; title: string; text: string } | null; thread: CrewDayThreadItem[]; unread: boolean; can_message: boolean;
  calendar: { title: string; location: string; notes: string } | null; created_at: string;
  paid_routes?: CrewDayPaidRoutes;
}
export interface CrewDayVisitCard {
  id: string; title: string; service: string; service_label: string; crew_name: string | null; visit_text: string; service_date: string; status: string; state: CrewDayState; price_cents: number | null; unread: boolean;
}
export interface CrewDayRequest {
  id: string; title: string; service: string; service_label: string; street_label: string; city: string; state: string; months: string[]; note: string | null; status: string; status_text: string;
  answer_note: string | null; created_at: string; crew: CrewDayCrew | null; offer: { crew_day_id: string; code: string; title: string; /** This home has reserved on it: its own visit. */ booking_id?: string | null } | null;
  /** What else this home can do while no offer fits it, best first. A key that isn't known is left out. */ alternatives?: { key: string; title: string; text: string; code?: string; date?: string }[];
  /** When it hears again, in words; null: nothing is said about a time. */ next_word?: { by: string; text: string } | null;
  // Below: left out by a server from before homes could compare offers.
  /** Homes within 400 meters may see that somebody wants this work: never who. */
  neighbors?: boolean; fit?: CrewDayFit; months_text?: string; /** "2+ homes"; null for one. Never an exact number. */ homes_text?: string | null; ends_text?: string | null;
  offers?: CrewDayOffered[]; steps?: CrewDayStep[]; joined?: boolean; /** The street is one pool: each home picks for itself. */ pool?: { text: string } | null; /** This home reserved before a crew said yes: where that stands. */ reservation?: { id: string; status: string; title: string; text: string; home_id?: string; booking_id: string | null; /** What still stands in it. */ offer_ids?: string[] } | null; /** The crew these homes chose last, that couldn't come, in the server's words. */ last_no?: { text: string; note: string | null; by_pantopus?: boolean } | null;
  can?: { ask_others?: boolean; still_right?: boolean; renew?: boolean; show_neighbors?: boolean; withdraw?: boolean; leave?: boolean };
}
/** What a home says about itself, so a crew can price it. null: not sure. */
/** A home's answers, by the `key` of each question. Null is "Not sure"; one left out was never answered. */
export interface CrewDayFit { stories?: 1 | 2 | 3 | null; guards?: boolean | null; days?: 'any' | 'weekday' | 'weekend'; [key: string]: string | number | boolean | null | undefined }
export interface CrewDayQuestion { key: string; ask: string; options: { value: string | number | boolean | null; label: string }[] }
/** The terms of a crew's offer to a street: a day, its hours and prices. It books nobody and holds nobody's calendar. */
export interface CrewDayOfferTerms {
  id: string; service_date: string; window_start: string; window_end: string; date_text: string; window_text: string; commitment: 'guaranteed' | 'conditional'; min_homes: number | null; needs_text: string; capacity: number;
  tax_included: boolean; price_options: CrewDayOption[]; add_ons: CrewDayOption[]; included: string[]; excluded: string[]; outside_only: boolean; prep_note: string | null; note: string | null;
  rain_date: { date: string; window_start: string; window_end: string; date_text: string; window_text: string } | null; expires_at: string; expires_text: string; confirm_by: string | null; confirm_by_text: string | null; /** Chosen, and only somebody on duty at Pantopus is missing: the crew's time to answer doesn't run yet. */ waits_for_pantopus?: boolean;
}
/** An offer as a home compares it. Choosing one asks that crew to check its calendar: it opens nothing and ends no other offer. */
/** A home's own yes to one offer in a street's pool. It books nothing, holds nothing and is no promise. `asked`: the crew has no listed price for a home like this. */
export interface CrewDayWorks { yes: boolean; first: boolean; price_state: 'listed' | 'asked' | 'quoted' | 'approved'; price_cents: number | null; option_label: string | null; since: string; text: string }
/** What a crew reads of its offer in a pool: "5+ homes say this works", never fewer and never who. All left out where there is no pool. */
export interface CrewDayPooled { pooled?: boolean; works_text?: string | null; /** Enough said yes for this trip. */ enough?: boolean; booking_open?: boolean; can_open?: boolean; open_text?: string; /** "2+ homes have reserved"; one home alone is never told. */ reserved_text?: string | null; /** The homes that are ready for this trip, without a name or an address. */ group?: CrewDayGroup | null }
export interface CrewDayGroup {
  state: string; /** Stands for these homes, their work and the sums. Goes back with the yes. */ version?: string; title: string; text: string; changed_text?: string | null; stops: number; minutes?: number; minutes_text?: string | null; work?: { label: string; homes: number }[]; total_cents?: number; net_cents?: number; net_text?: string | null;
  answer_by_text?: string | null; short?: { needs: number; until_text: string | null } | null; /** Nobody at Pantopus is on duty for it right now: the crew's time doesn't run, and there is no yes to give. */ waits_for_pantopus?: boolean; can: { accept: boolean; /** Come for fewer homes than the trip needed. */ guarantee: boolean; decline: boolean };
}
export interface CrewDayOffered extends CrewDayOfferTerms {
  // In a pool only: every home says for itself what works, and nobody chooses for the others.
  works?: CrewDayWorks | null; /** What it costs this home before it says anything; null: the crew prices it. */ price_for_me?: { cents: number; label: string } | null; /** Whether this crew's days can be booked yet, and what that means for a yes. */ booking_open?: boolean; booking_text?: string; /** Its day is open: this home confirms there for itself. */ open_day?: { code: string; title: string; /** This home's own visit there, once it has one. Left out by a server that doesn't say. */ booking_id?: string | null } | null;
  /** What it costs this home, tax said, or "Private quote". Left out by an older server. */ price_text?: string;
  status: 'pending' | 'chosen' | 'expired'; crew: CrewDayCrew | null; fits_my_home: boolean; recommended_text: string | null; recommended_by_me: boolean; choose_text: string | null; asked_again: boolean;
  can: { /** In a pool: this home may say whether the offer works for it. */ works?: boolean; /** It may reserve this one before the crew has said yes. */ reserve?: boolean; choose: boolean; recommend: boolean; change_mind: boolean; ask_again: boolean };
}
/** A crew's yes to its own offer before the homes are there. `version` goes back as it came. */
export interface CrewDayYesAhead {
  version: string; least_homes: number; most_homes: number; /** `stands: false`: it doesn't count any more, and the crew is asked. */ given: { by_name: string; at_text: string; most_homes: number; stands: boolean } | null;
  text: string; can: { say: boolean; take_back: boolean };
}
/** An offer as its own crew reads it. */
export interface CrewDayMyOffer extends CrewDayOfferTerms, CrewDayPooled {
  team_id?: string | null; /** Only in a pool, and only while that part is on or such a yes is there. */ yes_ahead?: CrewDayYesAhead | null;
  /** How many homes that want this work fit the offer, as a band; null for one or none. */ fits_text?: string | null;
  request_id: string; status: 'pending' | 'chosen' | 'expired' | 'opened' | 'declined' | 'withdrawn' | 'closed'; title: string; text: string; crew_day_id: string | null; can: { withdraw: boolean; confirm: boolean; decline: boolean };
}
export interface CrewDayRequestPage { role: 'starter' | 'joined' | 'nearby'; request: CrewDayRequest | CrewDayNearbyRequest; paid_routes?: CrewDayPaidRoutes }
/** A street near this person's home where somebody asked. Nobody is told who, or how many exactly. */
export interface CrewDayNearbyRequest {
  id: string; service: string; service_label: string; area_text: string; title: string; line: string; homes_text: string | null; months: string[]; joined: boolean; joined_text: string | null; my_homes: { id: string; line: string; joined: boolean }[];
}

export type CrewDayVia = 'crew' | 'neighbor' | 'nearby' | 'request' | 'invite' | 'search';
export interface CrewDayStart {
  answers?: CrewDayAnswers;
  client_request_id: string; name?: string; email?: string; message?: string; option_id?: string; add_on_ids?: string[]; note?: string;
  home_id?: string; address?: CrewDayAddress; /** The crew may read the address while it works out this home's price. Left out: it may not. */ share_address?: boolean; /** What led here: the link's own mark, or the place in Pantopus. Left out when nobody can tell. */ via?: CrewDayVia;
}
export type CrewDayStarted = { code_sent: { booking_id: string; email: string; resend_seconds: number }; booking?: undefined } | { booking: CrewDayVisit; code_sent?: undefined };
export type CrewDayWallet = 'apple_pay' | 'google_pay';
export type CrewDayWalletDevice = Partial<Record<CrewDayWallet, 'now' | 'later' | 'both'>>;
export interface CrewDayCardSetup {
  setup_intent_id: string; client_secret: string; publishable_key: string | null;
  pay_with?: { use: 'now' | 'later'; wallets: CrewDayWallet[]; text: string | null } | null;
}
/** The bank wants the household to approve this payment itself. */
export interface CrewDayApprove { client_secret: string; payment_method_id: string; publishable_key: string | null }

/** Who the household is: a private link's token, or null for the signed-in account. */
export type CrewDayHousehold = string | null;
const as = (token: CrewDayHousehold) => (token ? { headers: { 'X-Crew-Day-Token': token }, stayOnUnauthorized: true } : {});
const PUBLIC_PAGE = { stayOnUnauthorized: true };
const visit = (bookingId: string) => `${base}/visits/${id(bookingId)}`;
/** The taps that take money or hold it, each the last part of its address. */
export type CrewDayTapWay = 'pay' | 'looks-good' | 'problem-answer' | 'extra-answer' | 'card' | 'card-check' | 'ask-answer' | 'new-date' | 'instead';
/** What became of a tap, by the number it was sent with. Go by `known` and `again`: `outcome` is only for words, and one you don't know is no error. */
export interface CrewDayTry { id: string; outcome: string; /** How it ended is known. */ known: boolean; /** A new tap may be offered now, with the terms read anew and a new number. */ again: boolean; /** For the home, as it is; null where the page says it all. */ text: string | null;
  /** True, and there only then: this tap hasn't ended, but its bank said that nothing was taken for it, so the home may say yes to another price meanwhile. Left out by an older server. */ bank_answered?: boolean }
type Page = { booking: CrewDayVisit; /** Only for a tap with a number. */ try?: CrewDayTry };
const numbered = (tryId?: string) => (tryId ? { try_id: tryId } : {});

// ---- The invitation, with no account ----

export const invitation = (code: string) => get<CrewDayInvitation>(`${base}/public/${id(code)}`, undefined, PUBLIC_PAGE);
export const opened = (code: string) => post<{ ok: boolean }>(`${base}/public/${id(code)}/opened`, {}, PUBLIC_PAGE);
export const quote = (code: string, data: ({ home_id: string } | { latitude: number; longitude: number; address_line: string; unit?: string }) & ({ option_id: string } | { answers: CrewDayAnswers }) & { add_on_ids: string[] }) =>
  post<CrewDayQuoteAnswer>(`${base}/public/${id(code)}/quote`, data, PUBLIC_PAGE);
export const start = (code: string, data: CrewDayStart) => post<CrewDayStarted>(`${base}/public/${id(code)}/start`, data, PUBLIC_PAGE);
export const resendCode = (startId: string) => post<CrewDayStarted>(`${base}/starts/${id(startId)}/resend`, {}, PUBLIC_PAGE);
export const verifyCode = (startId: string, code: string) => post<Page & { token: string; existing: boolean }>(`${base}/starts/${id(startId)}/verify`, { code }, PUBLIC_PAGE);
export const forBusiness = (businessId: string) =>
  get<{ days: { code: string; title: string; city: string; date_text: string; window_text: string; price_from: CrewDayOption | null; /** Read it anew by then. Left out by an older server. */ until?: string }[] }>(`${base}/public/business/${id(businessId)}`, undefined, PUBLIC_PAGE);

// ---- A household ----

export const privateVisit = (token: string) => get<Page>(`${base}/private`, undefined, as(token));
/** A guest's lost link: the answer is the same whether that address has a visit or not. */
export const linkAgain = (email: string) => post<{ title: string; text: string }>(`${base}/link-again`, { email }, PUBLIC_PAGE);
export const visitLinkAgain = (bookingId: string, who: CrewDayHousehold = null) => post<Page>(`${visit(bookingId)}/link-again`, {}, as(who));
/** Sends a code to another address; nothing changes until it is entered. */
export const changeEmail = (bookingId: string, email: string, who: CrewDayHousehold = null) => post<Page>(`${visit(bookingId)}/email`, { email }, as(who));
/** Right: the visit's new private link. The one that was sent along is off from then on. */
export const changeEmailCode = (bookingId: string, code: string, who: CrewDayHousehold = null) => post<Page & { token: string }>(`${visit(bookingId)}/email-code`, { code }, as(who));
export const readVisit = (bookingId: string, who: CrewDayHousehold = null) => get<Page>(visit(bookingId), undefined, as(who));
export const setDetails = (bookingId: string, data: Omit<CrewDayStart, 'client_request_id'>, who: CrewDayHousehold = null) => post<Page>(`${visit(bookingId)}/details`, data, as(who));
export const shareAddress = (bookingId: string, on: boolean, who: CrewDayHousehold = null) => post<Page>(`${visit(bookingId)}/share-address`, { on }, as(who));
export const sendMessage = (bookingId: string, text: string, who: CrewDayHousehold = null) => post<Page>(`${visit(bookingId)}/messages`, { text }, as(who));
export const cardSetup = (bookingId: string, who: CrewDayHousehold = null, device?: CrewDayWalletDevice) =>
  post<CrewDayCardSetup>(`${visit(bookingId)}/card-setup`, device ? { device } : {}, as(who));
export interface CrewDayBankSetup extends CrewDayYes {
  setup_intent_id: string; client_secret: string; publishable_key: string | null; text: string;
}
/** Only a signed-in household may choose or withdraw a bank instruction. */
export const bankSetup = (bookingId: string) => post<CrewDayBankSetup>(`${visit(bookingId)}/bank-setup`, {});
export const chooseBank = (bookingId: string, data: CrewDayYes & { setup_intent_id: string }) => post<Page>(`${visit(bookingId)}/bank`, data);
/** The exact fallback card and price shown to the signed-in payer. */
export const bankOff = (bookingId: string, { shown, total_cents }: CrewDayYes) =>
  post<Page>(`${visit(bookingId)}/bank-off`, { shown, total_cents });
type CardChoice = { setup_intent_id: string } | { payment_method_id: string };
/** What one tap agrees to at the bank, as the server says it now. `text` stands beside the button: `shown` never goes back without it. */
export interface CrewDayYesTerms { shown: string; total_cents: number; currency: string; text: string }
/** The ways that ask for such a yes. A new one only adds its key. */
/** `date`: asking for another day, and saying yes to the one the crew agreed to. */
export type CrewDayYesWay = 'card' | 'date';
/** The yes itself: to exactly these terms. */
export type CrewDayYes = Pick<CrewDayYesTerms, 'shown' | 'total_cents'>;
/** Joining on the day waits for the card's hold: up to 45 seconds while the bank is slow. */
const BANK_MS = 60_000;
type CardResult = Page & { approve?: CrewDayApprove | null };
export const reserve = (bookingId: string, data: { quote_no: number; package_revision?: string; total_cents: number; consent: boolean; may_arrange?: boolean } & CardChoice, who: CrewDayHousehold = null) => post<CardResult>(`${visit(bookingId)}/reserve`, data, { ...as(who), timeout: BANK_MS });
export const changeCard = (bookingId: string, data: CardChoice & { /** Left out only where the visit has none: an older server. */ yes?: CrewDayYes }, who: CrewDayHousehold = null, tryId?: string) => post<CardResult>(`${visit(bookingId)}/card`, { ...data, ...numbered(tryId) }, { ...as(who), timeout: BANK_MS });
/** `shown`: the code of the card that the bank's word is about (`yes.card.shown`). When it's another one on arrival, nothing is asked. Not a mere question: after a payment that failed it can take the one the bank approved. */
export const checkCard = (bookingId: string, who: CrewDayHousehold = null, tryId?: string, shown?: string) => post<Page>(`${visit(bookingId)}/card-check`, { ...(shown ? { shown } : {}), ...numbered(tryId) }, { ...as(who), timeout: BANK_MS });
export const leave = (bookingId: string, who: CrewDayHousehold = null) => post<Page>(`${visit(bookingId)}/leave`, {}, as(who));
export const setAccess = (bookingId: string, note: string, who: CrewDayHousehold = null) => put<Page>(`${visit(bookingId)}/access`, { note }, as(who));
export const gateReady = (bookingId: string, who: CrewDayHousehold = null) => post<Page>(`${visit(bookingId)}/gate-ready`, {}, as(who));
/** `yes`: the terms that stood beside this very date. */
export const pickDate = (bookingId: string, proposalId: string, choice: string, who: CrewDayHousehold = null, yes?: CrewDayYes, tryId?: string) => post<Page>(`${visit(bookingId)}/new-date`, { proposal_id: proposalId, choice, ...(yes ? { yes } : {}), ...numbered(tryId) }, { ...as(who), timeout: BANK_MS });
export const takeOtherDay = (bookingId: string, day: CrewDayOtherDay, who: CrewDayHousehold, tryId?: string) => post<CardResult>(`${visit(bookingId)}/instead`, {
  code: day.code, yes: { shown: day.yes.shown, total_cents: day.yes.total_cents }, ...numbered(tryId),
}, { ...as(who), timeout: BANK_MS });
export const hideOtherDay = (bookingId: string, code: string, who: CrewDayHousehold) => post<Page>(`${visit(bookingId)}/instead-no`, { code }, as(who));
export const answerExtra = (bookingId: string, data: { id: string; approve: boolean; total_cents: number } & Partial<{ setup_intent_id: string; payment_method_id: string }>, who: CrewDayHousehold = null, tryId?: string) => post<Page>(`${visit(bookingId)}/extra-answer`, { ...data, ...numbered(tryId) }, { ...as(who), timeout: BANK_MS });
export const looksGood = (bookingId: string, who: CrewDayHousehold = null, chargeOk?: CrewDayChargeOk, tryId?: string) => post<Page>(`${visit(bookingId)}/looks-good`, { ...(chargeOk ? { charge_ok: chargeOk } : {}), ...numbered(tryId) }, as(who));
/** What became of a tap, by its number. One that never arrived is closed in the same step, so a late request can't do anything any more. */
export const settleTap = (bookingId: string, tryId: string, who: CrewDayHousehold = null) => post<Page>(`${visit(bookingId)}/tries/${id(tryId)}/settle`, {}, { ...as(who), timeout: BANK_MS });
/** A payment that waits, approved on the card that is saved. Answers as a new card does. */
export const payVisit = (bookingId: string, chargeOk: CrewDayChargeOk, who: CrewDayHousehold = null, tryId?: string) => post<CardResult>(`${visit(bookingId)}/pay`, { charge_ok: chargeOk, ...numbered(tryId) }, as(who));
export const reportProblem = (bookingId: string, data: { kind?: string; note: string; photo_paths: string[] }, who: CrewDayHousehold = null) => post<Page>(`${visit(bookingId)}/problem`, data, as(who));
/** One press: the case opens and the money waits, before anything is written. */
export const pauseForProblem = (bookingId: string, who: CrewDayHousehold = null) => post<Page>(`${visit(bookingId)}/problem`, {}, as(who));
/** "It was a mistake": the money goes on as before, with the time to look given back. */
export const withdrawProblem = (bookingId: string, who: CrewDayHousehold = null) => post<Page>(`${visit(bookingId)}/problem-withdraw`, {}, as(who));
export const answerProblem = (bookingId: string, data: { offer_id?: string; answer: 'accept' | 'decline' | 'help'; total_cents?: number; charge_ok?: CrewDayChargeOk }, who: CrewDayHousehold = null, tryId?: string) => post<Page>(`${visit(bookingId)}/problem-answer`, { ...data, ...numbered(tryId) }, as(who));
export const appealProblem = (bookingId: string, note: string, who: CrewDayHousehold = null) => post<Page>(`${visit(bookingId)}/problem-appeal`, { note }, as(who));
/** What the home's own record would keep of a paid visit, and who would read it. Nothing is kept until somebody says so. */
export interface CrewDayHomeSave { /** Whose record it is, for the way there. Left out by a server that doesn't say. */ home_id?: string; can_save: boolean; why: string | null; /** What would help: `age`, the date of birth in the profile. Left out by a server from before it. */ why_key?: string | null; saved: boolean; entry: { title: string; date: string; date_text: string; scope: string | null; crew: string | null; price_cents: number | null } | null; price_cents: number | null; readers_text: string | null; /** Stands for the people and the price this was shown for. Left out by a server from before it. */ shown?: string }
export const homeSave = (bookingId: string) => get<CrewDayHomeSave>(`${visit(bookingId)}/home-save`);
/** `shown` goes back as it came: when somebody else can read the record by now, or the price changed, nothing is kept (409 CHANGED, with a new preview). */
export const saveToHome = (bookingId: string, showPrice: boolean, shown?: string) => post<CrewDayHomeSave>(`${visit(bookingId)}/home-save`, { show_price: showPrice, ...(shown ? { shown } : {}) });
/** Answers what the crew asked for. `photo_paths` is the whole list, three at most. */
export const answerAsk = (bookingId: string, data: { id: string; answer: 'photo' | 'share' | 'yes' | 'no'; photo_paths?: string[]; /** With a yes that lets the card be held again: the terms that stood beside it. */ yes?: CrewDayYes; /** The same for an older server. */ card_ok?: CrewDayChargeOk }, who: CrewDayHousehold = null, tryId?: string) => post<Page>(`${visit(bookingId)}/ask-answer`, { ...data, ...numbered(tryId) }, { ...as(who), timeout: BANK_MS });
/** Another day for a reserved visit, one to three to choose from. `yes`, or `card_ok` for an older server, only with the card's sentence shown; the visit stays until both said yes. */
export const askDate = (bookingId: string, data: { dates: { date: string; part: string }[]; note?: string; yes?: CrewDayYes; card_ok?: CrewDayChargeOk }, who: CrewDayHousehold = null) => post<Page>(`${visit(bookingId)}/ask-date`, data, as(who));
export const endOwnAsk = (bookingId: string, askId: string, who: CrewDayHousehold = null) => post<Page>(`${visit(bookingId)}/ask-end`, { id: askId }, as(who));
/** `covered`: a new one only takes the place of the same photo, so a crew that asked for one more isn't answered by it. */
export const setPhotos = (bookingId: string, paths: string[], who: CrewDayHousehold = null, covered = false) => put<Page>(`${visit(bookingId)}/photos`, { photo_paths: paths, ...(covered ? { covered } : {}) }, as(who));
/** One reminder for a paid visit, in half a year or a year. Each choice says around when. */
export interface CrewDayReminder { on: boolean; months: number; choices: { months: number; label: string; text: string }[]; text: string }
export const setReminder = (bookingId: string, data: { on: boolean; months?: number }, who: CrewDayHousehold = null) => post<Page>(`${visit(bookingId)}/reminder`, data, as(who));
/** The home's own yes to this crew's emails about new days. */
export const hearAgain = (bookingId: string, on: boolean, who: CrewDayHousehold = null) => post<Page>(`${visit(bookingId)}/hear-again`, { on }, as(who));
/** From an email's "Stop these emails": whose they are. Reading it stops nothing. */
export interface CrewDayStopEmails { stopped: boolean; title: string; text: string; button: string | null }
export const readStopEmails = (token: string) => get<CrewDayStopEmails>(`${base}/hear-again/stop`, undefined, as(token));
/** It only ever stops, and says the same the second time. */
export const stopEmails = (token: string) => post<CrewDayStopEmails>(`${base}/hear-again/stop`, { token }, PUBLIC_PAGE);
export const remindNextSeason = (bookingId: string, on: boolean, who: CrewDayHousehold = null) => patch<Page>(visit(bookingId), { remind_next_season: on }, as(who));

const upload = (url: string, file: File, fields: Record<string, string>, config: Record<string, unknown>) => {
  const form = new FormData();
  Object.entries(fields).forEach(([key, value]) => form.append(key, value));
  form.append('photo', file);
  return apiRequest<{ path: string }>('POST', url, form, { ...config, headers: { ...(config.headers as object | undefined), 'Content-Type': 'multipart/form-data' } });
};
export const uploadVisitPhoto = (bookingId: string, file: File, purpose: 'request' | 'problem', who: CrewDayHousehold = null) => upload(`${visit(bookingId)}/uploads`, file, { purpose }, as(who));

/** A photo that isn't wanted: whoever sent it has it deleted within minutes, unless something of the visit names it by then. `deleting` false: this photo can't be, from here. */
export const leaveOutVisitPhoto = (bookingId: string, path: string, who: CrewDayHousehold = null) => post<{ deleting: boolean; /** The visit still uses it: it goes once nothing does. */ in_use: boolean }>(`${visit(bookingId)}/uploads/left-out`, { path }, as(who));

/** Signed in with the same email address: the visit moves into the account, and its private link closes. */
export const claim = (token: string) => post<{ booking_id: string }>(`${base}/claim`, {}, { headers: { 'X-Crew-Day-Token': token } });
export const mine = () => get<{ upcoming: CrewDayVisitCard[]; past: CrewDayVisitCard[]; requests: CrewDayRequest[]; joined_requests?: CrewDayRequest[]; nearby_requests?: CrewDayNearbyRequest[]; nearby: CrewDayNearby[]; has_home: boolean }>(`${base}/mine`);
export const today = () => get<{ visits: CrewDayVisitCard[]; nearby: CrewDayNearby[] }>(`${base}/today`);
export const dismiss = (dayId: string) => post<{ dismissed: boolean }>(`${base}/${id(dayId)}/dismiss`, {});
/** What a home is asked for each kind of work. The same for everybody. */
export const questions = () => get<{ services: { service: string; questions: CrewDayQuestion[] }[] }>(`${base}/questions`);
/** What it usually costs here (D33): one of the two is there. Show its words as they come, and never work with the two numbers. An older server: 404. */
export interface CrewDayUsualPrice { usual: { low_cents: number; high_cents: number; text: string; for_text: string; from_text: string; week: string } | null; pending: { title: string; text: string } | null }
export const usualPrice = (data: { service: string; home_id: string; fit?: CrewDayFit }) => post<CrewDayUsualPrice>(`${base}/prices`, data);
export const askForDay = (data: { service: string; business_id?: string; home_id?: string; months: string[]; note?: string; neighbors?: boolean; fit?: CrewDayFit }) => post<{ id: string }>(`${base}/requests`, data);
const request = (requestId: string) => `${base}/requests/${id(requestId)}`;
const offer = (offerId: string) => `${base}/offers/${id(offerId)}`;
export const readRequest = (requestId: string) => get<CrewDayRequestPage>(request(requestId));
export const changeRequest = (requestId: string, data: Partial<{ neighbors: boolean; fit: CrewDayFit; months: string[]; still_right: true; renew: true; ask_others: true }>) => post<CrewDayRequestPage>(`${request(requestId)}/change`, data);
/** "Count me in": books, holds and charges nothing, and gives no crew an address. */
export const joinRequest = (requestId: string, data: { home_id?: string; months?: string[]; fit?: CrewDayFit }) => post<CrewDayRequestPage>(`${request(requestId)}/interest`, data);
export const leaveRequest = (requestId: string, homeId?: string) => del<unknown>(`${request(requestId)}/interest${homeId ? `?home_id=${id(homeId)}` : ''}`);
export const hideRequest = (requestId: string) => post<unknown>(`${request(requestId)}/not-interested`, {});
export const chooseOffer = (offerId: string) => post<CrewDayRequestPage>(`${offer(offerId)}/choose`, {});
/** What a home can reserve before any crew has said yes, and what it has reserved. Nothing is held by it. */
export interface CrewDayReservable {
  offer_id: string; crew: CrewDayCrew; service_date: string; date_text: string; window_text: string; needs_text: string; options: { option_id: string; label: string; price_cents: number; tax_cents: number; /** Fits what this home said about itself. */ suggested: boolean }[]; add_ons: { id: string; label: string; price_cents: number }[];
  rain_date?: { date_text: string; window_text: string } | null; /** What a rain date means, whole. */ rain_text?: string | null; works: { yes: boolean; first: boolean } | null; can: { reserve: boolean }; why: string | null;
}
export type CrewDayReserveMode = 'this_crew' | 'match_me';
export interface CrewDayAlternative { offer_id: string; crew_name: string; when_text: string; price_cents: number; tax_cents: number; first: boolean; consent_text: string; line_items?: { kind: string; id: string; label: string; price_cents: number }[]; work_text?: string; state?: string; state_text?: string | null; rain_date?: { date_text: string; window_text: string } | null; rain_text?: string | null; option_id?: string; add_on_ids?: string[] }
/** Exactly the words this home agrees to. `version` names them. */
export interface CrewDayReservePreview { mode: CrewDayReserveMode; version: string; consent_text: string; permission_text?: string | null; cancel_text?: string | null; alternatives: CrewDayAlternative[] }
/** `status` is open, assigned, visit or ended; one that isn't known is drawn by its title and text. */
export interface CrewDayReserved {
  id: string; mode: CrewDayReserveMode; status: string; /** Beside the words: `good` only for a visit that is sure and whose card is right, `warn` where its card needs the home. Left out by an older server. */ tone?: 'good' | 'info' | 'warn'; title: string; text: string; last_text?: string | null; home_id: string; card: { label: string } | null; alternatives: CrewDayAlternative[]; answer_by_text?: string | null; ends_text?: string | null; booking_id: string | null;
  can: { change: boolean; leave: boolean; /** It ends soon: a new yes to the same days keeps it. */ renew?: boolean }; leave_text?: string | null; /** Why it ended. `card`: its card failed; no other day is asked with it. */ ended_reason?: string | null;
}
export interface CrewDayReservation { can: { reserve: boolean; match: boolean }; why: string | null; most: number; /** The home the offers and prices are for. */ home_id?: string; homes: { home_id: string; label: string }[]; offers: CrewDayReservable[]; mine: CrewDayReserved | null; /** The taps that take a number of the app's own. Left out by an older server, and until numbers are switched on. */ tries?: CrewDayReserveTap[] }
/** A new yes, or another one to a reservation that waits. */
export type CrewDayReserveTap = 'make' | 'change';
type Reserved = { reservation: CrewDayReservation; /** Only for a tap with a number. */ try?: CrewDayTry };
export type CrewDayReserveChoice = { mode: CrewDayReserveMode; home_id: string; options: { offer_id: string; option_id: string; add_on_ids: string[]; first?: boolean }[] };
const reservation = (requestId: string) => `${request(requestId)}/reservation`;
/** One person may have two homes on the street: the prices and the reservation are those of `homeId`; without it, of the home that has a reservation. */
export const readReservation = (requestId: string, homeId?: string | null) => get<{ reservation: CrewDayReservation }>(reservation(requestId), homeId ? { home_id: homeId } : undefined);
/** The words before the yes. It writes nothing. */
export const previewReservation = (requestId: string, data: CrewDayReserveChoice) => post<{ preview: CrewDayReservePreview }>(`${reservation(requestId)}/preview`, data);
export const reservationCard = (requestId: string) => post<CrewDayCardSetup>(`${reservation(requestId)}/card-setup`, {});
export const makeReservation = (requestId: string, data: CrewDayReserveChoice & { version: string; consent: true; setup_intent_id: string }, tryId?: string) => post<Reserved>(reservation(requestId), { ...data, ...numbered(tryId) });
/** The card stays unless a new one is sent. */
export const changeReservation = (requestId: string, data: CrewDayReserveChoice & { version: string; consent: true; setup_intent_id?: string }, tryId?: string) => patch<Reserved>(reservation(requestId), { ...data, ...numbered(tryId) });
/** What became of such a yes, by its number, for one home. One that never arrived is closed in the same step. */
export const settleReservation = (requestId: string, tryId: string, homeId: string) => post<Reserved>(`${reservation(requestId)}/tries/${id(tryId)}/settle`, { home_id: homeId });
export const leaveReservation = (requestId: string, homeId: string) => del<{ reservation: CrewDayReservation }>(`${reservation(requestId)}?home_id=${encodeURIComponent(homeId)}`);
/** This home's own yes, its first choice, or its yes taken back. */
export const offerWorks = (offerId: string, data: { on?: boolean; first?: boolean }) => post<CrewDayRequestPage>(`${offer(offerId)}/works`, data);
export const unchooseOffer = (offerId: string) => post<CrewDayRequestPage>(`${offer(offerId)}/change-mind`, {});
export const recommendOffer = (offerId: string, on: boolean) => post<CrewDayRequestPage>(`${offer(offerId)}/recommend`, { on });
export const askOfferAgain = (offerId: string) => post<CrewDayRequestPage>(`${offer(offerId)}/ask-again`, {});
export const withdrawRequest = (requestId: string) => post<{ withdrawn: boolean }>(`${base}/requests/${id(requestId)}/withdraw`, {});

// ---- The crew ----

export interface CrewDayCard {
  team_name?: string | null;
  id: string; code: string; title: string; street_label: string; city: string; service_date: string; date_text: string; window_text: string; status: string;
  state: { key: string; label: string; tone: Tone; title: string; body: string; /** What the bar under it counts, as its title does. Left out by an older server. */ progress?: { done: number; of: number } }; capacity: number; min_homes: number | null; committed: number; needs_reply: number; share_url: string;
}
/** How a route's time is used, by the crew's own minutes for a home. For the crew alone; the spans add up to `total_minutes`. */
export interface CrewDayRouteTime {
  from_text: string; to_text: string; total_minutes: number; spans: { kind: 'stop' | 'busy' | 'free'; home_id: string | null; label: string | null; minutes: number; from_text: string }[];
  /** Only time still ahead. */ free_minutes: number; free_text: string; /** Said instead when the homes don't fit. */ short_text: string | null; /** Null where how many cards hold isn't said. */ cards_text: string | null; /** What booking does for a home that comes now; null on a date other than the day's own. */ new_homes_text: string | null; note: string | null;
}
export interface CrewDayHome {
  /** "Moved to Tue, Jan 12": this home left the day. Null or left out otherwise. */ moved_text?: string | null;
  /** Until when it agreed to be reached, as 16:00. Left out by an older server. */ agreed_until?: string | null;
  /** On a route, where the crew said how long a home takes. */ minutes?: number | null; about_text?: string | null;
  id: string; label: string; status: string; state: { group: string; label: string; tone: Tone; line: string | null; deadline_at: string | null }; actions: CrewDayAction[];
  details: string | null; note: string | null; price_cents: number | null; scope: string | null; service_date: string; visit_text: string; needs_reply: boolean; unread: boolean;
  address: (CrewDayAddress & { latitude: number; longitude: number }) | null; access_note: string | null; has_access_note: boolean; gate_ready: boolean;
  /** When a closed address, and closed access instructions, open for this reader, in the server's words. Both null: they won't as things stand. */
  address_opens_at?: string | null; address_opens_text?: string | null; access_opens_at?: string | null; access_opens_text?: string | null;
  address_role?: 'planner' | 'worker' | 'none'; gets_access?: boolean; address_shared?: boolean;
  package?: (CrewDayPackage & { questions: CrewDayQuestion[] }) | null;
  proof_needed?: CrewDayProofKind[];
  extra: CrewDayExtra | null; extra_last?: CrewDayExtraLast | null;
  /** The same proposal for someone who may not see amounts. */
  extra_waiting?: { id: string; description: string; minutes: number | null; expires_at: string; expires_text: string; server_now: string } | null;
  /** Extra work a worker found, for whoever may set its price. */
  extra_note?: { description: string; minutes: number | null; photos: CrewDayPhoto[]; at: string; by_name: string | null } | null;
  /** Every extra the household approved, in that order. Two can have one name: go by `id`. */ extras?: CrewDayTaken[]; /** What went back so far. */ refunded_cents?: number | null;
  /** What the household pays after what already went back; null for somebody who sees no amounts. */ pays_now_cents?: number | null;
  asks?: CrewDayAsk[] | null; stop?: CrewDayStop | null; existing_damage?: { note: string; photos: CrewDayPhoto[] } | null; skipped?: boolean; here_at?: string | null; /** That the day is getting short, in words. */ time_text?: string | null;
  can_edit?: boolean; started_at?: string | null; started_text?: string | null; /** Until when the report is due, in words; and that it is late. */ report_by_at?: string | null; report_by_text?: string | null; report_late?: boolean;
  sees_money?: boolean; /** Null for whoever sees no amounts, and without a price. */ fee?: CrewDayFee | null; /** Why nobody can say yet what the crew keeps: then `fee` is null, and no amount stands beside it. */ fee_note?: string | null; proposal: CrewDayDates | null; new_date_choice: string | null; route_position: number | null;
  problem: ({ status: string; kind_label: string; note: string | null } & CrewDayCase) | null;
}
export interface CrewDayHomePage extends CrewDayHome {
  /** Who collects the sales tax of this very home, in words. Left out by an older server. */ tax_note?: string | null;
  /** Why no extra work can be proposed now, for whoever may set its price; null or left out: it can. */ extra_not_now_text?: string | null;
  /** Given to whoever may take a photo out of the report: which ones, and which need another in their place. */ photo_out?: CrewDayPhotoOut | null;
  day: { id: string; title: string; timezone: string; window_start: string; window_end: string; tax_included: boolean };
  proof?: CrewDayProof['proof'];
  proof_note?: string | null;
  thread: CrewDayThreadItem[]; request_photos: CrewDayPhoto[]; photos: CrewDayPhoto[]; summary: string | null; problem_photos: CrewDayPhoto[]; net_cents: number | null; included: string[]; can_message: boolean;
}
/** What of one home's total isn't the crew's, and why it is that much. */
export interface CrewDayFee { basis: 'own' | 'pantopus'; fee_pct: number; /** Both together. */ fee_cents: number; /** What Pantopus takes, without the card's fee. Left out by a server that doesn't send it apart yet. */ commission_cents?: number; /** The card's own fee, when the crew bears it. */ card_fee_cents: number; /** Sales tax Pantopus keeps back and sends on itself, in neither fee nor `net_cents`. Left out by an older server. */ tax_withheld_cents?: number; /** Whether `net_cents` still has sales tax in it that the crew reports and pays. Left out by an older server. */ tax_inside?: boolean; net_cents: number; text: string; /** It paid: no forecast any more. */ final: boolean }
export interface CrewDayMoney {
  /** Homes that moved to another date, outside the sums until their work is done. */ moved?: { homes: number; text: string } | null;
  /** One line for each rate its homes pay, adding up to the sums below. */ rates?: { basis: 'own' | 'pantopus'; fee_pct: number; text: string; homes: number; customer_total_cents: number; fee_cents: number; net_cents: number }[];
  homes: number; /** One rate among them: true for all only without `fee_mixed`. */ fee_pct: number | null; /** Homes pay different rates. */ fee_mixed?: boolean; customer_total_cents: number; fee_cents: number;
  /** The same sum apart: what Pantopus takes, and the card's fee where the crew bears it. Left out by an older server. */ commission_cents?: number; card_fee_cents?: number; /** Sales tax Pantopus keeps back and sends on itself, in no fee and not in the crew's sum. */ tax_withheld_cents?: number; projected_net_cents: number; collected_cents: number; awaiting_payout_cents: number; paid_out_cents: number;
  in_review_cents: number; paused_cents: number; refunded_cents: number; card_problem_cents: number; /** What homes pay that aren't on the route yet, outside the sums above. Left out by an older server, which has it in `card_problem_cents`. */ off_route_cents?: number; /** Homes whose work stopped: outside these sums until they have a price. */ stopped_homes?: number; /** Left out by an older server. */ working?: CrewDayWorking | null;
  /** What a bank still decides about: among the homes, and in no sum above. Left out by an older server. */ waiting?: { homes: number; amount_cents: number; text: string } | null;
}
/** Package prices come from the same forms as the crew's own prices. The service supplies the labels, questions and proof. */
export type CrewDayPackageName = 'standard' | 'extended' | 'other';
export interface CrewDayProof {
  proof?: (CrewDayProofKind & { photos: CrewDayPhoto[] })[];
  proof_note?: string | null;
}
export interface CrewDayProofKind { key: string; label: string }
export type CrewDayPackages = { on: false } | {
  on: true;
  packages: { package: Exclude<CrewDayPackageName, 'other'>; label: string }[];
  other: { label: string; text: string };
  can: { key: string; ask: string }[];
  covered_ask: string | null;
  proof: CrewDayProofKind[];
  tax_text: string | null;
};
export interface CrewDayPriceInput {
  package?: CrewDayPackageName;
  work_minutes?: number;
  between?: number;
  can?: Record<string, boolean>;
  covered?: boolean;
  id?: string; label: string; price_cents: number | null; needs_look: boolean; /** How long this kind of home takes, the way there included. All kinds or none; the day's own number is then the longest. For the crew alone. */ minutes?: number | null; usual_item_id?: string; usual_price_cents?: number; /** The homes' answers this price is for, by question. Null takes them off; without any the server goes by the name. */ takes?: Record<string, (string | number | boolean)[]> | null }
export interface CrewDayPhone { text: string; number: string }
/** What the first paid days keep to. Weekdays: 1 is Monday. `takes_part`: whether this crew is one of them. */
export interface CrewDayPilot {
  on: boolean; takes_part: boolean; services: string[]; days: number[]; days_text: string; from: string; to: string; hours_text: string; rain_days: number[]; rain_text: string; max_radius_m: number; /** Whether paid extra work can be proposed. */ extras: boolean; /** Whether these limits hold for this day's dates: false on one opened before them. */ binds_day?: boolean | null; /** What the pilot's next paid day has to be, or null when nothing is asked of it. `open: false`: a day can be saved and not opened. */ next_route?: { open: boolean; text: string | null; commitment: 'guaranteed' | 'conditional' | null; capacity: number | null; min_homes: number | null } | null; /** Which hours count from when on: to begin with, never to refuse. */ hours?: { first: string | null; last: string | null; from: string; to: string }[];
}
export interface CrewDayDetail extends Omit<CrewDayOffer, 'price_options' | 'add_ons'>, Omit<CrewDayCard, 'min_homes'> {
  /** The button to go ahead early, its sheet, and the number that goes back with the tap: the homes that are sure. Null when none is; left out by an older server. */
  confirm_with?: { homes: number; button: string; title: string; fixing: number; fixing_text: string | null } | null;
  /** False: this reader opens no home of this day. Left out by an older server. */ homes_open?: boolean;
  business_user_id: string; crew: CrewDayCrew | null; can_edit: boolean; on_route: boolean; editable_fields: string[]; /** For whoever may edit: sent back with a save, so that it never writes over somebody else's change (409 CHANGED, `fields`). */ form_version?: string; center: { latitude: number; longitude: number }; radius_m: number;
  mix?: { text: string } | null;
  team?: { id: string; name: string; equipment: CrewNamedResource[]; needs: string[] } | null;
  /** What a home reads of this day right now, for the crew to see. */ public_standing?: CrewDayStanding | null;
  /** Why the day takes fewer homes than its crew set, for whoever may change it. Null when it doesn't; left out by an older server. */ places?: { wanted: number; now: number; text: string } | null;
  show_count: boolean; discoverable: boolean; minutes_per_home: number | null; busy: { start: string; end: string }[]; tax_rate_bp: number; /** The crew's own word that this work isn't taxed. */ not_taxed?: boolean; /** What was said of the tax, or that it still has to be. */ tax_text?: string; assigned_user_ids: string[];
  price_options: CrewDayPriceInput[]; add_ons: CrewDayPriceInput[]; money: CrewDayMoney | null; groups: { key: string; label: string; homes: CrewDayHome[] }[];
  /** Left out by an older server. */ walk_ups?: CrewDayWalkUps | null; pilot?: CrewDayPilot | null; /** What each choice of "running late" would do; null when no home waits. */ running_late?: { choices: { minutes: number; told: number; asked: number; cannot: number; text: string }[] } | null; /** That Pantopus keeps a note of who opened an address: said to everybody who may open one, before they do. */ address_note_text?: string | null;
  routes: { date: string; date_text: string; /** Null or left out where nobody said how long a home takes. */ time?: CrewDayRouteTime | null; stops: CrewDayHome[]; off_route: CrewDayHome[]; /** Homes that aren't on the route yet, never why. Left out by an older server; a newer one may send the same homes in `off_route` too. */ not_on_route?: CrewDayHome[]; done: number; total: number }[];
  rain: (CrewDayDates & { accepted: number; waiting: number; declined: number }) | null;
  /** Another open day of this crew that has room for homes that need one. Nobody is moved by it. Left out by an older server. */ could_go?: { homes: number; date: string; text: string } | null;
  /** Whom a worker on the route calls. Null for anybody else, and without a number on the business's page. */ manager_phone?: CrewDayPhone | null;
  /** This server does `client_request_id` once, so the same press may be sent again. Left out by an older server. */ once_numbers?: boolean; /** As in the crew's list. */ tax_note?: string | null;
  can: { confirm_early: boolean; open: boolean; move: boolean; message_all: boolean; cancel: boolean; repeat: boolean; share: boolean }; cancel_text: string | null; past_customers: number; invitations_opened: number;
  paid_routes?: CrewDayPaidRoutes;
  /** Whether the crew is free on the rain date, read now. It is never held. */
  rain_check?: { free: boolean; held: boolean; text: string } | null;
}
/** A street this crew could take: it asked for them by name, or (`any_crew`) for any local crew. `detail` is the server's line. */
export interface CrewDayStreet {
  id: string; title: string; service: string; service_label: string; street_label: string; city: string; state: string; months: string[]; note: string | null; created_at: string;
  any_crew: boolean; /** Homes on this street that asked: the lower number of a band. Show `homes_text`. */ homes: number;
  /** In a pool each of its offers, by its own request. */ my_offers?: CrewDayMyOffer[] | null;
  homes_text?: string | null; my_offer?: CrewDayMyOffer | null; /** The street is a pool: how many days an offer may stand there. */ pool?: { days: { least: number; usual: number }; text?: string | null } | null; /** A home asks whether this crew is still free. */ asked_again?: boolean; can_offer?: boolean; months_text?: string; fit_text?: string | null; detail: string; /** Read while the crew sets up a day for it. */ setup_note: string; center: { latitude: number; longitude: number };
}
export interface CrewDayList {
  /** Left out by an older server. */ pilot?: CrewDayPilot | null;
  can_edit: boolean; readiness: { ready: boolean; missing: string[]; documents_verified: boolean; /** Whether offers may be sent to streets, and in words what is still missing. */ can_offer?: boolean; offer_missing?: string[]; offer_text?: string | null }; fee_pct: number;
  needs_you: CrewDayCard[]; active: CrewDayCard[]; drafts: CrewDayCard[]; past: CrewDayCard[];
  requests: CrewDayStreet[];
  templates?: CrewDayTemplate[];
  /** With no street waiting: how one gets here. */
  requests_note: string | null;
  /** The same for the form, by how the day goes ahead; only for who may set one up. */
  hold_texts?: { guaranteed: string; conditional: string } | null;
  /** Who reports and pays the sales tax, in words, for whoever may edit. Left out by an older server. */ tax_note?: string | null;
  usual_prices: { id: string; name: string; price_cents: number }[]; services: { key: string; label: string; /** For the list in the crew's form alone, never for homes: says too that no such day can open now. */ form_label?: string; day_title: string; included: string[]; /** Why no day of this kind can open now, in words. Left out where one can, and by an older server. */ closed_text?: string }[];
  limits: { capacity: number; horizon_days: number; decide_before_hours: number };
  paid_routes?: CrewDayPaidRoutes;
}
/** The form a day is made and changed with. Dates are the day's own; hours "08:00". */
/** Only on the business side of a day. An empty equipment list differs from taking the whole team’s equipment. */
export interface CrewDayAssignment {
  team_id?: string;
  assigned_user_ids?: string[];
  equipment_ids?: string[];
}
export interface CrewDayForm extends CrewDayAssignment {
  service: string; street_label: string; city: string; state: string; center: { latitude: number; longitude: number }; radius_m: number; service_date: string; window_start: string; window_end: string;
  capacity: number; booking_closes_at?: string | null; commitment: 'guaranteed' | 'conditional'; min_homes?: number; decide_by?: string | null; show_count: boolean; discoverable: boolean;
  minutes_per_home?: number | null; busy: { start: string; end: string }[]; reply_hours: number; tax_rate_bp: number; /** Said by the crew itself, never filled in for it. A rate of 0 alone says nothing. */ not_taxed?: boolean; included: string[]; excluded: string[]; outside_only: boolean; prep_note: string;
  price_options: CrewDayPriceInput[]; add_ons: CrewDayPriceInput[];
  rain_date?: { date: string; window_start?: string; window_end?: string } | null;
}
export interface CrewCalendarCheck { calendar_checked?: true }
export interface CrewDayDatesInput extends CrewCalendarCheck { dates: { date: string; window_start?: string; window_end?: string }[]; note?: string }
type Day = { crew_day: CrewDayDetail };
type Home = { home: CrewDayHomePage };
const day = (dayId: string) => `${base}/${id(dayId)}`;
/** Every dollar of one day by home, for whoever may see money there. The same as a file is at statementCsvPath. */
export const readStatement = (dayId: string) => get<{ statement: CrewDayStatement }>(`${day(dayId)}/statement`);
export const statementCsvPath = (dayId: string) => `${day(dayId)}/statement.csv`;
/** How finished days went, the newest first. `next_before` goes back as `before` for more. */
/** What a crew can still do for its coming days, the soonest first. Every word and amount is the server's. */
export interface CrewDayGrowDay {
  id: string; title: string; date: string; date_text: string; window_text: string; state: CrewDayCard['state']; places_left: number; places_text: string; free_minutes: number | null; free_text: string | null;
  fits: boolean; fits_text: string | null; waiting: number; /** Never said for one home alone. */ interest_text: string | null;
  /** An estimate, only for whoever sees money. `assumes` always stands beside it. */ one_more: { keeps_cents: number; per_hour_cents: number | null; minutes: number | null; text: string; rests_on: { days: number; text: string | null }; counted: string[]; assumes: string[] } | null;
  actions: { key: string; label: string; text: string | null; url?: string }[];
}
export interface CrewDayGrow { days: CrewDayGrowDay[]; /** That there are more days than these. */ more_text?: string | null; paid_routes?: CrewDayPaidRoutes | null; empty_text: string | null }
export const readGrow = (businessId: string) => get<CrewDayGrow>(`${base}/business/${id(businessId)}/grow`);
export const readResults = (businessId: string, before?: string) => get<{ days: CrewDayResult[]; next_before: string | null; empty_text: string | null; text: string }>(`${base}/business/${id(businessId)}/results`, before ? { before } : undefined);
export const readResult = (dayId: string) => get<{ result: CrewDayResult }>(`${day(dayId)}/result`);
/** All of it at once; everything null takes it away for good. */
export const readSeasons = (businessId: string) => get<{ seasons: CrewDaySeason[]; text: string; empty_text: string | null }>(`${base}/business/${id(businessId)}/results/seasons`);
export const setOwnCosts = (dayId: string, costs: CrewDayOwnCosts) => put<{ result: CrewDayResult }>(`${day(dayId)}/own-costs`, costs);
const home = (homeId: string) => `${base}/homes/${id(homeId)}`;

/** What a crew charges and does for one kind of work, kept to start a day or an offer from. Nothing of a street, a date or a home. */
export type CrewDayTemplateInput = Pick<CrewDayForm, 'price_options' | 'add_ons' | 'included' | 'excluded' | 'outside_only' | 'prep_note' | 'tax_rate_bp' | 'capacity' | 'radius_m' | 'minutes_per_home'>;
export type CrewDayTemplate = CrewDayTemplateInput & { service: string; updated_at?: string };
export interface CrewDayOfferCheck { /** Whose offer it is. Left out by an older server. */ business_user_id?: string; offer: CrewDayMyOffer; jobs: { id: string; what: string; start: string; end: string; time_text: string }[]; clash: boolean; hours_left: number | null; can_confirm: boolean; text: string }
export const packagePrices = (businessId: string, service: string) => get<CrewDayPackages>(`${base}/business/${id(businessId)}/packages/${id(service)}`);
const templates = (businessId: string) => `${base}/business/${id(businessId)}/templates`;
export const listTemplates = (businessId: string) => get<{ templates: CrewDayTemplate[] }>(templates(businessId));
export const saveTemplate = (businessId: string, service: string, data: CrewDayTemplateInput) => put<{ template: CrewDayTemplate }>(`${templates(businessId)}/${id(service)}`, data);
export const removeTemplate = (businessId: string, service: string) => del<unknown>(`${templates(businessId)}/${id(service)}`);
/** A day and its prices, sent to a street that asked. Good for a day at most; it blocks nothing. */
export const sendOffer = (requestId: string, data: Omit<CrewDayForm, 'service' | 'street_label' | 'city' | 'state' | 'center' | 'discoverable'> & { business_id: string; note?: string; hours?: number; /** In a pool, in place of hours. */ days?: number }) => post<{ offer: CrewDayMyOffer }>(`${request(requestId)}/offers`, data);
export const checkOffer = (offerId: string) => get<CrewDayOfferCheck>(`${offer(offerId)}/calendar`);
export const confirmOffer = (offerId: string, discoverable: boolean, group?: CrewCalendarCheck & { /** Another team than the offer's. */ team_id?: string; stops: number; total_cents?: number; version?: string; guarantee?: true }) => post<{ crew_day: CrewDayDetail }>(`${offer(offerId)}/confirm`, { discoverable, ...group });
export const declineOffer = (offerId: string, note: string) => post<{ offer: CrewDayMyOffer }>(`${offer(offerId)}/decline`, note ? { note } : {});
/** The day may open in that very moment: then the offer is `opened` and names its day. */
export const sayYesAhead = (offerId: string, version: string, mostHomes: number) => post<{ offer: CrewDayMyOffer }>(`${offer(offerId)}/yes-ahead`, { version, most_homes: mostHomes });
export const takeBackYesAhead = (offerId: string) => post<{ offer: CrewDayMyOffer }>(`${offer(offerId)}/yes-ahead/take-back`, {});
export const withdrawOffer = (offerId: string) => post<{ offer: CrewDayMyOffer }>(`${offer(offerId)}/withdraw`, {});
export const crewList = (businessId: string) => get<CrewDayList>(`${base}/business/${id(businessId)}`);
/** Whether a date can be a pilot day, its hours, and why not, in words. A hint: the server decides when the day opens. */
export interface CrewDayPilotDate { ok: boolean; from: string | null; to: string | null; hours_text: string | null; why: string | null; /** Said beside a date that can be taken. */ note?: string | null }

export interface CrewNamedResource { id: string; name: string }
export interface CrewTeamDay { id: string; title: string; date_text: string }
export interface CrewTeamDetails {
  name: string;
  equipment_ids: string[];
  hours: Record<string, { start: string; end: string }[]> | null;
  days_off: { from: string; to: string }[];
  area: { latitude: number; longitude: number; radius_m: number } | null;
  reach_m: number;
  minutes_between: number;
}
export interface CrewTeamInput extends CrewTeamDetails {
  people: string[];
  work: { service: string; until: string | null }[];
}
export interface CrewTeam extends CrewTeamDetails {
  id: string;
  people: (CrewNamedResource & { left: boolean })[];
  work: { service: string; label: string; until: string | null; over: boolean; text: string }[];
  far: { allowed: boolean; text: string };
  needs: string[];
  coming: number;
  updated_at: string;
}
export interface CrewEquipment extends CrewNamedResource {
  kind: 'vehicle' | 'equipment';
  out: { from: string; to: string | null }[];
  teams: string[];
}
export interface CrewBarrier extends CrewNamedResource { line: [number, number][]; minutes: number }
export interface CrewTeams {
  on: true;
  teams: CrewTeam[];
  equipment: CrewEquipment[];
  barriers: CrewBarrier[];
  people: CrewNamedResource[];
  services: { key: string; label: string }[];
  reaches: { meters: number; label: string; needs_yes: boolean }[];
  without_team: CrewTeamDay[];
}
export interface CrewScheduleSpan {
  date: string; date_text: string; start: string; end: string; time_text: string;
  kind: 'crew_day' | 'moved_visit' | 'appointment' | 'request' | 'calendar';
  title: string | null; crew_day_id: string | null; shares: string[];
}
export interface CrewSchedule {
  from: string;
  days: number;
  teams: (CrewNamedResource & { spans: CrewScheduleSpan[] })[];
  business: CrewScheduleSpan[];
}
interface CrewTeamResources {
  teams: CrewTeamInput;
  equipment: Omit<CrewEquipment, 'id' | 'teams'>;
  barriers: Omit<CrewBarrier, 'id'>;
}
export type CrewResource = keyof CrewTeamResources;
const teamPath = (businessId: string, kind: CrewResource) => `${base}/business/${id(businessId)}/${kind}`;
export const confirmOfferWithTeam = (offerId: string, discoverable: boolean, teamId?: string, check: CrewCalendarCheck = {}) => post<{ crew_day: CrewDayDetail }>(`${offer(offerId)}/confirm`, { discoverable, ...(teamId ? { team_id: teamId } : {}), ...check });
export const readTeams = (businessId: string) => get<CrewTeams | { on: false }>(teamPath(businessId, 'teams'));
export const teamSchedule = (businessId: string, from: string, days = 7) => get<CrewSchedule>(`${base}/business/${id(businessId)}/schedule`, { from, days });
export const addTeamResource = <K extends CrewResource>(businessId: string, kind: K, data: CrewTeamResources[K] & { id: string }) => post<CrewTeams>(teamPath(businessId, kind), data);
export const editTeamResource = <K extends CrewResource>(businessId: string, kind: K, resourceId: string, data: Partial<CrewTeamResources[K]> & { updated_at?: string }) => patch<CrewTeams>(`${teamPath(businessId, kind)}/${id(resourceId)}`, data);
export const removeTeamResource = (businessId: string, kind: CrewResource, resourceId: string) => del<CrewTeams>(`${teamPath(businessId, kind)}/${id(resourceId)}`);

export interface CrewJob { calendar?: boolean; id: string; what: string; start: string; end: string; time_text: string; team_name?: string | null; other_team?: boolean }
export interface CrewJobQuery extends CrewDayAssignment {
  day?: string | null; rainFor?: string | null; start?: string; end?: string;
  service?: string; latitude?: number; longitude?: number; radius_m?: number;
}
/** Exclude the day being edited. An explicit empty set of equipment is encoded as an empty list. */
export const crewJobs = (businessId: string, date: string, about: CrewJobQuery = {}) => {
  const { day, rainFor, start, end, assigned_user_ids: people, equipment_ids: equipment, ...place } = about;
  return get<{
    date: string; timezone: string; jobs: CrewJob[];
    /** Only while outside calendars are on. To show, never to save in `busy`: the server counts them live. */
    calendar_times?: Omit<CrewJob, 'id' | 'calendar'>[];
    pilot_day?: CrewDayPilotDate | null;
    daylight?: { fits: boolean | null; text: string } | null;
    team?: { free: boolean; text: string; code?: string; user_ids?: string[] } | null;
  }>(`${base}/business/${id(businessId)}/jobs`, {
    date, ...place, ...(day ? { day } : {}), ...(rainFor ? { rain_for: rainFor } : {}),
    ...(start && end ? { start, end } : {}),
    ...(people ? { team: people.join(',') } : {}), ...(equipment ? { equipment_ids: equipment.join(',') } : {}),
  });
};
export const createDay = (data: CrewDayForm & CrewCalendarCheck & { business_id: string; open?: boolean; repeat_of?: string; request_id?: string }) => post<CrewDayDetail>(base, data);
export const readDay = (dayId: string) => get<CrewDayDetail>(`${day(dayId)}/crew`);
export const editDay = (dayId: string, data: Partial<CrewDayForm> & CrewCalendarCheck & { assigned_user_ids?: string[]; /** As it was read: refused (CHANGED) when somebody changed the day since. */ form_version?: string }) => patch<Day>(day(dayId), data);
export const openDay = (dayId: string, data: CrewCalendarCheck & { not_taxed?: true } = {}) => post<Day>(`${day(dayId)}/open`, data);
export const setWalkUps = (dayId: string, data: { on: boolean; spare_minutes?: number }) => put<Day>(`${day(dayId)}/walk-ups`, data);
/** `homes`: `confirm_with.homes` as it was shown; refused (HOMES_CHANGED) when fewer are sure by now. */
export const confirmDay = (dayId: string, homes?: number) => post<Day>(`${day(dayId)}/confirm`, homes === undefined ? {} : { homes });
export const cancelDay = (dayId: string, reason: string) => post<Day>(`${day(dayId)}/cancel`, { reason });
export const moveDay = (dayId: string, data: CrewDayDatesInput) => post<Day>(`${day(dayId)}/propose-dates`, data);
/** `tryId`: the app's own number for this press. The server sends a number only once, and answers a repeat with what the first press did. An older server leaves it aside. */
export const messageAll = (dayId: string, text: string, tryId?: string) => post<Day & { result: { sent: number } }>(`${day(dayId)}/message-all`, { text, ...(tryId ? { client_request_id: tryId } : {}) });
/** Past customers near a day who said they want to hear: a street, the work and a date, never a name or an address. */
export interface CrewDayPastCustomers { homes: { id: string; street_text: string; service_text: string; last_text: string }[]; empty_title: string | null; empty_text: string | null }
export const pastCustomers = (dayId: string) => get<CrewDayPastCustomers>(`${day(dayId)}/past-customers`);
/** Those that were chosen. An address of its own: a server from before the choice would read `invite-past` as everybody. */
export const inviteChosen = (dayId: string, ids: string[]) => post<Day & { result: { invited: number; text: string } }>(`${day(dayId)}/invite-chosen`, { ids });
export const setRouteOrder = (dayId: string, bookingIds: string[]) => post<Day>(`${day(dayId)}/route/order`, { booking_ids: bookingIds });
/** `told`: it still comes within the hours it agreed to. `asked`: later the same day, and only its yes moves it. `cannot`: its visit stays as it was, and it needs another day. */
export type CrewDayLateKind = 'told' | 'asked' | 'cannot';
/** An older server, or a day from before the pilot, sends `moved` alone. */
export interface CrewDayLateResult { moved: number; told?: number; asked?: number; cannot?: number; text?: string | null; homes?: { id: string; label: string; kind: CrewDayLateKind; text: string; window_text?: string }[] }
export const runningLate = (dayId: string, minutes: number, date: string, /** As in `messageAll`. */ tryId?: string) => post<Day & { result: CrewDayLateResult }>(`${day(dayId)}/running-late`, { minutes, date, ...(tryId ? { client_request_id: tryId } : {}) });
/** The crew asked by name can't come (the household hears), or this business passes on an open request (nobody does). */
export const declineRequest = (requestId: string, businessId: string, note: string) => post<{ declined: boolean }>(`${base}/requests/${id(requestId)}/decline`, { note, business_id: businessId });

export const readHome = (homeId: string) => get<Home>(home(homeId));
export const messageHome = (homeId: string, text: string) => post<Home>(`${home(homeId)}/messages`, { text });
export interface CrewDayPackageCheck extends CrewDayPackageFit {
  label: string | null;
  text: string;
  same: boolean;
  more_cents: number | null;
  more_minutes: number | null;
}
export const checkPackage = (homeId: string, answers: CrewDayAnswers) =>
  post<CrewDayPackageCheck>(`${home(homeId)}/scope`, { answers });
export const quoteHome = (homeId: string, totalCents: number, scope: string, minutes?: number) => post<Home>(`${home(homeId)}/quote`, { total_cents: totalCents, scope, ...(minutes !== undefined ? { minutes } : {}) });
/** Asks the household for one more photo or for its address, and takes that back. */
export const askHome = (homeId: string, data: { kind: 'photo' | 'address'; note?: string }) => post<Home>(`${home(homeId)}/ask`, data);
export const endAsk = (homeId: string, askId: string) => post<Home>(`${home(homeId)}/ask-end`, { id: askId });
export const answerDateAsk = (homeId: string, data: CrewCalendarCheck & { id: string; date: string; window_start: string; window_end: string; note?: string } | { id: string; no: true; note?: string }) => post<Home>(`${home(homeId)}/ask-date-answer`, data);
export const declineHome = (homeId: string, note: string) => post<Home>(`${home(homeId)}/decline`, { note });
export const releaseHome = (homeId: string, note: string) => post<Home>(`${home(homeId)}/release`, { note });
export const proposeExtra = (homeId: string, data: { description: string; amount_cents: number; minutes?: number; photo_paths?: string[] }) => post<Home>(`${home(homeId)}/extra`, data);
/** For whoever may set the price: the household never sees it. */
export const noteExtra = (homeId: string, data: { description: string; minutes?: number; photo_paths?: string[] }) => post<Home>(`${home(homeId)}/extra-note`, data);
export const answerHomeProblem = (homeId: string, data: { kind: 'finish' | 'lower_price' | 'explain'; note: string; date?: string; window_start?: string; window_end?: string; total_cents?: number; photo_paths?: string[] }) => post<Home>(`${home(homeId)}/problem-answer`, data);
export const returnDone = (homeId: string, note: string, photoPaths: string[]) => post<Home>(`${home(homeId)}/problem-done`, { note, photo_paths: photoPaths });
export const appealHomeProblem = (homeId: string, note: string) => post<Home>(`${home(homeId)}/problem-appeal`, { note });
export const withdrawExtra = (homeId: string) => del<Home>(`${home(homeId)}/extra`);
export const offerTime = (homeId: string, data: CrewDayDatesInput) => post<Home>(`${home(homeId)}/propose-dates`, data);
export const onTheWay = (homeId: string, etaStart: string, etaEnd: string) => post<Home>(`${home(homeId)}/on-the-way`, { eta_start: etaStart, eta_end: etaEnd });
export const startWork = (homeId: string) => post<Home>(`${home(homeId)}/start`, {});
/** Outside, told once. */
export const weAreHere = (homeId: string) => post<Home>(`${home(homeId)}/here`, {});
/** To the end of today's route until there is a way in. */
export const skipHome = (homeId: string) => post<Home>(`${home(homeId)}/skip`, {});
export const accessRestored = (homeId: string) => post<Home>(`${home(homeId)}/access-restored`, {});
export const stopWork = (homeId: string, data: { reason: CrewDayStopReason; note?: string; photo_paths?: string[] }) => post<Home>(`${home(homeId)}/stop`, data);
export const reportStopped = (homeId: string, data: { done: string[]; note?: string; photo_paths?: string[] }) => post<Home>(`${home(homeId)}/stop-report`, data);
export const resumeWork = (homeId: string) => post<Home>(`${home(homeId)}/resume`, {});
export const noteDamage = (homeId: string, data: { note: string; photo_paths?: string[] }) => post<Home>(`${home(homeId)}/existing-damage`, data);
export const cantGetIn = (homeId: string, note: string) => post<Home>(`${home(homeId)}/cant-get-in`, { note });
export const reportDone = (homeId: string, photoPaths: string[], summary: string, shown?: { proof: Record<string, string[]>; proof_note?: string }) => post<Home>(`${home(homeId)}/done`, { photo_paths: photoPaths, summary, ...shown });
export const uploadWorkPhoto = (homeId: string, file: File, purpose: 'done' | 'extra' | 'answer' = 'done') => upload(`${home(homeId)}/uploads`, file, { purpose }, {});
/** The same for a photo of the crew's. */
/** One photo out of a report that was sent. `instead`: the one that takes the place of a report's only photo. */
export const takeOutPhoto = (homeId: string, path: string, instead?: string) => post<Home>(`${home(homeId)}/photos/take-out`, { path, ...(instead ? { photo_paths: [instead] } : {}) });
export const leaveOutWorkPhoto = (homeId: string, path: string) => post<{ deleting: boolean; in_use: boolean }>(`${home(homeId)}/uploads/left-out`, { path });

// ---- Pantopus ----

const admin = '/api/admin/street-days';
/** Whether a card's hold outlasts what still has to come, in the server's own sum, and whether the home knows that the work is done. */
export interface AdminCrewDayProof {
  case_no?: string; sum: { ends_at: string; ends_text: string; parts: { key: string; hours: number; text: string }[]; left_hours: number; verdict: 'covers' | 'check' | 'not_enough'; text: string } | null;
  /** `text` is null for what hasn't happened. */ steps: { key: string; label: string; at: string | null; text: string | null }[]; untold: boolean; reached: { at: string; note: string | null; text: string } | null; can: { tell: boolean; reached: boolean };
}
export interface CrewDayDebit {
  state: 'chosen' | 'asked' | 'pending' | 'settled' | 'failed' | 'returned';
  text: string;
  account: string | null;
}
export type CrewDayBankDecision = 'card' | 'nobody';
export interface AdminCrewDayVisit {
  /** The report's photos that can still be taken out; null without a report. */ photo_out?: CrewDayPhotoOut | null; /** What was taken out, for staff alone. Null: it couldn't be read. */ photos_out?: { by: 'crew' | 'pantopus'; at: string; /** A link for an hour, or null when there is none now. */ photo: string | null }[] | null;
  bank?: (CrewDayDebit & { can_decide: boolean }) | null;
  /** How a guest found it, from the first word on. */ guest_rating?: { stars: number; comment: string | null; changed: boolean } | null;
  /** In the list of payments, where a person has to look. */ proof?: AdminCrewDayProof | null;
  /** Who brought this home, written with its first invoice. */ brought_by?: { text: string; unsure?: boolean } | null;
  case_no?: string | null;
  /** At an open case that isn't paid: when the hold ends, and whether that comes before our own time. */ hold_ends?: { at: string; text: string; ended: boolean; before_due: boolean } | null;
  /** A payment its household hasn't approved yet; `unanswered` after 24 hours. */ payment_waits?: { text: string; since_text: string; unanswered: boolean } | null;
  id: string; crew_day_id: string; day_title: string; who: { name: string | null; email: string | null; account: boolean }; address: string | null; status: string; state: CrewDayHome['state']; details: string | null;
  price_cents: number | null; refunded_cents: number; visit_text: string; hold_state: string | null; charge_due_at: string | null; charge_due_text: string | null; paid_at: string | null; done_note: string | null;
  problem: { status: string; kind_label: string; note: string | null; opened_at: string; due_text: string | null; resolution: string | null } | null; can_refund: boolean; photos?: CrewDayPhoto[]; problem_photos?: CrewDayPhoto[];
  /** Money still on its way back, in words. Until it is all back, other decisions wait. */ refund_text?: string | null;
  /** Danger, damage or a wrong home that support hasn't answered. */ urgent?: boolean; stop?: CrewDayStop | null;
  /** Both sides of a report: what was offered, agreed and said, oldest first. */
  case?: (CrewDayCase & { /** For staff alone, beside a free return visit that is offered or agreed: set while nobody can say that the crew is insured that day. It stops nothing: a person decides. */ return_insurance?: { date: string; text: string } | null }) | null;
}
export type AdminCrewDayCard = CrewDayCard & { crew: (CrewDayCrew & { published: boolean; payouts_enabled: boolean }) | null; /** Homes to go after the pilot's hours: somebody stays on duty until the last one is done. */ still_working?: { homes: number; text: string } | null };
export interface AdminCrewDayRequest { id: string; title: string; city: string; state: string; months: string[]; note: string | null; status: string; created_at: string; crews_told: number; crews_passed: number; crews_started: number; /** By when its homes should hear from us; null while nothing is ours to do (for later, or offers are with the homes). */ next_update?: { due_at: string; text: string; late: boolean } | null }
/** One street that wants a crew, for Pantopus alone. Its homes are letters: never a name, an address or an id. */
export interface AdminCrewDayMatch {
  id: string; title: string; service_label: string; area_text: string; months_text: string; status: string; note: string | null; created_at: string; state: { tone: Tone; title: string; body: string };
  homes: { label: string; size_text: string; guards_text: string | null; /** What else it answered, each in a few words. */ details?: string[]; days_text: string; months_text: string | null }[]; homes_text: string | null;
  /** By when the homes should hear from us again: a deadline for staff, nothing is sent by itself. */ next_update: { due_at: string; text: string; last_text: string | null; late: boolean } | null;
  /** Who could be asked, in the server's order. */ crews: { id: string; name: string; reason_text: string; distance_text: string | null; suggested: boolean; can_offer: boolean; offer_text: string | null }[];
  asked: { id: string; name: string; state: 'waiting' | 'offered' | 'started' | 'passed'; text: string }[];
  can: { /** How many more may be asked now. */ ask: number; tell_homes: boolean }; /** Why nobody can be asked now. */ ask_text: string | null;
  /** What every home hears without a note of staff's own (the title stays with one), and what an asked crew receives. */ tell_title?: string | null; tell_text?: string | null; ask_preview?: string | null;
  /** The place and work of a day that answers this request, or why none can be set up now. */ set_up?: (Pick<CrewDayForm, 'service' | 'street_label' | 'city' | 'state' | 'center'> & { months: string[] }) | null; set_up_text?: string | null;
}
export type AdminCrewDayTab = 'waiting' | 'problems' | 'payments' | 'open' | 'requests' | 'done';
export interface AdminCrewDayPerson { id: string; name: string }
/** One of the two people on duty for a date. `next`: asked to take over; this one stays until they accept. */
export interface AdminCrewDayOnDuty { state: 'asked' | 'accepted' | 'withdrawn'; user_id: string; name: string; until_text: string | null; note: string | null; next: { user_id: string; name: string; until_text: string | null } | null }
export type AdminCrewDayDutyRole = 'primary' | 'backup';
/** Who at Pantopus is on duty for a paid day: one person who is first, and a backup who is somebody else. Every sentence is the server's. */
export interface AdminCrewDayDuty {
  /** A day, or with `on_request` a street's request that has an offer for this date. */ crew_day_id: string; on_request?: boolean; title: string; date: string; date_text: string; state: 'nobody' | 'one' | 'wanted' | 'asked' | 'both' | 'called_off'; stands: boolean; /** Noon of the day before is over and the day goes ahead: somebody who drops out says why. */ decided?: boolean; decide_by?: string | null;
  primary: AdminCrewDayOnDuty | null; backup: AdminCrewDayOnDuty | null; reserved: number; note: string | null; decide_by_text?: string | null; least_until_text?: string | null; text: string;
}
/** What has to be open before anything new that is paid: money, people, product. Each by itself, with what is missing. */
export interface AdminCrewDayGate { key: string; open: boolean; reasons: string[]; /** The gate is open for homes on open days, but no day can be opened: why. */ no_new_day?: string | null }
export interface AdminCrewDayList {
  /** Stored photos that nothing names, to be read and nothing more. `count` null: nobody looked, or it can't be read. */ photos_not_named?: { count: number | null; text: string; checked_at: string | null; photos: { crew_day_id: string; booking_id: string; title: string | null; sent_for: string | null; since: string }[] };
  /** Season reminders that may not have arrived, the newest first. `text` is the sentence, null when there is none; `count` null: it couldn't be read. Left out by an older server. */ seasons_not_known?: { count: number | null; text: string | null; visits: { booking_id: string; day_id: string; at: string }[] };
  duty?: AdminCrewDayDuty[] | null;
  tab: AdminCrewDayTab; counts: Record<Exclude<AdminCrewDayTab, 'payments'>, number> & { payments?: number }; items: (AdminCrewDayCard | AdminCrewDayVisit | AdminCrewDayRequest)[]; /** To whom a case may be handed. */ staff?: AdminCrewDayPerson[]; summary: Record<string, number>;
}
/** A day's waiting line as it would be asked now, and everything staff did to it. No home and no crew reads of this. */
export interface AdminCrewDayLine {
  text: string;
  homes: { booking_id: string; place: number; first: { by: string | null; at: string; note: string | null } | null }[];
  record: { booking_id: string; on: boolean; by: string | null; at: string; note: string | null; asked: boolean }[];
}
export interface AdminCrewDayDetail { /** Null when it couldn't be read; left out by an older server. */ line?: AdminCrewDayLine | null; duty?: AdminCrewDayDuty[] | null; /** For this day; null when they couldn't be read. */ gates?: AdminCrewDayGate[] | null; day: Omit<CrewDayOffer, never> & AdminCrewDayCard & { review_note: string | null; pilot: Record<string, number | string> }; money: CrewDayMoney; visits: AdminCrewDayVisit[]; staff?: AdminCrewDayPerson[] }
/** `find`: a case by its number, closed ones too. */
export const adminList = (tab: AdminCrewDayTab, find?: string) => get<AdminCrewDayList>(admin, { tab, ...(find ? { find } : {}) });
/** What Pantopus has at risk on paid routes. For staff alone. */
/** One charge that counts. `waits_for_bank`: its card was asked and the bank hasn't said what it holds, since `claimed_at`. */
export interface AdminCrewDayCounted {
  key: string; kind: 'visit' | 'extra' | 'link' | 'dispatch'; booking_id?: string | null; day_id?: string | null; cents: number; risk_cents: number; why: string; until?: string | null; /** A bank's dispute is open on it. */ disputed?: boolean; waits_for_bank?: boolean; claimed_at?: string | null;
}
/** What staff wrote after a stop. It opens nothing by itself. */
export interface AdminCrewDayReviewNote { cause: string; remedy: string; decision: string; next_review: string; at: string; by: string | null; loss_cents?: number; outstanding_cents?: number }
export type AdminCrewDayCheckpoint = 'reconciled' | 'after_b' | 'after_ten';
/** The pilot's order of routes: what the next one has to be, what is missing, every route there was, and what staff write down. Writing opens nothing. */
export interface AdminCrewDayPilotSteps {
  allowed: string | null; required: boolean; attempts: number; next: { number: number; trial: string; needs: string[]; text: string | null; same_crew: boolean };
  routes: { number: number; trial: string; crew_day_id: string; title: string; date_text: string; state: 'active' | 'over'; ran: boolean; homes_paid: number; reconciled: boolean; waits_for: string | null }[];
  can_write: Record<AdminCrewDayCheckpoint, { ok: boolean; why: string | null; crew_day_id: string | null; /** Sent back as they were shown. */ payments?: number; charged_cents?: number }>;
  fields: Record<AdminCrewDayCheckpoint, { title: string; fields: Record<string, string> }>; written: ({ key: AdminCrewDayCheckpoint; crew_day_id: string; at: string; payments?: number; charged_cents?: number } & Record<string, unknown>)[];
  money: { outstanding_cents: number; loss_cents: number; funding_cents: number; ceiling_cents: number; protected_cents: number | null } | null;
}
/** Each part of Crew Day that can be on or off. To read only: the founder sets them on the server. */
export interface AdminCrewDaySwitch { key: string; name: string; set: boolean; on: boolean; in_pilot: boolean; text: string | null; why: string | null;
  // From here on: left out by an older server. Each as if the part's own switch were on.
  can_work?: boolean; /** Why it does nothing yet, however it is set. */ missing?: string[]; /** It works, and this of it doesn't yet. */ partly?: string[]; /** The parts it works together with. */ with_parts?: { key: string; name: string; on: boolean }[] }
/** A setting above the parts. Only the founder sets it, on the server. */
export interface AdminCrewDayFounderSetting { key: string; name: string; text: string; set: boolean; partly?: string[]; /** How many open days keep the pilot's limits and how many don't; null where that isn't known. */ open_days?: { with_limits: number; without_limits: number } | null }
export interface AdminCrewDayExposure {
  /** What each crew has at risk, and the most it may. */ businesses?: { business_user_id: string; name: string | null; outstanding_cents: number; share_pct: number; limit_cents: number; own_limit: boolean; room_cents: number; charges: number }[];
  /** Empty while the founder hasn't opened paid days at all. Left out by an older server. */ gates?: AdminCrewDayGate[]; /** What was shown for the product, by its date. */ product_shown?: Record<string, string> | null;
  // From `set` to `review_fields`: left out by an older server.
  set?: string | null; /** What the server's setting names; `set` is what the checked money covers. */ named_set?: string | null;
  /** `cents`: what counts today, 0 without a check that is young enough. */ funding?: { cents: number; said_cents: number | null; verified_on: string | null; good_until: string | null; good: boolean };
  room_cents?: number; counted?: AdminCrewDayCounted[]; losses?: { payment_id: string; booking_id?: string | null; day_id?: string | null; dispute?: string | null; cents: number; kind?: AdminCrewDayCounted['kind']; lost_cents?: number; recovered_cents?: number }[];
  /** Over the whole pilot, from its first day: only money that came back makes it smaller. Left out by an older server. */
  loss?: { lost_cents: number; recovered_cents: number; loss_cents: number; limit_cents: number | null; left_cents: number | null; history?: { state: 'reached' | 'under'; at: string; loss_cents: number; recovered_cents: number; limit_cents: number }[] } | null;
  /** The most that may be at risk with the money that was checked. */ usable_cents?: number;
  /** What each charge counts beyond itself. */ extra_cents?: number; /** `counted` may be cut: what waits for a bank and what is in dispute always comes first. */ counted_total?: number;
  /** Each by itself. `needs`: what has to come next; a review never clears a loss. */ stops?: { key: 'dispute' | 'loss'; text: string; needs?: 'recovery' | 'review' | 'founder' }[]; review?: AdminCrewDayReviewNote | null; /** The newest review is about everything that stopped it: only the founder's own date is missing. */ review_covers_stops?: boolean;
  /** What a review has to answer, by field, in the order it is asked. */ review_fields?: Record<string, string>;
  limits: { reserve_cents: number | null; max_outstanding_cents: number | null; contingency_cents: number | null; max_loss_cents: number | null } | null;
  outstanding_cents: number; loss_cents: number; state: 'open' | 'closed' | 'paused'; reasons: string[]; next_review: string | null;
}
/** One finished route as staff read it: whether it counts toward a crew's first three, and each reason. */
export interface AdminCrewDayRoute {
  day_id: string; title: string; service_date: string; date_text: string; counts: boolean; lines: { key: string; ok: boolean; text: string }[];
  facts: { homes_done: number; homes_with_photos: number; late_starts: number; reports: number; refunds: number; refunded_cents: number; disputes: { open: number; won: number; lost: number } };
}
/** What staff wrote, and when somebody looks again. */
export interface AdminCrewDayPayoutWord { why: string; next_review: string; at_text: string; by_user_id: string | null; decision?: 'faster' | 'seven_days' }
/** When a crew is paid out, and why. `setbacks`: why it is back at seven days after a review. */
export interface AdminCrewDayPayouts {
  business_id: string; name: string | null; wait_days: number; wait_text: string; routes_counted: number; routes_needed: number; needs_review: boolean; can_go_faster: boolean; /** Why 48 hours can't be decided now. */ faster_blocked_text?: string | null; setbacks: string[];
  /** Open ones: someone hurt, not safe, something damaged, the wrong home, or nobody came. */ serious_cases?: { booking_id: string; day_id: string; case_no: string; text: string }[];
  review: AdminCrewDayPayoutWord | null; hold: AdminCrewDayPayoutWord | null; routes: AdminCrewDayRoute[];
}
const payoutsOf = (businessId: string) => `${admin}/payouts/${id(businessId)}`;
export const adminPayouts = () => get<{ crews: AdminCrewDayPayouts[] }>(`${admin}/payouts`);
export const adminCrewPayouts = (businessId: string) => get<{ crew: AdminCrewDayPayouts }>(payoutsOf(businessId));
export const adminPayoutReview = (businessId: string, data: { decision: string; why: string; next_review: string }) => post<{ crew: AdminCrewDayPayouts }>(`${payoutsOf(businessId)}/review`, data);
export const adminPayoutHold = (businessId: string, data: { on: boolean; why: string; next_review?: string }) => post<{ crew: AdminCrewDayPayouts }>(`${payoutsOf(businessId)}/hold`, data);
/** Who was given a home's address or gate note and why, tries by a second person, private links, and the route's people. Never what was given. Only for people the founder named; every reading is written down. */
export interface AdminCrewDayPeople {
  booking_id: string; case_no: string; note: string; /** How long this is kept. */ kept_text?: string | null; /** Whose visit it is. */ who_text?: string | null; day_text?: string | null; email_masked?: string | null;
  reads: { at: string; at_text: string; who: string; what: string; why?: string | null }[]; tries: { id?: string; at: string; at_text: string; text: string; /** Whether the name can be read, with a reason. */ can_reveal?: boolean }[];
  links: { guest: boolean; can_turn_off: boolean; events: { at: string; at_text: string; text: string }[]; /** Said before a new link goes out: the email isn't the one it was booked with. */ email_changed_text?: string | null };
  team: { who: string; on: boolean; text: string }[]; /** Who opened this page, or was told a name. */ staff?: { at: string; at_text: string; text: string }[];
}
export interface AdminCrewSponsorSums {
  price_cents: number; credits_cents: number; bonuses_cents: number; collection_cents: number;
  collection_estimate: boolean; coordination_cents: number; left_cents: number;
}
interface SponsorTerms {
  places: number; price_cents: number; home_cents: number; crew_cents: number; coordination_cents: number;
  fee_bp: number; fee_fixed_cents: number;
}
export interface AdminCrewSponsor {
  id: string; state: 'draft' | 'funded' | 'stopped' | 'closed'; text: string; payer_name: string; created_at: string;
  day: { id: string; title: string; date_text: string; status: string } | null;
  terms: SponsorTerms; sums: AdminCrewSponsorSums;
  money: {
    received_cents: number; returned_cents: number; covered_cents: number; used_cents: number; promised_cents: number;
    collection_cents: number; due_back_cents: number; result_cents: number | null; result_text: string | null;
  };
  places: { all: number; free: number; promised: number; used: number; taken_back: number };
  credits: {
    id: string; home: string; state: string; reason: string | null; home_sent_at: string | null; crew_sent_at: string | null;
    waits: boolean; to_settle: boolean; sign: string | null;
  }[];
  entries: { kind: string; cents: number; at: string; ref: string | null; note: string | null }[];
  can: { paid: boolean; stop: boolean; finish: boolean; returned: boolean; taken_back: boolean };
}
export interface AdminCrewSponsors {
  sponsors: AdminCrewSponsor[]; terms: SponsorTerms | null; sums: AdminCrewSponsorSums | null; text: string | null;
}
export interface AdminCrewSponsorReport {
  payer_name: string; day: { title: string; date_text: string } | null; homes: number; ended: boolean;
  lines: { label: string; amount_cents: number }[]; text: string;
}
export interface AdminCrewUnsettledCredit {
  id: string; booking_id: string | null; crew_day_id: string | null; cents: number; kind: 'season' | 'sponsor';
  payer_name: string; since: string; text: string;
}
const sponsors = `${admin}/sponsors`;
const sponsor = (sponsorId: string) => `${sponsors}/${id(sponsorId)}`;
export const adminSponsors = () => get<AdminCrewSponsors>(sponsors);
export const adminSponsor = (sponsorId: string) => get<{ sponsor: AdminCrewSponsor }>(sponsor(sponsorId));
export const adminSponsorReport = (sponsorId: string) => get<{ report: AdminCrewSponsorReport }>(`${sponsor(sponsorId)}/report`);
type SponsorReceipt = { cents: number; ref: string };
type SponsorResult = { sponsor: AdminCrewSponsor };
export const adminSponsorCreate = (data: { crew_day_id: string; payer_name: string; crew_agreed: true }) => post<SponsorResult>(sponsors, data);
export const adminSponsorPaid = (sponsorId: string, data: SponsorReceipt & { collection_cents: number }) => post<SponsorResult>(`${sponsor(sponsorId)}/paid`, data);
export const adminSponsorStop = (sponsorId: string, reason: string) => post<SponsorResult>(`${sponsor(sponsorId)}/stop`, { reason });
export const adminSponsorFinish = (sponsorId: string) => post<SponsorResult>(`${sponsor(sponsorId)}/finish`, {});
export const adminSponsorReturned = (sponsorId: string, data: SponsorReceipt) => post<SponsorResult>(`${sponsor(sponsorId)}/returned`, data);
export const adminSponsorTakenBack = (sponsorId: string, data: SponsorReceipt) => post<SponsorResult>(`${sponsor(sponsorId)}/taken-back`, data);
export const adminSponsorFraud = (sponsorId: string, creditId: string, note: string) =>
  post<SponsorResult>(`${sponsor(sponsorId)}/credits/${id(creditId)}/fraud`, { note });
export const adminSettleCredit = (creditId: string, how: 'paid' | 'given_up', note: string) =>
  post<{ settled: boolean; how: 'paid' | 'given_up' }>(`${admin}/credits/${id(creditId)}/settled`, { how, note });
export const adminUnsettledCredits = () => get<{ credits: AdminCrewUnsettledCredit[] }>(`${admin}/credits/to-settle`);

export const adminPeople = (visitId: string) => get<AdminCrewDayPeople>(`${admin}/visits/${id(visitId)}/people`);
export const adminLinksOff = (visitId: string, why: string) => post<{ /** False: the old link is off and no new one went out. The same step sends another. */ sent?: boolean; text?: string }>(`${admin}/visits/${id(visitId)}/links/off`, { why });
/** Written down with its reason before it is shown. `who` is null where the account is gone. */
export const adminReveal = (visitId: string, tryId: string, why: string) => post<{ who: { name: string | null; email: string | null } | null; text: string }>(`${admin}/visits/${id(visitId)}/tries/${id(tryId)}/reveal`, { why });
/** The same answer whether a visit uses this email or not. */
export const adminLinkAgain = (email: string) => post<{ title: string; text: string }>(`${admin}/links/again`, { email });
export const adminPilotSteps = () => get<AdminCrewDayPilotSteps>(`${admin}/pilot-steps`);
export const adminWriteStep = (data: { key: AdminCrewDayCheckpoint; crew_day_id: string; payments?: number; charged_cents?: number } & Record<string, unknown>) => post<AdminCrewDayPilotSteps>(`${admin}/pilot-steps`, data);
export const adminSwitches = () => get<{ parts: AdminCrewDaySwitch[]; /** Left out by an older server. */ founder?: AdminCrewDayFounderSetting[] }>(`${admin}/switches`);
/** One line of what days leave Pantopus. `cents` can have parts of a cent: show `amount_text`. `allowance`: planned, not measured. */
export interface AdminCrewDayLeft { key: string; cents: number; amount_text: string; source: 'real' | 'allowance'; text: string }
/** For staff alone. No crew and no home ever reads any of it. */
export interface AdminCrewDayEconomics {
  from: string; to: string; days: number; visits: number; introduced: number; own: number; routes: number; failed_routes: number;
  /** What came in, down to the commission, where `costs` begin. */ money: AdminCrewDayLeft[]; costs: AdminCrewDayLeft[]; trips: AdminCrewDayLeft[]; stops_leave_cents: number; stops_each_cents: number | null; leaves_cents: number; each_cents: number | null; text: string;
  at_risk: { cents: number; charges: number; text: string }; minutes: { total: number; visits: number; text: string }; compared: { visits: number; cents: number; without_record: number; text: string } | null;
}
export const adminEconomics = (from: string, to: string) => get<AdminCrewDayEconomics>(`${admin}/economics`, { from, to });
/** The company's own figures for one month. Typed by staff for one answer and kept nowhere, so they go in the body and never in an address. */
export interface AdminCrewDayCompany { contribution_cents: number; households: number; introduced: number; own: number }
/** Scenarios, no forecast: no paid visit at all, or many more. It changes nothing. Some cents have parts of a cent, so show the sentences. */
export interface AdminCrewDayWhatIf {
  text: string; example: { price_cents: number; tax_cents: number; total_cents: number; stops: number; text: string }; spare: { cents: number; text: string }; shared: { cents: number; text: string }; own: { cents: number; text: string };
  scenarios: { visits: number; leaves_cents: number; at_risk: { cents: number; charges: number }; /** Whether today's limit would hold it. */ fits_today: boolean; text: string }[];
  /** What staff may type for `without_any`, in the server's words; `money` is typed in dollars and sent in cents. Left out by an older server. */ company_fields?: { key: keyof AdminCrewDayCompany; label: string; hint: string; money: boolean }[];
  at_risk: { each_cents: number; days: number; text: string }; today: { room_cents: number; charges: number; first_limit_charges: number; text: string };
  /** Null without the company's figures. */ without_any: { contribution_cents: number; each_household_cents: number; before_cents: number; text: string } | null;
}
export const adminWhatIf = (company?: AdminCrewDayCompany) => post<AdminCrewDayWhatIf>(`${admin}/what-if`, company ? { company } : {});
/** A model of what could be lost, for staff alone: it reads, and changes no limit, payout or reserve. */
export interface AdminCrewDayRisk {
  text: string; changes_nothing: boolean; /** What the model can't tell, and why. */ gaps: string[];
  at_risk: { cents: number; charges: number; text: string }; /** `cents` null: too little is finished to expect anything. That isn't zero. */ expected_loss: { cents: number | null; text: string }; set_aside: { cents: number; in_full: boolean; floor_cents: number; text: string };
  cases: { cents: number; charges: number }; late_claims: { cents: number | null; charges: number; rate_pct: number | null; finished: number };
  /** `crew` is the business's account, null where nobody can tell. */ crews: { crew: string | null; charges: number; at_risk_cents: number; share_pct: number; fails_cents: number }[];
  scenarios: { key: string; cents: number; text: string }[]; recovery: { asked_cents: number; back_cents: number; back_pct: number | null; median_days: number | null; times: number };
}
export const adminRisk = () => get<AdminCrewDayRisk>(`${admin}/risk`);
export const adminDayEconomics = (dayId: string) => get<AdminCrewDayEconomics>(`${admin}/${id(dayId)}/economics`);
export interface AdminCrewDayMinutes { total: number; entries: { minutes: number; note: string | null; at: string; at_text: string; who: string }[] }
export const adminMinutes = (visitId: string) => get<{ minutes: AdminCrewDayMinutes }>(`${admin}/visits/${id(visitId)}/minutes`);
export const adminAddMinutes = (visitId: string, minutes: number, note: string) => post<{ minutes: AdminCrewDayMinutes }>(`${admin}/visits/${id(visitId)}/minutes`, { minutes, ...(note ? { note } : {}) });
export const adminProof = (visitId: string) => get<{ proof: AdminCrewDayProof }>(`${admin}/visits/${id(visitId)}/proof`);
/** The same notice once more. The home's 24 hours begin only when it arrives. */
export const adminTellAgain = (visitId: string) => post<{ told: boolean; text: string; proof: AdminCrewDayProof }>(`${admin}/visits/${id(visitId)}/proof/tell`, {});
export const adminReached = (visitId: string, note: string) => post<{ proof: AdminCrewDayProof }>(`${admin}/visits/${id(visitId)}/proof/reached`, { note });
/** One difference between two records of the money, in the server's words. `mark` names it for whoever settles it. */
export interface AdminCrewDayDifference { key: string; state: 'waits' | 'known' | 'unexplained' | 'uncompared' | 'settled'; what: string; cents: number; since: string | null; late: boolean; text: string; payment_id: string | null; booking_id: string | null; day_id: string | null; business_user_id: string | null; mark?: string; /** Only the bank's record showed it, at the last whole look, which was then. */ seen_at?: string; /** The two people who settled it. */ settled?: { cents: number; lost_cents: number; cause: string; proof: string; written_by: string; written_at: string; confirmed_by: string; confirmed_at: string } }
/** In cents, each payment once: `open` is held + beside + under_way + not_known + stray + taken_unrecorded, and in no charge of ours. `said`: what the visits say is held. `taken_early` that our record knows of is in the charges too, and not in `open`. */
export interface AdminCrewDayOnCards { visits: number; said: number; held: number; beside: number; under_way: number; not_known: number; stray: number; taken_early: number; taken_unrecorded: number; open: number }
/** `shown` can be shorter than `total`. */
export interface AdminCrewDayDifferences { total: number; cents: number; shown: AdminCrewDayDifference[] }
/** Whether the money is where it was agreed to be. Read now; the run that counts for the gates is in `days`. */
export interface AdminCrewDayMoneyCheck {
  checked_at: string; bank: 'compared' | 'not_connected' | 'unreadable'; bank_text: string; charges_compared: number; charges_known_of: number; sums: Record<string, number>; text: string;
  /** What stands on homes' cards before their visits are paid. Left out by an older server. */ holds?: AdminCrewDayOnCards;
  waits: AdminCrewDayDifferences; known: AdminCrewDayDifferences; unexplained: AdminCrewDayDifferences; uncompared: AdminCrewDayDifferences; settled: AdminCrewDayDifferences;
  /** Causes that wait for the second person. */ written: { cause_id: string; mark: string; what: string; cents: number; lost_cents: number; cause: string; proof: string; booking_id: string | null; written_by: string; written_at: string; /** Whether the difference is still the one it was written for. Left out by an older server. */ stands?: boolean }[];
  /** Who wrote and who confirmed, by id. Left out by an older server. */ people?: Record<string, string | null>;
  /** What it asks of the gates. `checked_at`: the last run that was kept; `overdue`: there is no whole one to rely on. */ pause: { pause: boolean; reasons: { key: string; text: string }[]; cents: number; since: string | null; checked_at: string | null; overdue: boolean };
  /** The kept daily runs, the newest first. */ days: { date: string; at: string; bank: AdminCrewDayMoneyCheck['bank']; charges: number; compared: number | null; unexplained: number; waits: number }[];
}
export const adminMoneyCheck = () => get<AdminCrewDayMoneyCheck>(`${admin}/money-check`);
/** Finance writes why, and what proves it. It settles nothing. */
export const adminMoneyCause = (data: { mark: string; cents: number; lost_cents: number; cause: string; proof: string }) => post<{ cause_id: string }>(`${admin}/money-check/cause`, data);
/** The founder, somebody else, for exactly what was written. */
export const adminMoneyConfirm = (data: { cause_id: string; cents: number; lost_cents: number }) => post<{ settled: boolean }>(`${admin}/money-check/confirm`, data);
/** One alarm: a kind and a case number, never a home, an address or a sum. The sentences are the server's. */
export interface AdminCrewDayAlarm {
  id: string; kind: string; title: string; /** Which of the two paging services it goes to. */ service: 'emergency' | 'money'; backup_after_minutes: number; case_no: string; booking_id: string | null;
  /** `waits`: the service took it, and nobody has it here yet. */ status: 'new' | 'not_sent' | 'waits' | 'taken' | 'over'; text: string; at_text: string; can_take: boolean; tries: number;
}
/** Whether anybody can be woken. `ready`: both services were heard in the last 24 hours; without it no paid day opens, and `why` says what is missing. */
export interface AdminCrewDayAlarms { on: boolean; ready: boolean; why: string | null; take_text: string; open: AdminCrewDayAlarm[]; past: AdminCrewDayAlarm[]; last_test: AdminCrewDayAlarm | null }
export const adminAlarms = () => get<AdminCrewDayAlarms>(`${admin}/alarms`);
/** This person has it. Its open case is taken with it. */
export const adminAlarmTake = (alarmId: string) => post<AdminCrewDayAlarms>(`${admin}/alarms/${id(alarmId)}/take`, {});
/** One to each service, and it rings real phones once the service is set up. */
export const adminAlarmTest = () => post<AdminCrewDayAlarms>(`${admin}/alarms/test`, {});
/** How far homes and routes got, and why they didn't. Small groups come as words: `homes` is null then, and `homes_text` says "fewer than 3" or "not shown". */
export interface AdminCrewDayJourney {
  from: string; to: string; homes: number | null; /** Fewer than five homes: nothing about homes is shown. */ small: boolean; text: string;
  stages: { key: string; text: string; homes: number | null; homes_text: string; of_before_pct: number | null }[]; between: { from: string; to: string; homes: number | null; median_hours: number | null }[];
  /** `why` is empty when even that would tell too much. */ homes_lost: { homes: number | null; homes_text: string; why: { why: string; text: string; homes: number | null; homes_text: string }[] };
  routes: { tried: number; ran: number; failed: number; open: number; why: { why: string; text: string; routes: number }[]; /** A crew that a gate turned away. */ refused: { why: string; text: string; times: number }[]; opened_again: number; crew_median_cents: number | null; lost_cents: number };
  minutes: { total: number; per_route: number | null; on_cases: number; text: string }; /** Two lists that are never added up. */ costs: { repeats: AdminCrewDayCosts; once: AdminCrewDayCosts; text: string };
}
export interface AdminCrewDayCosts { cents: number; lines: { kind: string; text: string; cents: number }[] }
export const adminJourney = (from: string, to: string) => get<AdminCrewDayJourney>(`${admin}/journey`, { from, to });
/** The same `request_id` twice is one cost. */
export const adminAddCost = (data: { request_id: string; kind: string; cents: number; repeats: boolean; date: string }) => post<{ added: boolean }>(`${admin}/costs`, data);
export const adminExposure = () => get<AdminCrewDayExposure>(`${admin}/exposure`);
export const adminExposureReview = (data: Record<string, string>) => post<AdminCrewDayExposure>(`${admin}/exposure/review`, data);
export const adminTakeOutPhoto = (visitId: string, path: string) => post<AdminCrewDayDetail>(`${admin}/visits/${id(visitId)}/photos/take-out`, { path });
export const adminDay = (dayId: string) => get<AdminCrewDayDetail>(`${admin}/${id(dayId)}`);
/** `first`: put a home that is in line before the others, with why, or take that back. */
export const adminLine = (visitId: string, first: boolean, note: string) => post<{ line: AdminCrewDayLine }>(`${admin}/visits/${id(visitId)}/line`, { first, note });
/** `accept`, `decline` and `withdraw` count only from the person who was named. */
export const adminDuty = (dayId: string, data: { action: 'name' | 'accept' | 'decline' | 'withdraw' | 'call_off'; date: string; role?: AdminCrewDayDutyRole; user_id?: string; note?: string }) => post<{ duty: AdminCrewDayDuty[] }>(`${admin}/${id(dayId)}/duty`, data);
export const adminReview = (dayId: string, approve: boolean, note: string) => post<AdminCrewDayDetail>(`${admin}/${id(dayId)}/review`, { approve, note });
export const adminCancel = (dayId: string, reason: string) => post<AdminCrewDayDetail>(`${admin}/${id(dayId)}/cancel`, { reason });
export const adminPilot = (dayId: string, data: Record<string, number | string>) => patch<{ pilot: Record<string, number | string> }>(`${admin}/${id(dayId)}/pilot`, data);
export const adminPrepare = (data: CrewDayForm & { crew: string; /** The street that asked: its work and place win over the form's. */ request_id?: string }) => post<{ id: string }>(admin, data);
export const adminBankReturned = (visitId: string, how: CrewDayBankDecision, note: string) =>
  post<{ visit: AdminCrewDayVisit }>(`${admin}/visits/${id(visitId)}/bank-returned`, { how, note });
export const adminProblem = (visitId: string, data: { action: 'note' | 'clear' | 'release' | 'refund' | 'resolve'; amount_cents?: number; note: string; /** What the page showed when the sum was decided: refused if it no longer stands. */ seen?: { price_cents: number | null; refunded_cents: number } }) => post<{ visit: AdminCrewDayVisit; /** This decision was sent twice and counted once. */ repeat_text?: string }>(`${admin}/visits/${id(visitId)}/problem`, data);
/** Whether somebody at Pantopus is on duty for a return visit. The household is asked only after a yes. */
export const adminCover = (visitId: string, data: { offer_id: string; on_duty: boolean; note?: string }) => post<{ visit: AdminCrewDayVisit }>(`${admin}/visits/${id(visitId)}/problem`, { action: 'cover', ...data });
export const adminTakeCase = (visitId: string, to?: string) => post<{ visit: AdminCrewDayVisit }>(`${admin}/visits/${id(visitId)}/problem`, to ? { action: 'hand_over', to } : { action: 'take' });
export const adminMatch = (requestId: string) => get<{ request: AdminCrewDayMatch }>(`${admin}/requests/${id(requestId)}`);
export const adminAskCrews = (requestId: string, crewIds: string[]) => post<{ request: AdminCrewDayMatch }>(`${admin}/requests/${id(requestId)}`, { action: 'ask_crews', crew_ids: crewIds });
export const adminTellHomes = (requestId: string, note: string) => post<{ request: AdminCrewDayMatch }>(`${admin}/requests/${id(requestId)}`, { action: 'tell_homes', ...(note ? { note } : {}) });
export const adminAnswerRequest = (requestId: string, data: { action: 'offer_ready' | 'no_crew'; crew_day_id?: string; note?: string }) => post<{ answered: boolean }>(`${admin}/requests/${id(requestId)}`, data);

// ── How a guest found a paid visit ─────────────────────────────
/** A guest's own rating, for the crew alone. Null: not a guest's visit, or not paid. `report`: a low one, and a problem can still be reported. */
export interface CrewDayGuestRating { can: boolean; ask: boolean; mine: { stars: number; comment: string | null; changed: boolean } | null; until_text: string | null; /** Before taking it back. */ back_text: string | null; why: string | null; text: string; report: boolean }
export interface CrewDayVisit {
  package?: CrewDayPackage | null; rating?: CrewDayGuestRating | null }
export const rateVisit = (bookingId: string, rating: { stars: number; comment: string | null }, who: CrewDayHousehold = null) => put<Page>(`${visit(bookingId)}/rating`, rating, as(who));
export const takeRatingBack = (bookingId: string, who: CrewDayHousehold = null) => del<Page>(`${visit(bookingId)}/rating`, undefined, as(who));
export const rateLater = (bookingId: string, who: CrewDayHousehold = null) => post<Page>(`${visit(bookingId)}/rating-later`, {}, as(who));
/** What the crew reads of its guests' ratings: nothing before three different guests. Never which visit. */
export interface CrewDayGuestRatings { ratings: { stars: number; comment: string | null }[]; text: string; empty_text: string | null }
export const guestRatings = (businessId: string) => get<CrewDayGuestRatings>(`${base}/business/${id(businessId)}/guest-ratings`);

// ── The same work by itself, or with the street ────────────────
// Every field can be missing: the website is live before the server.
/** Both totals with tax, as a home would pay them. `certain`: the day goes ahead. Null or missing: nothing is said of a saving. */
export interface CrewDayCompare { by_itself_cents: number; together_cents: number; save_cents: number; certain: boolean; text: string }
/** The crew's own booking page, or a message to it that nobody has sent yet. Neither books anything by a tap. */
export interface CrewDayByItself {
  kind: 'book' | 'ask'; label: string; text: string; total_cents: number | null; /** On this website, for `book`. */ path: string | null; /** What a message to the crew begins with. */ words: string;
  business_user_id: string; item_id: string | null; date: string | null; date_text: string | null;
}
/** For whoever sees money at the crew: where the comparison of one price stands, in the server's words. */
export interface CrewDayUsual { state: 'shown' | 'tax_added' | 'confirm' | 'changed' | 'not_lower' | 'not_fixed' | 'gone' | 'tax' | 'look'; text: string; name: string | null; price_cents: number | null; total_cents: number | null; tax: 'inside' | 'added' | 'none' | null; item_id: string }
export interface CrewDayOption {
  package?: CrewDayPackageName;
  open?: boolean; compare?: CrewDayCompare | null; by_itself?: CrewDayByItself | null }
export interface CrewDayInvitation { by_itself?: CrewDayByItself | null }
export interface CrewDayVisit {
  package?: CrewDayPackage | null; by_itself?: CrewDayByItself | null }
export interface CrewDayPriceInput { usual?: CrewDayUsual | null; /** The crew's word that its catalog service is the same work, at the price it saw. Null takes it back; left out, what was said stays. `none`: the work isn't taxed. A tax that is null isn't said yet, and the server refuses it. */ same_work?: { price_cents: number; tax: 'inside' | 'added' | 'none' | null } | null; /** What the crew says of one trip, if it likes. Nobody else ever reads it. Null takes it back. */ trip?: { drive_minutes: number | null; setup_minutes: number | null } | null }
/** Whether a discount is worth it to the crew, in the server's sentences. Only for whoever sees money there. */
export interface CrewDayWorth {
  prices: { option_id: string | null; label: string; ways: { key: string; home_cents: number; minutes: number | null; hour_cents: number | null; text: string }[]; verdict: { key: 'better' | 'worse' | 'unknown'; title: string; text: string }; /** From how many homes on it pays; null when that isn't known or never. */ least_homes: number | null; /** What would turn it round. Only the crew does any of it. */ change: string[] }[];
  homes: number; homes_text: string; counted: string[]; missing: string[]; text: string;
}
/** Works it out for the form as it stands, and keeps nothing. `crew_day_id`: a day that exists, for who reserved already. */
export const worthOf = (businessId: string, form: Partial<CrewDayForm> & { crew_day_id?: string }) => post<CrewDayWorth>(`${base}/business/${id(businessId)}/worth`, form);

// ── A street's running offers, side by side ────────────────────
/** In the server's order and words, for one home. No offer is called the best. Null or missing: fewer than two run, or an older server. */
export interface CrewDayBeside {
  text: string; offers: { id: string; name: string }[]; differs: { key: string; label: string; values: { offer_id: string; text: string }[] }[]; same: { key: string; label: string; text: string }[];
  /** That the crews' lists are in their own words. */ words_text: string | null;
}
/** Optional, private explanations for this home. Only an explicit display choice changes the server's order. */
export interface CrewDayFitOrder {
  reasons: { offer_id: string; fits: boolean; text: string | null }[];
  orders: { key: string; label: string; text: string; ids: string[] }[];
  text: string;
}
export interface CrewDayRequest { beside?: CrewDayBeside | null; fit_order?: CrewDayFitOrder | null }

// ── A crew's plan for the season (off unless the server's season_plan switch is on: every route answers 404) ──
export interface CrewDaySeasonPlanRow {
  /** Only the current actor's private page may supply a writable revision. */
  revision?: number; plan_revision?: string | null; paid_through?: string | null; next_bill_at?: string | null;
  location_id: string; label: string | null; status: 'active' | 'paused' | 'ending' | 'ended'; tier_text: string | null; price_cents: number; text: string;
  /** Shown before a pause, and before a start. */ pause_text: string | null; resume_text: string | null; can: { pause: boolean; resume: boolean; credits?: boolean };
}
export interface CrewDaySeasonCycle { id: string; location_id: string; label: string; tier_text: string | null; starts_on: string; ends_on: string; price_cents: number; refunded_cents: number; over: boolean }
export interface CrewDaySeasonCredit {
  cycle_id: string; location_id: string; home_cents: number; cap_cents: number; homes_left: number; ends_on: string; text: string | null;
  days: { crew_day_id: string; title: string | null; date_text: string | null; homes: number; taken: number; used: number }[];
}
export interface CrewDaySeasonCreditReview {
  credit_revision: string; home_cents: number; cap_cents: number;
}
export interface CrewDaySeasonPage {
  /** A positive match for one requested day only. Missing and null both leave it read-only. */
  credit_target?: (CrewDaySeasonCreditReview & { crew_day_id: string; location_id: string; cycle_id: string }) | null;
  plans: CrewDaySeasonPlanRow[]; /** When there is no plan. */ text: string | null; never_sold: string; cycles: CrewDaySeasonCycle[]; cycles_text: string | null;
  credits: { available: boolean; text: string | null; can_edit: boolean; cycles: CrewDaySeasonCredit[] };
  compare: {
    options: { key: string; label: string; cents: number | null; days: number; enough: boolean; text: string | null }[];
    /** Null: no recommendation, and none is written. */ recommended: 'keep' | 'pause' | null; quiet: boolean; text: string | null; quiet_text: string | null; left_out: string | null;
  };
}
export interface CrewDaySeasonStatement {
  id: string; label: string; over: boolean; tier: string | null; net_cents: number; net_text: string; lines: { key: string; label: string; amount_cents: number }[];
  text: string | null; days_text: string; credits: { homes: number; cents: number; text: string } | null;
  entries: { date: string; date_text: string; kind: string; label: string; crew_day_id: string | null; day_title: string | null; home: string | null; amount_cents: number }[];
}
const season = (businessId: string) => `${base}/business/${id(businessId)}/season-plan`;
export const readSeasonPlan = (businessId: string, dayId?: string) =>
  get<CrewDaySeasonPage>(season(businessId), dayId ? { day_id: dayId } : undefined);
export interface CrewDaySeasonChange { location_id: string; price_cents: number; plan_revision: string }
export const pauseSeasonPlan = (businessId: string, data: CrewDaySeasonChange) => post<CrewDaySeasonPage>(`${season(businessId)}/pause`, data);
export const resumeSeasonPlan = (businessId: string, data: CrewDaySeasonChange) => post<CrewDaySeasonPage>(`${season(businessId)}/resume`, data);
/** Including zero, for this paid cycle and location only. */
export const setSeasonCredit = (businessId: string, dayId: string, data: CrewDaySeasonChange & CrewDaySeasonCreditReview & { cycle_id: string; homes: number }) =>
  put<CrewDaySeasonPage>(`${season(businessId)}/days/${id(dayId)}`, data);
export const readSeasonStatement = (businessId: string, cycleId: string) => get<{ statement: CrewDaySeasonStatement }>(`${season(businessId)}/cycles/${id(cycleId)}`);
export const seasonStatementCsvPath = (businessId: string, cycleId: string) => `${season(businessId)}/cycles/${id(cycleId)}/statement.csv`;
export const readSeasonStatementCsv = (businessId: string, cycleId: string) =>
  get<Blob>(seasonStatementCsvPath(businessId, cycleId), undefined, { responseType: 'blob' });

/** Money back for a home from a sponsor or the crew's plan. Shown beside the price, never as a lower one. */
export interface CrewDayCredit { cents: number; payer_name: string | null; text: string; note: string | null; /** Before a home reserves: how many are left. */ left?: number; /** After: what became of it. */ state?: 'promised' | 'on_its_way' | 'sent' | 'none' }
export interface CrewDayDayCredit { kind: 'season' | 'sponsor'; payer_name: string | null; home_cents: number; crew_cents: number | null; places: number; taken: number; given: number; text: string; note: string }
export interface CrewDayInvitation { credit?: CrewDayCredit | null }
export interface CrewDayVisit { credit?: CrewDayCredit | null }
export interface CrewDayDetail { credits?: CrewDayDayCredit[] }

// A business calendar contains busy times only. Its connections are separate from the personal calendar.
export type CrewCalendarProvider = 'google' | 'outlook';
export interface CrewCalendar {
  id: string; provider: CrewCalendarProvider; label: string;
  for: { kind: 'team' | 'person'; id: string; name: string }; mine: boolean;
  state: 'current' | 'stale' | 'expired'; title: string; text: string;
  read_at: string | null; read_text: string;
  can: { refresh: boolean; connect_again: boolean; disconnect: boolean };
}
export interface CrewCalendars {
  on: true; can_edit: boolean; business_id: string;
  providers: { key: CrewCalendarProvider; label: string; open: boolean; text: string }[];
  calendars: CrewCalendar[];
  may_connect: { myself: boolean; teams: CrewNamedResource[] };
  privacy_text: string;
}
export type CrewCalendarRequest = { provider: CrewCalendarProvider; for: { kind: 'person' } | { kind: 'team'; id: string } } | { calendar_id: string };
const calendarsOf = (businessId: string) => `${base}/business/${id(businessId)}/calendars`;
export const crewCalendars = (businessId: string) => get<CrewCalendars | { on: false }>(calendarsOf(businessId));
export const connectCrewCalendar = (businessId: string, data: CrewCalendarRequest) => post<{ authorize_url: string; expires_at: string }>(calendarsOf(businessId), { ...data, return_to: 'web' });
export const finishCrewCalendar = (data: { state: string; code: string }) => post<CrewCalendars & { return_to: 'web' | 'app' }>(`${base}/calendars/finish`, data);
export const refreshCrewCalendar = (businessId: string, calendarId: string) => post<CrewCalendars>(`${calendarsOf(businessId)}/${id(calendarId)}/refresh`, {});
export const disconnectCrewCalendar = (businessId: string, calendarId: string) => del<CrewCalendars>(`${calendarsOf(businessId)}/${id(calendarId)}`);
