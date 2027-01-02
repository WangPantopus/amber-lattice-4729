'use client';

import { Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ArrowLeft, CalendarCheck, ChevronRight, FileText, Gift, Ticket, Users } from 'lucide-react';
import { getAuthToken, storefrontOrders } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { TRANSACTIONS_KEY } from '@/components/money/useToPay';
import { useChosenInSight } from '@/hooks/useChosenInSight';
import { useSocketEvent } from '@/hooks/useSocket';
import { isLaunchCutPath, webFeatureFlags } from '@/lib/featureFlags';
import { ACTIVITY_TABS, activityHref, isActivityTab, type ActivityTab, type HistoryView } from '@/lib/activityHub';
import { requestQuoteIds, useMyDispatches } from '@/lib/dispatch';
import MyDispatches, { FinishedDispatches } from '@/components/dispatch/MyDispatches';
import MyThings from '@/components/dispatch/goods/MyThings';
import { ORDERS_KEY } from '@/components/storefront/useOrders';
import { HEADING, More, reviewAsks, rowsOf, Spinner, TransactionRow, useTransactions, type Item } from './transactions';
import OrdersList, { OrderRow, useMyOrdersList } from './OrdersList';
import RewardsList from './RewardsList';
import WarmEmpty from './WarmEmpty';
import { useActiveSummary } from './useActiveSummary';

const ReviewSheet = dynamic(() => import('@/components/reviews/ReviewSheet'), { ssr: false });
// The booker's own bookings across every host (scheduling D11), drawn here while scheduling is open on this build.
const MyBookingsList = dynamic(() => import('@/components/scheduling/public/edge/MyBookingsList'), { ssr: false, loading: () => <Spinner /> });
const SchedulingOwnerProvider = dynamic(
  () => import('@/components/scheduling/SchedulingOwnerProvider').then((m) => m.SchedulingOwnerProvider),
  { ssr: false },
);

// "Orders, bookings & rewards" (navigation simplification, spec 2.4): one screen for everything a person has with
// businesses, in five segments. It brings together "Orders & payments" (Phase A), "My orders" (Wave D), "My bookings"
// and "Rewards" (Phase C1); their old addresses open the matching segment (lib/activityHub.ts, the middleware).

type Review = (item: Item, stars: number) => void;

function SomeFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <p role="alert" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
      Some of this couldn’t be loaded.{' '}
      <button type="button" className="font-semibold underline" onClick={onRetry}>Try again</button>
    </p>
  );
}

function LoadFailed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="py-16 text-center" role="alert">
      <AlertCircle className="mx-auto mb-3 h-12 w-12 text-app-text-muted" />
      <p className="text-sm text-app-text-secondary">{apiError(error).message}</p>
      <button onClick={onRetry} className="mt-4 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-700">Try again</button>
    </div>
  );
}

