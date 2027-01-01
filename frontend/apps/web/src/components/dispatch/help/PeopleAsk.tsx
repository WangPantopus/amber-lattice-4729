'use client';

import { useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarDays, HandHeart, Truck } from 'lucide-react';
import * as api from '@pantopus/api';
import type { dispatch } from '@pantopus/api';
import { apiError, formatCents, parseDollars } from '@/components/money/money';
import { dispatchErrorText, putDispatch, putRefusalDispatch } from '@/lib/dispatch';

const PayWithStripe = dynamic(() => import('@/components/money/PayWithStripe'), { ssr: false });

export const PARTS = [
  { key: 'morning', label: 'Morning', from: 9, to: 12 },
  { key: 'afternoon', label: 'Afternoon', from: 12, to: 17 },
  { key: 'evening', label: 'Evening', from: 17, to: 20 },
] as const;

const pad = (n: number) => String(n).padStart(2, '0');
export function dayFromToday(days: number): string {
  const at = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}
export function windowOf(day: string, part: (typeof PARTS)[number]): dispatch.DispatchWindow {
  const [y, m, d] = day.split('-').map(Number);
  const start = new Date(y, m - 1, d, part.from, 0, 0);
  const end = new Date(y, m - 1, d, part.to, 0, 0);
  const label = `${start.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}, ${part.label.toLowerCase()}`;
  return { start_at: start.toISOString(), end_at: end.toISOString(), label };
}

type PartKey = (typeof PARTS)[number]['key'];

/** A part of a day that has ended: the server refuses a window that is over ("Choose a time that hasn't passed."). */
export function partOver(day: string, key: PartKey): boolean {
  const part = PARTS.find((p) => p.key === key) ?? PARTS[0];
  return Date.parse(windowOf(day, part).end_at as string) <= Date.now();
}

/** The first part of a day, from `days` days ahead, that has not ended (tonight after 8 pm: tomorrow morning). */
export function firstOpenWhen(days: number): { day: string; part: PartKey } {
  for (let ahead = days; ahead < days + 2; ahead += 1) {
    const day = dayFromToday(ahead);
    const open = PARTS.find((p) => !partOver(day, p.key));
    if (open) return { day, part: open.key };
  }
  return { day: dayFromToday(days + 1), part: 'morning' };
}

