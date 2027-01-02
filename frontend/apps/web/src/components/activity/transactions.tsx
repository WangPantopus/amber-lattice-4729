'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useInfiniteQuery } from '@tanstack/react-query';
import { CalendarCheck, ChevronRight, FileText, Hammer, HandCoins, MessageSquareQuote, QrCode, Ticket, Users } from 'lucide-react';
import { customerTransactions, scheduling } from '@pantopus/api';
import { buildBookingManagePath } from '@pantopus/utils';
import { apiError, isPartly, refundedOf } from '@/components/money/money';
import PdfButton from '@/components/money/PdfButton';
import RefundNote, { REFUND_CAME_BACK } from '@/components/money/RefundNote';
import { TRANSACTIONS_KEY } from '@/components/money/useToPay';
import StarPicker from '@/components/reviews/StarPicker';
import { toast } from '@/components/ui/toast-store';
import { isLaunchCutPath } from '@/lib/featureFlags';

// The rows of "Orders & payments" (Phase A), moved here unchanged so the unified "Orders, bookings & rewards" screen and
// "Pay & Wallet" draw the same ones: invoices, counter payments, bookings, quotes, packages and paid plans, with their
// receipts. Every word, amount and state is the server's; nothing is added up here.
export type Item = customerTransactions.CustomerTransaction;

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
  if (item.kind === 'task') return Hammer;
  if (item.way_in === 'person_request') return HandCoins;
  return item.way_in === 'counter_qr' ? QrCode : FileText;
}

export function TransactionRow({ item, onReview }: { item: Item; onReview: ((item: Item, stars: number) => void) | null }) {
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
  // What became of a refund the bank sent back stands below the row, over the card's full width.
  // Of what was paid: a deposit that is back whole isn't a part of the price. Said once, also where the server's detail has it.
  const partly = isPartly(item.refunded_cents, item.paid_cents) ? `${refundedOf(item.refunded_cents, item.paid_cents)} refunded` : null;
  const detailText = item.refund_note || (partly && /\brefunded\b/i.test(item.detail_text ?? '')) ? null : item.detail_text;
  const detail = [item.title, item.when_text || detailText].filter(Boolean).join(' · ');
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
          {[item.kind_text, item.when_text ? detailText : item.date_text, partly].filter(Boolean).join(' · ')}
        </span>
      </span>
      <span className="shrink-0 text-right">
        {item.amount_cents > 0 && <span className="block text-sm font-bold text-app-text">{item.amount_text}</span>}
        <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${(!item.refund_note && TONES[item.status]) || 'bg-app-surface-sunken text-app-text-secondary'}`}>{item.refund_note && !item.refunded_cents ? REFUND_CAME_BACK : item.status_text}</span>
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
      <RefundNote note={item.refund_note} className="px-4 pb-3 text-sm" plain />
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

export function useTransactions(key: string, query: Parameters<typeof customerTransactions.list>[0], enabled = true) {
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
export function rowsOf(pages: customerTransactions.TransactionPage[] | undefined): Item[] {
  const byKey = new Map<string, Item>();
  for (const page of pages || []) for (const item of page.items) if (!byKey.has(item.key)) byKey.set(item.key, item);
  return [...byKey.values()];
}

/** A business is reviewed once at a time: its newest row asks. */
export function reviewAsks(items: Item[]): Set<string> {
  const asks = new Set<string>();
  const businessesAsked = new Set<string>();
  for (const item of items) {
    if (!item.can_review || businessesAsked.has(item.business.id)) continue;
    businessesAsked.add(item.business.id);
    asks.add(item.key);
  }
  return asks;
}

export function More({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={busy} onClick={onClick} className="mt-3 h-11 w-full rounded-xl border border-app-border text-sm font-semibold text-app-text transition hover:bg-app-hover disabled:opacity-60">
      {busy ? 'Loading…' : 'Show more'}
    </button>
  );
}

export const HEADING = 'mb-2 text-xs font-bold uppercase tracking-wide text-app-text-secondary';

export function Spinner({ tone = 'emerald' }: { tone?: 'emerald' | 'violet' }) {
  return (
    <div role="status" className="flex min-h-[40vh] items-center justify-center" aria-label="Loading">
      <div className={`h-8 w-8 animate-spin rounded-full border-2 ${tone === 'violet' ? 'border-violet-600' : 'border-emerald-600'} border-t-transparent`} />
    </div>
  );
}