/** Active: pickup orders, the person's requests and things, what waits for them, and what is coming up (the same order on the three apps). */
function ActiveSegment({ signedIn, onReview }: { signedIn: boolean; onReview: Review }) {
  const waiting = useTransactions('action_needed', { filter: 'action_needed' }, signedIn);
  const upcoming = useTransactions('upcoming', { filter: 'upcoming' }, signedIn);
  const { list: orderList, active } = useMyOrdersList(signedIn);
  // Null while they are still read.
  const [requestRows, setRequestRows] = useState<number | null>(null);
  const [thingRows, setThingRows] = useState<number | null>(null);
  // A quote that belongs to one of their requests, waiting or accepted, is on the request's own row, never here as well.
  const requests = useMyDispatches(signedIn);
  const ofRequests = requestQuoteIds(requests.list);
  const byItself = (item: Item) => item.kind !== 'quote' || (requests.known && !ofRequests.has(item.id));
  const answers = rowsOf(waiting.data?.pages);
  const needs = answers.filter(byItself);
  const needKeys = new Set(needs.map((item) => item.key));
  const coming = rowsOf(upcoming.data?.pages).filter((item) => byItself(item) && !needKeys.has(item.key));
  const asks = reviewAsks([...needs, ...coming]);
  const more = (waiting.data?.pages[0]?.action_needed_count ?? answers.length) - (answers.length - needs.length);
  // An older server has no orders (404): that part is simply not there.
  const ordersFailed = orderList.isError && (orderList.error as { statusCode?: number } | null)?.statusCode !== 404;
  const failed = waiting.isError || upcoming.isError || ordersFailed;
  const retry = () => { void waiting.refetch(); void upcoming.refetch(); void orderList.refetch(); };
  const loading = waiting.isPending || upcoming.isPending || (orderList.isPending && !orderList.isError) || requestRows === null || thingRows === null;
  // A first page of only their requests' quotes still has the rest behind "Show more".
  const waits = needs.length > 0 || (requests.known && waiting.hasNextPage);
  const comes = coming.length > 0 || (requests.known && upcoming.hasNextPage);
  const nothing = !waits && !comes && active.length === 0 && !requestRows && !thingRows;

  return (
    <>
      {failed && !(waiting.data || upcoming.data || orderList.data) && !loading ? (
        <LoadFailed error={waiting.error || upcoming.error || orderList.error} onRetry={retry} />
      ) : failed ? <SomeFailed onRetry={retry} /> : null}
      {active.length > 0 && (
        <section className="mb-6" data-testid="activity-pickup-orders">
          <h2 className={HEADING}>{active.some((order) => order.delivery || order.shipping) ? 'Orders' : 'Pickup orders'}</h2>
          <ul className="space-y-2">{active.map((order) => <OrderRow key={order.id} order={order} />)}</ul>
        </section>
      )}
      {/* "What do you need?" requests (Track A) and "Your things" (2C): nothing while off or none. */}
      <MyDispatches enabled={signedIn} onRows={setRequestRows} />
      <MyThings enabled={signedIn} onRows={setThingRows} />
      {waits && (
        <section className="mb-6" data-testid="needs-you">
          <h2 className={HEADING}>Waiting for you · {more}</h2>
          <ul className="space-y-2">{needs.map((item) => <TransactionRow key={item.key} item={item} onReview={asks.has(item.key) ? onReview : null} />)}</ul>
          {waiting.hasNextPage && <More busy={waiting.isFetchingNextPage} onClick={() => void waiting.fetchNextPage()} />}
        </section>
      )}
      {comes && (
        <section className="mb-6" data-testid="activity-coming-up">
          <h2 className={HEADING}>Coming up</h2>
          <ul className="space-y-2">{coming.map((item) => <TransactionRow key={item.key} item={item} onReview={asks.has(item.key) ? onReview : null} />)}</ul>
          {upcoming.hasNextPage && <More busy={upcoming.isFetchingNextPage} onClick={() => void upcoming.fetchNextPage()} />}
        </section>
      )}
      {loading && nothing ? <Spinner /> : !failed && nothing ? (
        <WarmEmpty title="All your purchases in one place" body="Pickup orders, service bookings, quotes, receipts and punch cards live right here." />
      ) : null}
    </>
  );
}

/** The person's session packages, with the credits left on them, over the list. */
function SessionPackagesRow() {
  if (isLaunchCutPath('/app/scheduling/my-packages')) return null;
  return (
    <Link href="/app/scheduling/my-packages" className="mb-5 flex min-h-[48px] items-center gap-3 rounded-2xl border border-app-border bg-app-surface px-4 py-3 transition hover:bg-app-hover" data-testid="activity-packages">
      <Ticket className="h-[18px] w-[18px] shrink-0 text-emerald-600" aria-hidden />
      <span className="min-w-0 flex-1 text-sm font-semibold text-app-text">Session packages</span>
      <ChevronRight className="h-4 w-4 shrink-0 text-app-text-muted" aria-hidden />
    </Link>
  );
}

/** Bookings: the scheduling list while scheduling is open on this build; otherwise the bookings and packages Phase A lists. */
function BookingsSegment({ signedIn, onReview, first }: { signedIn: boolean; onReview: Review; /** The booking they came for. */ first: string | null }) {
  const schedulingOpen = webFeatureFlags.scheduling && !isLaunchCutPath('/app/scheduling/my-bookings');
  const list = useTransactions('bookings', { filter: 'all', kind: ['booking', 'package'] }, signedIn && !schedulingOpen);
  const nothing = <WarmEmpty icon={CalendarCheck} title="No bookings yet" body="Book a service on a business’s page; your bookings and session packages show up here." />;
  if (schedulingOpen) {
    return (
      <>
        <SessionPackagesRow />
        <SchedulingOwnerProvider>
          <MyBookingsList nothing={nothing} first={first} />
        </SchedulingOwnerProvider>
      </>
    );
  }
  const items = rowsOf(list.data?.pages);
  const asks = reviewAsks(items);
  if (list.isPending) return <Spinner />;
  if (list.isError && !list.data) return <LoadFailed error={list.error} onRetry={() => void list.refetch()} />;
  if (items.length === 0) return <><SessionPackagesRow />{nothing}</>;
  return (
    <section data-testid="activity-bookings">
      <SessionPackagesRow />
      <ul className="space-y-2">{items.map((item) => <TransactionRow key={item.key} item={item} onReview={asks.has(item.key) ? onReview : null} />)}</ul>
      {list.hasNextPage && <More busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()} />}
    </section>
  );
}

