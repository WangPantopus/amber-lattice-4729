'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { useLocalRequestsOn } from '@/lib/localRequests';
import { visitTerms } from './repeatOffer';

const PAGES = 4;
const NOBODY: Asked[] = [];

export interface Asked { businessId: string; sentAt?: string | null }

/**
 * The open quotes sent since each business was asked, or (`seen`) those of businesses that were shown the task, oldest
 * first. Nobody is ranked or marked as the best.
 */
async function readQuotes(asked: Asked[], gigId: string, seen: boolean) {
  const since = new Map(asked.map((business) => [business.businessId, Date.parse(business.sentAt || '')]));
  const found: api.businessQuotes.MyQuote[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < PAGES; page += 1) {
    const result: Awaited<ReturnType<typeof api.businessQuotes.listMine>> = await api.businessQuotes.listMine({ status: 'open', limit: 50, cursor });
    found.push(...result.quotes.filter((quote) => (seen ? quote.task_id === gigId
      : Date.parse(quote.created_at) >= (since.get(quote.business.id) ?? Infinity))));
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

interface Props {
  actorId: string;
  gigId: string;
  asked: Asked[];
  /** Quotes from businesses the task was shown to, which the person never asked. */
  seen?: boolean;
}

function useTaskQuotes({ actorId, gigId, asked, seen = false }: Props) {
  return useQuery({
    queryKey: ['task-business-quotes', actorId, gigId, seen, asked.map((business) => `${business.businessId}:${business.sentAt}`)],
    queryFn: () => readQuotes(asked, gigId, seen),
    enabled: seen || asked.length > 0,
    staleTime: 0,
    refetchOnWindowFocus: 'always',
    retry: false,
  });
}

/** Whether a business the Task was shown to has an open quote for it. `actorId`: whose Task it is, when it is their own page. */
export function useSeenQuotes(actorId: string | null, gigId: string): boolean {
  const seen = useLocalRequestsOn(Boolean(actorId));
  return Boolean(useTaskQuotes({ actorId: actorId || '', gigId, asked: NOBODY, seen }).data?.length);
}

const count = (quotes: unknown[]) => (quotes.length === 1 ? '1 quote' : `${quotes.length} quotes`);

/** The same for businesses the Task was shown to: nothing until one has sent a quote. */
export function SeenTaskQuotes({ actorId, gigId }: { actorId: string; gigId: string }) {
  const [open, setOpen] = useState(false);
  const task = { actorId, gigId, asked: NOBODY, seen: true };
  return (
    <>
      <TaskQuotesButton {...task} onOpen={() => setOpen(true)} />
      {open && <TaskQuotesSheet {...task} onClose={() => setOpen(false)} />}
    </>
  );
}

/** On a person's own Task: how many quotes the businesses they asked have sent. It opens the comparison. */
export function TaskQuotesButton({ onOpen, ...task }: Props & { onOpen: () => void }) {
  const quotes = useTaskQuotes(task);
  if (!task.seen && task.asked.length === 0) return null;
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
  return (
    <button type="button" aria-haspopup="dialog" onClick={onOpen} data-testid="task-quotes"
      className="min-h-11 w-full rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700">
      {list.length === 1 ? 'See' : 'Compare'} {count(list)}
    </button>
  );
}

/**
 * Those quotes with the same terms in the same order. Accepting stays on the quote itself, in its conversation. The Task
 * draws it apart from its businesses, which are read again each time the person comes back: it stays open meanwhile.
 */
export function TaskQuotesSheet({ onClose, ...task }: Props & { onClose: () => void }) {
  const quotes = useTaskQuotes(task);
  const list = quotes.data || [];
  return (
    <BottomSheet open onClose={onClose} title={quotes.data ? count(list) : 'Quotes'} subhead={task.seen ? 'From businesses that saw your task' : 'From businesses you asked'} tall className="lg:max-w-4xl">
      {quotes.data && list.length === 0 ? (
        <p role="status" className="text-sm text-app-text-secondary">None of these quotes is open any more. Their conversations have the latest.</p>
      ) : (
        <>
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
                    <Term label="When" value={card.when_text || (detail.note?.split('\n').includes('Time to be agreed.') ? 'To be agreed' : null)} />
                    {(terms || []).map((term) => <Term key={term.label} {...term} />)}
                    {detail.lines.length > 1 && <Term label="Price made up of" value={detail.lines.map((line) => `${line.description}: ${line.total_text}`).join('\n')} />}
                    {(rest || !terms) && <Term label="Note" value={rest || null} />}
                    <Term label="Good until" value={new Date(card.expires_at).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: card.time_zone, timeZoneName: 'short' })} />
                  </dl>
                  {quote.room_id && (
                    <Link href={`/app/chat/${encodeURIComponent(quote.room_id)}?${new URLSearchParams({ message: quote.message_id, returnTo: `/app/gigs/${task.gigId}` })}`}
                      className="mt-2 flex min-h-11 items-center justify-center rounded-lg border border-app-border px-3 py-2 text-center font-semibold text-primary-700 hover:bg-app-hover">
                      Ask or accept in the conversation<span className="sr-only"> with {card.business.name}</span>
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </BottomSheet>
  );
}
