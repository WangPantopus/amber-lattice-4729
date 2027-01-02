'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Copy, FileText, Plus } from 'lucide-react';
import * as api from '@pantopus/api';
import type { BusinessInvoice, InvoiceLineItem, InvoiceRecipient } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { confirmStore } from '@/components/ui/confirm-store';
import { chosenUsername } from '@pantopus/utils';
import { apiError, refundedOf, refundState } from '@/components/money/money';
import InvoiceForm, { type InvoiceStart } from '@/components/business/money/InvoiceForm';
import { takeChatInvoicePerson } from '@/components/business/money/invoiceFromChat';
import { bookingHref, LINK_FOR_BOOKING } from '@/components/business/money/payLinkForBooking';

const STATUS_COLORS: Record<string, { bg: string; text: string }> = {
  draft: { bg: 'bg-gray-100', text: 'text-gray-600' },
  sent: { bg: 'bg-blue-100', text: 'text-blue-700' },
  viewed: { bg: 'bg-indigo-100', text: 'text-indigo-700' },
  paid: { bg: 'bg-green-100', text: 'text-green-700' },
  void: { bg: 'bg-red-100', text: 'text-red-600' },
  overdue: { bg: 'bg-amber-100', text: 'text-amber-700' },
  refunded: { bg: 'bg-app-surface-sunken', text: 'text-app-text-secondary' },
  partly_refunded: { bg: 'bg-blue-100', text: 'text-blue-700' },
};

function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

const KIND_LABEL: Record<string, string> = { invoice: 'Invoice', pay_link: 'Payment link', counter_qr: 'Counter' };

const FILTER_OPTIONS: { key: string | undefined; label: string }[] = [
  { key: undefined, label: 'All' },
  { key: 'sent', label: 'Sent' },
  { key: 'viewed', label: 'Viewed' },
  { key: 'paid', label: 'Paid' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'refunded', label: 'Refunded' },
  { key: 'voided', label: 'Void' },
];
const PAGE_SIZE = 50;

interface Props {
  businessId: string;
  canManage: boolean;
  /** Wave A: the business's money switches (payment links, tips and tax, payments), when the Money hub is on. */
  hub?: api.businessMoney.MoneyHub | null;
  /** Wave A: opens a paid row's payment (its lines and refund). */
  onOpenPayment?: (paymentId: string) => void;
  /** Wave A: "Send invoice" from People you know opens the form with this person. */
  presetRecipient?: InvoiceRecipient | null;
  onPresetUsed?: () => void;
  /** "Send invoice" from a conversation: the form opens with this person, and closing it goes back there. */
  chatInvoice?: { personId: string; back: string | null } | null;
  /** "Send a payment link" from a booking (its id): the form opens as a link for what is left, and closing it goes back there. */
  linkForBooking?: string | null;
  /** Opens the business's payouts (the owner's Set up payouts), when the form finds them not set up. */
  onSetUpPayouts?: () => void;
}

