'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarDays, ChevronRight, MapPin } from 'lucide-react';
import * as api from '@pantopus/api';
import type { dispatch } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { toast } from '@/components/ui/toast-store';
import { apiError, parseDollars, requestId } from '@/components/money/money';
import { FIELD } from '@/components/quotes/formParts';
import { dayFromToday } from './PeopleAsk';
import { businessDispatchPath, dispatchErrorText } from '@/lib/dispatch';

const SEND = 'h-11 w-full rounded-lg bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50';

/**
 * A crew's quote for one home of a Crew Day (2B.7): that home's own price for the group's day, priced as the crew
 * decides. It is not a Wave C quote; the home approves it and its card is held, then charged after the work.
 */
export function CrewQuoteSheet({ invite, businessId, onClose, onSent }: {
  invite: { id: string; quote_cents?: number | null; category_label?: string | null; area_label?: string | null; crew_day?: { window?: dispatch.DispatchWindow | null } | null };
  businessId: string;
  onClose: () => void;
  onSent: () => void;
}) {
  const [price, setPrice] = useState(invite.quote_cents ? String(invite.quote_cents / 100) : '');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const groupWindow = invite.crew_day?.window ?? null;
  const send = async () => {
    const cents = parseDollars(price);
    if (!cents || cents < 100) { setProblem('Enter the price for this home.'); return; }
    if (!groupWindow?.start_at || !groupWindow?.end_at) { setProblem('This Crew Day has no day set yet.'); return; }
    const key = JSON.stringify([cents, notes.trim()]);
    if (!attempt.current || attempt.current.key !== key) attempt.current = { key, id: requestId() };
    setBusy(true);
    setProblem(null);
    try {
      await api.dispatch.quoteInvite(invite.id, {
        quote_cents: cents,
        ...(notes.trim() ? { quote_scope_notes: notes.trim() } : {}),
        proposed_window: { start_at: groupWindow.start_at, end_at: groupWindow.end_at },
        client_request_id: attempt.current.id,
      }, businessId);
      toast.success('Quote sent.');
      onSent();
      onClose();
    } catch (error) {
      const e = apiError(error);
      setProblem(dispatchErrorText(e.code, e.message));
      setBusy(false);
    }
  };
  return (
    <BottomSheet open onClose={() => { if (!busy) onClose(); }} title="Quote this home" subhead={[invite.category_label, invite.area_label, groupWindow?.label].filter(Boolean).join(' · ') || undefined}>
      <div className="space-y-4" data-testid="crew.quote">
        <div>
          <label htmlFor="crew-price" className="mb-1 block text-xs text-app-text-secondary">Price for this home</label>
          <input id="crew-price" data-testid="crew.quote.price" inputMode="decimal" value={price} onChange={(e) => { setPrice(e.target.value); setProblem(null); }} placeholder="$120" className={`${FIELD} sm:max-w-40`} />
        </div>
        <div>
          <label htmlFor="crew-notes" className="mb-1 block text-xs text-app-text-secondary">What it includes (optional)</label>
          <textarea id="crew-notes" value={notes} maxLength={1000} rows={3} onChange={(e) => setNotes(e.target.value)} className={`${FIELD} resize-none`} />
        </div>
        {problem ? <p role="alert" className="text-sm text-red-600">{problem}</p> : null}
        <button type="button" data-testid="crew.quote.send" disabled={busy} onClick={() => void send()} className={SEND}>{busy ? 'Sending…' : 'Send quote'}</button>
        <p className="text-center text-xs text-app-text-muted">Each home approves its own price. It’s held on their card, and charged when they confirm your work, or a day after you mark it done if they don’t answer.</p>
      </div>
    </BottomSheet>
  );
}

