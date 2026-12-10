'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowLeft, ChevronRight, FileText, HandCoins } from 'lucide-react';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import type { BusinessInvoice } from '@pantopus/api';
import { chosenUsername } from '@pantopus/utils';

// "To pay" (money loop, founder 2026-12-03; the side menu's "To pay" row opens it): invoices businesses sent you and
// requests people sent you, what is owed first and paid ones under "Paid". The server leaves out void and closed ones
// and answers at most 50 a page; a household has a handful, so every page is read and the unpaid ones go first.
const PAGE_SIZE = 50;
const MAX_PAGES = 10;
const UNPAID = new Set(['sent', 'viewed', 'overdue']);

function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

// A due date is a calendar day stored as midnight UTC, so it is shown in UTC to keep the day the business chose.
function dueDay(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function shortDay(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** Past due once the due day has ended where the household is. */
function isOverdue(invoice: BusinessInvoice): boolean {
  if (invoice.status === 'overdue') return true;
  if (!invoice.due_date) return false;
  const due = new Date(invoice.due_date);
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate()) < today;
}

/** Owed now: the server's state when it sends one (money loop), else the invoice's status (an older server). */
function isOwed(invoice: BusinessInvoice): boolean {
  return invoice.state ? invoice.state === 'to_pay' : UNPAID.has(invoice.status);
}

/** Who asked: a business, or a person by their chat name. */
function fromName(invoice: BusinessInvoice): string {
  return invoice.from?.name?.trim() || invoice.business?.name?.trim() || chosenUsername(invoice.business?.username)
    || (invoice.kind === 'request' ? 'Someone' : 'Business');
}

async function loadReceived(state: 'owed' | 'paid'): Promise<BusinessInvoice[]> {
  const byId = new Map<string, BusinessInvoice>();
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const result = await api.businesses.getReceivedInvoices({ page, page_size: PAGE_SIZE, state });
    const invoices = result.invoices || [];
    invoices.forEach((invoice) => byId.set(invoice.id, invoice));
    if (invoices.length < PAGE_SIZE || byId.size >= (result.pagination?.total ?? 0)) break;
  }
  return [...byId.values()];
}

/**
 * What is owed, then what was paid, each as the server lists it (`state=owed|paid`: owed oldest due first, and a
 * person's own "Pay" never listed). An older server ignores `state` and answers everything twice; each half keeps only
 * its own rows.
 */
async function loadReceivedInvoices(): Promise<BusinessInvoice[]> {
  const [owedRows, paidRows] = await Promise.all([loadReceived('owed'), loadReceived('paid')]);
  // A person's own "Pay" (paid at once) is never something to pay; its card in the chat is its record.
  const [owed, paid] = [owedRows, paidRows].map((rows) => rows.filter((invoice) => invoice.kind !== 'payment'));
  const byId = new Map<string, BusinessInvoice>();
  owed.filter(isOwed).forEach((invoice) => byId.set(invoice.id, invoice));
  paid.filter((invoice) => !isOwed(invoice)).forEach((invoice) => { if (!byId.has(invoice.id)) byId.set(invoice.id, invoice); });
  return [...byId.values()];
}

