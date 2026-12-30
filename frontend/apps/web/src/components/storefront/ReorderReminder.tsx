'use client';

// "Remind me to order this again", on an order somebody picked up: their own choice, how often and until when. A reminder is a notice that leads
// back to this page. It orders nothing by itself, and it ends by itself.

import { useId, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { ReorderReminderAnswer } from '@pantopus/api/endpoints/storefrontOrders';
import { requestId } from '@/components/money/money';
import { orderProblem } from './storeWords';

const EVERY = [{ days: 7, words: 'Every week' }, { days: 14, words: 'Every 2 weeks' }, { days: 28, words: 'Every 4 weeks' }] as const;
type Days = (typeof EVERY)[number]['days'];
const DAY_MS = 24 * 60 * 60 * 1000;
const dateIn = (days: number) => new Date(Date.now() + days * DAY_MS).toLocaleDateString('en-CA');
const dayOf = (at: string | Date) => new Date(at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

export default function ReorderReminder({ orderId, shopName }: { orderId: string; shopName: string }) {
  const id = useId();
  const key = ['storefront', 'reorder-reminder', orderId];
  const client = useQueryClient();
  const read = useQuery({ queryKey: key, queryFn: () => storefrontOrders.getReorderReminder(orderId), staleTime: 60_000, retry: 1 });
  const [open, setOpen] = useState(false);
  const [every, setEvery] = useState<Days>(7);
  const [until, setUntil] = useState(() => dateIn(56));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const home = useRef<HTMLHeadingElement>(null);
  /** The choice as it was sent: the same again after a lost answer is the same reminder. */
  const sent = useRef<{ choice: string; id: string } | null>(null);
  if (!read.data?.can) return null;
  const { reminder } = read.data;

  const act = async (work: () => Promise<ReorderReminderAnswer>) => {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      client.setQueryData(key, await work());
      setOpen(false);
      home.current?.focus();
    } catch (error) {
      setProblem(orderProblem(error).text);
    }
    setBusy(false);
  };
  const start = () => act(() => {
    const choice = `${every}:${until}`;
    if (sent.current?.choice !== choice) sent.current = { choice, id: requestId() };
    return storefrontOrders.setReorderReminder(orderId, { request_id: sent.current.id, every_days: every, ends_on: until });
  });
  const quiet = 'min-h-[44px] rounded-xl px-4 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50';

  return (
    <section aria-labelledby={`${id}-title`} className="rounded-2xl border border-app-border bg-app-surface p-5" data-testid="reorder-reminder">
      <div className="flex items-start gap-3">
        <Bell className="mt-0.5 h-5 w-5 shrink-0 text-violet-700" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 ref={home} tabIndex={-1} id={`${id}-title`} className="text-sm font-semibold text-app-text outline-none">{reminder ? 'You get a reminder to order this again' : 'Remind me to order this again'}</h2>
          <p className="mt-0.5 text-sm text-app-text-secondary" role="status">
            {reminder ? `${EVERY.find((one) => one.days === reminder.every_days)?.words ?? 'Regularly'}, the next one on ${dayOf(reminder.next_at)}, until ${dayOf(`${reminder.ends_on}T12:00:00`)}.`
              : `A notice in the morning, only on days when ${shopName} can take the order. Nothing is ordered by itself.`}
          </p>
        </div>
        {reminder ? <button type="button" onClick={() => void act(() => storefrontOrders.stopReorderReminder(orderId))} disabled={busy} data-testid="reorder-stop" className={quiet}>{busy ? 'Stopping…' : 'Stop'}</button>
          : !open && <button type="button" onClick={() => setOpen(true)} data-testid="reorder-open" className="min-h-[44px] shrink-0 rounded-xl border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover">Choose</button>}
      </div>
      {open && !reminder && (
        <div className="mt-4 space-y-4 border-t border-app-border-subtle pt-4">
          <fieldset>
            <legend className="mb-1 text-sm font-semibold text-app-text">How often</legend>
            <div className="flex flex-wrap gap-2">
              {EVERY.map(({ days, words }) => (
                <label key={days} className={`flex min-h-[44px] cursor-pointer items-center rounded-xl border px-3 text-sm focus-within:ring-2 focus-within:ring-violet-600 ${every === days ? 'border-violet-600 bg-violet-50 font-semibold text-app-text' : 'border-app-border text-app-text'}`}>
                  <input type="radio" name={`${id}-every`} checked={every === days} onChange={() => setEvery(days)} className="sr-only" /> {words}
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <label htmlFor={`${id}-until`} className="mb-1 block text-sm font-semibold text-app-text">Until</label>
            <input id={`${id}-until`} type="date" value={until} min={dateIn(every)} max={dateIn(89)} onChange={(e) => setUntil(e.target.value)} className="h-11 rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text sm:text-sm" />
            <p className="mt-1 text-xs text-app-text-secondary">90 days at most. Then it ends by itself.</p>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => void start()} disabled={busy || !until} data-testid="reorder-start" className="min-h-[44px] flex-1 rounded-xl bg-violet-600 px-4 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50">{busy ? 'Setting…' : 'Remind me'}</button>
            <button type="button" onClick={() => { setOpen(false); setProblem(''); home.current?.focus(); }} className={quiet}>Cancel</button>
          </div>
        </div>
      )}
      {problem && <p role="alert" className="mt-3 text-sm text-red-600">{problem}</p>}
    </section>
  );
}
