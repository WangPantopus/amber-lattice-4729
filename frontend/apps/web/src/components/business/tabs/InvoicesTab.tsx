'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Copy, FileText, Link2, Plus, X, Trash2 } from 'lucide-react';
import Image from 'next/image';
import * as api from '@pantopus/api';
import type { BusinessInvoice, InvoiceLineItem, InvoiceRecipient } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { confirmStore } from '@/components/ui/confirm-store';
import { chosenUsername, usernameHandle } from '@pantopus/utils';
import QRCode from '@/components/ui/QRCode';
import { apiError, parseDollars } from '@/components/money/money';
import { takeChatInvoicePerson } from '@/components/business/money/invoiceFromChat';
import { bookingHref, LINK_FOR_BOOKING } from '@/components/business/money/payLinkForBooking';

const STATUS_COLORS: Record<string, { bg: string; text: string }> = {
  draft: { bg: 'bg-gray-100', text: 'text-gray-600' },
  sent: { bg: 'bg-blue-100', text: 'text-blue-700' },
  viewed: { bg: 'bg-indigo-100', text: 'text-indigo-700' },
  paid: { bg: 'bg-green-100', text: 'text-green-700' },
  void: { bg: 'bg-red-100', text: 'text-red-600' },
  overdue: { bg: 'bg-amber-100', text: 'text-amber-700' },
};

function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

const RELATION_LABELS: Record<string, string> = {
  invoiced: 'Invoiced before',
  booked: 'Booked with you',
  hired: 'Hired you',
  messaged: 'Messaged you',
  connection: 'Your connection',
  customer: 'Your customer',
};

const KIND_LABEL: Record<string, string> = { invoice: 'Invoice', pay_link: 'Payment link', counter_qr: 'Counter' };

function RecipientAvatar({ person }: { person: InvoiceRecipient }) {
  if (person.profile_picture_url) {
    return <Image src={person.profile_picture_url} alt="" width={32} height={32} sizes="32px" quality={75} className="w-8 h-8 rounded-full object-cover flex-shrink-0" />;
  }
  return (
    <div className="w-8 h-8 rounded-full bg-violet-100 flex items-center justify-center flex-shrink-0" aria-hidden>
      <span className="text-xs font-bold text-violet-700">{(person.name || chosenUsername(person.username) || '?').charAt(0).toUpperCase()}</span>
    </div>
  );
}

