'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ArrowLeft, CalendarCheck, ChevronRight, FileText, HandCoins, MessageSquareQuote, QrCode, Ticket, Users } from 'lucide-react';
import { customerTransactions, getAuthToken, scheduling } from '@pantopus/api';
import { buildBookingManagePath } from '@pantopus/utils';
import { apiError } from '@/components/money/money';
import PdfButton from '@/components/money/PdfButton';
import { TRANSACTIONS_KEY } from '@/components/money/useToPay';
import { useMyGiftCards } from '@/components/loyalty/useRewards';
import StarPicker from '@/components/reviews/StarPicker';
import { useSocketEvent } from '@/hooks/useSocket';
import { toast } from '@/components/ui/toast-store';
import { isLaunchCutPath } from '@/lib/featureFlags';
import MyDispatches from '@/components/dispatch/MyDispatches';
import MyThings from '@/components/dispatch/goods/MyThings';

const ReviewSheet = dynamic(() => import('@/components/reviews/ReviewSheet'), { ssr: false });

// Everything a person has with businesses, in one place (Phase A; the side menu's "Orders & payments" opens it, and so do
// the older links to "To pay" and "Invoices"): what waits for them first, then invoices, counter payments, bookings,
// quotes, packages and paid plans, with their receipts. Every word, amount and state is the server's; nothing is added
// up here.
type Item = customerTransactions.CustomerTransaction;
type View = 'all' | 'upcoming' | 'quotes' | 'receipts';

const VIEWS: { key: View; label: string; query: Pick<Parameters<typeof customerTransactions.list>[0] & object, 'filter' | 'kind'>; empty: [string, string] }[] = [
  { key: 'all', label: 'All', query: { filter: 'all' }, empty: ['Nothing here yet', 'When you pay a business, book one, or get a quote or an invoice, it shows up here.'] },
  { key: 'upcoming', label: 'Upcoming', query: { filter: 'upcoming' }, empty: ['Nothing coming up', 'Bookings, accepted quotes and plans you paid for show up here.'] },
  { key: 'quotes', label: 'Quotes', query: { filter: 'all', kind: ['quote'] }, empty: ['No quotes yet', 'Ask a business for a quote on its page; it answers here and in your chat.'] },
  { key: 'receipts', label: 'Receipts', query: { filter: 'receipts' }, empty: ['No receipts yet', 'Every payment to a business leaves its receipt here.'] },
];

// How a state is coloured; one this page doesn't know is plain.
const TONES: Record<string, string> = {
  to_pay: 'bg-amber-100 text-amber-700', open: 'bg-amber-100 text-amber-700', new_time: 'bg-amber-100 text-amber-700',
  overdue: 'bg-red-100 text-red-700',
  paid: 'bg-green-100 text-green-700', confirmed: 'bg-green-100 text-green-700', accepted: 'bg-green-100 text-green-700',
  going: 'bg-green-100 text-green-700', active: 'bg-green-100 text-green-700',
  partly_refunded: 'bg-blue-100 text-blue-700', refunded: 'bg-blue-100 text-blue-700',
};

function iconOf(item: Item) {
  if (item.kind === 'booking') return CalendarCheck;
  if (item.kind === 'quote') return MessageSquareQuote;
  if (item.kind === 'package') return Ticket;
  if (item.kind === 'plan') return Users;
  if (item.way_in === 'person_request') return HandCoins;
  return item.way_in === 'counter_qr' ? QrCode : FileText;
}

