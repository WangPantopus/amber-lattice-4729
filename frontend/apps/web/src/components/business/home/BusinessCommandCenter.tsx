'use client';

import { useEffect, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { Ban, ChevronRight, ClipboardList, Inbox, QrCode, Receipt, Sparkles, type LucideIcon } from 'lucide-react';
import type { businessMoney } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { toast } from '@/components/ui/toast-store';
import { useKeptHeight } from '@/hooks/useKeptHeight';
import type { InvoiceStart } from '@/components/business/money/InvoiceForm';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { cafeTablesPath } from '@/lib/takenCareOf';
import NeedsYouList from './NeedsYouList';
import type { BusinessNeeds } from './useBusinessNeedsYou';
import { useCanShareMoment } from '@/components/business/insights/useCanShareMoment';
import { useBusinessInsights } from '@/components/business/insights/useBusinessInsights';

const MomentComposer = dynamic(() => import('@/components/business/tabs/BusinessMomentComposer'), { ssr: false });
const CounterQrPanel = dynamic(() => import('@/components/business/money/CounterQrPanel'), { ssr: false });
const InvoiceForm = dynamic(() => import('@/components/business/money/InvoiceForm'), { ssr: false });
const RecipientPicker = dynamic(() => import('@/components/business/money/RecipientPicker'), { ssr: false });
const QuoteForms = dynamic(() => import('@/components/quotes/QuoteForms'), { ssr: false });

/** What waits for an answer, counted. Bookings and quotes come after the page has drawn: [reading] until they are in, [failed] when one couldn't be read. */
export interface BusinessWaiting {
  pickups?: { count: number; line: string } | null;
  /** Streets that want a Crew Day, in the server's words. */ crewDays?: { count: number; line: string } | null; /** Returns that wait for the shop. */ returns?: { count: number; line: string; order_id: string | null } | null; /** Tables asked for (contract 15), with the server's own line. */ tables?: { count: number; line: string; request_id: string | null } | null; /** Money asked back, in the server's words (contract 14). */ refunds?: { count: number; line: string; order_id: string | null } | null; orders: number; bookings: number; quotes: number; reading: boolean; failed: boolean }

/** What a tile opens over Home. */
type Sheet = 'counter' | 'which' | 'quote' | 'moment' | null;

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The top of the business's Home (navigation simplification, spec 3.2 tab 1): what needs this member, the nearest deadline
 * first, a row each that opens it (NeedsYouList); then four quick actions that do the thing over Home, each only for someone who may: Take payment
 * (Customer inbox without Money), Mark sold out, Send invoice or quote (Quotes for someone who only answers them) and
 * Post a Moment. iOS: BusinessCommandCenter.swift; Android: BusinessHome.kt.
 */
export default function BusinessCommandCenter({ businessId, businessName, waiting, needs, opens, can, isOwner, hub, moneyOn, moneyKnown }: {
  businessId: string;
  businessName: string;
  waiting: BusinessWaiting;
  /** The one list of what needs this member. While it can't be read, the counted lines stand in its place. */
  needs: BusinessNeeds;
  /** Whether this person's workspace has that tab. */
  opens: (tab: 'orders' | 'bookings' | 'crew-days' | 'quotes' | 'inbox' | 'catalog' | 'money' | 'invoices') => boolean;
  can: (permission: string) => boolean;
  isOwner: boolean;
  /** The business's money switches, once read. */
  hub: businessMoney.MoneyHub | null;
  /** Money is one place (its switches are on); otherwise the workspace keeps its Invoices tab. */
  moneyOn: boolean;
  /** Its switches were read, or couldn't be. */
  moneyKnown: boolean;
}) {
  const router = useRouter();
  const [sheet, setSheet] = useState<Sheet>(null);
  const [invoice, setInvoice] = useState<InvoiceStart | null>(null);
  // Opened once, the form stays, also while it is closed: it knows the request a repeat of the same bill belongs to.
  const [formUsed, setFormUsed] = useState(false);
  const bill = (start: InvoiceStart) => { setFormUsed(true); setInvoice(start); };
  const [query, setQuery] = useState('');
  const [quoteFor, setQuoteFor] = useState<{ id: string; name: string } | null>(null);
  const { canShare, meId } = useCanShareMoment(businessId);
  // The same cached read as This week, for the number of Moments that are live.
  const week = useBusinessInsights(businessId, '7d', can('insights.view'));
  const liveMoments = week.data?.action_queue?.live_moments ?? week.data?.presence?.moments?.live_now_count ?? 0;

  const go = (tab: Parameters<typeof businessTabHref>[1], extra = '') => router.push(`${businessTabHref(businessId, tab)}${extra}`);
  const close = () => setSheet(null);
  const moneyTab = moneyOn ? 'money' : 'invoices';
  const payLinks = moneyOn && hub?.switches.pay_links === true;
  const maySendInvoice = moneyOn && can('finance.manage');
  // A quote's person is picked from the people an invoice can go to, which the server lists for finance.manage.
  const maySendQuote = can('quotes.manage') && can('finance.manage');

  const lines = [
    waiting.orders > 0 && opens('orders') && { key: 'orders', urgent: true, text: counted(waiting.orders, 'new order waiting', 'new orders waiting'), open: () => go('orders') },
    waiting.pickups && waiting.pickups.count > 0 && typeof waiting.pickups.line === 'string' && waiting.pickups.line.trim() && can('orders.manage') && opens('orders')
      && { key: 'pickups', urgent: false, text: waiting.pickups.line, open: () => go('orders') },
    waiting.tables && waiting.tables.count > 0 && { key: 'tables', urgent: false, text: waiting.tables.line, open: () => router.push(`${cafeTablesPath(businessId)}${waiting.tables?.request_id ? `/${waiting.tables.request_id}` : ''}`) },
    waiting.crewDays && waiting.crewDays.count > 0 && opens('crew-days') && { key: 'crew-days', urgent: false, text: waiting.crewDays.line, open: () => go('crew-days') },
    waiting.bookings > 0 && opens('bookings') && { key: 'bookings', urgent: false, text: counted(waiting.bookings, 'booking request', 'booking requests'), open: () => go('bookings', '&view=pending') },
    waiting.refunds && waiting.refunds.count > 0 && opens('orders') && { key: 'refunds', urgent: false, text: waiting.refunds.line, open: () => go('orders', waiting.refunds?.order_id ? `&order=${waiting.refunds.order_id}` : '&view=refunds') },
    waiting.returns && waiting.returns.count > 0 && opens('orders') && { key: 'returns', urgent: false, text: waiting.returns.line, open: () => go('orders', waiting.returns?.order_id ? `&order=${waiting.returns.order_id}` : '&view=returns') },
    waiting.quotes > 0 && opens('quotes') && { key: 'quotes', urgent: false, text: counted(waiting.quotes, 'quote asked', 'quotes asked'), open: () => go('quotes') },
  ].filter(Boolean) as { key: string; urgent: boolean; text: string; open: () => void }[];

  const tiles = [
    opens(moneyTab)
      ? { key: 'payment', icon: QrCode, title: 'Take payment', line: 'Counter QR or pay link', money: true, open: payLinks ? () => setSheet('counter') : () => go(moneyTab) }
      : opens('inbox') && { key: 'inbox', icon: Inbox, title: 'Customer inbox', line: 'Answer customers', open: () => go('inbox') },
    opens('catalog') && (can('catalog.edit') || can('orders.manage')) && { key: 'sold-out', icon: Ban, title: 'Mark sold out', line: 'One-tap stock update', open: () => go('catalog') },
    can('finance.manage')
      ? {
        key: 'invoice', icon: Receipt, title: 'Send invoice or quote', line: 'Bill a customer', money: true,
        open: maySendInvoice && maySendQuote ? () => setSheet('which') : maySendInvoice ? () => bill({ mode: 'named' }) : maySendQuote ? () => setSheet('which') : () => go(moneyTab),
      }
      : opens('quotes') && can('quotes.manage') && { key: 'quotes', icon: ClipboardList, title: 'Quotes', line: 'Answer quote requests', open: () => go('quotes') },
    canShare && { key: 'moment', icon: Sparkles, title: 'Post a Moment', line: 'Link an item to buy', live: liveMoments, open: () => setSheet('moment') },
  ].filter(Boolean) as { key: string; icon: LucideIcon; title: string; line: string; live?: number; money?: boolean; open: () => void }[];
  // What the first and the third tile open depends on the money switches: pressed before those were read, it opens then,
  // unless something else was pressed meanwhile.
  const [pressed, setPressed] = useState<string | null>(null);
  const due = pressed && moneyKnown ? tiles.find((tile) => tile.key === pressed) ?? null : null;
  useEffect(() => {
    if (!due) return;
    setPressed(null);
    due.open();
  }, [due]);

  const list = needs.list;
  const counts = !list && needs.missing ? lines : [];
  const rows = !!list && list.items.length + list.unread.length > 0;
  if (lines.length === 0 && tiles.length === 0 && !rows && !needs.failed) return null;
  return (
    <div className="mb-6 space-y-3" data-testid="business-command-center">
      <WaitingPlace key={businessId} businessId={businessId} reading={needs.reading || (needs.missing && waiting.reading)} failed={needs.failed || (needs.missing && waiting.failed)}>
        {rows && list ? <NeedsYouList list={list} trying={needs.trying} onRetry={needs.again} /> : null}
        {needs.failed ? (
          <p role="status" className="mb-2 flex flex-wrap items-center gap-x-3 text-sm text-app-secondary" data-testid="needs-you-failed">
            We couldn’t check what needs you just now.
            <button type="button" onClick={needs.again} disabled={needs.trying} className="min-h-[40px] font-semibold text-violet-700 disabled:opacity-60 dark:text-violet-300">{needs.trying ? 'Checking…' : 'Try again'}</button>
          </p>
        ) : null}
        {counts.length > 0 && (
          <nav aria-label="Waiting for you" className="space-y-2">
            {counts.map((line) => (
              <button key={line.key} type="button" onClick={line.open} data-testid={line.key === 'orders' ? 'pending-orders' : `waiting-${line.key}`}
                className={`flex min-h-[48px] w-full items-center gap-2.5 rounded-xl border px-4 py-2.5 text-left transition ${line.urgent
                  ? 'border-red-200 bg-red-50 text-red-900 hover:bg-red-100 dark:border-red-500/40 dark:bg-red-500/15 dark:text-red-100'
                  : 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-100'}`}>
                <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${line.urgent ? 'animate-pulse bg-red-600' : 'bg-amber-500'}`} aria-hidden />
                <span className="min-w-0 flex-1 text-[15px] font-bold">{line.text}</span>
                <span className="shrink-0 text-sm font-bold">Open <span aria-hidden>→</span></span>
              </button>
            ))}
          </nav>
        )}
      </WaitingPlace>
      {tiles.length > 0 && (
        <div role="group" aria-label="Quick actions" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {tiles.map((tile) => (
            <button key={tile.key} type="button" onClick={() => { const wait = tile.money === true && !moneyKnown; setPressed(wait ? tile.key : null); if (!wait) tile.open(); }} aria-busy={pressed === tile.key} data-testid={`quick-${tile.key}`}
              className="relative flex min-h-[92px] flex-col items-start rounded-xl border border-app bg-surface p-3.5 text-left transition hover:border-violet-300 hover:bg-surface-raised aria-busy:animate-pulse">
              <tile.icon className="h-5 w-5 text-violet-600 dark:text-violet-300" aria-hidden />
              <span className="mt-1.5 text-sm font-bold leading-snug text-app">{tile.title}</span>
              <span className="mt-0.5 text-xs text-app-secondary">{tile.line}</span>
              {(tile.live ?? 0) > 0 && <span className="absolute right-3 top-3 rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-violet-700 dark:bg-violet-900/40 dark:text-violet-200">{tile.live} live</span>}
            </button>
          ))}
        </div>
      )}

      {payLinks && (
        <CounterQrPanel businessId={businessId} businessName={businessName} open={sheet === 'counter'} canManage={can('finance.manage')} onClose={close}
          onPayLink={can('finance.manage') ? () => { close(); bill({ mode: 'link' }); } : undefined}
          payoutsReady={hub?.payouts_ready === true} onSetUpPayouts={isOwner ? () => { close(); go('money', '&section=payouts'); } : undefined} />
      )}
      {formUsed && (
        <InvoiceForm start={invoice} businessId={businessId} hub={hub} onClose={() => setInvoice(null)} onMade={() => {}}
          onSetUpPayouts={isOwner ? () => { setInvoice(null); go('money', '&section=payouts'); } : undefined} />
      )}
      <BottomSheet open={sheet === 'which'} onClose={close} title="Send an invoice or a quote">
        <div className="space-y-2">
          <WhichRow icon={Receipt} title="Send an invoice" line="They pay it by card" testId="send-invoice"
            onClick={() => { close(); if (maySendInvoice) bill({ mode: 'named' }); else go(moneyTab); }} />
          <WhichRow icon={ClipboardList} title="Send a quote" line="A price they can accept before you start" testId="send-quote"
            onClick={() => { setQuery(''); setSheet('quote'); }} />
        </div>
      </BottomSheet>
      <BottomSheet open={sheet === 'quote'} onClose={close} title="Who is the quote for?">
        <label htmlFor="quote-recipient-search" className="mb-1 block text-xs text-app-secondary">Customer</label>
        <RecipientPicker businessId={businessId} inputId="quote-recipient-search" query={query} onQuery={setQuery}
          onPick={(person) => { close(); setQuoteFor({ id: person.id, name: person.name }); }}
          noOne="No one found. You can send a quote to your customers, people you’ve invoiced, booked or worked for, people who messaged your business, and your connections." />
      </BottomSheet>
      {quoteFor && <QuoteForms dialog={{ kind: 'new', businessId, customer: quoteFor }} onClose={() => setQuoteFor(null)} />}
      {sheet === 'moment' && meId && (
        <MomentComposer account={meId} initialBusinessId={businessId} onClose={close} onDone={(message: string) => { close(); toast.success(message); }} />
      )}
    </div>
  );
}

/** Where Home's lines go. Until all are in, it is as tall as it came to last time for this business, so that the buttons under it don't slide away under a finger. */
function WaitingPlace({ businessId, reading, failed, children: given }: { businessId: string; reading: boolean; failed: boolean; children: ReactNode }) {
  const children = Array.isArray(given) ? (given.some(Boolean) ? given : null) : given;
  const { box, height } = useKeptHeight(`pantopus_business_waiting_height_${businessId}`, { reading, failed });
  return (
    <div ref={box} hidden={!children && !height} style={height ? { minHeight: height } : undefined} className={children ? undefined : 'animate-pulse rounded-xl bg-surface-muted'}>
      {children}
    </div>
  );
}

function WhichRow({ icon: Icon, title, line, testId, onClick }: { icon: LucideIcon; title: string; line: string; testId: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} data-testid={testId}
      className="flex w-full items-center gap-3 rounded-xl border border-app px-4 py-3 text-left transition hover:bg-surface-raised">
      <Icon className="h-5 w-5 shrink-0 text-violet-600 dark:text-violet-300" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-app">{title}</span>
        <span className="block text-xs text-app-secondary">{line}</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-app-muted" aria-hidden />
    </button>
  );
}
