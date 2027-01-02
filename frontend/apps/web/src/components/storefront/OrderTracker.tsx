'use client';

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { chatFromHere } from '@/lib/chatReturn';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Check, MapPin, MessageCircle, RotateCcw, Store } from 'lucide-react';
import { businesses, getAuthToken, storefrontOrders } from '@pantopus/api';
import type { BuyerOrder, GuestOrderAnswer } from '@pantopus/api/endpoints/storefrontOrders';
import { MY_CARDS_KEY, MY_GIFT_CARDS_KEY } from '@/components/loyalty/useRewards';
import GuestReceiptActions from '@/components/money/GuestReceiptActions';
import MapsButton from '@/components/map/MapsMenu';
import StarPicker from '@/components/reviews/StarPicker';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { useSocketConnected } from '@/hooks/useSocket';
import { activityHref } from '@/lib/activityHub';
import { authPageHref } from '@/lib/auth-utils';
import { dropPurchase, keepPurchase, keptPurchase } from '@/lib/guestPurchase';
import OrderReturn, { isQuietReturn } from '@/components/orderHelp/OrderReturn';
import OrderHelp, { reportsItems } from '@/components/orderHelp/OrderHelp';
import ReorderReminder from './ReorderReminder';
import { asMyself } from './asMyself';
import FindMyOrder from './FindMyOrder';
import GuestOrderGate from './GuestOrderGate';
import { reorder } from './bag';
import CarSide from './CarSide';
import { became, finishBag, letGoOf, unfinishedCheckout } from './lastCheckout';
import DeliveryCard from './DeliveryCard';
import ShippingCard, { shippingSaid } from './ShippingCard';
import { badgeOf, closedNote, headline, holdText, paidLine, STATUS_TONE, stepsOf, sentOf } from './orderWords';
import PriceLines from './PriceLines';
import { clockTime, orderProblem, otherZone } from './storeWords';
import { CLOSED, ORDERS_KEY, useOrderStatusEvents } from './useOrders';

const ReviewSheet = dynamic(() => import('@/components/reviews/ReviewSheet'), { ssr: false });

/** A guest's receipt link carries 43 characters; an order's own id is a 36-character UUID. */
const isToken = (value: string) => /^[A-Za-z0-9_-]{43}$/.test(value);

/**
 * An order, for the person who placed it: the number to show at the counter, where it is now (live), what is in it, and
 * what they can do. `id` is the order's, or a guest's receipt link, which opens it without an account: how far it is, and the
 * rest once they confirm the email they ordered with (GuestOrderGate).
 */
