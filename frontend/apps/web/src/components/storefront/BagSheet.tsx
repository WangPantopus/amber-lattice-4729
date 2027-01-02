'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, CreditCard, MapPin, Store } from 'lucide-react';
import type { Appearance } from '@stripe/stripe-js';
import { getAuthToken, storefrontOrders } from '@pantopus/api';
import type { FulfillmentOption, OrderErrorDetails, OrderInput, OrderPaymentMode, OrderPreview, OrderWarning } from '@pantopus/api/endpoints/storefrontOrders';
import GuestDetails, { guestEmailOk, type GuestPerson } from '@/components/money/GuestDetails';
import PayWithStripe from '@/components/money/PayWithStripe';
import GiftCardRow, { type BagGiftCard, GiftCardsNotTaken } from '@/components/giftCards/GiftCardRow';
import RewardRow, { EarnsLine } from '@/components/loyalty/RewardRow';
import { MY_CARDS_KEY, MY_GIFT_CARDS_KEY } from '@/components/loyalty/useRewards';
import PhoneSteps from '@/components/phone/PhoneSteps';
import { usePhoneProof } from '@/components/phone/usePhoneProof';
import { formatCents, requestId } from '@/components/money/money';
import { onlyAt, placeName } from '@/components/business/shared/placeNames';
import { streetLine } from '@/components/business/shared/streetLine';
import { toast } from '@/components/ui/toast-store';
import useViewerHome from '@/hooks/useViewerHome';
import { authPageHref } from '@/lib/auth-utils';
import { dropPurchase, keepPurchase, keptPurchase, type GuestPurchase } from '@/lib/guestPurchase';
import { useMe } from '@/lib/me';
import { myHomesQuery } from '@/lib/myHomes';
import DeliverTo, { type OwnHome } from './DeliverTo';
import HowYouGetIt, { focused, FreeDeliveryLine, WhyNotDelivered } from './HowYouGetIt';
import { addressFieldOf, keepWay, useBagDelivery, type SentWay, type Way } from './useBagDelivery';
import { asMyself, stillSignedIn } from './asMyself';
import { agreeToTotal, bagOf, changeLine, contentsOf, countOnCoupon, goneOf, linesFor, loseCoupon, setCoupon, setLocation, setPickup, setQuantity, setToCar, type ShownLine } from './bag';
import { CarSideChoice } from './CarSide';
import OptionsSheet from './OptionsSheet';
import { originFor } from './originMark';
import CouponCard, { type BagCoupon } from './CouponCard';
import { asItIs, bagScopeOf, became, callOff, finishBag, letGoOf, rememberCheckout, settleCheckout, unfinishedCheckout, type Known } from './lastCheckout';
import Drawer from './Drawer';
import { batchOf, batchState, pickupLine, whyNot, WHY_NOT_WORDS } from './batch';
import PickupTime, { LOST_FOR_MS, offeredSlot, usePickupSlots, withoutLost, type LostSlot } from './PickupTime';
import PriceLines from './PriceLines';
import Stepper from './Stepper';
import { commerceAt, needsVerifying, orderProblem, pausedNow, pickupText, problemText, storeLine } from './storeWords';
import { useStorefront } from './Storefront';
import TipChips, { tipCentsOf, type Tip } from './TipChips';

/** Sent, and its answer never came. */
const MAYBE_ORDERED = 'We don’t know yet if your order went through. Try again: it can’t be ordered twice.';
// Stripe's own form on a dark page (its usual dress is white).
const NIGHT: Appearance = { theme: 'night', variables: { colorPrimary: '#8b5cf6', borderRadius: '8px', spacingUnit: '4px', fontFamily: 'system-ui, -apple-system, sans-serif' } };

/** An order's page: in the app for someone signed in, on its own for someone without an account. */
const orderPage = (orderId: string, guest: boolean) => (guest ? `/order/${orderId}` : `/app/orders/${orderId}`);

const GUEST_ENDED = 'Your last order here ended. Open it and confirm your email to see how your card stands. Then you can order again.';

// The mark of a request that went out with more than one bag and was never answered: no bag is known to be its own.
const UNSURE = '?';

const wentThrough = (guest: boolean) => `Your last order here went through. ${guest ? 'Look for it in your email' : 'See it in Orders, bookings & rewards'} before you order what’s in your bag.`;

/** An order this bag made before that came to nothing: its card never started, its time ran out, or it was taken back. */
const cameToNothing = (order: Known) => !['open', 'in'].includes(became(order));

/** Where a card is being authorized, for an order the server holds. */
interface Paying { orderId: string; guestToken: string | null; secret: string; publishableKey: string | null; totalText: string; items: number; pickup: string; words: string }

function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** A delivery time that went while the bag was open, in words for a delivery. */
const timeGoneText = (code: string) => (code === 'SLOT_FULL' ? 'That delivery time just filled up. Choose another time.' : 'That delivery time is no longer available. Choose another time.');

/** It can't be brought, or sent: why is said beside the ways to get it. */
const UNAVAILABLE = ['DELIVERY_UNAVAILABLE', 'SHIPPING_UNAVAILABLE'];

/**
 * The bag and its checkout. Everything shown as money is the server's preview of this very bag; paying now puts a hold on
 * the card that the business takes when it accepts the order, and paying at pickup sends the order straight away.
 */