function Row({ item, onReview }: { item: Item; onReview: ((item: Item, stars: number) => void) | null }) {
  const router = useRouter();
  const [opening, setOpening] = useState(false);
  const Icon = iconOf(item);
  const href = isLaunchCutPath(item.deep_link) ? null : item.deep_link;
  // A booking's own page is opened with a link the server gives to the person who booked it.
  const openBooking = async () => {
    if (opening) return;
    setOpening(true);
    try {
      const { manageToken } = await scheduling.openMyBooking(item.id);
      router.push(buildBookingManagePath(manageToken));
    } catch (error) {
      toast.error(apiError(error).message);
      setOpening(false);
    }
  };
  const detail = [item.title, item.when_text || item.detail_text].filter(Boolean).join(' · ');
  const body = (
    <>
      <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-app-business-bg text-app-business" aria-hidden>
        {item.business.logo_url
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={item.business.logo_url} alt="" className="h-full w-full object-cover" />
          : <Icon className="h-5 w-5" />}
      </span>
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate text-sm font-semibold text-app-text">{item.business.name}</span>
        <span className="mt-0.5 block break-words text-xs text-app-text-secondary">{detail}</span>
        <span className="mt-0.5 block text-[11px] text-app-text-muted">
          {[item.kind_text, item.when_text ? item.detail_text : item.date_text].filter(Boolean).join(' · ')}
        </span>
      </span>
      <span className="shrink-0 text-right">
        {item.amount_cents > 0 && <span className="block text-sm font-bold text-app-text">{item.amount_text}</span>}
        <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONES[item.status] || 'bg-app-surface-sunken text-app-text-secondary'}`}>{item.status_text}</span>
      </span>
      {href && <ChevronRight className="h-4 w-4 shrink-0 text-app-text-muted" aria-hidden />}
    </>
  );
  const row = 'flex w-full items-center gap-3 p-4';
  const papers = item.receipts.length > 0 ? item.receipts : item.pdf_url ? [{ label: item.kind === 'quote' ? 'Quote' : 'Invoice', url: item.pdf_url, amount_text: '' }] : [];
  return (
    <li data-testid={`transaction-${item.key}`} className={`rounded-xl border bg-app-surface ${item.needs_action ? 'border-primary-200' : 'border-app-border'}`}>
      {!href ? <div className={row}>{body}</div>
        : item.kind === 'booking'
          ? <button type="button" onClick={() => void openBooking()} aria-busy={opening} className={`${row} rounded-xl transition hover:bg-app-hover ${opening ? 'opacity-60' : ''}`}>{body}</button>
          : <Link href={href} className={`${row} rounded-xl transition hover:bg-app-hover`}>{body}</Link>}
      {(item.action || papers.length > 0 || (item.can_review && onReview)) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-app-border-subtle px-4 py-2.5">
          {papers.map((paper) => (
            <PdfButton key={paper.url} path={paper.url} name={`${item.business.name} ${paper.label}.pdf`}>
              {papers.length > 1 ? `${paper.label} ${paper.amount_text} (PDF)` : `${item.receipts.length ? 'Receipt' : paper.label} (PDF)`}
            </PdfButton>
          ))}
          {item.can_review && item.review && onReview && (
            <span className="flex items-center gap-1 text-sm text-app-text">
              How was it?
              <StarPicker value={0} size={20} label={item.review.prompt} onChange={(stars) => onReview(item, stars)} />
            </span>
          )}
          {item.action && href && (item.kind === 'booking'
            ? <button type="button" onClick={() => void openBooking()} disabled={opening} className="ml-auto rounded-lg bg-emerald-600 px-3.5 py-1.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60">{item.action.text}</button>
            : <Link href={href} className="ml-auto rounded-lg bg-emerald-600 px-3.5 py-1.5 text-sm font-semibold text-white hover:bg-emerald-700">{item.action.text}</Link>)}
        </div>
      )}
    </li>
  );
}

function useTransactions(key: string, query: Parameters<typeof customerTransactions.list>[0], enabled = true) {
  return useInfiniteQuery({
    queryKey: [...TRANSACTIONS_KEY, key],
    queryFn: ({ pageParam }) => customerTransactions.list({ ...query, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next_cursor,
    enabled,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
}

/** One row a key, in the order they came: something that changed between two pages can come twice. */
function rowsOf(pages: customerTransactions.TransactionPage[] | undefined): Item[] {
  const byKey = new Map<string, Item>();
  for (const page of pages || []) for (const item of page.items) if (!byKey.has(item.key)) byKey.set(item.key, item);
  return [...byKey.values()];
}

function OrdersContent() {
  const router = useRouter();
  const asked = useSearchParams().get('view');
  const [view, setView] = useState<View>(() => VIEWS.find((v) => v.key === asked)?.key ?? 'all');
  // "Your requests" ("What do you need?", Track A) above the list: with any there, the list's "nothing yet" line goes.
  const [requestRows, setRequestRows] = useState(0);
  const [thingRows, setThingRows] = useState(0);
  const signedIn = Boolean(getAuthToken());
  useEffect(() => { if (!signedIn) router.push('/login?redirectTo=%2Fapp%2Finvoices'); }, [router, signedIn]);

  const shown = VIEWS.find((v) => v.key === view)!;
  const waiting = useTransactions('action_needed', { filter: 'action_needed' }, signedIn);
  const list = useTransactions(view, shown.query, signedIn);
  // Gift cards have their own place under Rewards; the way there shows only while they are on for this person.
  const giftCards = useMyGiftCards({ enabled: signedIn, staleTime: 5 * 60_000 });
  const queryClient = useQueryClient();
  useSocketEvent('notification:new', useCallback(() => { void queryClient.invalidateQueries({ queryKey: TRANSACTIONS_KEY }); }, [queryClient]));

  const pick = (next: View) => {
    setView(next);
    // A refresh, or coming back from one of them, opens the same list.
    window.history.replaceState(window.history.state, '', next === 'all' ? '/app/invoices' : `/app/invoices?view=${next}`);
  };
  const [reviewing, setReviewing] = useState<{ item: Item; stars: number } | null>(null);
  const review = (item: Item, stars: number) => setReviewing({ item, stars });

  const needs = view === 'all' ? rowsOf(waiting.data?.pages) : [];
  const needKeys = new Set(needs.map((item) => item.key));
  const items = rowsOf(list.data?.pages).filter((item) => !needKeys.has(item.key));
  // A business is reviewed once at a time: its newest row asks.
  const asks = new Set<string>();
  const businessesAsked = new Set<string>();
  for (const item of [...needs, ...items]) {
    if (!item.can_review || businessesAsked.has(item.business.id)) continue;
    businessesAsked.add(item.business.id);
    asks.add(item.key);
  }
  const more = waiting.data?.pages[0]?.action_needed_count ?? needs.length;
  const loading = list.isPending || (view === 'all' && waiting.isPending);
  // What waits for them is never left out quietly: either read failing is said.
  const failed = list.isError || (view === 'all' && waiting.isError);

  let body: React.ReactNode;
  if (failed && !list.data) {
    body = (
      <div className="py-16 text-center" role="alert">
        <AlertCircle className="mx-auto mb-3 h-12 w-12 text-app-text-muted" />
        <p className="text-sm text-app-text-secondary">{apiError(list.error || waiting.error).message}</p>
        <button onClick={() => { void list.refetch(); void waiting.refetch(); }} className="mt-4 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-700">Try again</button>
      </div>
    );
  } else if (loading) {
    body = (
      <div className="flex min-h-[40vh] items-center justify-center" aria-label="Loading">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-emerald-600 border-t-transparent" />
      </div>
    );
  } else if (needs.length === 0 && items.length === 0 && !failed) {
    // Requests list on All and Quotes, Your things on All: only there do they stand in for the empty line.
    body = ((view === 'all' || view === 'quotes') && requestRows > 0) || (view === 'all' && thingRows > 0) ? null : (
      <div className="py-16 text-center">
        <FileText className="mx-auto mb-3 h-12 w-12 text-app-text-muted" />
        <p className="text-sm font-semibold text-app-text">{shown.empty[0]}</p>
        <p className="mt-1 text-sm text-app-text-secondary">{shown.empty[1]}</p>
      </div>
    );
  } else {
    body = (
      <>
        {failed && (
          <p role="alert" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            Some of this couldn’t be loaded.{' '}
            <button type="button" className="font-semibold underline" onClick={() => { void list.refetch(); void waiting.refetch(); }}>Try again</button>
          </p>
        )}
        {needs.length > 0 && (
          <section className="mb-6" data-testid="needs-you">
            <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-app-text-secondary">Waiting for you · {more}</h2>
            <ul className="space-y-2">{needs.map((item) => <Row key={item.key} item={item} onReview={asks.has(item.key) ? review : null} />)}</ul>
            {waiting.hasNextPage && <More busy={waiting.isFetchingNextPage} onClick={() => void waiting.fetchNextPage()} />}
          </section>
        )}
        {items.length > 0 && (
          <section>
            {needs.length > 0 && <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-app-text-secondary">Everything else</h2>}
            <ul className="space-y-2">{items.map((item) => <Row key={item.key} item={item} onReview={asks.has(item.key) ? review : null} />)}</ul>
          </section>
        )}
        {list.hasNextPage && <More busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()} />}
      </>
    );
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
      <div className="mb-4 flex items-center gap-3">
        <button aria-label="Back" onClick={() => router.back()} className="rounded-lg p-1.5 transition hover:bg-app-hover"><ArrowLeft className="h-5 w-5 text-app-text" /></button>
        <h1 className="text-xl font-bold text-app-text">Orders &amp; payments</h1>
      </div>
      <div className="mb-5 flex gap-2 overflow-x-auto" role="group" aria-label="What to show">
        {VIEWS.map((v) => (
          <button key={v.key} type="button" aria-pressed={view === v.key} onClick={() => pick(v.key)}
            className={`h-9 shrink-0 rounded-full border px-4 text-sm font-semibold transition ${view === v.key ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-app-border bg-app-surface text-app-text hover:bg-app-hover'}`}>
            {v.label}
          </button>
        ))}
        {giftCards.data && <Link href="/app/rewards#gift-cards" data-testid="orders-gift-cards" className="inline-flex h-9 shrink-0 items-center rounded-full border border-app-border bg-app-surface px-4 text-sm font-semibold text-app-text transition hover:bg-app-hover">Gift cards</Link>}
      </div>
      {/* "What do you need?" requests (Track A): their quotes side by side open from here; nothing while off or none. */}
      {(view === 'all' || view === 'quotes') && <MyDispatches enabled={signedIn} onRows={setRequestRows} />}
      {view === 'all' && <MyThings enabled={signedIn} onRows={setThingRows} />}
      {body}
      {reviewing?.item.review && (
        <ReviewSheet businessId={reviewing.item.business.id} stars={reviewing.stars} onClose={() => setReviewing(null)}
          onPosted={() => void queryClient.invalidateQueries({ queryKey: TRANSACTIONS_KEY })}
          opening={{ source: reviewing.item.kind, post: reviewing.item.review.post, prompt: reviewing.item.review.prompt, detail_text: reviewing.item.paid_text,
            happened_at: reviewing.item.date, closes_at: '', paid_customer: reviewing.item.paid_cents > 0 }} />
      )}
    </div>
  );
}

function More({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={busy} onClick={onClick} className="mt-3 h-11 w-full rounded-xl border border-app-border text-sm font-semibold text-app-text transition hover:bg-app-hover disabled:opacity-60">
      {busy ? 'Loading…' : 'Show more'}
    </button>
  );
}

export default function OrdersPage() { return <Suspense><OrdersContent /></Suspense>; }