export default function InvoicesTab({ businessId, canManage, hub = null, onOpenPayment, presetRecipient = null, onPresetUsed, chatInvoice = null, linkForBooking = null, onSetUpPayouts }: Props) {
  const router = useRouter();
  const [invoices, setInvoices] = useState<BusinessInvoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadedPage, setLoadedPage] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [failedPage, setFailedPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<string | undefined>(undefined);
  // The New Invoice and payment link form: what it opens with, or nothing while it is closed.
  const [form, setForm] = useState<InvoiceStart | null>(null);
  const listGeneration = useRef(0);
  const listBusy = useRef(false);
  const listScope = useRef<string | null>(null);
  const scope = `${businessId}:${statusFilter || ''}`;
  listScope.current = scope;

  const linksAvailable = Boolean(hub?.switches.pay_links);
  useEffect(() => {
    if (!presetRecipient || !canManage) return;
    setForm({ mode: 'named', recipient: presetRecipient }); onPresetUsed?.();
  }, [presetRecipient, canManage, onPresetUsed]);

  // From a conversation: its person, kept in this tab by the conversation (or looked up among the people this business
  // knows), is chosen once; closing or sending the form goes back to the conversation.
  const chatPersonId = chatInvoice?.personId || null;
  const chatBack = chatInvoice?.back || null;
  const chatApplied = useRef<string | null>(null);
  const chatReturn = useRef<string | null>(null);
  useEffect(() => {
    if (!chatPersonId || !canManage || chatApplied.current === chatPersonId) return;
    let live = true;
    const open = (person: InvoiceRecipient | null) => {
      if (!live || chatApplied.current === chatPersonId) return;
      chatApplied.current = chatPersonId;
      chatReturn.current = chatBack;
      setForm({ mode: 'named', recipient: person });
      // The address forgets the person, so Back from the conversation later shows the list, not this form again.
      const here = new URL(window.location.href);
      here.searchParams.delete('invoice_to'); here.searchParams.delete('back');
      router.replace(`${here.pathname}${here.search}`);
    };
    const kept = takeChatInvoicePerson(businessId, chatPersonId);
    if (kept) open(kept);
    else {
      api.businesses.getInvoiceRecipients(businessId)
        .then((res) => open((res.people || []).find((person) => person.id === chatPersonId) || null))
        .catch(() => open(null));
    }
    return () => { live = false; };
  }, [businessId, canManage, chatPersonId, chatBack, router]);
  // From a booking: what is left to pay, and who for, as the booking says now; it is filled in to be read and sent.
  const bookingApplied = useRef<string | null>(null);
  useEffect(() => {
    if (!linkForBooking || !canManage || !linksAvailable || bookingApplied.current === linkForBooking) return;
    let live = true;
    let read = false;
    api.scheduling.getBooking(linkForBooking, { ownerType: 'business', ownerId: businessId })
      .then((detail) => {
        if (!live) return;
        read = true;
        const ask = detail.participant ? null : detail.pay_link;
        if (detail.participant || !ask) { toast.info("There's nothing to ask for on this booking now."); return; }
        if (!detail.booking.id || (ask.booking_id && ask.booking_id !== detail.booking.id)) {
          toast.error('Reload the booking to check the balance before making a link.');
          return;
        }
        chatReturn.current = bookingHref(businessId, linkForBooking);
        setForm({
          mode: 'link', label: detail.booking.invitee_name || '', email: detail.booking.invitee_email || '', bookingId: detail.booking.id, atShop: ask.at_shop === true,
          lines: [{ description: ask.label, amount: (ask.amount_cents / 100).toFixed(2), quantity: '1' }],
        });
      })
      .catch((err: unknown) => { if (live) toast.error(apiError(err).message); })
      .finally(() => {
        // A booking that couldn't be read stays in the address: loading the page again asks again.
        if (!live || !read) return;
        bookingApplied.current = linkForBooking;
        // As from a conversation: Back from the booking later shows the list, not this form again.
        const here = new URL(window.location.href);
        here.searchParams.delete(LINK_FOR_BOOKING);
        router.replace(`${here.pathname}${here.search}`);
      });
    return () => { live = false; };
  }, [businessId, canManage, linksAvailable, linkForBooking, router]);
  const retireList = useCallback(() => {
    listScope.current = null; listGeneration.current++; listBusy.current = false;
  }, []);

  const loadInvoices = useCallback(async (page = 1) => {
    if (listScope.current !== scope || (page > 1 && listBusy.current)) return;
    const request = ++listGeneration.current;
    listBusy.current = true;
    setLoadError(null);
    if (page === 1) {
      setLoading(true); setLoadingMore(false); setInvoices([]); setLoadedPage(0); setHasMore(false);
    } else setLoadingMore(true);
    try {
      const result = await api.businesses.getBusinessInvoices(businessId, {
        page,
        page_size: PAGE_SIZE,
        ...(statusFilter ? { status: statusFilter } : {}),
      });
      if (request !== listGeneration.current || listScope.current !== scope) return;
      if (!Array.isArray(result.invoices) || !Number.isFinite(result.pagination?.total)) throw new Error('Could not load invoices. Please retry.');
      setInvoices(prev => page === 1 ? result.invoices
        : [...new Map([...prev, ...result.invoices].map(invoice => [invoice.id, invoice])).values()]);
      setLoadedPage(page);
      setHasMore(result.invoices.length > 0 && page * PAGE_SIZE < result.pagination.total);
    } catch (err: unknown) {
      if (request !== listGeneration.current || listScope.current !== scope) return;
      setLoadError(err instanceof Error ? err.message : 'Could not load invoices. Please retry.');
      setFailedPage(page);
    } finally {
      if (request === listGeneration.current && listScope.current === scope) {
        listBusy.current = false; setLoading(false); setLoadingMore(false);
      }
    }
  }, [businessId, statusFilter, scope]);

  useEffect(() => {
    listScope.current = scope;
    void loadInvoices();
    return retireList;
  }, [loadInvoices, scope, retireList]);

  const handleVoid = async (invoiceId: string) => {
    const ok = await confirmStore.open({
      title: 'Void Invoice',
      description: 'Are you sure? This cannot be undone.',
      confirmLabel: 'Void',
      variant: 'destructive',
    });
    if (!ok) return;
    try {
      await api.businesses.voidBusinessInvoice(businessId, invoiceId);
      loadInvoices();
      toast.success('Invoice voided');
    } catch (e: any) {
      toast.error(e?.message || 'Failed to void invoice');
    }
  };

  const closeCreate = () => {
    setForm(null);
    const back = chatReturn.current;
    chatReturn.current = null;
    if (back) router.push(back);
  };

  const listError = loadError && (
    <div role="alert" className="text-center py-6">
      <p className="text-sm text-red-600">{loadError}</p>
      <button onClick={() => void loadInvoices(failedPage)} className="text-sm text-violet-600 font-medium mt-3 hover:underline">Retry</button>
    </div>
  );

  return (
    <div>
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-lg font-semibold text-app-text">{linksAvailable ? 'Invoices & links' : 'Invoices'}</h2>
        {canManage && <button onClick={() => setForm({ mode: 'named' })}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-violet-600 text-white text-sm font-medium rounded-lg hover:bg-violet-700 transition">
          <Plus className="w-4 h-4" /> {linksAvailable ? 'New' : 'New Invoice'}
        </button>}
      </div>

      {/* Filter chips */}
      <div className="flex gap-2 mb-4 overflow-x-auto">
        {FILTER_OPTIONS.map(opt => (
          <button key={opt.label} onClick={() => setStatusFilter(opt.key)}
            className={`px-3 py-1.5 rounded-full text-sm font-medium transition whitespace-nowrap ${
              statusFilter === opt.key
                ? 'bg-violet-600 text-white'
                : 'bg-app-surface-sunken text-app-text-secondary hover:bg-app-hover'
            }`}>
            {opt.label}
          </button>
        ))}
      </div>

      {/* Invoice list */}
      {loading ? (
        <div className="flex items-center justify-center py-16"><div className="animate-spin h-8 w-8 border-2 border-violet-600 border-t-transparent rounded-full" /></div>
      ) : <>
      {invoices.length === 0 ? listError || (
        <div className="text-center py-16">
          <FileText className="w-12 h-12 mx-auto text-app-text-muted mb-3" />
          <p className="text-sm text-app-text-secondary">{statusFilter ? `No ${statusFilter} invoices` : 'No invoices yet'}</p>
          {canManage && <p className="text-xs text-app-text-muted mt-1">Create an invoice to bill a customer after service delivery.</p>}
        </div>
      ) : (
        <div className="space-y-3">
          {invoices.map(inv => {
            const row = inv as Omit<BusinessInvoice, 'kind'> & Partial<api.businessMoney.MoneyInvoiceRow>;
            const refund = refundState(row);
            const status = refund || inv.status;
            const sc = STATUS_COLORS[status] || STATUS_COLORS.draft;
            // Refunded in full is all of it, also where only the status says so.
            const refundedCents = refund === 'refunded' ? Math.max(row.refunded_cents || 0, inv.total_cents) : row.refunded_cents || 0;
            const kind = row.kind || 'invoice';
            const who = row.recipient?.name || chosenUsername((row.recipient as { username?: string } | null)?.username)
              || (kind === 'pay_link' ? (row.customer_label || 'Payment link (not paid yet)') : 'Unknown');
            return (
              <div key={inv.id} className="bg-app-surface border border-app-border rounded-xl p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-app-text truncate">
                      {who}
                      {row.kind && kind !== 'invoice' && <span className="ml-2 rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-700">{row.kind_text || KIND_LABEL[kind]}</span>}
                    </p>
                    <p className="text-xs text-app-text-secondary mt-0.5">
                      {new Date(inv.created_at).toLocaleDateString()}
                      {/* A due date is a calendar day stored as midnight UTC; local time showed the day before in the US. */}
                      {inv.due_date && ` · Due ${new Date(inv.due_date).toLocaleDateString(undefined, { timeZone: 'UTC' })}`}
                    </p>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p className="text-lg font-bold text-app-text">{formatCents(inv.total_cents)}</p>
                    <span className={`inline-block text-[11px] font-semibold px-2 py-0.5 rounded-full mt-1 ${sc.bg} ${sc.text}`}>
                      {status.replace('_', ' ').toUpperCase()}{refund === 'partly_refunded' ? ` · ${refundedOf(refundedCents, inv.total_cents)}` : ''}
                    </span>
                  </div>
                </div>

                {row.unpayable && !['paid', 'void'].includes(inv.status) && (
                  <p className="mt-2 text-xs text-app-text-secondary">This bill can&apos;t be paid through Pantopus any more.</p>
                )}
                {inv.memo && <p className="text-xs text-app-text-secondary italic mt-2">{inv.memo}</p>}

                {/* Line items */}
                <div className="mt-3 pt-3 border-t border-app-border-subtle space-y-1">
                  {(inv.line_items || []).map((li: InvoiceLineItem, i: number) => (
                    <div key={i} className="flex justify-between text-xs">
                      <span className="text-app-text-secondary">{li.description}{(li.quantity || 1) > 1 ? ` ×${li.quantity}` : ''}</span>
                      <span className="text-app-text-secondary">{formatCents(li.amount_cents * (li.quantity || 1))}</span>
                    </div>
                  ))}
                  {(row.tax_cents || 0) > 0 && (
                    <div className="flex justify-between text-xs"><span className="text-app-text-secondary">Sales tax</span><span className="text-app-text-secondary">{formatCents(row.tax_cents || 0)}</span></div>
                  )}
                  {(row.tip_cents || 0) > 0 && (
                    <div className="flex justify-between text-xs"><span className="text-app-text-secondary">Tip</span><span className="text-app-text-secondary">{formatCents(row.tip_cents || 0)}</span></div>
                  )}
                  {refundedCents > 0 && (
                    <div className="flex justify-between text-xs"><span className="text-app-text-secondary">Refunded</span><span className="text-app-text-secondary">−{formatCents(refundedCents)}</span></div>
                  )}
                  {/* A refund changes the fee, and the invoice keeps the first one: the payment says what it is now. */}
                  {!refund && (
                    <div className="flex justify-between text-xs text-app-text-muted pt-1">
                      <span>Platform fee</span>
                      <span>{formatCents(inv.fee_cents)}</span>
                    </div>
                  )}
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-4">
                  {row.pay_link_url && (
                    <button onClick={() => navigator.clipboard?.writeText(row.pay_link_url!).then(() => toast.success('Link copied'))}
                      className="flex items-center gap-1 text-xs font-medium text-violet-600 hover:underline"><Copy className="h-3.5 w-3.5" /> Copy link</button>
                  )}
                  {onOpenPayment && (inv.status === 'paid' || refund) && row.payment_id && (
                    <button onClick={() => onOpenPayment(row.payment_id!)} className="text-xs font-medium text-violet-600 hover:underline">
                      Payment and refunds
                    </button>
                  )}
                  {canManage && ['sent', 'viewed', 'overdue'].includes(inv.status) && (
                    <button onClick={() => handleVoid(inv.id)} className="text-xs text-red-600 font-medium hover:underline">
                      {kind === 'pay_link' && !row.unpayable ? 'Cancel link' : 'Void Invoice'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {/* A later page that fails keeps the rows above and offers its retry where Load more was. */}
      {invoices.length > 0 && listError ? listError : hasMore && (
        <button onClick={() => void loadInvoices(loadedPage + 1)} disabled={loadingMore}
          className="w-full py-3 text-sm text-violet-600 font-medium hover:underline disabled:opacity-50 mt-2">
          {loadingMore ? 'Loading...' : 'Load more invoices'}
        </button>
      )}
      </>}

      <InvoiceForm start={canManage ? form : null} businessId={businessId} hub={hub} onClose={closeCreate} onMade={() => void loadInvoices()}
        onSetUpPayouts={onSetUpPayouts ? () => { chatReturn.current = null; closeCreate(); onSetUpPayouts(); } : undefined} />
    </div>
  );
}