export default function BagSheet({ onClose }: { onClose: () => void }) {
  const store = useStorefront();
  const router = useRouter();
  const businessId = store?.businessId ?? '';
  const businessName = store?.businessName ?? '';
  const lines = useMemo(() => store?.lines ?? [], [store?.lines]);
  const { offerDeliveryId, wayIn, pickup, toCar: markedForCar, seenCents, expectsLess, agreedTo } = store?.bag
    ?? { offerDeliveryId: null, wayIn: null, pickup: null, toCar: false, seenCents: null, expectsLess: false, agreedTo: null };
  const places = store?.places ?? [];
  const location = store?.place ?? null;
  // Picked up, or brought by the shop where it does that: then it is paid by card.
  const delivery = useBagDelivery(businessId);
  const bringing = delivery.way !== 'pickup';
  // Sent by a carrier: no time is chosen, and nobody says when it arrives.
  const shipped = delivery.way === 'shipping';
  // Only a business with several places to pick up at is asked for one. A single one is named too where it isn't the main location: the server
  // would take that, somebody's home for one, and this page shows the other. What the shop brings starts at its main location, and names none.
  const locationId = places.length > 1 || (!bringing && location?.is_primary === false) ? location?.id ?? null : null;
  const commerce = store ? commerceAt(store.commerce, location) : undefined;
  const refreshStore = store?.refresh;
  const optionOut = store?.optionOut;

  // A sign-in that ran out while the page was open is renewed first, so its owner isn't taken for a guest.
  const [signedIn, setSignedIn] = useState<boolean | null>(() => (getAuthToken() === null ? false : null));
  useEffect(() => {
    if (signedIn !== null) return;
    void stillSignedIn().then(setSignedIn);
  }, [signedIn]);

  const [settling, setSettling] = useState(() => unfinishedCheckout(businessId) !== null);
  const [picked, setPicked] = useState<OrderPaymentMode | null>(null);
  const mode: OrderPaymentMode = bringing ? 'prepaid' : picked ?? (commerce?.prepaid_available || !commerce?.pay_at_pickup_available ? 'prepaid' : 'pay_at_pickup');
  const [tip, setTip] = useState<Tip>({ kind: 'none' });
  const [base, setBase] = useState(() => lines.reduce((sum, line) => sum + (line.problem ? 0 : line.cents ?? 0), 0));
  const [typedCode, setTypedCode] = useState<string | null>(null);
  // The loyalty reward and the gift card, where the business has them (Phase C1).
  const [wantsReward, setWantsReward] = useState(false);
  const [giftCard, setGiftCard] = useState<BagGiftCard | null>(null);
  const [note, setNote] = useState('');
  const [person, setPerson] = useState<GuestPerson>({ email: '', name: '' });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'error' | 'note'; text: string; orderId?: string } | null>(null);
  const [paying, setPaying] = useState<Paying | null>(null);
  // The button that was pressed is off, or gone: the focus goes on to the card step, or to what was said instead.
  const next = useRef<HTMLDivElement & HTMLParagraphElement>(null);
  useEffect(() => { if (!busy && (paying || message) && !focused()) next.current?.focus({ preventScroll: true }); }, [busy, paying, message]);
  const [cardBusy, setCardBusy] = useState(false);
  // Its options aren't what they were: they are chosen again over the bag.
  const [again, setAgain] = useState<ShownLine | null>(null);
  // As it is by now: it can sell out while its sheet is open.
  const againItem = again && (lines.find((line) => line.key === again.key)?.item ?? again.item);
  const [proving, setProving] = useState(false);
  const [proofBusy, setProofBusy] = useState(false);

  const coupon: BagCoupon | null = useMemo(() => (offerDeliveryId ? { deliveryId: offerDeliveryId } : typedCode ? { code: typedCode } : null), [offerDeliveryId, typedCode]);
  const ready = useMemo(() => lines.filter((line) => !line.problem), [lines]);
  const wrong = lines.filter((line) => line.problem);
  // Nobody hands a parcel over: no tip is asked for one.
  const tipCents = mode === 'prepaid' && !shipped ? tipCentsOf(tip, base) : 0;

  // A pickup booked for later (Phase C1), where the business offers it: also while it is closed now, never while it is paused.
  // A batch in the bag has a pickup window of its own: a time is chosen for it whatever the shop offers else, and "as soon as
  // possible" only while that window lasts.
  const batches = ready.flatMap((line) => (batchState(line.item) === 'open' ? [batchOf(line.item)!] : []));
  const windows = batches.length ? batches.map((batch) => `${batch.pickup_from}/${batch.pickup_until}`).join(',') : null;
  const batchItems = batches.length ? [...new Set(ready.map((line) => line.itemId))].sort().join(',') : null;
  const canSchedule = !bringing && Boolean(commerce) && (commerce!.scheduled_pickup_enabled === true || batches.length > 0) && !pausedNow(commerce!);
  const closedNow = canSchedule && (commerce?.open_for_orders_now === false || batches.some((batch) => Date.parse(batch.pickup_from) > Date.now()));
  const [later, setLater] = useState<boolean | null>(null);
  const scheduling = canSchedule && (closedNow || (later ?? pickup !== null));
  // What this bag takes to prepare, as the last preview said (below): the times listed are ones it can have.
  const [bagPrep, setBagPrep] = useState<number | null>(null);
  const slots = usePickupSlots(businessId, scheduling, bagPrep, locationId, batchItems, windows);
  const [lost, setLost] = useState<LostSlot[]>([]);
  // Another location's times are its own.
  useEffect(() => setLost([]), [locationId]);
  // A refusal is remembered only while the server's list could be older than it: a list read after that knows better.
  const slotsReadAt = slots.dataUpdatedAt;
  useEffect(() => {
    setLost((before) => (before.some((one) => slotsReadAt - one.at > LOST_FOR_MS) ? before.filter((one) => slotsReadAt - one.at <= LOST_FOR_MS) : before));
  }, [slotsReadAt]);
  const times = useMemo(() => withoutLost(slots.data, lost), [slots.data, lost]);
  // A time was chosen, or came with a link, and the shop takes no orders for later any more: only a yes makes it an order for now.
  const timeGone = !bringing && pickup !== null && !canSchedule && commerce !== null && commerce !== undefined && !pausedNow(commerce);
  // One that is gone isn't theirs again by itself, also where another place has the same hour.
  const held = pickup?.gone ? null : pickup;
  const slot = scheduling ? offeredSlot(times, held)?.slot ?? null : null;
  const [slotProblem, setSlotProblem] = useState<string | null>(null);
  const refetchSlots = slots.refetch;
  // `code`: the server's refusal; null when its own list already says the time is gone.
  const loseSlot = useCallback((why: string, code: string | null = 'SLOT_UNAVAILABLE') => {
    if (pickup && code) setLost((before) => [...before, { start: pickup.start, full: code === 'SLOT_FULL', at: Date.now() }]);
    setSlotProblem(why);
    setLater(true);
    setPickup(businessId, goneOf(pickup));
    void refetchSlots();
  }, [businessId, pickup, refetchSlots]);
  const slotGone = scheduling && held !== null && Boolean(slots.data) && !slots.isFetching && slot === null;
  useEffect(() => {
    if (!slotGone) return;
    // A time that came with a link (no end: ./prefill.ts) is told apart, and never quietly becomes an order for now:
    // the person was expecting that time. (No refusal to remember: the server's own list already says it is gone.)
    loseSlot(pickup?.end ? 'That pickup time is no longer available. Choose another time.'
      : `The pickup time from that link is no longer available. Choose another time${closedNow ? '' : ', or order for as soon as possible'}.`, null);
  }, [slotGone, pickup, loseSlot, closedNow]);

  // Brought out to the car, where the shop does that. One that stopped it while the bag stood says so below.
  // The server knows before the page does, which can be minutes old.
  const [carOff, setCarOff] = useState(false);
  const toCar = markedForCar && !bringing;
  const parkAt = carOff ? null : commerce?.car_side_instructions ?? null;
  const carSide = toCar && parkAt !== null;

  const input = useMemo<OrderInput>(() => ({
    location_id: locationId,
    fulfillment_mode: bringing ? delivery.way : carSide ? 'curbside' : 'pickup',
    payment_mode: mode,
    items: linesFor(ready),
    tip_cents: tipCents,
    ...(coupon?.deliveryId ? { offer_delivery_id: coupon.deliveryId } : coupon?.code ? { coupon_code: coupon.code } : {}),
    way_in: wayIn ?? 'business_page',
    // One discount an order: the reward goes without a coupon. Both it and a gift card are for orders paid by card.
    ...(wantsReward && !coupon && mode === 'prepaid' ? { apply_loyalty_reward: true } : {}),
    ...(giftCard && mode === 'prepaid' ? (giftCard.id ? { gift_card_id: giftCard.id } : { gift_card_code: giftCard.code }) : {}),
    ...(bringing ? (!shipped && delivery.time ? { scheduled_for_at: delivery.time.scheduled_for_at, pickup_window_end_at: delivery.time.pickup_window_end_at } : {})
      : slot ? { scheduled_for_at: slot.start_at, pickup_window_end_at: slot.end_at } : {}),
  }), [bringing, shipped, delivery.way, delivery.time, locationId, carSide, mode, ready, tipCents, coupon, wayIn, slot, wantsReward, giftCard]);
  // A bag Pantopus suggested (contract 14, section 5): whether its price moved since. Never with only a part of it.
  const seen = (wayIn === 'assistant' || wayIn === 'mcp_agent') && wrong.length === 0 && !bringing ? seenCents : null;
  // Where it goes is never in here, as this is kept with the answer: only that it is another address than before.
  const wanted = JSON.stringify([seen === null ? input : { ...input, seen_total_cents: seen }, bringing ? delivery.version : 0]);
  const whereTo = useRef(delivery.address);
  useEffect(() => { whereTo.current = delivery.address; }, [delivery.address]);
  const asked = useSettled(wanted, 250);
  const preview = useQuery({
    queryKey: ['storefront', 'preview', businessId, signedIn, asked],
    queryFn: ({ signal }) => asMyself(
      () => {
        const [bag] = JSON.parse(asked) as [OrderInput, number];
        return storefrontOrders.previewOrder(businessId, (bag.fulfillment_mode === 'local_delivery' || bag.fulfillment_mode === 'shipping') && whereTo.current ? { ...bag, address: whereTo.current } : bag, { signal });
      },
      (answer) => answer.payment_modes_available.pay_at_pickup_ineligible_reason === 'guest_sign_in_required',
    ),
    enabled: Boolean(businessId) && signedIn !== null && !settling && ready.length > 0 && !paying,
    placeholderData: keepPreviousData,
    staleTime: 0,
    gcTime: 60_000,
    retry: false,
  });
  const priced: OrderPreview | undefined = ready.length ? preview.data : undefined;
  // Of a suggestion the server says it; of an earlier order the page knows what it cost then.
  const changed = (seen !== null && priced?.changed) || store?.bag.changed;
  const settled = asked === wanted && !preview.isFetching && !preview.isPlaceholderData;
  useEffect(() => {
    if (!priced || preview.isPlaceholderData) return;
    setBase(priced.subtotal_cents - priced.discount_cents);
    // The business's usual is what the list is worked out for when nothing is said: only another length is sent.
    const prep = priced.estimated_prep_minutes;
    setBagPrep(prep > 0 && prep !== commerce?.default_prep_minutes ? prep : null);
  }, [priced, preview.isPlaceholderData, commerce?.default_prep_minutes]);

  // The server knows something the page doesn't yet (an item that just sold out): the page is read again, once for each.
  const soldOut = (priced?.warnings ?? []).some((warning) => warning.code === 'OUT_OF_STOCK' || (warning.code === 'PICKUP_TIME_NEEDED' && (slot !== null || !scheduling)));
  const previewFailed = preview.isError && !preview.isFetching;
  const readAgainFor = useRef('');
  useEffect(() => {
    if ((!soldOut && !previewFailed) || readAgainFor.current === asked) return;
    readAgainFor.current = asked;
    const { choose_again: which, sold_out_option_id: size } = (previewFailed && orderProblem(preview.error).details) || {};
    if (which && size) optionOut?.(which.catalog_item_id, size);
    void refreshStore?.().catch(() => undefined);
  }, [soldOut, previewFailed, preview.error, asked, refreshStore, optionOut]);

  const carRefused = (priced?.warnings ?? []).some((warning) => warning.code === 'CAR_SIDE_OFF');
  useEffect(() => { if (carRefused) setCarOff(true); }, [carRefused]);

  // The time that was chosen filled up, or passed, since: another is chosen.
  const slotRefused = settled && !bringing ? (priced?.warnings ?? []).find((warning) => warning.code.startsWith('SLOT_') || (slot !== null && warning.code === 'PICKUP_TIME_NEEDED')) : undefined;
  useEffect(() => { if (slotRefused && slot) loseSlot(slotRefused.message, slotRefused.code === 'PICKUP_TIME_NEEDED' ? 'SLOT_UNAVAILABLE' : slotRefused.code); }, [slotRefused, slot, loseSlot]);

  // The ways this shop offers, also while the next answer is on its way or didn't come: the choice never goes from under their hand.
  const [ways, setWays] = useState<FulfillmentOption[] | null>(null);
  useEffect(() => { if (priced) setWays(priced.fulfillment_options ?? null); }, [priced]);
  // The one they want, or wanted: what stands in its way is said of that one.
  const wantedWay: SentWay = delivery.way !== 'pickup' ? delivery.way : delivery.not?.way ?? 'local_delivery';
  const wayThere = ways?.find((option) => option.mode === wantedWay) ?? null;

  // It goes to a home of theirs on Pantopus, and nowhere else. Read once there is something to choose; again when they come back from adding one.
  const homesRead = useQuery({ ...myHomesQuery(), enabled: signedIn === true && (ways !== null || bringing), refetchOnWindowFocus: 'always' });
  const homes = useMemo<OwnHome[] | null>(() => (homesRead.data ? homesRead.data.homes.flatMap((home) => (home.address && home.city && home.state && home.zipcode
    ? [{ id: home.id, title: home.name || 'Home', street: home.address, unit: home.address2 ?? '', city: home.city, state: home.state, zip: home.zipcode }] : [])) : null), [homesRead.data]);
  // One whose address isn't shown to them yet: they asked to join it, or still have to prove it.
  const waitingHome = homesRead.data?.homes.some((home) => home.access_kind === 'verification') === true;

  // Whether it can be brought, as the server just said: the bag is for pickup again where it can't.
  const { cannot, choose, pickTime, loseTime, refuseAddress, setAddress: goTo, address: goesTo } = delivery;
  const nowhere = signedIn === false ? 'needs_account' : homes?.length === 0 ? 'needs_home' : null;
  useEffect(() => { if (bringing && nowhere) cannot({ way: wantedWay, reason: nowhere, text: '', said: null }); }, [bringing, wantedWay, nowhere, cannot]);
  useEffect(() => { if (delivery.not?.reason === 'needs_home' && homes?.length) choose(wantedWay); }, [delivery.not?.reason, wantedWay, homes, choose]);
  // A home that isn't theirs to choose any more.
  useEffect(() => { if (goesTo && homes && !homes.some((home) => home.street === goesTo.street && home.zip === goesTo.zip)) goTo(null); }, [goesTo, homes, goTo]);
  const brought = settled && bringing && !nowhere ? priced?.fulfillment : undefined;
  // Taken for nobody: a sign-in that ended while the bag was open is told as that, not as a home that is too far.
  const askedWho = useRef(false);
  const asNobody = signedIn === true && priced?.payment_modes_available.pay_at_pickup_ineligible_reason === 'guest_sign_in_required';
  useEffect(() => {
    if (!brought) return;
    if (asNobody && !askedWho.current) { askedWho.current = true; setSignedIn(null); return; }
    if (brought.reason) { cannot({ way: wantedWay, reason: brought.reason, text: (priced?.warnings ?? []).find((warning) => UNAVAILABLE.includes(warning.code))?.message ?? '', said: brought }); return; }
    if (shipped) return;
    const left = (brought.times ?? []).filter((one) => !delivery.full.includes(one.scheduled_for_at));
    if (!left.length) cannot({ way: wantedWay, reason: 'time', text: '', said: brought });
    else if (!delivery.time && !delivery.timeProblem) pickTime(left[0], false);
  }, [brought, shipped, wantedWay, asNobody, priced?.warnings, cannot, pickTime, delivery.full, delivery.time, delivery.timeProblem]);
  const { time: goesAt } = delivery;
  const timeRefused = brought && goesAt ? (priced?.warnings ?? []).find((warning) => warning.code.startsWith('SLOT_')) : undefined;
  useEffect(() => { if (timeRefused && goesAt) loseTime(goesAt.own ? timeGoneText(timeRefused.code) : null, goesAt.scheduled_for_at); }, [timeRefused, goesAt, loseTime]);
  const bringFailed = bringing && previewFailed && asked === wanted ? preview.error : null;
  useEffect(() => {
    if (!bringFailed) return;
    const { code, text, details } = orderProblem(bringFailed);
    const field = addressFieldOf(bringFailed);
    if (UNAVAILABLE.includes(code)) cannot({ way: wantedWay, reason: details?.reason ?? 'closed', text, said: null });
    else if (field) refuseAddress(field, text);
  }, [bringFailed, wantedWay, cannot, refuseAddress]);
  const goWay = (next: Way) => {
    setMessage(null);
    if (next === 'pickup') { choose(next); return; }
    const there = ways?.find((option) => option.mode === next);
    // What stands in the way of this very bag is known already: said at once, and the bag stays as it is.
    if (there?.reason) cannot({ way: next, reason: there.reason, text: '', said: null });
    else if (nowhere) cannot({ way: next, reason: nowhere, text: '', said: null });
    else choose(next);
  };
  // What was said of the bag follows the bag: over once it can go, another reason once that is the one.
  const notOf = delivery.not?.reason;
  const aboutBag = settled && !bringing && (notOf === 'below_minimum' || notOf === 'item_not_deliverable' || notOf === 'item_not_shippable');
  const nowNot = aboutBag && wayThere ? wayThere.reason : undefined;
  useEffect(() => {
    if (nowNot === undefined || nowNot === notOf) return;
    if (nowNot === null) delivery.forgetNot(); else cannot({ way: wantedWay, reason: nowNot, text: '', said: null });
  }, [nowNot, notOf, wantedWay, cannot, delivery]);

  // Each person's own, as another may sign in on this tab.
  const me = useMe({ enabled: signedIn === true });
  const whoIsKnown = signedIn === false || Boolean(me.data);
  // (Until that is known nothing is ordered, so nothing is kept under another name.)
  const bagScope = bagScopeOf(businessId, signedIn ? me.data?.id ?? 'unknown' : null);
  // An order can use a reward or a gift card's money, and calling it off gives them back: what the menu and the other
  // pages remember of them is read again.
  const queryClient = useQueryClient();
  const rereadRewards = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: MY_CARDS_KEY });
    void queryClient.invalidateQueries({ queryKey: MY_GIFT_CARDS_KEY });
  }, [queryClient]);
  const openOrder = useCallback((orderId: string) => {
    const itsOwn = finishBag(businessId, orderId);
    rereadRewards();
    setPaying(null);
    // The bag is another one by now: it stays open, and says what became of the last.
    if (!itsOwn) { setMessage({ tone: 'note', text: wentThrough(signedIn === false) }); return; }
    router.push(orderPage(orderId, signedIn === false));
  }, [businessId, rereadRewards, router, signedIn]);

  // A card form left open the last time (the tab was closed): its order went through, or is let go, before this bag is priced.
  // The ended order they were told of whose money isn't back yet: another tap after that is their own choice.
  const toldOf = useRef<string | null>(null);
  const couponApplied = settled && priced?.coupon?.applied === true;
  useEffect(() => { if (couponApplied && !expectsLess && businessId) countOnCoupon(businessId); }, [couponApplied, expectsLess, businessId]);
  const settledOnce = useRef(false);
  useEffect(() => {
    if (!settling || signedIn === null || settledOnce.current) return;
    settledOnce.current = true;
    void settleCheckout(businessId).then((placed) => { if (placed) openOrder(placed); setSettling(false); });
  }, [settling, signedIn, businessId, openOrder]);

  // Paying at pickup takes a verified phone or a verified home. Which is offered first depends on whether they have a home.
  // Asked for by the same words that draw the two ways to verify below, so neither waits on a read that was never made.
  const available = priced?.payment_modes_available;
  const pickupWarning = (priced?.warnings ?? []).find((warning) => warning.code.startsWith('PAY_AT_PICKUP_'));
  const reason = mode === 'pay_at_pickup' && available && !available.pay_at_pickup_eligible ? available.pay_at_pickup_ineligible_reason : null;
  const unproved = signedIn === true && mode === 'pay_at_pickup' && needsVerifying(pickupWarning?.code ?? reason);
  const phoneOk = priced?.payment_modes_available.pay_at_pickup_verify_with?.includes('phone') === true;
  const phone = usePhoneProof((unproved && phoneOk) || proving);
  const { hasHome, loading: homeLoading } = useViewerHome({ enabled: unproved });

  if (!store || !commerce) return null;

  const warnings: OrderWarning[] = priced?.warnings ?? [];
  const stockWarning = warnings.find((warning) => warning.code === 'OUT_OF_STOCK');
  const blocking = warnings.filter((warning) => warning !== pickupWarning && warning !== stockWarning && !warning.code.startsWith('SLOT_')
    // Said where they are asked for, or as why it can't be brought.
    && !['ADDRESS_NEEDED', 'TIME_NEEDED', ...UNAVAILABLE].includes(warning.code)
    // Said where it was chosen, with what to do about it.
    && warning.code !== 'CAR_SIDE_OFF'
    // Closed now is no obstacle to a later time; until one is chosen the picker says what to do.
    && !(scheduling && (warning.code === 'STORE_CLOSED' || warning.code === 'PICKUP_TIME_NEEDED')));
  // Two things in the bag are never picked up at one time: that is said, and there is no time to choose.
  const noShared = warnings.find((warning) => warning.code === 'NO_SHARED_PICKUP_TIME');
  const apart = noShared !== undefined;
  const batchNames = ready.filter((line) => batchState(line.item) === 'open').map((line) => line.name);
  const noTimes = !batches.length ? undefined : ready.length > batchNames.length
    ? `No pickup time fits everything in your bag. Order ${batchNames.length === 1 ? batchNames[0] : 'what has its own pickup time'} by itself.` : 'No pickup times are left for this.';
  const prepaidOk = available?.prepaid ?? commerce.prepaid_available;
  const pickupOk = available?.pay_at_pickup ?? commerce.pay_at_pickup_available;
  // Another location was just chosen: until its answer is there, the last one is about the place before.
  const comeTo = (settled ? priced?.pickup_instructions : null) ?? commerce.pickup_instructions;
  const capText = (available?.pay_at_pickup_cap_text ?? commerce.pay_at_pickup_cap_text).replace(/\.00$/, '');
  const pickupProblem = mode === 'pay_at_pickup' && (pickupWarning || reason) ? pickupText(pickupWarning?.code ?? reason, capText, prepaidOk, phoneOk) : null;
  const guest = signedIn === false;
  const needsSignIn = guest && mode === 'pay_at_pickup';
  const guestReady = !guest || (guestEmailOk(person.email) && person.name.trim() !== '');
  const signInHref = authPageHref('/login', `/b/${encodeURIComponent(store.username)}?bag=1`);
  // About what is in this bag: a bag with a batch is given its own times, and the menu's batch says nothing about another bag.
  const open = storeLine({ ...commerce, batch_open: false }, ready.length ? priced?.estimated_prep_minutes ?? null : undefined);
  const shortOf = new Map((stockWarning?.details?.items ?? []).map((item) => [item.catalog_item_id, item]));
  /** How many of what this line holds are left: undefined where it isn't short. Where one size is short, only its lines are. */
  const leftOf = (line: ShownLine): number | null | undefined => {
    const short = shortOf.get(line.itemId);
    if (!short) return priced?.items.some((item) => item.catalog_item_id === line.itemId && !item.in_stock) ? 0 : undefined;
    if (!short.option_id) return short.available;
    // A line's choice is the option's id, or "group:option" where two groups share one.
    return (short.options ?? [short]).find((size) => size.option_id && line.optionIds.some((id) => id === size.option_id || id.endsWith(`:${size.option_id}`)))?.available;
  };
  // The coupon they counted on doesn't come off. The total without it needs a yes before anything is ordered: for just what is on
  // screen, which is what a card and a gift card pay, and where and when it is picked up. It outlives a reload.
  const askedFor = priced ? [priced.amount_due_cents ?? priced.total_cents, priced.total_cents, priced.gift_card?.applied_cents ?? 0,
    location?.id, ...(bringing ? [delivery.way, delivery.version, shipped ? null : delivery.time?.scheduled_for_at] : [slot?.start_at, slot?.end_at])].map((part) => part ?? '').join('|') : null;
  // A total without its tax isn't one to say yes to.
  const couponOut = mode === 'prepaid' && settled && askedFor !== null && expectsLess && priced?.coupon?.applied !== true && agreedTo !== askedFor && priced?.fulfillment?.tax_known !== false;
  const notForThen = priced?.coupon?.reason === 'not_for_later';
  const canPlace = !(toCar && !carSide) && !couponOut && Boolean(priced?.valid) && settled && wrong.length === 0 && !pickupProblem && !busy && !timeGone && guestReady && whoIsKnown && (!scheduling || slot !== null)
    && (!bringing || (delivery.address !== null && !delivery.addressProblem && !delivery.typing && (shipped || delivery.time !== null) && priced?.fulfillment?.tax_known === true));

  /** Why no new order may follow this one that came to nothing; null when one may, and this tab has forgotten it. */
  const whyNotAfter = (order: Known): string | null => {
    const charged = became(order) === 'charged';
    if (became(order) === 'over' || (charged && toldOf.current === order.id)) { letGoOf(businessId, order.id); return null; }
    if (charged) toldOf.current = order.id;
    // Only its own page may say how a guest's card stands, once they confirmed their email there (a link to it goes along).
    if (order.payment_state === undefined) return GUEST_ENDED;
    return charged ? 'Your last order here ended, and your payment isn’t back yet: Orders, bookings & rewards says how it stands. To order again all the same, tap once more.'
      : 'Your last order here ended, and its card hold is still being let go. Try again in a minute.';
  };

  /**
   * That request was refused. On its first try nothing was made of it. One that was sent before stays: that answer may be the one
   * that was lost, and a refusal can come before the server looks for it. (What it had begun goes once that is over.)
   */
  const wasRefused = async (purchase: GuestPurchase, firstTry: boolean) => {
    if (purchase.orderId) {
      const order = await asItIs(purchase.orderId, purchase.receiptToken ?? null);
      if (order && became(order) === 'over') letGoOf(businessId, purchase.orderId);
    } else if (firstTry && keptPurchase(bagScope)?.requestId === purchase.requestId) dropPurchase(bagScope);
  };

  /** An order was made with another bag, or for another email, under this request: what became of that one comes first. Answers what to say. */
  const reused = async (purchase: GuestPurchase, said: OrderErrorDetails | null | undefined): Promise<string> => {
    const made = said?.order_id ?? purchase.orderId;
    // Without a word on which one, nobody knows: it stays.
    if (!made) return MAYBE_ORDERED;
    const token = said?.guest_receipt_token ?? purchase.receiptToken ?? keptPurchase(`order:${made}`)?.receiptToken ?? null;
    if (keptPurchase(bagScope)?.requestId === purchase.requestId) keepPurchase(bagScope, { ...purchase, orderId: made, ...(token ? { receiptToken: token } : {}) });
    let order: Known | null = await asItIs(made, token)
      ?? (said?.current_status ? { id: made, status: said.current_status as Known['status'], payment_mode: said.payment_mode ?? 'prepaid' } : null);
    // Nobody authorized a card for it: it is given up for the new one.
    if (order && became(order) === 'open') order = await callOff(made, token);
    if (!order || became(order) === 'open') return MAYBE_ORDERED;
    if (token && !keptPurchase(`order:${made}`)) keepPurchase(`order:${made}`, { requestId: purchase.requestId, what: made, email: '', name: '', receiptToken: token });
    if (became(order) === 'in') {
      letGoOf(businessId, made, false);
      return wentThrough(guest);
    }
    return whyNotAfter(order) ?? 'Your bag changed while the last order was starting. Place your order again.';
  };

  const place = async () => {
    if (!priced || !canPlace) return;
    setBusy(true);
    setMessage(null);
    const email = guest ? person.email.trim() : '';
    const name = guest ? person.name.trim() : '';
    const order: OrderInput = { ...input };
    // A coupon the server turned down isn't sent: the bag says so, and the order goes at the price shown.
    if (!priced.coupon?.applied) { delete order.offer_delivery_id; delete order.coupon_code; }
    if (!priced.loyalty?.applied) delete order.apply_loyalty_reward;
    if (!priced.gift_card?.applied) { delete order.gift_card_id; delete order.gift_card_code; }
    // One id for this very order, kept through a reload: a retry is the same order, never a second one. (A gift card's code
    // is worth money: what this tab keeps has its last four only.)
    const what = JSON.stringify([{ ...order, ...(order.gift_card_code ? { gift_card_code: priced.gift_card?.last4 ?? '' } : {}) }, priced.total_cents, note.trim()]);
    const kept = keptPurchase(bagScope);
    // One whose answer never came, or whose card isn't settled, may be in: its request goes along whatever changed in the bag, or
    // in the email, since, and the server says which it is.
    let firstTry = !kept;
    const contents = contentsOf(bagOf(businessId));
    let purchase: GuestPurchase = kept ? { ...kept, what, email, name, contents: kept.orderId || (kept.contents ?? contents) === contents ? kept.contents ?? contents : UNSURE } : { requestId: requestId(), what, email, name, contents };
    const send = async () => {
      keepPurchase(bagScope, purchase);
      const answer = await asMyself(() => storefrontOrders.createOrder(businessId, {
        ...order,
        // Sent, and kept nowhere here: not with what this tab remembers of the order either.
        ...(bringing && delivery.address ? { address: delivery.address } : {}),
        client_request_id: purchase.requestId,
        expected_total_cents: priced.total_cents,
        ...((order.gift_card_id || order.gift_card_code) && priced.amount_due_cents !== undefined ? { expected_amount_due_cents: priced.amount_due_cents } : {}),
        customer_note: note.trim() || null,
        // Not part of what makes it this order (`what`): a repeat may come without it.
        ...(originFor(businessId, order.way_in) ? { origin_mark: originFor(businessId, order.way_in) } : {}),
        ...(guest ? { guest_email: email, guest_name: name } : {}),
      }));
      purchase = { ...purchase, contents, orderId: answer.order.id, ...(answer.guest_receipt_token ? { receiptToken: answer.guest_receipt_token } : {}) };
      if (!superseded()) keepPurchase(bagScope, purchase);
      return answer;
    };
    // Another request took its place meanwhile (the bag was closed, and ordered from again): this answer begins nothing.
    const superseded = () => { const now = keptPurchase(bagScope); return now !== null && now.requestId !== purchase.requestId; };
    const givenUp = async (order: Known, token: string | null) => {
      if (!superseded()) return false;
      if (became(order) === 'open') await callOff(order.id, token);
      return true;
    };
    try {
      let made = await send();
      if (await givenUp(made.order, made.guest_receipt_token)) return;
      // The same id answers the order it made, even one that came to nothing since: this tap is then an order of its own, unless
      // that one still has their card.
      if (cameToNothing(made.order)) {
        const before = made.order.id;
        if (guest && !keptPurchase(`order:${before}`) && purchase.receiptToken) keepPurchase(`order:${before}`, { requestId: purchase.requestId, what: before, email: '', name: '', receiptToken: purchase.receiptToken });
        // Its own page may have been opened with their digits since: then all of it is known.
        const stands = guest ? await asItIs(before, purchase.receiptToken ?? null) ?? made.order : made.order;
        if (!cameToNothing(stands)) { setMessage({ tone: 'error', text: MAYBE_ORDERED }); return; }
        const why = whyNotAfter(stands);
        if (why) { setMessage({ tone: 'error', text: why, ...(why === GUEST_ENDED ? { orderId: before } : {}) }); return; }
        purchase = { requestId: requestId(), what, email, name, contents };
        firstTry = true;
        made = await send();
        if (await givenUp(made.order, made.guest_receipt_token)) return;
      }
      if (cameToNothing(made.order)) {
        whyNotAfter(made.order);
        setMessage({ tone: 'error', text: 'We couldn’t start your order. Please try again.' });
        return;
      }
      const token = made.guest_receipt_token;
      // What opens a guest's order stays in this tab, for its page and for a bank's page that comes back to it.
      keepPurchase(`order:${made.order.id}`, { requestId: purchase.requestId, what: made.order.id, email, name, ...(token ? { receiptToken: token } : {}), orderId: made.order.id, contents });
      if (made.payment) {
        rememberCheckout(businessId, made.order.id);
        setPaying({ orderId: made.order.id, guestToken: token, secret: made.payment.payment_intent_client_secret, publishableKey: made.payment.publishable_key, totalText: made.order.amount_due_text ?? made.order.total_text,
          items: made.order.items.reduce((n, item) => n + item.quantity, 0), pickup: shipped ? `Shipping. ${priced.fulfillment?.leaves_text ?? ''}`.trim() : bringing ? `Delivery ${delivery.time?.text ?? made.order.scheduled_pickup_text ?? ''}`.trim() : made.order.scheduled_pickup_text ? `Pickup ${made.order.scheduled_pickup_text}` : `Pickup, ready in about ${priced.estimated_prep_minutes} min`,
          words: priced.before_you_pay?.card ?? `Your card is held now and charged only when ${businessName} accepts.` });
      } else if (became(made.order) === 'open') {
        // Nothing to hold on a card, and not sent yet: it stays on file with its bag, and the same tap goes on with it.
        setMessage({ tone: 'error', text: MAYBE_ORDERED });
      } else {
        openOrder(made.order.id);
      }
    } catch (error) {
      if (!guest && !(await stillSignedIn())) {
        // It has ended for good: the bag goes on as a guest's, with the fields that needs.
        setSignedIn(false);
        setMessage({ tone: 'note', text: 'You’re signed out now. Sign in again, or add your name and email to go on.' });
        return;
      }
      const problem = orderProblem(error);
      if (problem.code === 'ORDER_REQUEST_REUSED') { const text = await reused(purchase, problem.details); setMessage({ tone: 'error', text, ...(text === GUEST_ENDED ? { orderId: problem.details?.order_id ?? purchase.orderId } : {}) }); return; }
      if (problem.code === 'COUPON_INVALID') { setTypedCode(null); loseCoupon(businessId); }
      if (problem.code === 'CAR_SIDE_OFF') setCarOff(true);
      if (problem.code.startsWith('SLOT_')) { if (bringing) loseTime(timeGoneText(problem.code), delivery.time?.scheduled_for_at); else loseSlot(problem.text, problem.code); }
      if (UNAVAILABLE.includes(problem.code)) cannot({ way: wantedWay, reason: problem.details?.reason ?? 'closed', text: problem.text, said: priced.fulfillment ?? null });
      const field = bringing ? addressFieldOf(error) : null;
      if (field) refuseAddress(field, problem.text);
      if (problem.code === 'PICKUP_TIME_NEEDED' && slot) loseSlot(problem.text);
      if (problem.code === 'LOYALTY_REWARD_UNAVAILABLE') setWantsReward(false);
      if (problem.code === 'GIFT_CARD_INVALID') setGiftCard(null);
      const refused = !!problem.status && problem.status >= 400 && problem.status < 500 && problem.status !== 408;
      if (refused) await wasRefused(purchase, firstTry);
      // No word from our own server (it says what it couldn't do, with a code): the shop may have it already. The next tap brings
      // that same order, never a second one.
      const lost = !refused && !(problem.status && (error as { data?: { code?: string } } | null)?.data?.code);
      setMessage({ tone: problem.code === 'PRICE_CHANGED' ? 'note' : 'error', text: lost ? MAYBE_ORDERED : problem.text });
      // Whatever changed (a price, the stock, the shop's hours), the bag and the page show it as it now is.
      if (problem.status && problem.status < 500) await Promise.allSettled([store.refresh(), preview.refetch()]);
    } finally {
      setBusy(false);
    }
  };

  const changeCoupon = (next: BagCoupon | null) => {
    setMessage(null);
    if (next) setWantsReward(false);
    setTypedCode(next?.code ?? null);
    setCoupon(businessId, next?.deliveryId ?? null, Boolean(next?.code));
  };
  const dropCoupon = () => { setTypedCode(null); setCoupon(businessId, null); };
  const changeReward = (next: boolean) => {
    setMessage(null);
    setWantsReward(next);
    if (next) dropCoupon();
  };

  // Back from the card form: the hold on the items (and the coupon) is let go at once, instead of when it runs out.
  const backToBag = async () => {
    if (!paying || cardBusy) return;
    const { orderId, guestToken } = paying;
    setPaying(null);
    // It stays remembered until nothing of it is left on a card: the bag asks again the next time it is opened, and the next tap is
    // still the same request.
    const order = await callOff(orderId, guestToken);
    if (order && became(order) === 'over') letGoOf(businessId, orderId);
    else if (order && became(order) === 'in') { openOrder(orderId); return; }
    rereadRewards();
    void preview.refetch();
  };
  const leave = () => {
    if (cardBusy) return;
    if (paying) void backToBag();
    onClose();
  };

  // Before the button it is about, in the bag and again beside the card.
  const cancelLine = wayIn === 'assistant' && priced?.cancel_line && !priced.before_you_pay
    ? <p className="mb-2 text-center text-sm font-semibold text-app-text" data-testid="bag-cancel-line">{priced.cancel_line}</p> : null;

  if (paying) {
    const dark = typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;
    return (
      <Drawer title="Payment" onBack={() => void backToBag()} onClose={leave} locked={cardBusy}>
        <div ref={next} tabIndex={-1} className="space-y-4 outline-none" data-testid="bag-card-step">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-app-border p-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-app-text">{paying.items} {paying.items === 1 ? 'item' : 'items'} from {businessName}</p>
              <p className="text-sm text-app-text-secondary">{paying.pickup}</p>
            </div>
            <span className="shrink-0 text-lg font-bold tabular-nums text-app-text">{paying.totalText}</span>
          </div>
          <p className="rounded-xl bg-app-surface-sunken p-3 text-sm text-app-text" data-testid="before-you-pay">{paying.words}</p>
          {cancelLine}
          <PayWithStripe
            sheet={{ client_secret: paying.secret, publishable_key: paying.publishableKey, quote: { total_text: paying.totalText } }}
            payLabel={`Place order · ${paying.totalText}`}
            afterDecline="You weren’t charged."
            appearance={dark ? NIGHT : undefined}
            returnUrl={`${window.location.origin}${orderPage(paying.orderId, guest)}`}
            purchaseScope={`order:${paying.orderId}`}
            overCodes={['ORDER_ALREADY_CLOSED', 'NOT_FOUND']}
            confirm={() => asMyself(() => storefrontOrders.confirmOrderAuth(paying.orderId, paying.guestToken))}
            onPaid={({ order }) => openOrder(order.id)}
            onBusy={setCardBusy}
            onOver={() => { const kept = keptPurchase(bagScope); if (kept) void wasRefused(kept, false); }}
            onCancel={() => void backToBag()}
          />
        </div>
      </Drawer>
    );
  }

  if (proving) {
    return (
      <Drawer title="Verify your phone" onBack={() => setProving(false)} onClose={onClose} locked={proofBusy}>
        <PhoneSteps phone={phone.phone} onBusy={setProofBusy}
          why={`Verify your phone once, and you can pay at pickup here and at other businesses. ${businessName} sees your first name, never your number.`}
          onVerified={() => {
            // Straight on with the order they were making, paid at pickup.
            setProving(false);
            setPicked('pay_at_pickup');
            setMessage(null);
            toast.success('Your phone is verified. You can pay at pickup.');
            void preview.refetch();
          }} />
      </Drawer>
    );
  }

  // What of the bag the shop doesn't bring.
  const blockedIds = wayThere?.blocked_item_ids ?? delivery.not?.said?.blocked_item_ids ?? [];
  const brings = ways?.find((option) => option.mode === 'local_delivery');
  const bigItem = (itemId: string) => (shipped ? priced?.fulfillment?.big_items?.find((item) => item.catalog_item_id === itemId) : undefined);
  const blocked = ready.filter((line) => blockedIds.includes(line.itemId));

  const verifyPhone = phoneOk && (
    <button type="button" key="phone" onClick={() => setProving(true)} data-testid="bag-verify-phone"
      className={hasHome ? 'underline' : 'h-10 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700'}>Verify your phone (30 sec)</button>
  );
  const verifyHome = (
    <Link key="home" href="/app/homes" data-testid="bag-verify-home"
      className={hasHome && verifyPhone ? 'inline-flex h-10 items-center rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700' : 'underline'}>Verify your home</Link>
  );

  const noneFits = batches.length > 0 && ready.length > batchNames.length && scheduling && times?.days.length === 0;
  const button = apart || noneFits ? 'Take one out to go on' : wrong.length > 0 || stockWarning || (toCar && !carSide) ? 'Fix what’s marked above to go on'
    : bringing && delivery.addressProblem ? 'Fix what’s marked above to go on' : bringing && delivery.address && delivery.typing ? 'Finish who it’s for to go on'
    : bringing && !delivery.address ? 'Choose where it goes' : bringing && !shipped && !delivery.time ? 'Choose a delivery time'
    : scheduling && !slot ? 'Choose a pickup time' : timeGone ? 'Look at your pickup time to go on'
    : signedIn && me.isError ? 'We couldn’t check your account'
    : !priced ? (previewFailed ? 'We couldn’t get your total' : 'Getting your total…')
    : couponOut ? 'Review the new total to go on'
    : !guestReady && mode === 'prepaid' ? 'Add your name and email to go on'
      : mode === 'prepaid' && priced.payment_required === false ? `Place order · ${priced.amount_due_text ?? '$0.00'} due`
      : mode === 'prepaid' ? `Continue to payment${ways && !bringing ? ' for pickup' : ''} · ${priced.amount_due_text ?? priced.total_text}` : `Place order · Pay ${priced.total_text} at pickup`;

  // Beside the button that was tapped: at the end of a long bag it would be out of sight.
  const said = message && <p ref={next} tabIndex={-1} role="alert" className={`mb-3 outline-none focus-visible:ring-2 focus-visible:ring-violet-600 rounded-xl border p-3 text-sm ${message.tone === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-violet-200 bg-violet-50 text-app-text'}`} data-testid="bag-message">{message.text}{message.orderId && <> <Link href={orderPage(message.orderId, true)} className="font-semibold underline">See that order</Link></>}</p>;

  return (
    <Drawer title={ways || bringing ? 'Your bag' : 'Your bag · Pickup'} onClose={onClose} locked={busy} footer={lines.length > 0 && (
      needsSignIn ? (
        <div className="space-y-2">
          <Link href={signInHref} className="flex h-12 w-full items-center justify-center rounded-xl bg-violet-600 text-sm font-bold text-white hover:bg-violet-700" data-testid="bag-sign-in">Sign in to pay at pickup</Link>
          <Link href={authPageHref('/register', `/b/${encodeURIComponent(store.username)}?bag=1`)} className="flex h-11 w-full items-center justify-center rounded-xl border border-app-border text-sm font-semibold text-app-text hover:bg-app-hover">Create an account</Link>
        </div>
      ) : (
        <>
          {said}
          {couponOut && priced && (
            <div role="alert" className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-app-text" data-testid="coupon-out">
              <p><span className="font-semibold">{notForThen && bringing ? `Your coupon can’t be used for ${shipped ? 'shipping' : 'a delivery'} yet.` : notForThen ? 'Your coupon can’t be used for this pickup time.' : 'Your coupon doesn’t come off this order.'}</span> You’d pay <span className="font-semibold">{priced.amount_due_text ?? priced.total_text}</span>.{notForThen ? ' Your coupon stays saved.' : ''}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={() => { if (askedFor !== null) agreeToTotal(businessId, askedFor); }} data-testid="coupon-out-agree" className="min-h-11 rounded-lg bg-violet-600 px-4 font-semibold text-white hover:bg-violet-700">Agree to {priced.amount_due_text ?? priced.total_text}</button>
                {bringing && notForThen && <button type="button" onClick={() => delivery.choose('pickup')} className="min-h-11 rounded-lg border border-app-border bg-app-surface px-4 font-semibold text-app-text hover:bg-app-hover">Pick it up instead</button>}
                {!closedNow && !bringing && notForThen && <button type="button" onClick={() => { setLater(false); setPickup(businessId, null); setSlotProblem(null); }} className="min-h-11 rounded-lg border border-app-border bg-app-surface px-4 font-semibold text-app-text hover:bg-app-hover">Pick up as soon as possible</button>}
              </div>
            </div>
          )}
          {cancelLine}
          {/* While it waits it is pale, and its words, which say what to do first, stay readable: as on the phones. */}
          <button type="button" disabled={!canPlace} onClick={() => void place()} data-testid="place-order"
            className="flex min-h-[48px] w-full items-center justify-center rounded-xl bg-violet-600 px-4 py-2 text-center text-sm font-bold text-white enabled:hover:bg-violet-700 disabled:bg-violet-600/25 disabled:text-app-text">
            {busy ? 'One moment…' : button}
          </button>
          {/* Until a pickup time is chosen it isn't known until when the shop would answer. */}
          {ready.length > 0 && !(scheduling && !slot) && !(bringing && !shipped && !delivery.time) && <p className="mt-2 text-center text-xs text-app-text-secondary">
            {priced?.before_you_pay ? priced.before_you_pay.bag
              : mode !== 'prepaid' ? `Nothing is charged online. ${businessName} confirms your order before making it.`
              // A reward that covers the whole order leaves no card to charge.
              : priced?.payment_required === false && !priced.gift_card?.applied ? `There’s nothing to pay. ${businessName} confirms your order before making it.`
                : `Your ${priced?.payment_required === false ? 'gift card' : 'card'} is charged only when ${businessName} accepts.`}
          </p>}
        </>
      ))}>
      {lines.length === 0 ? (
        <div className="py-16 text-center">
          <p className="text-sm font-semibold text-app-text">Your bag is empty</p>
          <p className="mt-1 text-sm text-app-text-secondary">Tap + Add on anything you’d like.</p>
          <button type="button" onClick={onClose} className="mt-4 rounded-lg border border-app-border px-4 py-2 text-sm font-semibold text-app-text hover:bg-app-hover">Back to the menu</button>
        </div>
      ) : (
        <div className="space-y-5">
          {changed ? (
            <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-app-text" data-testid="bag-price-changed">
              <p className="font-semibold">{changed.title}</p>
              {changed.line ? <p className="mt-0.5">{changed.line}</p> : null}
            </div>
          ) : null}
          {ways && ready.length > 0 && <HowYouGetIt options={ways} delivery={delivery} disabled={busy} onWay={goWay} />}
          {delivery.not && !bringing && ready.length > 0 && (
            <WhyNotDelivered not={delivery.not} option={wayThere} shop={businessName} pickupText={ways?.find((option) => option.mode === 'pickup')?.total_text ?? null} blockedNames={blocked.map((line) => line.name)}
              allBlocked={blocked.length === ready.length} otherHome={(homes?.length ?? 0) > 1} waitingHome={waitingHome} signInHref={signInHref} onSignIn={() => keepWay(businessId, wantedWay)}
              onMore={() => { keepWay(businessId, wantedWay); onClose(); }} onClose={delivery.forgetNot} onAnotherHome={() => choose(wantedWay)}
              onTakeOut={() => { for (const line of blocked) setQuantity(businessId, line.key, 0); choose(wantedWay); }}
              deliveryText={wantedWay === 'shipping' && brings?.available ? brings.total_text : null} onDeliver={() => goWay('local_delivery')} />
          )}
          {bringing && priced?.fulfillment && <FreeDeliveryLine fulfillment={priced.fulfillment} />}
          {bringing && ready.length > 0 && (homes?.length && !priced?.fulfillment?.reason && (priced?.fulfillment || delivery.address || previewFailed)
            ? <DeliverTo delivery={delivery} ships={shipped ? { leaves: priced?.fulfillment?.leaves_text ?? '' } : null} times={priced?.fulfillment?.times ?? []} homes={homes} waitingHome={waitingHome} name={String(me.data?.name ?? '').trim()} disabled={busy} />
            : homesRead.isError ? <p role="alert" className="rounded-xl border border-app-border p-3 text-sm text-app-text">We couldn’t load your homes. <button type="button" onClick={() => void homesRead.refetch()} className="font-semibold underline">Try again</button></p>
              : <div className="h-40 animate-pulse rounded-2xl bg-app-surface-sunken" aria-label={`Looking whether it can be ${shipped ? 'shipped' : 'delivered'}`} />)}
          {!bringing && <div className="space-y-1.5 text-sm">
            {/* Said once: below, as why the order can't go, when it is closed or paused. */}
            {!blocking.some((warning) => warning.code === 'STORE_PAUSED' || warning.code === 'STORE_CLOSED') && !(scheduling && (open.open || batches.length > 0)) && (
              open.open && location && location.is_open_now == null ? (
                <p className="flex items-start gap-2 text-app-text-secondary">
                  <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  Pickup hours are unavailable. Check with the shop before you go.
                </p>
              ) : (
                <p className={`flex items-start gap-2 font-medium ${open.open ? 'text-green-700' : 'text-amber-700'}`}><Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {open.text}</p>
              )
            )}
            {places.length > 1 && location && (
              <label className="flex items-center gap-2 font-medium text-app-text">
                <span className="shrink-0">Pick up at</span>
                <select value={location.id} disabled={busy} data-testid="bag-place" onChange={(e) => { setLocation(businessId, e.target.value); setSlotProblem(null); setMessage(null); }}
                  className="h-10 min-w-0 flex-1 rounded-lg border border-app-border bg-app-surface px-3 text-sm text-app-text">
                  {places.map((place) => <option key={place.id} value={place.id}>{placeName(place)}</option>)}
                </select>
              </label>
            )}
            {location && (
              <p className="flex items-start gap-2 text-app-text-secondary">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <span>{[location.is_home_based ? null : streetLine(location), [location.city, location.state].filter(Boolean).join(', ')].filter(Boolean).join(', ') || location.label}</span>
              </p>
            )}
            {!carSide && comeTo && (
              <p className="flex items-start gap-2 text-app-text-secondary"><Store className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> <span>{comeTo}</span></p>
            )}
          </div>}

          {blocking.map((warning) => (
            <p key={warning.code} role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-app-text" data-testid={`bag-warning-${warning.code}`}>
              {problemText(warning.code, warning.message, warning.details)}
              {warning.code === 'BUSINESS_CANNOT_RECEIVE' && pickupOk && mode === 'prepaid' && (
                <button type="button" onClick={() => setPicked('pay_at_pickup')} className="ml-1 font-semibold underline">Pay at pickup instead</button>
              )}
              {warning.code === 'STORE_CLOSED' && canSchedule && (
                <button type="button" onClick={() => setLater(true)} className="ml-1 font-semibold underline">Schedule a pickup</button>
              )}
            </p>
          ))}

          <ul className="divide-y divide-app-border-subtle" data-testid="bag-lines">
            {lines.map((line) => {
              const left = line.problem ? undefined : leftOf(line);
              // Two that share no time: either can be taken out.
              const parted = apart && batchState(line.item) === 'open';
              const problem = line.problem === 'sold_out' && line.item ? WHY_NOT_WORDS[whyNot(line.item) ?? 'sold_out'] : line.problem === 'sold_out' || left === 0 || left === null ? 'Sold out'
                : line.problem === 'gone' ? 'No longer on the menu'
                  : line.problem === 'not_here' ? `Not sold here. ${onlyAt(line.item?.sold_at_location_ids, places) ?? 'It’s sold at another location'}.`
                  : line.problem === 'options_changed' ? (line.optionOut ? `${line.optionOut} is sold out` : 'Its options changed')
                    : left !== undefined ? `Only ${left} left` : null;
              return (
                <li key={line.key} className={`flex items-start justify-between gap-3 py-3 ${problem || parted ? '-mx-2 rounded-lg bg-amber-50 px-2' : ''}`}>
                  <div className="min-w-0">
                    <p className="break-words text-sm font-semibold text-app-text">{line.name}</p>
                    {line.optionsText && <p className="text-xs text-app-text-secondary">{line.optionsText}</p>}
                    {batchState(line.item) === 'open' && !problem && !bringing && <p className="text-xs text-app-text-secondary" data-testid="bag-line-batch">{pickupLine(batchOf(line.item)!)}</p>}
                    {bigItem(line.itemId) && !problem && (
                      <p className="mt-0.5 text-xs text-app-text-secondary" data-testid="bag-line-big"><span className="font-semibold text-app-text">{bigItem(line.itemId)!.charge_text} more to ship this.</span> {businessName} charges it even when shipping is free. Picking it up costs nothing extra.</p>
                    )}
                    {line.note && <p className="text-xs italic text-app-text-secondary">“{line.note}”</p>}
                    {problem ? <p role="alert" className="mt-0.5 text-xs font-semibold text-amber-700">{problem}</p>
                      : line.cents != null && <p className="mt-0.5 text-sm tabular-nums text-app-text">{formatCents(line.cents)}</p>}
                  </div>
                  {line.problem || parted
                    ? <div className="flex shrink-0 flex-col items-stretch gap-2">
                      {line.problem === 'options_changed' && <button type="button" disabled={busy} aria-label={`Choose the options for ${line.name} again`} onClick={() => setAgain(line)} className="rounded-lg bg-violet-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-violet-700">Choose again</button>}
                      <button type="button" aria-label={`Take ${line.name} out of your bag`} onClick={() => setQuantity(businessId, line.key, 0)} className="rounded-lg border border-app-border px-3 py-1.5 text-sm font-semibold text-app-text hover:bg-app-hover">Take out</button>
                    </div>
                    : <Stepper value={line.quantity} min={0} label={line.name} disabled={busy} onChange={(quantity) => { setMessage(null); setQuantity(businessId, line.key, quantity); }} />}
                </li>
              );
            })}
          </ul>

          {ready.length > 0 && (
            <>
              {timeGone && (
                <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-app-text" data-testid="pickup-time-gone">
                  <p>The pickup time {pickup?.end === null ? 'from that link' : 'you chose'} isn’t offered any more.</p>
                  <button type="button" onClick={() => setPickup(businessId, null)} className="mt-2 font-semibold underline">Pick it up as soon as it’s ready</button>
                </div>
              )}
              {canSchedule && !apart && (
                <PickupTime closedNow={closedNow} noTimes={noTimes} scheduling={scheduling} slots={slots} times={times} pickup={held} problem={slotProblem ?? (pickup?.gone ? 'Choose your pickup time again.' : null)} disabled={busy}
                  onScheduling={(next) => { setLater(next); setSlotProblem(null); setMessage(null); if (!next) setPickup(businessId, null); }}
                  onPick={(next) => { setPickup(businessId, next && batches.length ? { ...next, batch: true } : next); setSlotProblem(null); setMessage(null); }} />
              )}
              {bringing ? null : parkAt ? <CarSideChoice parkAt={parkAt} chosen={toCar} disabled={busy} onChange={(next) => { setToCar(businessId, next); setMessage(null); }} />
                : toCar && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-app-text" data-testid="car-side-off">They don’t bring orders out to the car right now. <button type="button" onClick={() => { setToCar(businessId, false); setMessage(null); }} className="font-semibold underline">Pick it up inside</button></p>}
              {bringing && pickupOk && <p className="text-sm text-app-text-secondary">Pay at pickup isn’t offered for {shipped ? 'shipping' : 'delivery'}. You pay by card.</p>}
              {prepaidOk && pickupOk && !bringing && (
                <div>
                  <p className="mb-2 text-sm font-semibold text-app-text" id="bag-pay-how">How to pay</p>
                  <div role="radiogroup" aria-labelledby="bag-pay-how" className="grid grid-cols-2 gap-1 rounded-xl bg-app-surface-sunken p-1">
                    {([['prepaid', 'Card or wallet', CreditCard], ['pay_at_pickup', `At pickup (up to ${capText})`, Store]] as const).map(([key, label, Icon]) => (
                      <button key={key} type="button" role="radio" aria-checked={mode === key} disabled={busy} onClick={() => { setPicked(key); setMessage(null); }}
                        className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-2 text-center text-xs font-semibold sm:text-sm ${mode === key ? 'bg-app-surface text-app-text shadow-sm' : 'text-app-text-secondary hover:text-app-text'}`}>
                        <Icon className="h-4 w-4 shrink-0" aria-hidden /> {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {pickupProblem && (
                <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-app-text" data-testid="pickup-problem">
                  <p>{pickupProblem}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 font-semibold">
                    {needsVerifying(pickupWarning?.code ?? reason) && !phone.loading && !homeLoading && (hasHome ? [verifyHome, verifyPhone] : [verifyPhone, verifyHome])}
                    {prepaidOk && <button type="button" onClick={() => setPicked('prepaid')} className="underline">Pay by card</button>}
                  </div>
                </div>
              )}
              {mode === 'pay_at_pickup' && !pickupProblem && priced && (
                <p className="rounded-xl bg-app-surface-sunken p-3 text-sm text-app-text">No card needed now. Pay {priced.total_text} {carSide ? 'when they bring it out' : 'at the counter when you pick it up'}.</p>
              )}

              {mode === 'prepaid' && prepaidOk && !guest && priced?.loyalty && (
                <RewardRow loyalty={priced.loyalty} using={wantsReward && coupon === null} checking={!settled} hasCoupon={coupon !== null} disabled={busy} onChange={changeReward} />
              )}
              {mode === 'pay_at_pickup' && prepaidOk && !guest && (priced?.loyalty?.rewards_available ?? 0) > 0 && (
                <p className="text-sm text-app-text-secondary">You have a reward: {priced?.loyalty?.reward_text}. It comes off when you pay by card. <button type="button" onClick={() => setPicked('prepaid')} className="font-semibold text-violet-700 hover:underline">Pay by card</button></p>
              )}
              {mode === 'prepaid' && prepaidOk && (
                <CouponCard businessId={businessId} coupon={coupon} answer={priced?.coupon} checking={!settled} onChange={changeCoupon} />
              )}
              {mode === 'pay_at_pickup' && coupon && prepaidOk && (
                <p className="text-sm text-app-text-secondary">Your coupon comes off when you pay by card. <button type="button" onClick={() => setPicked('prepaid')} className="font-semibold text-violet-700 hover:underline">Pay by card</button></p>
              )}
              {mode === 'prepaid' && prepaidOk && priced?.gift_card !== undefined && (
                <GiftCardRow businessId={businessId} card={giftCard} answer={priced.gift_card} checking={!settled} signedIn={!guest} disabled={busy}
                  onChange={(next) => { setGiftCard(next); setMessage(null); }} />
              )}
              {!prepaidOk && !guest && <GiftCardsNotTaken businessId={businessId} />}
              {mode === 'prepaid' && prepaidOk && !shipped && <TipChips tip={tip} baseCents={base} onChange={setTip} disabled={busy} />}

              <div>
                <label htmlFor="bag-note" className="mb-1 block text-sm font-semibold text-app-text">Note for {businessName} <span className="font-normal text-app-text-secondary">(optional)</span></label>
                <textarea id="bag-note" rows={2} maxLength={300} value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} placeholder={scheduling || bringing ? 'Anything they should know' : 'I’ll be there in 15 minutes'}
                  className="w-full resize-none rounded-xl border border-app-border bg-app-surface px-3 py-2 text-base text-app-text sm:text-sm" />
              </div>

              {guest && mode === 'prepaid' && <GuestDetails value={person} onChange={setPerson} disabled={busy} signInHref={signInHref} nameRequired />}

              {priced ? (
                <>
                  {priced.returns && (
                    <div className="rounded-xl border border-app-border p-3 text-sm" data-testid="bag-returns">
                      <p className="font-semibold text-app-text">{priced.returns.title}</p>
                      <p className="mt-0.5 text-app-text-secondary">{priced.returns.line}</p>
                      {priced.returns.cant_line && <p className="mt-0.5 text-app-text-secondary">{priced.returns.cant_line}</p>}
                    </div>
                  )}
                  <PriceLines priced={priced} couponLabel={priced.coupon?.applied ? priced.coupon.label : null} reward={priced.loyalty?.applied} feeLine className={settled ? '' : 'opacity-60'}
                    giftCard={priced.gift_card?.applied ? { last4: priced.gift_card.last4, appliedText: priced.gift_card.applied_text, dueLabel: 'Left to pay', dueText: priced.amount_due_text ?? priced.total_text } : null} />
                  {!guest && <EarnsLine loyalty={priced.loyalty} />}
                </>
              ) : signedIn && me.isError ? (
                <button type="button" onClick={() => void me.refetch()} className="min-h-[44px] text-sm font-semibold text-violet-700 hover:underline dark:text-violet-300" data-testid="bag-account-retry">We couldn’t check your account. Try again</button>
              ) : previewFailed && bringing && addressFieldOf(preview.error) !== null ? (
                <p className="text-sm text-app-text-secondary">Put right what’s marked above to see your total.</p>
              ) : previewFailed ? (
                <div role="alert" className="rounded-xl border border-app-border p-3 text-sm text-app-text">
                  <p>{orderProblem(preview.error).text}</p>
                  <button type="button" onClick={() => void preview.refetch()} className="mt-1 font-semibold underline">Try again</button>
                </div>
              ) : <div className="h-24 animate-pulse rounded-xl bg-app-surface-sunken" aria-label="Getting your total" />}
            </>
          )}
        </div>
      )}
      {again && againItem && store && (
        <OptionsSheet key={again.key} item={againItem} store={store} before={again} onClose={() => setAgain(null)}
          onAdd={(quantity, optionIds, words) => { changeLine(businessId, again.key, { quantity, optionIds, note: words }); setMessage(null); setAgain(null); }} />
      )}
    </Drawer>
  );
}
