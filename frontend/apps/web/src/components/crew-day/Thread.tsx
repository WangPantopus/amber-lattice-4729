'use client';

import { useEffect, useRef, useState } from 'react';
import type { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { Busy, Chip, Problem, TextArea, dollars } from './parts';

const when = (at: string) => new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/**
 * The private conversation of one home with its crew: the messages, each quote as it was sent, and what happened. A
 * message never changes a price; the box says so.
 */
export default function Thread({ items, side, other, canWrite, onSend, onUnsent, startOpen = false, plainQuotes = false, beside = '' }: {
  items: crewDays.CrewDayThreadItem[]; side: 'household' | 'crew'; other: string; canWrite: boolean; onSend: (text: string) => Promise<void>; /** The box holds words that aren't sent, or is sending them. */ onUnsent?: (unsent: boolean) => void; startOpen?: boolean; /** A price nobody can take now, and that wasn't replaced: how it stands is said above. */ plainQuotes?: boolean; /** Keeps "Send" clear of the round button where the page has one. */ beside?: string;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [all, setAll] = useState(startOpen);
  const end = useRef<HTMLDivElement>(null);
  const unsent = canWrite && (busy || text.trim() !== '');
  useEffect(() => { onUnsent?.(unsent); }, [unsent, onUnsent]);
  // Only somebody's own message moves the page: a line that comes in by itself never does, whatever they are about to press.
  const count = items.length;
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) end.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    sent.current = false;
  }, [count]);
  const shown = all ? items : items.slice(-8);
  const send = async () => {
    const words = text.trim();
    if (!words || busy) return;
    setBusy(true);
    setProblem('');
    try {
      sent.current = true;
      await onSend(words);
      setText('');
    } catch (error) { sent.current = false; setProblem(apiError(error).message); }
    setBusy(false);
  };
  const name = (item: crewDays.CrewDayThreadItem) => (item.from === 'you' ? 'You' : item.from === 'pantopus' ? 'Pantopus' : other);
  return (
    <div className="space-y-3">
      {items.length > shown.length && <button type="button" className="-ml-2 min-h-11 rounded-lg px-2 text-sm font-semibold text-app-link hover:underline" onClick={() => setAll(true)}>Show earlier ({items.length - shown.length})</button>}
      {items.length === 0 && <p className="text-sm leading-5 text-app-text-secondary">Nothing here yet. Ask anything about the visit.</p>}
      <ol className="space-y-3" aria-label="Conversation">
        {shown.map((item) => {
          const mine = item.from === 'you';
          if (item.kind === 'update') return <li key={item.id} className="text-center text-[0.8125rem] leading-5 text-app-text-secondary">{item.text} <span className="whitespace-nowrap text-xs">{when(item.at)}</span></li>;
          if (item.kind === 'quote' && item.quote) {
            return (
              <li key={item.id} className="rounded-2xl border border-app-border bg-app-surface p-3">
                <div className="flex items-center justify-between gap-3"><span className="text-sm font-semibold text-app-text">{item.quote.listed ? 'Listed price' : mine ? 'Your quote' : `Quote from ${other}`}</span><span className="text-lg font-bold tabular-nums text-app-text">{dollars(item.quote.total_cents)}</span></div>
                {item.text && <p className="mt-1 text-sm leading-5 text-app-text-strong">{item.text}</p>}
                <div className="mt-2 flex items-center justify-between gap-3 text-xs text-app-text-secondary"><span>{when(item.at)}{item.quote.tax_cents > 0 ? ', tax included' : ''}</span>
                  {!(plainQuotes && !item.quote.accepted_at) && <Chip tone={item.quote.accepted_at ? 'good' : item.quote.current ? 'info' : 'neutral'}>{item.quote.accepted_at ? 'Accepted' : item.quote.current ? (side === 'crew' ? 'Waiting' : 'Yours to accept') : 'Replaced'}</Chip>}</div>
              </li>
            );
          }
          if (item.kind === 'extra' && item.extra) {
            return <li key={item.id} className="rounded-2xl border border-app-border bg-app-surface p-3 text-sm leading-5 text-app-text"><strong>Extra work proposed:</strong> {item.text}, {dollars(item.extra.amount_cents)} more.</li>;
          }
          return (
            <li key={item.id} className={`flex ${mine ? 'justify-end' : ''}`}>
              <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 ${mine ? 'rounded-br-md bg-primary-600 text-white' : 'rounded-bl-md bg-app-surface-sunken text-app-text'}`}>
                <p className={`text-xs font-semibold ${mine ? 'text-white/85' : 'text-app-text-secondary'}`}>{name(item)} <span className="font-normal">{when(item.at)}</span></p>
                <p className="whitespace-pre-wrap break-words text-[0.9375rem] leading-6">{item.text}</p>
              </div>
            </li>
          );
        })}
      </ol>
      <div ref={end} />
      {canWrite && (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <TextArea aria-label={`Message ${other}`} rows={2} maxLength={1000} value={text} disabled={busy} placeholder={`Message ${other}`} onChange={(e) => setText(e.target.value)} />
          <Problem>{problem}</Problem>
          <div className={`flex items-center justify-between gap-3 ${beside}`}><p className="text-xs leading-4 text-app-text-secondary">Private. Only an approved quote can change the price.</p>
            <button type="submit" disabled={busy || !text.trim()} className="min-h-11 flex-none rounded-xl bg-primary-600 px-5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50"><Busy on={busy}>Send</Busy></button></div>
        </form>
      )}
    </div>
  );
}