const HISTORY: { key: HistoryView; label: string; query: Parameters<typeof useTransactions>[1]; empty: [string, string] }[] = [
  { key: 'receipts', label: 'Receipts', query: { filter: 'receipts' }, empty: ['No receipts yet', 'Bills, bookings, quotes and Tasks you pay show up here. For a pickup order, open it under Orders.'] },
  { key: 'quotes', label: 'Quotes', query: { filter: 'all', kind: ['quote'] }, empty: ['No quotes yet', 'Ask a business for a quote on its page; it answers here and in your chat.'] },
  { key: 'all', label: 'Everything', query: { filter: 'all' }, empty: ['Nothing here yet', 'When you pay a business, book one, or get a quote or an invoice, it shows up here.'] },
];

function isHistoryView(value: string | null): value is HistoryView {
  return HISTORY.some((view) => view.key === value);
}

/** Receipts, with the other lists "Orders & payments" had (its quotes and everything) one tap away. */
function ReceiptsSegment({ signedIn, view, onView, onReview }: { signedIn: boolean; view: HistoryView; onView: (view: HistoryView) => void; onReview: Review }) {
  const shown = HISTORY.find((v) => v.key === view)!;
  const list = useTransactions(view === 'receipts' ? 'receipts' : view === 'quotes' ? 'quotes' : 'all', shown.query, signedIn);
  const [requestRows, setRequestRows] = useState<number | null>(null);
  const [thingRows, setThingRows] = useState<number | null>(null);
  const [finishedRows, setFinishedRows] = useState<number | null>(null);
  const items = rowsOf(list.data?.pages);
  const asks = reviewAsks(items);
  // Requests list on Everything and Quotes, finished ones and Your things on Everything: only there do they stand in for the empty card.
  const standIns = [...(view === 'receipts' ? [] : [requestRows]), ...(view === 'all' ? [thingRows, finishedRows] : [])];

  let body: ReactNode;
  if (list.isPending) body = <Spinner />;
  else if (list.isError && !list.data) body = <LoadFailed error={list.error} onRetry={() => void list.refetch()} />;
  else if (items.length === 0) body = standIns.some(Boolean) ? null : standIns.includes(null) ? <Spinner /> : <WarmEmpty icon={FileText} title={shown.empty[0]} body={shown.empty[1]} />;
  else {
    body = (
      <>
        {list.isError && <SomeFailed onRetry={() => void list.refetch()} />}
        <ul className="space-y-2">{items.map((item) => <TransactionRow key={item.key} item={item} onReview={asks.has(item.key) ? onReview : null} />)}</ul>
        {list.hasNextPage && <More busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()} />}
      </>
    );
  }
  return (
    <>
      <div className="mb-4 flex gap-2 overflow-x-auto" role="group" aria-label="Which list">
        {HISTORY.map((v) => (
          <button key={v.key} type="button" aria-pressed={view === v.key} onClick={() => onView(v.key)}
            className={`h-8 shrink-0 rounded-full border px-3.5 text-xs font-semibold transition ${view === v.key ? 'border-app-text bg-app-text text-app-surface' : 'border-app-border bg-app-surface text-app-text-secondary hover:bg-app-hover'}`}>
            {v.label}
          </button>
        ))}
      </div>
      {(view === 'all' || view === 'quotes') && <MyDispatches enabled={signedIn} onRows={setRequestRows} />}
      {view === 'all' && <MyThings enabled={signedIn} onRows={setThingRows} />}
      {body}
      {view === 'all' && <FinishedDispatches enabled={signedIn} onRows={setFinishedRows} />}
      {/* These lists are what a person has with businesses. What they paid straight to somebody, and tips, stand in the payment history. */}
      {(view === 'receipts' || view === 'all') && (
        <Link href="/app/settings/payments?tab=history" className="mt-6 flex items-center gap-3 rounded-xl border border-app-border px-4 py-3 text-left transition hover:bg-app-hover" data-testid="activity-paid-people">
          <Users className="h-5 w-5 shrink-0 text-app-text-muted" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-app-text">Paid a person?</span>
            <span className="block text-xs text-app-text-secondary">Money you sent to somebody, and tips, are in your payment history.</span>
          </span>
        </Link>
      )}
      {/* "Claim a guest receipt" (spec 2.4; lead's answer to Q2): a quiet row at the end of Receipts. A receipt is saved from
          its email's link; /claim-receipt without one says just that. */}
      {view === 'receipts' && (
        <Link href="/claim-receipt" className="mt-6 flex items-center gap-3 rounded-xl border border-dashed border-app-border px-4 py-3 text-left transition hover:bg-app-hover" data-testid="activity-guest-receipt">
          <FileText className="h-5 w-5 shrink-0 text-app-text-muted" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-app-text">Claim a guest receipt</span>
            <span className="block text-xs text-app-text-secondary">Open the “Save to Pantopus” link in your receipt email to save it to your account.</span>
          </span>
        </Link>
      )}
    </>
  );
}