/** A day and part of the day, within the days a person pool allows (favor: 14; paid help: 5, a card hold's life). */
export function WhenPicker({ maxDays, day, part, onDay, onPart }: {
  maxDays: number; day: string; part: PartKey; onDay: (day: string) => void; onPart: (part: PartKey) => void;
}) {
  const earliest = firstOpenWhen(0).day;
  const pickDay = (next: string) => {
    onDay(next);
    // Today with the chosen part already over: the next part still to come.
    if (partOver(next, part)) {
      const open = PARTS.find((p) => !partOver(next, p.key));
      if (open) onPart(open.key);
    }
  };
  return (
    <div>
      <p className="mb-2 text-[13px] font-semibold text-app-text">When</p>
      <div className="flex flex-wrap items-center gap-2">
        <input type="date" aria-label="Day" value={day} min={earliest} max={dayFromToday(maxDays - 1)} onChange={(e) => pickDay(e.target.value)}
          className="h-9 rounded-lg border border-app-border bg-app-surface px-3 text-sm text-app-text" />
        {PARTS.map((p) => {
          const over = partOver(day, p.key);
          return (
            <button key={p.key} type="button" aria-pressed={part === p.key} disabled={over} onClick={() => onPart(p.key)}
              className={`h-9 rounded-full border px-3.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${part === p.key && !over ? 'border-primary-600 bg-primary-600 text-white' : 'border-app-border text-app-text hover:bg-app-hover'}`}>{p.label}</button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Asking people near you (spec §4 2B, addendum 2B.3–2B.4): a count of people who could help (3 or more, "10+" above
 * ten), never who; a time; for paid help the amount offered, held on the card first so nobody is asked for a job that
 * isn't funded. The first person to say yes takes it; the person asking never sees who was asked or who said no.
 */
export default function PeopleAsk({ value, answer }: { value: dispatch.DispatchDTO; answer: dispatch.DispatchDraftAnswer }) {
  const queryClient = useQueryClient();
  const people = (answer.candidates_preview ?? []).find(api.dispatch.isPeopleCount) ?? null;
  const mode = answer.suggested_route === 'individual_paid' ? 'individual_paid' : answer.suggested_route === 'favor' ? 'favor' : null;
  const paid = mode === 'individual_paid';
  const [first] = useState(() => firstOpenWhen(paid ? 1 : 0));
  const [day, setDay] = useState(first.day);
  const [part, setPart] = useState<PartKey>(first.part);
  const [offer, setOffer] = useState(answer.price_hint?.low_cents ? String(answer.price_hint.low_cents / 100) : '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sheet, setSheet] = useState<dispatch.PaymentSheet | null>(null);
  const body = useRef<Parameters<typeof api.dispatch.route>[1] | null>(null);
  if (!people || people.eligible_count < 3 || !mode) return null;
  const count = people.eligible_count >= 10 ? '10+' : String(people.eligible_count);
  const offerCents = paid ? parseDollars(offer) : null;

  const send = async () => {
    if (busy || (paid && (!offerCents || offerCents < 500))) return;
    const chosen = PARTS.find((p) => p.key === part) ?? PARTS[0];
    body.current = { route_mode: mode, preferred_window: windowOf(day, chosen), ...(paid ? { offer_cents: offerCents as number } : {}) };
    setBusy(true);
    setProblem(null);
    try {
      const routed = await api.dispatch.route(value.id, body.current);
      if (routed.pay?.client_secret) setSheet(routed.pay);
      else putDispatch(queryClient, routed.dispatch);
    } catch (error) {
      putRefusalDispatch(queryClient, error);
      const e = apiError(error);
      const again = (error as { data?: { pay?: dispatch.PaymentSheet } } | null)?.data?.pay;
      if (again?.client_secret) setSheet(again);
      else setProblem(dispatchErrorText(e.code, e.message));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section data-testid="dispatch.people" className="rounded-2xl border border-primary-300 bg-primary-50 p-5 dark:border-primary-700 dark:bg-primary-900/20">
      <h3 className="flex items-center gap-2 text-[15px] font-bold text-app-text"><HandHeart aria-hidden className="h-4 w-4 text-primary-600" />{`${count} people near you can help`}</h3>
      <p className="mt-1 text-[13px] leading-[18px] text-app-text-secondary">
        {paid ? 'Pantopus asks them privately; the first to say yes takes it. The amount is held on your card now, and charged when you confirm the work. If you don’t answer or report a problem within three days after it’s marked done, it counts as confirmed.'
          : 'Pantopus asks them privately; the first to say yes takes it. It’s free: a favor between people near each other.'}
      </p>
      {sheet ? (
        <div className="mt-4" data-testid="dispatch.people.pay">
          <PayWithStripe
            sheet={{ client_secret: sheet.client_secret, publishable_key: sheet.publishable_key as string, quote: { total_text: sheet.amount_text || formatCents(sheet.amount_cents) } }}
            returnUrl={typeof window === 'undefined' ? '' : window.location.href}
            payLabel={`Hold ${sheet.amount_text || formatCents(sheet.amount_cents)}`}
            confirm={() => api.dispatch.route(value.id, body.current ?? {})}
            onPaid={(routed) => { setSheet(null); putDispatch(queryClient, (routed as { dispatch?: dispatch.DispatchDTO } | null)?.dispatch); }}
            onCancel={() => setSheet(null)}
          />
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          <WhenPicker maxDays={paid ? 5 : 14} day={day} part={part} onDay={setDay} onPart={setPart} />
          {paid ? (
            <div>
              <label htmlFor="dispatch-offer" className="mb-1 block text-[13px] font-semibold text-app-text">What you’ll pay</label>
              <input id="dispatch-offer" data-testid="dispatch.people.offer" inputMode="decimal" value={offer} onChange={(e) => setOffer(e.target.value)} placeholder="$40"
                className="h-10 w-32 rounded-lg border border-app-border bg-app-surface px-3 text-base text-app-text md:text-sm" />
              {answer.price_hint?.text ? <p className="mt-1 text-xs text-app-text-secondary">{answer.price_hint.text}</p> : null}
            </div>
          ) : null}
          {problem ? <p role="alert" className="text-[13px] text-red-600 dark:text-red-400">{problem}</p> : null}
          <button type="button" data-testid="dispatch.people.send" disabled={busy || (paid && (!offerCents || offerCents < 500))} onClick={() => void send()}
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-primary-600 px-4 text-[15px] font-semibold text-white hover:bg-primary-700 disabled:opacity-50">
            {busy ? 'One moment…' : paid ? 'Hold and ask' : 'Ask them'}
          </button>
        </div>
      )}
    </section>
  );
}

/** A crew already coming near this home (2B.7): join its day. Never which homes, or how many. */
export function CrewDayJoin({ value, answer }: { value: dispatch.DispatchDTO; answer: dispatch.DispatchDraftAnswer }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const crew = answer.crew_day?.group_id ? answer.crew_day : null;
  if (!crew) return null;
  const join = async () => {
    setBusy(true);
    setProblem(null);
    try {
      putDispatch(queryClient, (await api.dispatch.route(value.id, { crew_day_group_id: crew.group_id })).dispatch);
    } catch (error) {
      putRefusalDispatch(queryClient, error);
      const e = apiError(error);
      setProblem(e.code === 'CREW_DAY_FULL' ? 'That Crew Day is full now.' : e.code === 'CREW_DAY_CLOSED' ? 'That Crew Day has started.' : e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section data-testid="dispatch.crewDay" className="rounded-2xl border border-primary-300 bg-primary-50 p-5 dark:border-primary-700 dark:bg-primary-900/20">
      <h3 className="flex items-center gap-2 text-[15px] font-bold text-app-text"><Truck aria-hidden className="h-4 w-4 text-primary-600" />{crew.text || 'A crew is already coming near you'}</h3>
      <p className="mt-1 flex flex-wrap gap-x-3 text-[13px] text-app-text-secondary">
        {crew.business?.name ? <span>{crew.business.name}</span> : null}
        {crew.window?.label ? <span className="inline-flex items-center gap-1"><CalendarDays aria-hidden className="h-3.5 w-3.5" />{crew.window.label}</span> : null}
      </p>
      <p className="mt-1 text-[13px] text-app-text-secondary">They quote your home on its own; you approve it, and pay only after the work.</p>
      {problem ? <p role="alert" className="mt-2 text-[13px] text-red-600 dark:text-red-400">{problem}</p> : null}
      <button type="button" data-testid="dispatch.crewDay.join" disabled={busy} onClick={() => void join()}
        className="mt-3 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-primary-600 px-4 text-[15px] font-semibold text-white hover:bg-primary-700 disabled:opacity-60">
        {busy ? 'Joining…' : 'Join that day'}
      </button>
    </section>
  );
}
