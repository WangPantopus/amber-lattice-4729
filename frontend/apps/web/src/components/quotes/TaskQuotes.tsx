'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { visitTerms } from './repeatOffer';

const PAGES = 4;

interface Asked { businessId: string; sentAt?: string | null }

/** The open quotes sent since each business was asked, oldest first. Nobody is ranked or marked as the best. */
async function readQuotes(asked: Asked[]) {
  const since = new Map(asked.map((business) => [business.businessId, Date.parse(business.sentAt || '')]));
  const found: api.businessQuotes.MyQuote[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < PAGES; page += 1) {
    const result: Awaited<ReturnType<typeof api.businessQuotes.listMine>> = await api.businessQuotes.listMine({ status: 'open', limit: 50, cursor });
    found.push(...result.quotes.filter((quote) => Date.parse(quote.created_at) >= (since.get(quote.business.id) ?? Infinity)));
    cursor = result.next_cursor;
    if (!cursor) break;
  }
  return Promise.all(found.reverse().map(async (quote) => ({ quote, detail: await api.businessQuotes.getQuote(quote.id) })));
}

function Term({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="py-2">
      <dt className="text-xs text-app-text-secondary">{label}</dt>
      <dd className={`mt-0.5 whitespace-pre-wrap [overflow-wrap:anywhere] ${value ? 'text-app-text' : 'text-app-text-secondary'}`}>{value || 'Not said'}</dd>
    </div>
  );
}

/**
 * On a person's own Task: the quotes the businesses they asked have sent, with the same terms in the same order.
 * Accepting stays on the quote itself, in its conversation.
 */
export default function TaskQuotes({ actorId, gigId, asked }: { actorId: string; gigId: string; asked: Asked[] }) {
  const [open, setOpen] = useState(false);
  const quotes = useQuery({
    queryKey: ['task-business-quotes', actorId, gigId, asked.map((business) => `${business.businessId}:${business.sentAt}`)],
    queryFn: () => readQuotes(asked),
    enabled: asked.length > 0,
    staleTime: 0,
    refetchOnWindowFocus: 'always',
    retry: false,
  });
  if (asked.length === 0) return null;
  if (quotes.isError && !quotes.data) {
    return (
      <p role="alert" className="text-sm text-app-text">
        We couldn’t check for quotes.{' '}
        <button type="button" onClick={() => void quotes.refetch()} className="min-h-11 font-semibold text-primary-700">Try again</button>
      </p>
    );
  }
  const list = quotes.data || [];
  if (list.length === 0) return null;
  const words = list.length === 1 ? '1 quote' : `${list.length} quotes`;

  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} data-testid="task-quotes"
        className="min-h-11 w-full rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700">
        {list.length === 1 ? 'See 1 quote' : `Compare ${words}`}
      </button>
      <BottomSheet open={open} onClose={() => setOpen(false)} title={words} subhead="From businesses you asked" tall className="lg:max-w-4xl">
        <p className="text-sm text-app-text-secondary">Prices can cover different work. Check what each one includes before you choose. Only you see them together.</p>
        {quotes.isError && <p role="alert" className="mt-2 text-sm text-app-text">We couldn’t check these again, so one may have changed. Its conversation has the latest.</p>}
        <ul className="mt-3 grid items-start gap-3 lg:grid-cols-2" data-testid="task-quotes-list">
          {list.map(({ quote, detail }) => {
            const { card } = detail;
            const { terms, rest } = visitTerms(detail.note);
            return (
              <li key={quote.id} data-testid={`task-quote-${quote.id}`} className="min-w-0 rounded-xl border border-app-border bg-app-surface p-4 text-sm">
                <h3 className="font-semibold text-app-text [overflow-wrap:anywhere]">{card.business.name}</h3>
                <p className="text-app-text-secondary [overflow-wrap:anywhere]">{card.title}</p>
                <p className="mt-1 text-xl font-bold tabular-nums text-app-text">{card.total_text}</p>
                <dl className="mt-1 divide-y divide-app-border-subtle">
                  <Term label="To pay when you accept" value={card.deposit_text || 'Nothing'} />
                  <Term label="When" value={card.when_text} />
                  {(terms || []).map((term) => <Term key={term.label} {...term} />)}
                  {detail.lines.length > 1 && <Term label="Price made up of" value={detail.lines.map((line) => `${line.description}: ${line.total_text}`).join('\n')} />}
                  {(rest || !terms) && <Term label="Note" value={rest || null} />}
                  <Term label="Good until" value={new Date(card.expires_at).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: card.time_zone, timeZoneName: 'short' })} />
                </dl>
                {quote.room_id && (
                  <Link href={`/app/chat/${encodeURIComponent(quote.room_id)}?${new URLSearchParams({ message: quote.message_id, returnTo: `/app/gigs/${gigId}` })}`}
                    className="mt-2 flex min-h-11 items-center justify-center rounded-lg border border-app-border px-3 py-2 text-center font-semibold text-primary-700 hover:bg-app-hover">
                    Ask or accept in the conversation<span className="sr-only"> with {card.business.name}</span>
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      </BottomSheet>
    </>
  );
}
