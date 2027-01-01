'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import type { businessMoney, money } from '@pantopus/api';
import { parseDollars } from '@/components/money/money';
import type { LineDraft } from '@/components/money/LineItemRows';
import { businessAccessQuery } from '@/components/business/useBusinessData';
import { businessTabHref } from '@/components/business/workspaceTabs';

// The quote form's and the final bill's shared parts.

export const FIELD = 'w-full min-w-0 rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text placeholder:text-app-text-muted focus:outline-none focus:ring-1 focus:ring-violet-500 aria-[invalid=true]:border-red-500 sm:text-sm';

export const isBlank = (line: LineDraft) => !line.description.trim() && !line.amount.trim();

/** What a field holds for an amount the server sent: "220", "220.50". */
export const dollarsText = (cents: number) => (cents % 100 ? `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}` : String(cents / 100));

const quantityOf = (line: LineDraft) => (/^\d{1,5}$/.test(line.quantity.trim()) ? Number(line.quantity) : 0);

/** The lines that can be priced so far, for a preview. */
export function pricedLines(lines: LineDraft[]): businessMoney.LineItem[] {
  return lines.flatMap((line) => {
    const cents = parseDollars(line.amount);
    const quantity = quantityOf(line);
    return cents && quantity > 0 && quantity <= 10000 ? [{ description: line.description.trim() || 'Item', amount_cents: cents, quantity }] : [];
  });
}

/** The lines to send, or which field to fix first. A row left blank is left out. */
export function checkLines(lines: LineDraft[]): { lines: businessMoney.LineItem[] } | { field: string; message: string } {
  const out: businessMoney.LineItem[] = [];
  for (const [index, line] of lines.entries()) {
    if (isBlank(line)) continue;
    if (!line.description.trim()) return { field: `line-${index}-what`, message: 'Say what this is for.' };
    const cents = parseDollars(line.amount);
    if (!cents || cents <= 0) return { field: `line-${index}-price`, message: 'Enter a price, like 220 or 220.50.' };
    const quantity = quantityOf(line);
    if (quantity < 1 || quantity > 10000) return { field: `line-${index}-quantity`, message: 'How many must be a whole number from 1 to 10,000.' };
    out.push({ description: line.description.trim(), amount_cents: cents, quantity });
  }
  return { lines: out };
}

/** A "+" chip: opens one optional field. */
export function AddChip({ label, onClick, testId }: { label: string; onClick: () => void; testId?: string }) {
  return (
    <button type="button" onClick={onClick} data-testid={testId}
      className="flex h-9 items-center gap-1 rounded-full border border-app-border px-3 text-sm font-medium text-violet-700 hover:bg-app-hover">
      <Plus className="h-3.5 w-3.5" aria-hidden /> {label}
    </button>
  );
}

/** One optional field, once opened, with a way to take it off again. */
export function OptionalField({ label, htmlFor, onRemove, error, hint, children }: {
  label: string;
  htmlFor: string;
  onRemove: () => void;
  error?: string | null;
  hint?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <label htmlFor={htmlFor} className="text-xs text-app-text-secondary">{label}</label>
        <button type="button" onClick={onRemove} aria-label={`Remove ${label.toLowerCase()}`} className="-my-1 rounded p-1 text-app-text-muted hover:text-app-text"><X className="h-4 w-4" aria-hidden /></button>
      </div>
      {children}
      {error ? <p role="alert" className="mt-1 text-xs text-red-600">{error}</p> : hint ? <div className="mt-1 text-xs text-app-text-muted">{hint}</div> : null}
    </div>
  );
}

/** The server's lines for what is about to be sent: what the customer pays, the fees, what the business gets. */
export function SenderLines({ quote, extra, stale }: { quote: money.SendQuote; extra?: { label: string; text: string }[]; stale?: boolean }) {
  return (
    <div className={`rounded-lg border border-app-border bg-app-surface-sunken px-3 py-3 transition-opacity ${stale ? 'opacity-60' : ''}`} aria-live="polite" data-testid="quote-fee-lines">
      {quote.lines.map((line) => (
        <div key={line.key} className={`flex items-baseline justify-between gap-3 py-0.5 text-sm ${line.key === 'customer_pays' || line.key === 'you_get' ? 'font-semibold text-app-text' : 'text-app-text-secondary'}`}>
          <span>{line.label}</span>
          <span className="whitespace-nowrap tabular-nums">{line.text}</span>
        </div>
      ))}
      {extra && extra.length > 0 && (
        <div className="mt-1.5 border-t border-app-border pt-1.5">
          {extra.map((line) => (
            <div key={line.label} className="flex items-baseline justify-between gap-3 py-0.5 text-sm text-app-text-secondary">
              <span>{line.label}</span>
              <span className="whitespace-nowrap tabular-nums">{line.text}</span>
            </div>
          ))}
        </div>
      )}
      <p className="mt-1.5 text-xs text-app-text-muted">{quote.payout_text}</p>
    </div>
  );
}

/** A payment needs the business's Stripe sign-up: the way there for its owner, and whom to ask for anyone else. */
export function PayoutsFirst({ businessId, text }: { businessId: string; text: string }) {
  const access = useQuery(businessAccessQuery(businessId)).data;
  return (
    <div className="rounded-lg border border-app-border bg-app-surface-sunken px-3 py-3" role="alert" data-testid="quote-payouts-first">
      <p className="text-sm font-semibold text-app-text">Set up payouts first</p>
      <p className="mt-1 text-sm text-app-text-secondary">{text}</p>
      {access && (access.isOwner
        ? <Link href={`${businessTabHref(businessId, 'money')}&section=payouts`} className="mt-2 inline-block text-sm font-semibold text-violet-700 hover:underline">Set up payouts</Link>
        : <p className="mt-1 text-sm text-app-text-secondary">Ask the business owner to set up payouts.</p>)}
    </div>
  );
}

/** Puts the cursor in the field a message is about. */
export function focusField(root: HTMLElement | null, field: string | null | undefined) {
  if (root && field) root.querySelector<HTMLElement>(`[data-field="${field}"]`)?.focus();
}