export default function OrderTracker({ id }: { id: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const connected = useSocketConnected();
  useOrderStatusEvents();

  // A guest's key to this order: from the link in their email, or kept in this tab since they placed it.
  const [guest, setGuest] = useState<{ token: string; email: string; proof?: string; until?: number } | null>(null);
  // The order's own id once it turned out to be saved to the account signed in here: it is read as theirs from then on.
  const [owned, setOwned] = useState<string | null>(null);
  const [looked, setLooked] = useState(false);
  /** Where a delivery's address stands while it is being changed: up with the order, or below what can be done. */
  const [held, setHeld] = useState<boolean | null>(null);
  const [reporting, setReporting] = useState(0);
  const [asking, setAsking] = useState(0);
  const [writing, setWriting] = useState<{ about?: string } | null>(null);
  useEffect(() => {
    if (isToken(id)) setGuest({ token: id, email: '' });
    else {
      const kept = keptPurchase(`order:${id}`);
      if (kept?.receiptToken) setGuest({ token: kept.receiptToken, email: kept.email, proof: kept.proof, until: kept.proofUntil });
    }
    setLooked(true);
  }, [id]);

  // A proof is part of what is asked: what was answered without it (or with one that ran out) is another answer.
  const keyFor = (proof?: string) => [...ORDERS_KEY, 'one', id, !guest ? 'mine' : proof ? `proven:${proof.slice(-12)}` : 'guest'];
  const key = keyFor(guest?.proof);
  const read = useQuery({
    queryKey: key,
    queryFn: async (): Promise<GuestOrderAnswer> =>
      guest ? storefrontOrders.openGuestOrder(guest.token, guest.proof) : asMyself(() => storefrontOrders.getOrder(owned ?? id)),
    enabled: looked && (Boolean(guest) || getAuthToken() !== null),
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: true,
    // Signed in, changes arrive over the socket; this is the safety net, and all a guest has.
    refetchInterval: (query) => {
      const status = query.state.data?.order.status;
      if (!status) return false;
      // Over, but its card isn't settled yet: this page says when it is. A guest's is asked for now and then all the same, as their
      // check can be ended early.
      const answer = query.state.data;
      const settling = answer && !answer.needs_proof && ['releasing', 'paid'].includes(answer.order.payment_state ?? '') && status !== 'completed' && status !== 'no_show';
      // Something on its way back: the shop answers, or says it has it.
      const returning = answer && !answer.needs_proof && ['asked', 'accepted', 'sent', 'refunding'].includes(answer.order.returns?.state ?? '');
      if (CLOSED.has(status)) return settling || returning ? 20_000 : guest?.proof ? 60_000 : false;
      // A guest's read is a POST from a network others share: asked half as often.
      return guest ? 20_000 : !connected ? 10_000 : 60_000;
    },
  });
  const answer = read.data;
  const outline = answer?.needs_proof ? answer.order : null;
  const order = answer && !answer.needs_proof ? answer.order : undefined;
  const either = order ?? outline;

  // The link's token leaves the address bar (and this tab keeps it), so a copied address opens nothing.
  useEffect(() => {
    if (!either || !guest || !isToken(id)) return;
    // The same order kept in this tab already has its proof, and the email it was placed with.
    const kept = keptPurchase(`order:${either.id}`);
    if (kept?.receiptToken === guest.token) {
      if (kept.proof && !guest.proof) setGuest({ token: guest.token, email: kept.email, proof: kept.proof, until: kept.proofUntil });
    } else keepPurchase(`order:${either.id}`, { requestId: either.id, what: either.id, email: '', name: '', receiptToken: guest.token });
    window.history.replaceState(window.history.state, '', `/order/${either.id}`);
  }, [either, guest, id]);

  // The proof ran out, or the server no longer takes it: what it opened leaves the screen, a finished order's too.
  const provenBy = guest?.proof;
  const provenUntil = guest?.until;
  const refused = Boolean(outline && provenBy);
  const knownId = either?.id;
  useEffect(() => {
    if (!provenBy || !knownId) return undefined;
    const end = () => {
      const kept = keptPurchase(`order:${knownId}`);
      if (kept?.proof === provenBy) keepPurchase(`order:${knownId}`, { ...kept, proof: undefined, proofUntil: undefined });
      setGuest((was) => (was?.proof === provenBy ? { token: was.token, email: was.email } : was));
      queryClient.removeQueries({ queryKey: [...ORDERS_KEY, 'one', id, `proven:${provenBy.slice(-12)}`] });
    };
    if (refused) { end(); return undefined; }
    if (!provenUntil) return undefined;
    const look = () => { if (Date.now() >= provenUntil) end(); };
    const timer = setTimeout(end, Math.max(0, provenUntil - Date.now()));
    // A tab that slept: its timers stood still.
    document.addEventListener('visibilitychange', look);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', look); };
  }, [provenBy, provenUntil, refused, knownId, id, queryClient]);

  // Saved to an account, and that account is signed in here: opened as theirs, and nothing of the guest's stays in this tab.
  const savedId = outline && guest && answer?.claimed ? outline.id : null;
  useEffect(() => {
    if (!savedId || getAuthToken() === null) return;
    asMyself(() => storefrontOrders.getOrder(savedId)).then(() => {
      dropPurchase(`order:${savedId}`);
      setOwned(savedId);
      setGuest(null);
      queryClient.removeQueries({ queryKey: [...ORDERS_KEY, 'one', id] });
    }, () => undefined);
  }, [savedId, id, queryClient]);

  // A bank's page came back here, or the tab closed between the card and the answer: the server asks Stripe once more.
  const asked = useRef(false);
  const [checking, setChecking] = useState(false);
  const businessId = either?.business.id;
  const pending = either?.status === 'pending_payment';
  const orderId = either?.id;
  useEffect(() => {
    if (!pending || !orderId || !businessId || asked.current) return;
    asked.current = true;
    setChecking(true);
    asMyself(() => storefrontOrders.confirmOrderAuth(orderId, guest?.token)).then(() => {
      finishBag(businessId, orderId);
      void queryClient.invalidateQueries({ queryKey: MY_CARDS_KEY });
      void queryClient.invalidateQueries({ queryKey: MY_GIFT_CARDS_KEY });
    }, () => undefined).finally(() => {
      setChecking(false);
      // Stripe's own words in the address are for this moment only.
      if (window.location.search) window.history.replaceState(window.history.state, '', window.location.pathname);
      void queryClient.invalidateQueries({ queryKey: ORDERS_KEY });
    });
  }, [pending, orderId, businessId, guest, queryClient]);
  // Stripe can tell the server first: this tab's checkout was already sent when its page opened, so its bag is done with.
  const sent = Boolean(either?.placed_at);
  useEffect(() => {
    if (!sent || !orderId || !businessId || unfinishedCheckout(businessId) !== orderId) return;
    finishBag(businessId, orderId);
  }, [sent, orderId, businessId]);

  // It ended with nothing left on a card, and they have seen so: the bag it was started from may begin another.
  const nothingLeft = order ? became(order) === 'over' : false;
  useEffect(() => { if (nothingLeft && orderId && businessId) letGoOf(businessId, orderId, false); }, [nothingLeft, orderId, businessId]);

  const [busy, setBusy] = useState<'cancel' | 'message' | 'code' | null>(null);
  const [stars, setStars] = useState(0);

  if (!looked || (read.isPending && read.fetchStatus !== 'idle')) {
    return <div className="flex min-h-[50vh] items-center justify-center" aria-label="Loading"><div className="h-8 w-8 animate-spin rounded-full border-2 border-violet-600 border-t-transparent" /></div>;
  }
  if (outline && guest && !pending) {
    return <GuestOrderGate order={outline} token={guest.token} email={guest.email} claimed={Boolean(answer?.claimed)}
      onOpen={(proof, until, whole) => {
        const kept = keptPurchase(`order:${outline.id}`);
        keepPurchase(`order:${outline.id}`, { requestId: outline.id, what: outline.id, email: '', name: '', ...kept, receiptToken: guest.token, proof, proofUntil: until });
        // Shown at once; asked again with the proof, it also carries what saves the order to an account.
        queryClient.setQueryData(keyFor(proof), { order: whole });
        setGuest({ ...guest, proof, until });
      }} />;
  }
  if (outline) return <UnpaidOrder name={outline.business.name} username={outline.business.username} checking={checking} />;
  if (!order) {
    const problem = read.error ? orderProblem(read.error) : null;
    const missing = !problem || problem.status === 404 || problem.status === 401;
    return (
      <div className="py-16 text-center" role="alert" data-testid="order-missing">
        <p className="text-base font-semibold text-app-text">{missing ? 'We couldn’t open this order' : 'This order didn’t load'}</p>
        <p className="mx-auto mt-1 max-w-sm text-sm text-app-text-secondary">
          {!missing ? problem?.text : getAuthToken() === null ? 'Sign in to the account you ordered with, or open the link in your email.' : 'It may belong to another account. If you ordered without one, open the link in your receipt email.'}
        </p>
        {!missing ? <button type="button" onClick={() => void read.refetch()} className="mt-4 rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700">Try again</button>
          : getAuthToken() === null ? <Link href={authPageHref('/login', isToken(id) ? '/app/orders' : `/order/${id}`)} className="mt-4 inline-block rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700">Sign in</Link>
            : <Link href={activityHref('orders')} className="mt-4 inline-block rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700">Orders, bookings &amp; rewards</Link>}
        {missing && getAuthToken() === null && <div className="mx-auto mt-8 max-w-md"><FindMyOrder /></div>}
      </div>
    );
  }

  const shop = order.business;
  const shopPage = shop.username ? `/b/${encodeURIComponent(shop.username)}` : null;
  // Brought by the shop, or sent by a carrier: nothing here is about a counter then.
  const comes = sentOf(order);
  const { steps, at: step = -1 } = stepsOf(order);
  const over = closedNote(order);
  // Something is wrong with it, or late: what they can do comes before where it goes.
  const wants = Boolean(comes?.line) && !comes?.is_called_off;
  const low = held ?? wants;
  const onMissing = !guest && reportsItems(order) ? () => setReporting((count) => count + 1) : undefined;
  const zone = otherZone(order.pickup_timezone, order.scheduled_for_at);
  const deadline = order.status === 'placed' ? clockTime(order.accept_deadline_at) : null;
  const directions = shop.latitude != null && shop.longitude != null ? { latitude: shop.latitude, longitude: shop.longitude, name: shop.name } : null;

  const cancel = async () => {
    if (!(await confirmStore.open({
      title: `Cancel order ${order.order_number}?`,
      description: order.payment_mode === 'prepaid' ? holdText(order, 'right away') : undefined,
      confirmLabel: 'Cancel order', cancelLabel: 'Keep it', variant: 'destructive',
    }))) return;
    setBusy('cancel');
    try {
      await asMyself(() => storefrontOrders.cancelOrder(order.id, guest?.token, guest?.proof));
    } catch (error) {
      const problem = orderProblem(error);
      // The business answered first: the page shows what it is now.
      toast.error(problem.code === 'ORDER_ALREADY_CLOSED' ? `${shop.name} already answered this order.` : problem.text);
    } finally {
      // Calling it off gives back the reward or the gift card's money it used.
      void queryClient.invalidateQueries({ queryKey: MY_CARDS_KEY });
      void queryClient.invalidateQueries({ queryKey: MY_GIFT_CARDS_KEY });
      await queryClient.invalidateQueries({ queryKey: ORDERS_KEY });
      setBusy(null);
    }
  };
  const renewCode = async () => {
    setBusy('code');
    try {
      await asMyself(() => storefrontOrders.newPickupCode(order.id, guest?.token, guest?.proof));
      toast.success('Your new code is ready. The one before no longer works.');
    } catch (error) {
      toast.error(orderProblem(error).text);
    } finally {
      await queryClient.invalidateQueries({ queryKey: ORDERS_KEY });
      setBusy(null);
    }
  };
  const message = async () => {
    setBusy('message');
    try {
      const room = await businesses.startBusinessInquiry(shop.id, `Order ${order.order_number}`, null);
      router.push(chatFromHere(`/app/chat/${room.roomId}?start=${encodeURIComponent(`About order ${order.order_number}: `)}`));
    } catch (error) {
      toast.error(orderProblem(error).text);
      setBusy(null);
    }
  };
  const again = () => {
    reorder(order);
    if (shopPage) router.push(`${shopPage}?bag=1`);
  };
  const action = 'inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50';
  const returned = (mine: NonNullable<BuyerOrder['returns']>) => (
    <OrderReturn key={`return-${order.id}`} order={order} mine={mine} onWrite={order.help ? (about) => setWriting({ about }) : undefined}
      onOrder={(now) => { void queryClient.cancelQueries({ queryKey: key }); queryClient.setQueryData(key, (was: { order: BuyerOrder } | undefined) => ({ ...was, order: now })); needsYouChanged(queryClient); }}
      onAgain={async () => { const { data, isError } = await read.refetch(); return isError || !data || data.needs_proof ? undefined : data.order; }} />
  );

  return (
    <div className="space-y-4" data-testid="order-tracker" data-status={order.status}>
      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-app-business-bg text-app-business" aria-hidden>
          {shop.logo_url
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={shop.logo_url} alt="" className="h-full w-full object-cover" />
            : <Store className="h-5 w-5" />}
        </span>
        <div className="min-w-0 flex-1">
          {shopPage ? <Link href={shopPage} className="block truncate font-semibold text-app-text hover:underline">{shop.name}</Link> : <p className="truncate font-semibold text-app-text">{shop.name}</p>}
          {shop.location_address && <p className="truncate text-sm text-app-text-secondary">{shop.location_address}</p>}
        </div>
      </div>

      {pending ? (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5" role="status" data-testid="order-unpaid">
          <h1 className="text-base font-semibold text-app-text">{checking ? 'Checking your card…' : 'This order hasn’t been sent yet'}</h1>
          {!checking && (
            <>
              <p className="mt-1 text-sm text-app-text">Your card wasn’t authorized, so {shop.name} hasn’t seen it and nothing was charged.</p>
              <div className="mt-4 flex flex-wrap gap-2">
                {shopPage && <Link href={`${shopPage}?bag=1`} className="inline-flex h-11 items-center rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700">Back to your bag</Link>}
                {order.can_cancel && <button type="button" onClick={() => void cancel()} disabled={busy !== null} className={action}>Cancel</button>}
              </div>
            </>
          )}
        </section>
      ) : (
        <section className="rounded-2xl border border-violet-200 bg-app-business-bg p-5" data-testid="pickup-pass">
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
            <div className="min-w-0">
              {!over && order.status !== 'completed' && !order.pickup_code_required && !comes && <p className="text-xs font-semibold uppercase tracking-wide text-app-text-secondary">{order.car_side ? 'They bring it to your car' : 'Show at the counter'}</p>}
              {/* Nobody asks for the number at the door: where it is comes first. */}
              {comes ? (
                <>
                  <p className="text-sm font-medium text-app-text-secondary">Order {order.order_number} · {paidLine(order)}{order.payment_state === 'partially_refunded' ? '' : ` · ${order.total_text}`}</p>
                  <h1 className="text-3xl font-extrabold tracking-tight text-app-business"><span role="status" aria-live="polite" data-testid="order-headline">{order.status === 'placed' ? headline(order) : badgeOf(order).text}</span></h1>
                </>
              ) : <h1 className="text-3xl font-extrabold tracking-tight text-app-business">Order {order.order_number}</h1>}
            </div>
            {!comes && (
              <div className="text-right">
                <p className="text-xs font-medium text-app-text-secondary">{paidLine(order)}</p>
                <p className="text-xl font-bold tabular-nums text-app-text">{order.total_text}</p>
              </div>
            )}
          </div>
          {!comes && <p className={`mt-3 inline-block rounded-full px-3 py-1 text-sm font-semibold ${(order.pickup_proof !== 'unconfirmed' && STATUS_TONE[order.status]) || 'bg-app-surface text-app-text'}`} role="status" aria-live="polite" data-testid="order-headline">{headline(order)}</p>}
          {comes && !over && <DeliveryLines order={order} now={new Date()} />}
          {order.receipt_line && !comes && <p className="mt-3 text-sm text-app-text" data-testid="order-receipt-line">{order.receipt_line}</p>}
          {order.scheduled_pickup_text && !over && order.status !== 'completed' && comes?.state !== 'back' && (
            <p className="mt-3 flex items-start gap-2 text-sm text-app-text" data-testid="order-scheduled">
              <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-app-business" aria-hidden />
              <span>{comes ? 'Planned for' : 'Pickup time:'} <span className="font-semibold">{order.scheduled_pickup_text}</span>{zone && ` (${zone}, where the business is)`}</span>
            </p>
          )}
          {over ? <p className="mt-3 text-sm text-app-text">{over}</p> : comes?.is_called_off || order.delivery?.how === 'collected' ? null : (
            <ol className="mt-4 grid grid-cols-4 gap-1.5" aria-label="Where your order is">
              {steps.map((label, index) => {
                const done = step > index;
                const now = step === index;
                return (
                  <li key={label} aria-current={now ? 'step' : undefined} className={`text-center text-xs font-semibold ${done || now ? 'text-app-text' : 'text-app-text-muted'}`}>
                    <span className={`mb-1.5 block h-1.5 rounded-full ${done ? 'bg-green-600' : now ? 'bg-violet-600' : 'bg-app-border'}`} aria-hidden />
                    <span className="inline-flex items-center gap-1">{done && !comes && <Check className="h-3 w-3 text-green-600" strokeWidth={3} aria-hidden />}{label}</span>
                  </li>
                );
              })}
            </ol>
          )}
          {order.pickup_code_required && ['accepted', 'preparing'].includes(order.status) && <p className="mt-3 text-sm text-app-text-secondary">Your pickup code shows here once it’s ready.</p>}
          {deadline && (
            <p className="mt-3 text-sm text-app-text-secondary">
              {shop.name} has until {deadline} to accept. {order.payment_mode === 'prepaid' ? `If it can’t, ${holdText(order).replace(/^Your/, 'your')}` : 'You’ll hear as soon as it does.'}{guest ? ' Keep this page open, or watch your email.' : ''}
            </p>
          )}
        </section>
      )}

      {order.car_side && !pending && (
        <CarSide key={`car-${order.id}`} order={order} guest={guest} onStale={() => void queryClient.invalidateQueries({ queryKey: ORDERS_KEY })}
          onOrder={(now) => { void queryClient.cancelQueries({ queryKey: key }); queryClient.setQueryData(key, (was: { order: BuyerOrder } | undefined) => ({ ...was, order: now })); }} />
      )}

      {order.shipping && (
        <ShippingCard key={`ship-${order.id}`} order={order} guest={guest} onHelp={!guest && order.help?.reasons.length ? () => setAsking((count) => count + 1) : undefined} onStale={() => void queryClient.invalidateQueries({ queryKey: ORDERS_KEY })}
          onOrder={(now) => { void queryClient.cancelQueries({ queryKey: key }); queryClient.setQueryData(key, (was: { order: BuyerOrder } | undefined) => ({ ...was, order: now })); void queryClient.invalidateQueries({ queryKey: ORDERS_KEY }); }} />
      )}

      {comes && !low && <DeliveryCard order={order} guest={guest} onChanging={(open) => setHeld(open ? false : null)} onMissing={onMissing} />}

      {order.pickup_code && (
        <section className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl border border-app-border bg-app-surface p-5" data-testid="pickup-code">
          <div className="min-w-0 flex-1 basis-40">
            <h2 className="text-base font-semibold text-app-text">Your pickup code</h2>
            <p className="mt-0.5 text-sm text-app-text-secondary">Say it when you collect. The shop types it in.</p>
          </div>
          <p className="text-4xl font-extrabold tracking-[0.2em] tabular-nums text-app-text" aria-label={`Pickup code ${order.pickup_code.split('').join(' ')}`}>{order.pickup_code}</p>
          <button type="button" onClick={() => void renewCode()} disabled={busy !== null} className="min-h-11 w-full text-left text-sm font-semibold text-violet-700 hover:underline disabled:opacity-50">{busy === 'code' ? 'Getting a new code…' : 'Did someone else see it? Get a new code'}</button>
        </section>
      )}

      {order.status === 'completed' && order.can_review && order.review && (
        <section className="rounded-2xl border border-app-border bg-app-surface p-5 text-center" data-testid="order-review">
          <p className="font-semibold text-app-text">{order.review.prompt}</p>
          <div className="mt-2 flex justify-center"><StarPicker value={stars} size={30} label={order.review.prompt} onChange={setStars} /></div>
          {order.review.paid_customer && <p className="mt-2 text-xs text-app-text-secondary">Your review is marked “Paid customer”.</p>}
        </section>
      )}

      {((directions && !comes) || (guest && wants) || getAuthToken() !== null || order.can_cancel || CLOSED.has(order.status)) && !pending && (
        <div className="flex flex-wrap gap-2">
          {CLOSED.has(order.status) && shopPage && (
            <button type="button" onClick={again} data-testid="order-again" className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700"><RotateCcw className="h-4 w-4" aria-hidden /> Order again</button>
          )}
          {directions && !comes && !CLOSED.has(order.status) && <MapsButton place={directions} className={action}><MapPin className="h-4 w-4" aria-hidden /> Directions</MapsButton>}
          {getAuthToken() !== null && <button type="button" onClick={() => void message()} disabled={busy !== null} className={action}><MessageCircle className="h-4 w-4" aria-hidden /> {busy === 'message' ? 'Opening…' : 'Message'}</button>}
          {guest && wants && shopPage && <Link href={shopPage} className={action} data-testid="reach-shop"><Store className="h-4 w-4" aria-hidden /> How to reach {shop.name}</Link>}
          {order.can_cancel && <button type="button" onClick={() => void cancel()} disabled={busy !== null} data-testid="order-cancel" className={`${action} text-red-600`}>{busy === 'cancel' ? 'Cancelling…' : 'Cancel order'}</button>}
        </div>
      )}

      {order.status === 'completed' && !guest && getAuthToken() !== null && <ReorderReminder key={order.id} orderId={order.id} pickedUpAt={order.completed_at} zone={order.pickup_timezone} />}

      {order.returns && !guest && !isQuietReturn(order.returns) && returned(order.returns)}
      {order.help && !guest && (
        <OrderHelp key={`help-${order.id}`} order={order} reporting={reporting} asking={asking} writing={writing} onOrder={(now) => { void queryClient.cancelQueries({ queryKey: key }); queryClient.setQueryData(key, (was: { order: BuyerOrder } | undefined) => ({ ...was, order: now })); needsYouChanged(queryClient); }}
          onAgain={async () => { const { data, isError } = await read.refetch(); return isError || !data || data.needs_proof ? undefined : data.order; }} />
      )}

      {order.returns && !guest && isQuietReturn(order.returns) && returned(order.returns)}

      {comes && low && <DeliveryCard order={order} guest={guest} onChanging={(open) => setHeld(open ? true : null)} onMissing={onMissing} />}

      <section className="rounded-2xl border border-app-border bg-app-surface p-5">
        {shop.pickup_instructions && !order.shipping && !order.car_side && !CLOSED.has(order.status) && (
          <p className="mb-4 rounded-xl bg-app-surface-sunken p-3 text-sm text-app-text"><span className="font-semibold">Pickup:</span> {shop.pickup_instructions}</p>
        )}
        {shop.pickup_instructions && !order.shipping && !order.car_side && !shop.location_address && !CLOSED.has(order.status) && !pending && (
          <p className="-mt-2 mb-4 text-sm text-app-text-secondary">{shop.name} keeps its street private. {getAuthToken() !== null ? 'If you need it, send a message to ask.' : 'If you need it, its page says how to reach it.'}</p>
        )}
        {/* A business that works from a home keeps its address to itself. */}
        {!comes && !shop.pickup_instructions && !shop.location_address && !CLOSED.has(order.status) && !pending && (
          <p className="mb-4 rounded-xl bg-app-surface-sunken p-3 text-sm text-app-text">{shop.name} hasn’t said where to pick this up. {getAuthToken() !== null ? 'Send a message to ask.' : 'Its page says how to reach it.'}</p>
        )}
        <h2 className="mb-2 text-sm font-semibold text-app-text">What you ordered</h2>
        <ul className="divide-y divide-app-border-subtle">
          {order.items.map((line) => (
            <li key={line.id} className="flex items-start justify-between gap-3 py-2 text-sm">
              <span className="min-w-0 text-app-text">
                <span className="font-semibold">{line.quantity}×</span> {line.name}
                {line.modifiers_summary && <span className="block text-xs text-app-text-secondary">{line.modifiers_summary}</span>}
                {line.item_note && <span className="block text-xs italic text-app-text-secondary">“{line.item_note}”</span>}
              </span>
              <span className="shrink-0 tabular-nums text-app-text">{line.line_total_text}</span>
            </li>
          ))}
        </ul>
        {order.customer_note && <p className="mt-2 text-sm text-app-text-secondary">Your note: “{order.customer_note}”</p>}
        <PriceLines priced={order} reward={order.loyalty_reward_applied} giftCard={order.gift_card ? { last4: order.gift_card.last4, appliedText: order.gift_card.applied_text, refundedText: order.gift_card.refund_text ? order.gift_card.refunded_text : null, dueLabel: 'On your card', dueText: order.amount_due_text ?? order.total_text } : null}
          refundedText={order.refunded_cents ? order.refunded_text : null} returned={order.refund} className="mt-3 border-t border-app-border-subtle pt-2" />
        {/* Its own card above says the same, with what can be done about it. */}
        {order.refund?.note && !order.help?.title && <p className="mt-2 text-sm font-semibold text-app-text" data-testid="order-returned-note">{order.refund.note}</p>}
        {order.gift_card?.refund_text && (order.refunded_cents ?? 0) < order.total_cents && <p className="mt-2 text-sm text-app-text-secondary" data-testid="order-gift-refund">{order.gift_card.refund_text}</p>}
        {order.paid_with && <p className="mt-2 text-sm text-app-text-secondary" data-testid="order-paid-with">{order.paid_with}</p>}
      </section>

      {/* A receipt, and an order to save, once the card was charged. */}
      {guest && ['paid', 'partially_refunded', 'refunded'].includes(order.payment_state ?? '') && <GuestReceiptActions receiptToken={guest.token} claimToken={answer && !answer.needs_proof ? answer.claim_token : undefined} pdf={false} saveText="Keep this order with your others, and review the business as a paying customer." />}

      {stars > 0 && order.review && (
        <ReviewSheet businessId={shop.id} stars={stars} onClose={() => setStars(0)} onPosted={() => void queryClient.invalidateQueries({ queryKey: ORDERS_KEY })}
          opening={{ source: 'order', post: order.review.post, prompt: order.review.prompt, detail_text: `Order ${order.order_number}`, happened_at: order.completed_at ?? '', closes_at: '', paid_customer: order.review.paid_customer }} />
      )}
    </div>
  );
}

/** What to know about a delivery now: since when it is on its way, how it was delivered, or what the server says to do. */
function DeliveryLines({ order, now }: { order: BuyerOrder; now: Date }) {
  const { delivery, shipping } = order;
  if (shipping) {
    const words = shippingSaid(order);
    return (
      <>
        {words && <p className="mt-2 text-sm text-app-text" data-testid="delivery-said">{words}</p>}
        {shipping.line && <p className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm font-medium text-app-text" role="status" data-testid="delivery-line">{shipping.line}</p>}
      </>
    );
  }
  if (!delivery) return null;
  const at = (iso: string | null) => clockTime(iso, now);
  const said = order.status === 'completed' ? [delivery.how_text, at(delivery.delivered_at)].filter(Boolean).join(' at ')
    : delivery.is_called_off ? null : delivery.state === 'out' ? `It left ${order.business.name}${at(delivery.left_at) ? ` at ${at(delivery.left_at)}` : ''}.`
      : delivery.state === 'back' && !delivery.is_called_off && at(delivery.back_at) ? `${order.business.name} tried at ${at(delivery.back_at)}.`
      : delivery.state !== 'back' && !delivery.line && order.status !== 'placed' ? `${order.business.name} brings it to you. You’ll hear when it leaves.` : null;
  return (
    <>
      {said && <p className="mt-2 text-sm text-app-text" data-testid="delivery-said">{said}</p>}
      {delivery.line && <p className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm font-medium text-app-text" role="status" data-testid="delivery-line">{delivery.line}</p>}
    </>
  );
}

/** A guest's checkout whose card was never authorized: nothing was sent, so there is nothing to prove. */
function UnpaidOrder({ name, username, checking }: { name: string; username: string | null; checking: boolean }) {
  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5" role="status" data-testid="order-unpaid">
      <h1 className="text-base font-semibold text-app-text">{checking ? 'Checking your card…' : 'This order hasn’t been sent yet'}</h1>
      {!checking && (
        <>
          <p className="mt-1 text-sm text-app-text">Your card wasn’t authorized, so {name} hasn’t seen it and nothing was charged.</p>
          {username && <Link href={`/b/${encodeURIComponent(username)}?bag=1`} className="mt-4 inline-flex h-11 items-center rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700">Back to your bag</Link>}
        </>
      )}
    </section>
  );
}