const FILTER_OPTIONS: { key: string | undefined; label: string }[] = [
  { key: undefined, label: 'All' },
  { key: 'sent', label: 'Sent' },
  { key: 'viewed', label: 'Viewed' },
  { key: 'paid', label: 'Paid' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'void', label: 'Void' },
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
  const [showCreate, setShowCreate] = useState(false);
  // The New Invoice dialog renders on document.body: AppShell's <main> is its own stacking context, so from
  // inside it the header and the floating + button stayed above the dialog (the + covered Send on phones).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const listGeneration = useRef(0);
  const listBusy = useRef(false);
  const listScope = useRef<string | null>(null);
  const scope = `${businessId}:${statusFilter || ''}`;
  listScope.current = scope;

  // Create form
  // The recipient is picked from people the crew already knows; their id is what's sent.
  const [recipient, setRecipient] = useState<InvoiceRecipient | null>(null);
  const [recipientQuery, setRecipientQuery] = useState('');
  const [recipientOptions, setRecipientOptions] = useState<InvoiceRecipient[]>([]);
  const [recipientsLoading, setRecipientsLoading] = useState(false);
  const [recipientError, setRecipientError] = useState<string | null>(null);
  const [recipientRetry, setRecipientRetry] = useState(0);
  const [memo, setMemo] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [lineItems, setLineItems] = useState([{ description: '', amount: '', quantity: '1' }]);
  const [creating, setCreating] = useState(false);
  // Wave A: who it is for (someone you know, or a payment link anyone signed in can pay), tips and a tax line.
  const [mode, setMode] = useState<'named' | 'link'>('named');
  const [tipsOn, setTipsOn] = useState(false);
  const [taxText, setTaxText] = useState('');
  const [label, setLabel] = useState('');
  const [email, setEmail] = useState('');
  const [madeLink, setMadeLink] = useState<{ url: string; emailText: string | null } | null>(null);
  const tipsAvailable = Boolean(hub?.switches.invoice_tips);
  const linksAvailable = Boolean(hub?.switches.pay_links);
  useEffect(() => {
    if (!presetRecipient || !canManage) return;
    setMode('named'); setRecipient(presetRecipient); setShowCreate(true); onPresetUsed?.();
  }, [presetRecipient, canManage, onPresetUsed]);
  // Before anything is filled in (money loop, step 2): a business whose Stripe sign-up isn't finished can't take a
  // payment, so the form says "Set up payouts first" and the way there instead of fields the server would refuse.
  const payoutsMissing = Boolean(hub && !hub.payouts_ready);
  // What the customer pays, what Pantopus keeps and why, the card fee, what the business gets and when: the server's
  // quote for the draft, asked again as it changes (never added up here).
  const [sendQuote, setSendQuote] = useState<api.money.SendQuote | null>(null);
  const draftKey = JSON.stringify([mode, mode === 'named' ? recipient?.id || null : null, lineItems, taxText]);
  useEffect(() => {
    if (!hub || !showCreate || payoutsMissing) { setSendQuote(null); return; }
    const [, recipientId, items, tax] = JSON.parse(draftKey) as [string, string | null, { description: string; amount: string; quantity: string }[], string];
    const lines: InvoiceLineItem[] = [];
    for (const item of items) {
      const cents = parseDollars(item.amount.trim());
      const quantity = Number(item.quantity.trim() || '1');
      if (!cents || cents <= 0 || !Number.isInteger(quantity) || quantity < 1 || quantity > 10000) continue;
      lines.push({ description: item.description.trim() || 'Item', amount_cents: cents, quantity });
    }
    const taxCents = tax.trim() ? parseDollars(tax) : 0;
    if (lines.length === 0 || taxCents === null) { setSendQuote(null); return; }
    let live = true;
    const timer = setTimeout(() => {
      api.businessMoney.quoteSend(businessId, { recipient_user_id: recipientId, line_items: lines, ...(taxCents ? { tax_cents: taxCents } : {}) })
        .then((res) => { if (live) setSendQuote(res.quote || null); })
        .catch(() => { if (live) setSendQuote(null); });
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [hub, showCreate, payoutsMissing, businessId, draftKey]);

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
      setMode('named'); setRecipient(person); setShowCreate(true);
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
  // The booking this form's link is the bill of.
  const billedBooking = useRef<string | null>(null);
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
        chatReturn.current = bookingHref(businessId, linkForBooking);
        billedBooking.current = ask.booking_id || null;
        setMode('link'); setLabel(detail.booking.invitee_name || ''); setEmail(detail.booking.invitee_email || '');
        setLineItems([{ description: ask.label, amount: (ask.amount_cents / 100).toFixed(2), quantity: '1' }]);
        setShowCreate(true);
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
  // A retry of the same draft (a lost reply, a second tap) keeps its request id, so
  // the server answers with the invoice it already sent instead of sending another.
  const pendingCreate = useRef<{ draft: string; id: string } | null>(null);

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

  // Matches as the owner types; with nothing typed, the most recent people the crew knows.
  useEffect(() => {
    if (!showCreate || recipient) return;
    let current = true;
    // The previous matches stay until new ones arrive, so typing doesn't blank the list on every key.
    setRecipientsLoading(true); setRecipientError(null);
    const timer = setTimeout(() => {
      api.businesses.getInvoiceRecipients(businessId, recipientQuery.trim() || undefined)
        .then((res) => {
          if (!current) return;
          if (!Array.isArray(res.people)) throw new Error('Could not load recipients. Please retry.');
          setRecipientOptions(res.people);
        })
        .catch((err: unknown) => {
          if (!current) return;
          setRecipientOptions([]);
          setRecipientError(err instanceof Error ? err.message : 'Could not load recipients. Please retry.');
        })
        .finally(() => { if (current) setRecipientsLoading(false); });
    }, recipientQuery ? 250 : 0);
    return () => { current = false; clearTimeout(timer); };
  }, [businessId, showCreate, recipient, recipientQuery, recipientRetry]);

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

  const handleCreate = async () => {
    if (mode === 'named' && !recipient) { toast.error('Choose who to invoice'); return; }
    const parsedItems: InvoiceLineItem[] = [];
    for (const [index, item] of lineItems.entries()) {
      if (!item.description.trim() || !item.amount.trim()) {
        toast.error(`Line ${index + 1}: add a description and amount, or remove the line.`);
        return;
      }
      const amount = item.amount.trim();
      // Read as text into whole cents, never through a float.
      const amount_cents = parseDollars(amount) ?? NaN;
      if (!/^(?:\d+|\d*\.\d{1,2})$/.test(amount) || !Number.isSafeInteger(amount_cents) || amount_cents <= 0) {
        toast.error(`Line ${index + 1}: enter a positive amount with no more than two decimal places.`);
        return;
      }
      const quantity = Number(item.quantity.trim());
      if (!/^\d+$/.test(item.quantity.trim()) || !Number.isInteger(quantity) || quantity < 1 || quantity > 10000) {
        toast.error(`Line ${index + 1}: quantity must be a whole number from 1 to 10,000.`);
        return;
      }
      parsedItems.push({ description: item.description.trim(), amount_cents, quantity });
    }
    if (parsedItems.length === 0) { toast.error('At least one line item is required'); return; }
    const taxCents = taxText.trim() ? parseDollars(taxText) : 0;
    if (taxCents === null) { toast.error('Enter the sales tax as a dollar amount, or leave it empty.'); return; }

    setCreating(true);
    try {
      const extras = tipsAvailable ? { tips_on: tipsOn, tax_cents: taxCents } : {};
      if (mode === 'link') {
        const payload = { line_items: parsedItems, due_date: dueDate.trim() || null, memo: memo.trim() || null,
          customer_label: label.trim() || null, recipient_email: email.trim() || null, ...extras,
          ...(billedBooking.current ? { booking_id: billedBooking.current } : {}) };
        const draft = JSON.stringify(payload);
        if (pendingCreate.current?.draft !== draft) pendingCreate.current = { draft, id: crypto.randomUUID() };
        const made = await api.businessMoney.createPayLink(businessId, { ...payload, client_request_id: pendingCreate.current.id });
        pendingCreate.current = null;
        setMadeLink({ url: made.invoice.pay_link_url || '',
          // Someone else's, or an earlier tap's: what was typed here went nowhere.
          emailText: billedBooking.current && made.email.repeated ? 'This booking already has a payment link. This is it.'
            : made.email.sent ? `Emailed to ${email.trim()}.` : made.email.text || null });
        loadInvoices();
        return;
      }
      const payload = {
        recipient_user_id: recipient!.id,
        line_items: parsedItems,
        due_date: dueDate.trim() || null,
        memo: memo.trim() || null,
        ...extras,
      };
      const draft = JSON.stringify(payload);
      if (pendingCreate.current?.draft !== draft) pendingCreate.current = { draft, id: crypto.randomUUID() };
      if (hub) await api.businessMoney.sendInvoice(businessId, { ...payload, client_request_id: pendingCreate.current.id });
      else await api.businesses.createBusinessInvoice(businessId, { ...payload, client_request_id: pendingCreate.current.id });
      pendingCreate.current = null;
      closeCreate();
      loadInvoices();
      toast.success('Invoice created');
    } catch (e: unknown) {
      toast.error(apiError(e).message || 'Failed to create invoice');
    } finally {
      setCreating(false);
    }
  };

  const closeCreate = () => {
    setShowCreate(false); setMadeLink(null); setMode('named');
    setRecipient(null); setRecipientQuery(''); setMemo(''); setDueDate(''); setTipsOn(false); setTaxText(''); setLabel(''); setEmail('');
    setLineItems([{ description: '', amount: '', quantity: '1' }]);
    const back = chatReturn.current;
    chatReturn.current = null;
    billedBooking.current = null;
    if (back) router.push(back);
  };

  const updateLineItem = (index: number, field: string, value: string) => {
    setLineItems(prev => prev.map((item, i) => i === index ? { ...item, [field]: value } : item));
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
        {canManage && <button onClick={() => setShowCreate(true)}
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
            const sc = STATUS_COLORS[inv.status] || STATUS_COLORS.draft;
            const row = inv as Omit<BusinessInvoice, 'kind'> & Partial<api.businessMoney.MoneyInvoiceRow>;
            const kind = row.kind || 'invoice';
            const who = row.recipient?.name || chosenUsername((row.recipient as { username?: string } | null)?.username)
              || (kind === 'pay_link' ? (row.customer_label || 'Payment link (not paid yet)') : 'Unknown');
            return (
              <div key={inv.id} className="bg-app-surface border border-app-border rounded-xl p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-app-text truncate">
                      {who}
                      {row.kind && kind !== 'invoice' && <span className="ml-2 rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-700">{KIND_LABEL[kind]}</span>}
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
                      {inv.status.toUpperCase()}
                    </span>
                  </div>
                </div>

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
                  {(row.refunded_cents || 0) > 0 && (
                    <div className="flex justify-between text-xs"><span className="text-app-text-secondary">Refunded</span><span className="text-app-text-secondary">−{formatCents(row.refunded_cents || 0)}</span></div>
                  )}
                  <div className="flex justify-between text-xs text-app-text-muted pt-1">
                    <span>Platform fee</span>
                    <span>{formatCents(inv.fee_cents)}</span>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-4">
                  {row.pay_link_url && (
                    <button onClick={() => navigator.clipboard?.writeText(row.pay_link_url!).then(() => toast.success('Link copied'))}
                      className="flex items-center gap-1 text-xs font-medium text-violet-600 hover:underline"><Copy className="h-3.5 w-3.5" /> Copy link</button>
                  )}
                  {onOpenPayment && inv.status === 'paid' && row.payment_id && (
                    <button onClick={() => onOpenPayment(row.payment_id!)} className="text-xs font-medium text-violet-600 hover:underline">
                      Payment and refunds
                    </button>
                  )}
                  {canManage && ['sent', 'viewed', 'overdue'].includes(inv.status) && (
                    <button onClick={() => handleVoid(inv.id)} className="text-xs text-red-600 font-medium hover:underline">
                      {kind === 'pay_link' ? 'Cancel link' : 'Void Invoice'}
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

      {/* Create Invoice Modal */}
      {canManage && showCreate && mounted && createPortal(
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40">
          <div className="w-full max-w-lg mx-4 bg-app-surface rounded-xl shadow-2xl border border-app-border max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-app-border-subtle">
              <h3 className="text-base font-semibold text-app-text">{madeLink ? 'Payment link ready' : mode === 'link' ? 'New payment link' : 'New Invoice'}</h3>
              <button aria-label="Close" onClick={closeCreate} className="p-1 text-app-text-muted hover:text-app-text-secondary"><X className="w-5 h-5" /></button>
            </div>

            {madeLink ? (
              <div className="flex-1 overflow-y-auto p-5 space-y-4 text-center">
                <div className="flex justify-center"><QRCode value={madeLink.url} size={180} label="Payment link QR code" /></div>
                <p className="break-all text-sm text-app-text">{madeLink.url}</p>
                {madeLink.emailText && <p className="text-sm text-app-text-secondary">{madeLink.emailText}</p>}
                <div className="flex gap-2">
                  <button onClick={() => navigator.clipboard?.writeText(madeLink.url).then(() => toast.success('Link copied'))}
                    className="h-10 flex-1 rounded-lg bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700">Copy link</button>
                  {typeof navigator !== 'undefined' && 'share' in navigator && (
                    <button onClick={() => void navigator.share({ url: madeLink.url }).catch(() => {})}
                      className="h-10 flex-1 rounded-lg border border-app-border text-sm font-semibold text-app-text hover:bg-app-hover">Share</button>
                  )}
                </div>
                <p className="text-xs text-app-text-secondary">One person pays it, signed in. It closes once paid; cancel it from the list any time before.</p>
                <button onClick={closeCreate} className="text-sm font-medium text-violet-600 hover:underline">Done</button>
              </div>
            ) : payoutsMissing ? (
              <div className="flex-1 overflow-y-auto p-6 text-center" data-testid="invoice-payouts-first">
                <p className="text-base font-semibold text-app-text">Set up payouts first</p>
                <p className="mt-2 text-sm text-app-text-secondary">
                  Customers pay by card, and Stripe pays the business. Finish Stripe&apos;s sign-up before you send an invoice or a payment link.
                </p>
                {onSetUpPayouts ? (
                  <button type="button" onClick={() => { chatReturn.current = null; closeCreate(); onSetUpPayouts(); }}
                    className="mt-5 h-10 w-full rounded-lg bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700">
                    Set up payouts
                  </button>
                ) : (
                  <p className="mt-4 text-sm font-medium text-app-text">Ask the business owner to set up payouts.</p>
                )}
                <button type="button" onClick={closeCreate} className="mt-3 text-sm font-medium text-violet-600 hover:underline">Not now</button>
              </div>
            ) : (<>
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {linksAvailable && (
                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Who it is for">
                  {([['named', 'Someone you know'], ['link', 'Payment link']] as const).map(([key, text]) => (
                    <button key={key} type="button" role="radio" aria-checked={mode === key} onClick={() => setMode(key)}
                      className={`flex h-10 items-center justify-center gap-1.5 rounded-lg border text-sm font-semibold ${mode === key ? 'border-violet-600 bg-violet-50 text-violet-700' : 'border-app-border text-app-text'}`}>
                      {key === 'link' && <Link2 className="h-4 w-4" />}{text}
                    </button>
                  ))}
                </div>
              )}
              {mode === 'link' ? (
                <div className="space-y-3">
                  <div>
                    <label htmlFor="link-label" className="text-xs text-app-text-secondary mb-1 block">Who it&apos;s for (only your team sees this)</label>
                    <input id="link-label" maxLength={120} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Table 4, Mrs. Lee's gutters…"
                      className="w-full text-sm px-3 py-2 border border-app-border rounded-lg bg-app-surface text-app-text" />
                  </div>
                  <div>
                    <label htmlFor="link-email" className="text-xs text-app-text-secondary mb-1 block">Email it to (optional)</label>
                    <input id="link-email" type="email" maxLength={320} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com"
                      className="w-full text-sm px-3 py-2 border border-app-border rounded-lg bg-app-surface text-app-text" />
                    <p className="mt-1 text-xs text-app-text-muted">We email it once, with a link to stop payment requests. You can also copy or share the link.</p>
                  </div>
                </div>
              ) : (
              <div>
                <label htmlFor="invoice-recipient-search" className="text-xs text-app-text-secondary mb-1 block">Recipient</label>
                {recipient ? (
                  <div className="flex items-center gap-2 px-3 py-2 border border-app-border rounded-lg bg-app-surface">
                    <RecipientAvatar person={recipient} />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-app-text truncate">{recipient.name}</p>
                      {usernameHandle(recipient.username) && <p className="text-xs text-app-text-muted truncate">{usernameHandle(recipient.username)}</p>}
                    </div>
                    <button type="button" onClick={() => setRecipient(null)} aria-label={`Change recipient (${recipient.name})`}
                      className="p-1 text-app-text-muted hover:text-app-text-secondary"><X className="w-4 h-4" /></button>
                  </div>
                ) : (
                  <>
                    <input id="invoice-recipient-search" type="text" value={recipientQuery} onChange={e => setRecipientQuery(e.target.value)} placeholder="Search people you know"
                      autoComplete="off"
                      className="w-full text-sm px-3 py-2 border border-app-border rounded-lg bg-app-surface text-app-text placeholder:text-app-text-muted focus:outline-none focus:ring-1 focus:ring-violet-500" />
                    <div className="mt-1 max-h-48 overflow-y-auto border border-app-border-subtle rounded-lg divide-y divide-app-border-subtle">
                      {recipientError ? (
                        <div role="alert" className="px-3 py-2">
                          <p className="text-xs text-red-600">{recipientError}</p>
                          <button type="button" onClick={() => setRecipientRetry(value => value + 1)} className="text-xs text-violet-600 font-medium mt-2 hover:underline">Retry recipient search</button>
                        </div>
                      ) : recipientOptions.length === 0 ? (
                        <p className="px-3 py-2 text-xs text-app-text-muted">
                          {recipientsLoading
                            ? 'Searching…'
                            : 'No one found. You can invoice people you’ve invoiced, booked or worked for, people who messaged your business, and your connections.'}
                        </p>
                      ) : recipientOptions.map((person) => (
                        <button key={person.id} type="button" onClick={() => setRecipient(person)}
                          className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-app-hover transition">
                          <RecipientAvatar person={person} />
                          <div className="flex-1 min-w-0">
                            <p className="text-sm text-app-text truncate">{person.name}</p>
                            <p className="text-xs text-app-text-muted truncate">{[usernameHandle(person.username), RELATION_LABELS[person.relation]].filter(Boolean).join(' · ')}</p>
                          </div>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
              )}

              <div>
                <label className="text-xs text-app-text-secondary mb-1 block">Line Items</label>
                {lineItems.map((item, i) => (
                  <div key={i} className="flex flex-wrap sm:flex-nowrap items-center gap-2 mb-2">
                    <input type="text" value={item.description} onChange={e => updateLineItem(i, 'description', e.target.value)} placeholder="Description" aria-label={`Line ${i + 1} description`}
                      className="w-full min-w-0 sm:flex-[2] text-sm px-3 py-2 border border-app-border rounded-lg bg-app-surface text-app-text placeholder:text-app-text-muted focus:outline-none focus:ring-1 focus:ring-violet-500" />
                    <input type="text" value={item.amount} onChange={e => updateLineItem(i, 'amount', e.target.value)} placeholder="$0.00" inputMode="decimal" aria-label={`Line ${i + 1} unit amount`}
                      className="min-w-0 flex-1 text-sm px-3 py-2 border border-app-border rounded-lg bg-app-surface text-app-text placeholder:text-app-text-muted focus:outline-none focus:ring-1 focus:ring-violet-500" />
                    <input type="text" value={item.quantity} onChange={e => updateLineItem(i, 'quantity', e.target.value)} placeholder="1" inputMode="numeric" aria-label={`Line ${i + 1} quantity`}
                      className="w-12 shrink-0 text-sm px-2 py-2 border border-app-border rounded-lg bg-app-surface text-app-text text-center focus:outline-none focus:ring-1 focus:ring-violet-500" />
                    {lineItems.length > 1 && (
                      <button aria-label="Remove line item" onClick={() => setLineItems(prev => prev.filter((_, j) => j !== i))} className="shrink-0 text-red-500 hover:text-red-700"><Trash2 className="w-4 h-4" /></button>
                    )}
                  </div>
                ))}
                <button onClick={() => setLineItems(prev => [...prev, { description: '', amount: '', quantity: '1' }])}
                  className="flex items-center gap-1 text-xs text-violet-600 font-medium hover:underline">
                  <Plus className="w-3.5 h-3.5" /> Add line item
                </button>
              </div>

              {tipsAvailable && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="invoice-tax" className="text-xs text-app-text-secondary mb-1 block">Sales tax (optional)</label>
                    <input id="invoice-tax" inputMode="decimal" value={taxText} onChange={(e) => setTaxText(e.target.value)} placeholder="$0.00"
                      className="w-full text-sm px-3 py-2 border border-app-border rounded-lg bg-app-surface text-app-text" />
                    <p className="mt-1 text-xs text-app-text-muted">You collect it as the seller; Pantopus takes no fee on it.</p>
                  </div>
                  <label className="flex items-start gap-2 rounded-lg border border-app-border px-3 py-2 text-sm">
                    <input type="checkbox" checked={tipsOn} onChange={(e) => setTipsOn(e.target.checked)} className="mt-0.5 h-4 w-4" />
                    <span><span className="block font-medium text-app-text">Accept tips</span><span className="text-xs text-app-text-secondary">18%, 20%, 25% or custom. Pantopus takes none of a tip.</span></span>
                  </label>
                </div>
              )}

              {sendQuote && (
                <div className="rounded-lg border border-app-border bg-app-surface-sunken px-3 py-3" data-testid="invoice-fee-lines" aria-live="polite">
                  {sendQuote.lines.map((line) => (
                    <div key={line.key} className={`flex items-baseline justify-between gap-3 py-0.5 text-sm ${line.key === 'customer_pays' || line.key === 'you_get' ? 'font-semibold text-app-text' : 'text-app-text-secondary'}`}>
                      <span>{line.label}</span>
                      <span className="whitespace-nowrap tabular-nums">{line.text}</span>
                    </div>
                  ))}
                  <p className="mt-1.5 text-xs text-app-text-muted">{sendQuote.payout_text}</p>
                </div>
              )}

              <div>
                <label className="text-xs text-app-text-secondary mb-1 block">Due Date (optional)</label>
                <input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)}
                  className="w-full text-sm px-3 py-2 border border-app-border rounded-lg bg-app-surface text-app-text focus:outline-none focus:ring-1 focus:ring-violet-500" />
              </div>

              <div>
                <label className="text-xs text-app-text-secondary mb-1 block">Memo (optional)</label>
                <textarea value={memo} onChange={e => setMemo(e.target.value)} placeholder="Note to recipient..." rows={3}
                  className="w-full text-sm px-3 py-2 border border-app-border rounded-lg bg-app-surface text-app-text placeholder:text-app-text-muted focus:outline-none focus:ring-1 focus:ring-violet-500 resize-none" />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-app-border-subtle">
              <button onClick={closeCreate} className="px-4 py-2 text-sm text-app-text-secondary hover:bg-app-hover rounded-lg transition">Cancel</button>
              <button onClick={handleCreate} disabled={creating}
                className="px-5 py-2 text-sm font-semibold bg-violet-600 text-white rounded-lg hover:bg-violet-700 disabled:opacity-50 transition">
                {creating ? (mode === 'link' ? 'Making…' : 'Sending...') : mode === 'link' ? 'Make link' : 'Send Invoice'}
              </button>
            </div>
            </>)}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