/** The crew's own view of one Crew Day: its day, the homes in it (each by its own address rule), and the weather move. */
export default function CrewDayView({ groupId, businessId }: { groupId: string; businessId: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const read = useQuery({
    queryKey: ['dispatch', 'crew-day', groupId, businessId],
    queryFn: () => api.dispatch.getCrewDay(groupId, businessId),
    staleTime: 0, refetchOnWindowFocus: true, retry: false,
  });
  const [moving, setMoving] = useState(false);
  const crew = read.data?.crew_day ?? null;
  return (
    <div className="mx-auto max-w-3xl px-4 py-6" data-testid="crew.page">
      <div className="mb-4 flex items-center gap-3">
        <button aria-label="Back" onClick={() => router.back()} className="rounded-lg p-1.5 transition hover:bg-app-hover"><ArrowLeft className="h-5 w-5 text-app-text" /></button>
        <h1 className="text-xl font-bold text-app-text">Crew Day</h1>
      </div>
      {read.isPending ? <div className="h-40 animate-pulse rounded-xl bg-app-surface-sunken" role="status" aria-label="Loading" /> : !crew ? (
        <div className="py-16 text-center">
          <p className="text-sm text-app-text-secondary">This isn’t available.</p>
          <Link href={`/app/businesses/${encodeURIComponent(businessId)}/dashboard?tab=quotes`} className="mt-4 inline-block text-sm font-semibold text-violet-600 hover:underline">Go to Quotes</Link>
        </div>
      ) : (
        <div className="space-y-4">
          <section className="rounded-xl border border-app-border bg-app-surface p-4">
            <p className="text-[15px] font-semibold text-app-text">{crew.category_label || 'Crew Day'}</p>
            {crew.window?.label ? <p className="mt-1 flex items-center gap-1.5 text-sm text-app-text"><CalendarDays aria-hidden className="h-4 w-4 text-app-text-secondary" />{crew.window.label}</p> : null}
            <button type="button" data-testid="crew.reschedule" onClick={() => setMoving(true)} className="mt-3 rounded-lg border border-app-border px-3 py-2 text-sm font-semibold text-app-text hover:bg-app-hover">Move the day (weather)</button>
          </section>
          <ul className="space-y-2" data-testid="crew.homes">
            {(crew.homes ?? []).map((home) => (
              <li key={home.dispatch_id}>
                <Link href={businessDispatchPath(businessId, home.dispatch_id)} className="flex items-center gap-3 rounded-xl border border-app-border bg-app-surface p-4 hover:bg-app-hover">
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-sm font-semibold text-app-text"><MapPin aria-hidden className="h-3.5 w-3.5" />{[home.area_label, home.distance_text].filter(Boolean).join(' · ') || 'A home'}</span>
                    {home.price_text ? <span className="mt-0.5 block text-sm text-app-text-secondary">{home.price_text}</span> : null}
                  </span>
                  <ChevronRight aria-hidden className="h-4 w-4 text-app-text-muted" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      {moving && crew ? (
        <RescheduleSheet crew={crew} businessId={businessId} onClose={() => setMoving(false)}
          onMoved={(next) => queryClient.setQueryData(['dispatch', 'crew-day', groupId, businessId], { crew_day: next })} />
      ) : null}
    </div>
  );
}

function RescheduleSheet({ crew, businessId, onClose, onMoved }: { crew: dispatch.CrewDay; businessId: string; onClose: () => void; onMoved: (next: dispatch.CrewDay) => void }) {
  const [day, setDay] = useState('');
  const [from, setFrom] = useState('09:00');
  const [to, setTo] = useState('13:00');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const send = async () => {
    const start = day ? new Date(`${day}T${from}:00`) : null;
    const end = day ? new Date(`${day}T${to}:00`) : null;
    if (!start || !end || !(end > start)) { setProblem('Pick a day and a time.'); return; }
    if (end.getTime() - start.getTime() > 12 * 3600 * 1000) { setProblem('A Crew Day is 12 hours at most.'); return; }
    if (start.getTime() < Date.now() || start.getTime() > Date.now() + 5 * 24 * 3600 * 1000) { setProblem('Pick a day within the next five days.'); return; }
    setBusy(true);
    setProblem(null);
    try {
      const answer = await api.dispatch.rescheduleCrewDay(crew.group_id, { business_id: businessId, window: { start_at: start.toISOString(), end_at: end.toISOString() }, reason: reason.trim() || null });
      onMoved(answer.crew_day);
      toast.success('Moved. Each home approves the new day.');
      onClose();
    } catch (error) {
      setProblem(apiError(error).message);
      setBusy(false);
    }
  };
  return (
    <BottomSheet open onClose={() => { if (!busy) onClose(); }} title="Move the day" subhead="Every home is asked to approve the new day; one that doesn’t is released.">
      <div className="space-y-3" data-testid="crew.reschedule.sheet">
        <div className="flex flex-wrap gap-2">
          <input type="date" aria-label="New day" value={day} min={dayFromToday(0)} max={dayFromToday(4)} onChange={(e) => setDay(e.target.value)} className={`${FIELD} w-auto`} />
          <input type="time" aria-label="From" value={from} onChange={(e) => setFrom(e.target.value)} className={`${FIELD} w-auto`} />
          <input type="time" aria-label="Until" value={to} onChange={(e) => setTo(e.target.value)} className={`${FIELD} w-auto`} />
        </div>
        <input aria-label="Why (optional)" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="Heavy rain forecast" className={FIELD} />
        {problem ? <p role="alert" className="text-sm text-red-600">{problem}</p> : null}
        <button type="button" disabled={busy} onClick={() => void send()} className={SEND}>{busy ? 'Moving…' : 'Move it'}</button>
      </div>
    </BottomSheet>
  );
}