function HubContent({ initialTab }: { initialTab?: ActivityTab }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const asked = searchParams.get('tab');
  const askedView = searchParams.get('view');
  const signedIn = Boolean(getAuthToken());
  useEffect(() => { if (!signedIn) router.push('/login?redirectTo=%2Fapp%2Factivity'); }, [router, signedIn]);
  const queryClient = useQueryClient();
  useSocketEvent('notification:new', useCallback(() => { void queryClient.invalidateQueries({ queryKey: TRANSACTIONS_KEY }); }, [queryClient]));

  // No segment named: Active while something is active, else Orders for someone who has ordered before, else Active
  // (its warm card). Decided once the counts are in.
  const named = isActivityTab(asked) ? asked : initialTab ?? null;
  const summary = useActiveSummary(signedIn && !named);
  const pastOrders = useQuery({
    queryKey: [...ORDERS_KEY, 'past-probe'],
    queryFn: async () => {
      try {
        return (await storefrontOrders.listMyOrders({ status: 'past', limit: 1 })).orders.length > 0;
      } catch {
        return false;
      }
    },
    enabled: signedIn && !named && summary.settled && summary.total === 0,
    staleTime: 60_000,
  });
  const chosen: ActivityTab | null = named
    ?? (!summary.settled ? null : summary.total > 0 ? 'active' : pastOrders.isPending ? null : pastOrders.data ? 'orders' : 'active');
  const tab = chosen;
  const view: HistoryView = isHistoryView(askedView) ? askedView : 'receipts';

  // A refresh, or coming back from a row, opens the same segment. Next follows a replaceState given no state of its own
  // (useSearchParams answers the new address), so the segment is read from the address alone.
  const write = useCallback((next: ActivityTab, nextView?: HistoryView) => {
    const href = activityHref(next, next === 'receipts' && nextView && nextView !== 'receipts' ? { view: nextView } : undefined);
    window.history.replaceState(null, '', href);
  }, []);
  useEffect(() => { if (!named && chosen) write(chosen); }, [named, chosen, write]);

  const segments = useChosenInSight(tab);
  const [reviewing, setReviewing] = useState<{ item: Item; stars: number } | null>(null);
  const review = useCallback<Review>((item, stars) => setReviewing({ item, stars }), []);

  const booking = searchParams.get('booking');
  const segmentBody = useMemo(() => {
    switch (tab) {
      case 'active': return <ActiveSegment signedIn={signedIn} onReview={review} />;
      case 'orders': return <OrdersList empty={<WarmEmpty title="No orders yet" body="Order for pickup from a business’s page, and follow it here." />} />;
      case 'bookings': return <BookingsSegment signedIn={signedIn} onReview={review} first={booking} />;
      case 'receipts': return <ReceiptsSegment signedIn={signedIn} view={view} onView={(next) => write('receipts', next)} onReview={review} />;
      case 'rewards': return <RewardsList signedIn={signedIn} nothing={<WarmEmpty icon={Gift} title="No rewards yet" body="Punch cards and gift cards from the businesses you buy from show up here." />} />;
      default: return <Spinner />;
    }
  }, [tab, signedIn, review, view, write, booking]);

  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
      <div className="mb-4 flex items-center gap-3">
        <button aria-label="Back" onClick={() => router.back()} className="rounded-lg p-1.5 transition hover:bg-app-hover"><ArrowLeft className="h-5 w-5 text-app-text" /></button>
        <h1 className="text-xl font-bold text-app-text">Orders, bookings &amp; rewards</h1>
      </div>
      <div ref={segments} className="mb-5 flex gap-2 overflow-x-auto" role="tablist" aria-label="What to show" data-testid="activity-segments">
        {ACTIVITY_TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => write(t.key)} data-testid={`activity-tab-${t.key}`}
            className={`h-9 shrink-0 rounded-full border px-4 text-sm font-semibold transition ${tab === t.key ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-app-border bg-app-surface text-app-text hover:bg-app-hover'}`}>
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel">{segmentBody}</div>
      {reviewing?.item.review && (
        <ReviewSheet businessId={reviewing.item.business.id} stars={reviewing.stars} onClose={() => setReviewing(null)}
          onPosted={() => void queryClient.invalidateQueries({ queryKey: TRANSACTIONS_KEY })}
          opening={{ source: reviewing.item.kind, post: reviewing.item.review.post, prompt: reviewing.item.review.prompt, detail_text: reviewing.item.paid_text,
            happened_at: reviewing.item.date, closes_at: '', paid_customer: reviewing.item.paid_cents > 0 }} />
      )}
    </div>
  );
}

/** The hub. `initialTab`: the segment an older address names when it draws the hub in place. */
export default function ActivityHub({ initialTab }: { initialTab?: ActivityTab }) {
  return <Suspense><HubContent initialTab={initialTab} /></Suspense>;
}