function InvoiceRow({ invoice }: { invoice: BusinessInvoice }) {
  const unpaid = isOwed(invoice);
  const request = invoice.kind === 'request';
  const whatFor = invoice.line_items?.[0]?.description?.trim();
  const overdue = unpaid && isOverdue(invoice);
  const unopened = invoice.status === 'sent';
  let detail: string;
  if (!unpaid) detail = invoice.paid_at ? `Paid ${shortDay(invoice.paid_at)}` : invoice.label || 'Paid';
  else if (overdue) detail = invoice.due_date ? `Overdue · was due ${dueDay(invoice.due_date)}` : 'Overdue';
  else if (invoice.due_date) detail = `Due ${dueDay(invoice.due_date)}`;
  else detail = `${request ? 'Asked' : 'Sent'} ${shortDay(invoice.created_at)}`;
  if (whatFor) detail = `${whatFor} · ${detail}`;
  const refunded = invoice.state === 'refunded' || invoice.state === 'partly_refunded';
  const badge = !unpaid
    ? { label: invoice.label || 'Paid', className: refunded ? 'bg-blue-100 text-blue-700' : 'bg-green-100 text-green-700' }
    : overdue
      ? { label: 'Overdue', className: 'bg-red-100 text-red-700' }
      : { label: 'To pay', className: 'bg-amber-100 text-amber-700' };
  const Icon = request ? HandCoins : FileText;

  return (
    <Link
      href={`/app/invoice/${invoice.id}`}
      data-testid={`receivedInvoice-${invoice.id}`}
      className={`flex items-center gap-3 rounded-xl border p-4 transition hover:bg-app-hover ${
        unopened ? 'border-primary-200 bg-primary-50' : 'border-app-border bg-app-surface'
      }`}
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-app-business-bg text-app-business" aria-hidden>
        <Icon className="w-5 h-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 text-sm font-semibold text-app-text">
          {unopened && <span className="h-2 w-2 shrink-0 rounded-full bg-primary-600" aria-hidden />}
          <span className="truncate">{fromName(invoice)}</span>
          {unopened && <span className="sr-only">(new)</span>}
        </p>
        <p className="text-xs text-app-text-secondary mt-0.5 truncate">{detail}</p>
      </div>
      <div className="shrink-0 text-right">
        <p className="text-sm font-bold text-app-text">{formatCents(invoice.total_cents)}</p>
        <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${badge.className}`}>{badge.label}</span>
      </div>
      <ChevronRight className="w-4 h-4 shrink-0 text-app-text-muted" aria-hidden />
    </Link>
  );
}

function Section({ title, invoices }: { title: string; invoices: BusinessInvoice[] }) {
  if (invoices.length === 0) return null;
  return (
    <section className="mb-6">
      <h2 className="text-xs font-bold uppercase tracking-wide text-app-text-secondary mb-2">
        {title} · {invoices.length}
      </h2>
      <div className="space-y-2">
        {invoices.map((invoice) => <InvoiceRow key={invoice.id} invoice={invoice} />)}
      </div>
    </section>
  );
}

function InvoicesContent() {
  const router = useRouter();
  const [invoices, setInvoices] = useState<BusinessInvoice[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (!getAuthToken()) router.push('/login'); }, [router]);

  const load = useCallback(() => {
    setError(null);
    loadReceivedInvoices()
      .then(setInvoices)
      .catch((e: unknown) => setError(e instanceof Error && e.message ? e.message : "Couldn't load what you have to pay."));
  }, []);

  useEffect(() => { load(); }, [load]);

  const unpaid = (invoices || []).filter(isOwed);
  // Overdue first, then the newest; paid ones stay newest first.
  unpaid.sort((a, b) => Number(isOverdue(b)) - Number(isOverdue(a)));
  const paid = (invoices || []).filter((invoice) => !isOwed(invoice));
  const owed = unpaid.reduce((sum, invoice) => sum + (invoice.total_cents || 0), 0);
  const overdueCount = unpaid.filter(isOverdue).length;

  let body: React.ReactNode;
  if (error && !invoices) {
    body = (
      <div className="text-center py-16" role="alert">
        <AlertCircle className="w-12 h-12 mx-auto text-app-text-muted mb-3" />
        <p className="text-sm text-app-text-secondary">{error}</p>
        <button onClick={load} className="mt-4 px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition">
          Try again
        </button>
      </div>
    );
  } else if (!invoices) {
    body = (
      <div className="flex items-center justify-center min-h-[40vh]" aria-label="Loading">
        <div className="animate-spin h-8 w-8 border-2 border-emerald-600 border-t-transparent rounded-full" />
      </div>
    );
  } else if (invoices.length === 0) {
    body = (
      <div className="text-center py-16">
        <FileText className="w-12 h-12 mx-auto text-app-text-muted mb-3" />
        <p className="text-sm font-semibold text-app-text">Nothing to pay</p>
        <p className="text-sm text-app-text-secondary mt-1">
          When a business sends you an invoice or someone asks you for money, it shows up here and in your chat with them.
        </p>
      </div>
    );
  } else {
    body = (
      <>
        {unpaid.length > 0 && (
          <div className={`rounded-xl border p-4 mb-6 ${overdueCount > 0 ? 'border-amber-200 bg-amber-50' : 'border-primary-200 bg-primary-50'}`}>
            <p className={`text-base font-bold ${overdueCount > 0 ? 'text-amber-800' : 'text-primary-800'}`}>{formatCents(owed)} to pay</p>
            <p className={`text-sm ${overdueCount > 0 ? 'text-amber-700' : 'text-primary-700'}`}>
              {unpaid.length === 1 ? '1 waiting' : `${unpaid.length} waiting`}
              {overdueCount > 0 ? ` · ${overdueCount} overdue` : ''} · open one to pay by card. No fee is added.
            </p>
          </div>
        )}
        <Section title="To pay" invoices={unpaid} />
        <Section title="Paid" invoices={paid} />
      </>
    );
  }

  return (
    <div className="max-w-2xl mx-auto px-4 py-6">
      <div className="flex items-center gap-3 mb-6">
        <button aria-label="Back" onClick={() => router.back()} className="p-1.5 hover:bg-app-hover rounded-lg transition"><ArrowLeft className="w-5 h-5 text-app-text" /></button>
        <h1 className="text-xl font-bold text-app-text">To pay</h1>
      </div>
      {body}
    </div>
  );
}

export default function InvoicesPage() { return <Suspense><InvoicesContent /></Suspense>; }
