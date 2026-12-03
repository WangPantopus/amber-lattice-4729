'use client';

import { useEffect, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Lock, Search } from 'lucide-react';
import { businessMoney } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import SidePanel from './SidePanel';

const WAY_WORDS: Record<string, string> = {
  map_list: 'the map', plans_you_like: 'Plans you like', today: 'Today', new_here: 'New here', friend: 'a friend', assistant: 'the assistant',
  own_invite: 'your invite', own_link: 'your link', follower: 'a follower', come_back: 'came back', business_page: 'your page',
  invoice: 'your invoice', pay_link: 'your pay link', counter_qr: 'your counter', booking_link: 'your booking link', directory: 'the directory',
  package_link: 'your package link',
};
const FILTERS: { key: businessMoney.CustomerFilter; label: string }[] = [
  { key: 'all', label: 'All' }, { key: 'new', label: 'New' }, { key: 'pantopus', label: 'From Pantopus' }, { key: 'own', label: 'Yours' }, { key: 'repeat', label: 'Repeat' },
];
const AVATAR = ['bg-blue-100 text-blue-700', 'bg-green-100 text-green-700', 'bg-pink-100 text-pink-700', 'bg-amber-100 text-amber-700', 'bg-indigo-100 text-indigo-700'];

function since(month: string | null) {
  if (!month) return '';
  const [y, m] = month.split('-').map(Number);
  return `since ${new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })}`;
}

/**
 * People you know (board M3): everyone who paid, booked or joined something with the business, by first name, how
 * they first came, what they bought. Never a last name, address, phone or email; someone who hid leaves the list.
 */
export default function CustomersView({ businessId, onOpenPayment, onInvoice }: {
  businessId: string;
  onOpenPayment: (paymentId: string) => void;
  onInvoice?: (customer: businessMoney.Customer) => void;
}) {
  const [filter, setFilter] = useState<businessMoney.CustomerFilter>('all');
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<businessMoney.Customer | null>(null);
  useEffect(() => { const t = setTimeout(() => setQ(typed.trim()), 250); return () => clearTimeout(t); }, [typed]);

  const list = useInfiniteQuery({
    queryKey: ['business-customers', businessId, filter, q],
    queryFn: ({ pageParam }) => businessMoney.listCustomers(businessId, { filter, q: q || undefined, cursor: pageParam || undefined, limit: 50 }),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.next_cursor || undefined,
    retry: false,
  });
  const history = useQuery({
    queryKey: ['business-customer-history', businessId, open?.user_id],
    queryFn: () => businessMoney.getCustomerHistory(businessId, open!.user_id),
    enabled: Boolean(open),
    retry: false,
  });
  const counts = list.data?.pages[0]?.counts;
  const rows = list.data?.pages.flatMap((p) => p.customers) || [];

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-app-text">People you know</h2>
        {counts && <p className="text-sm text-app-text-secondary">Everyone who has paid, booked or joined something with your business. {counts.all} {counts.all === 1 ? 'person' : 'people'}, {counts.new} new this month.</p>}
      </div>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-app-text-muted" aria-hidden />
        <input aria-label="Search by first name" placeholder="Search by first name" value={typed} onChange={(e) => setTyped(e.target.value)}
          className="h-10 w-full rounded-lg border border-app-border bg-app-surface pl-9 pr-3 text-sm text-app-text" />
      </div>
      <div className="flex gap-2 overflow-x-auto">
        {FILTERS.map((f) => (
          <button key={f.key} type="button" onClick={() => setFilter(f.key)} aria-pressed={filter === f.key}
            className={`whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm font-medium ${filter === f.key ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-app-border text-app-text'}`}>
            {f.label}{f.key === 'all' && counts ? ` · ${counts.all}` : ''}
          </button>
        ))}
      </div>
      {list.error && <p role="alert" className="text-sm text-red-600">{apiError(list.error).message}</p>}
      <ul className="divide-y divide-app-border-subtle rounded-2xl border border-app-border bg-app-surface">
        {rows.map((c, i) => (
          <li key={c.user_id}>
            <button type="button" onClick={() => setOpen(c)} className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-app-hover">
              <span className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-base font-semibold ${AVATAR[i % AVATAR.length]}`} aria-hidden>
                {c.first_name.charAt(0).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-app-text">{c.first_name}</span>
                <span className="block text-sm text-app-text-secondary">{c.paid_count} paid · {c.last_text}</span>
                <span className="mt-1 flex flex-wrap items-center gap-2">
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${c.brought_by === 'pantopus' ? 'bg-blue-50 text-blue-700' : 'bg-app-surface-sunken text-app-text-secondary'}`}>
                    {c.brought_by === 'pantopus' ? 'Pantopus' : 'You'}{(c.way_text ?? (c.way_in ? WAY_WORDS[c.way_in] : null)) ? ` · ${c.way_text ?? WAY_WORDS[c.way_in as string]}` : ''}
                  </span>
                  <span className="text-xs text-app-text-secondary">{since(c.first_met)}</span>
                </span>
              </span>
            </button>
          </li>
        ))}
        {!list.isLoading && rows.length === 0 && <li className="px-4 py-6 text-center text-sm text-app-text-secondary">No one here yet.</li>}
        {list.isLoading && <li className="px-4 py-6 text-center text-sm text-app-text-secondary">Loading…</li>}
      </ul>
      {list.hasNextPage && (
        <button type="button" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage} className="w-full py-2 text-sm font-medium text-violet-600 hover:underline">
          {list.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      )}
      <p className="flex gap-2 text-sm text-app-text-secondary">
        <Lock className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden />
        You see a first name, how each person first found you and what they bought. Never a last name, address, phone or email. Someone who hides from you leaves this list.
      </p>

      <SidePanel open={Boolean(open)} title={open ? open.first_name : ''} onClose={() => setOpen(null)}>
        {open && (
          <div className="space-y-4">
            <p className="text-sm text-app-text-secondary">{open.paid_count} paid · {open.paid_text} · {open.brought_by === 'pantopus' ? 'Brought by Pantopus' : 'Your customer'} · {since(open.first_met)}</p>
            {onInvoice && open.can_invoice && (
              <button type="button" onClick={() => { onInvoice(open); setOpen(null); }}
                className="h-10 w-full rounded-lg bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700">Send invoice</button>
            )}
            {history.isLoading && <p className="text-sm text-app-text-secondary">Loading…</p>}
            {history.error && <p role="alert" className="text-sm text-red-600">{apiError(history.error).message}</p>}
            <ul className="divide-y divide-app-border-subtle">
              {(history.data?.history || []).map((h, i) => (
                <li key={`${h.payment_id || h.invoice_id || h.booking_id}-${i}`}>
                  <button type="button" disabled={!h.payment_id} onClick={() => h.payment_id && onOpenPayment(h.payment_id)}
                    className="flex w-full items-center justify-between py-2.5 text-left disabled:cursor-default">
                    <span>
                      <span className="block text-sm font-medium text-app-text">{h.what}</span>
                      <span className="block text-xs text-app-text-secondary">{new Date(h.at).toLocaleDateString()} · {h.status}{h.refunded_cents ? ' · part refunded' : ''}</span>
                    </span>
                    {h.amount_text && <span className="text-sm tabular-nums text-app-text">{h.amount_text}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </SidePanel>
    </div>
  );
}
