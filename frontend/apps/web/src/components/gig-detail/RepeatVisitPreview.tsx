'use client';

import { useEffect, useMemo, useState } from 'react';
import { formatCurrency } from '@pantopus/utils';
import { useParams } from 'next/navigation';
import { CalendarDays, Check } from 'lucide-react';
import { toField } from '@/components/deals/times';
import TimezoneSelector from '@/components/scheduling/TimezoneSelector';
import BottomSheet from '@/components/ui/BottomSheet';
import { useGigListSession } from '@/hooks/useGigListSession';
import { useMe } from '@/lib/me';

type Party = { id?: string; type?: string | null; displayName?: string | null };

export interface VisitReceipt {
  id?: string;
  user_id?: string;
  creator?: Party | null;
  status?: string;
  accepted_by?: string | null;
  acceptedBy?: Party | null;
  owner_confirmed_at?: string | null;
  worker_completed_at?: string | null;
  completion_problem_at?: string | null;
  payment_id?: string | null;
  payment_status?: string;
  time_zone?: string | null;
  estimated_duration?: number | null;
  blocked?: unknown;
}

const captured = new Set(['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred']);

function validZone(value?: string | null) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try { return new Intl.DateTimeFormat('en-US', { timeZone: value }).resolvedOptions().timeZone; }
  catch { return ''; }
}

// A local planning aid only. This receipt does not establish eligibility, availability or a new price.
export default function RepeatVisitPreview({ receipt }: { receipt: VisitReceipt }) {
  const session = useGigListSession();
  const { data: viewer } = useMe({ enabled: false });
  const params = useParams();
  if (!session.active || !viewer?.id || receipt.user_id !== viewer.id || params.id !== receipt.id
    || receipt.status !== 'completed' || !receipt.owner_confirmed_at || receipt.blocked
    || receipt.creator?.type !== 'local' || receipt.creator.id !== viewer.id) return null;

  const helper = receipt.acceptedBy;
  const name = typeof helper?.displayName === 'string' ? helper.displayName.trim() : '';
  if (!receipt.id || !receipt.accepted_by || receipt.accepted_by === viewer.id
    || helper?.type !== 'local' || helper.id !== receipt.accepted_by || !name || name === 'Pantopus member'
    || !Number.isFinite(Date.parse(receipt.worker_completed_at ?? ''))
    || !Number.isFinite(Date.parse(receipt.owner_confirmed_at)) || receipt.completion_problem_at
    || typeof receipt.payment_id !== 'string' || !receipt.payment_id.trim() || !captured.has(receipt.payment_status ?? '')) {
    return <p className="text-sm text-app-text-secondary">Repeat visits can’t be previewed from this receipt.</p>;
  }

  const zone = validZone(receipt.time_zone);
  const minutes = typeof receipt.estimated_duration === 'number' ? receipt.estimated_duration * 60 : 0;
  const scope = [session.key, viewer.id, receipt.id, helper.id, receipt.owner_confirmed_at, receipt.payment_id, zone, minutes];
  return <VisitEditor key={JSON.stringify(scope)} name={name} zone={zone} minutes={minutes} />;
}

const DAY = 86_400_000;
const cadences = ['Every week', 'Every 2 weeks', 'Every month'] as const;
type Draft = {
  day: string; time: string; zone: string; minutes: number;
  cadence: typeof cadences[number]; count: number; through: string | null;
};
type Visit = { start: number; day: string; hours: string; cutoff: string };
type Preview = { message: string } | { visits: Visit[] };

// Apply calendar arithmetic to local dates, never to the elapsed time between visits.
// On either side of a clock change try both offsets and require exactly one round trip.
function instant(local: string, zone: string) {
  const wanted = Date.parse(local + ':00Z');
  const matches = new Set<number>();
  for (const probe of [wanted - DAY, wanted + DAY]) {
    const wall = toField(new Date(probe), zone);
    const at = wanted - (Date.parse(wall + ':00Z') - probe);
    if (toField(new Date(at), zone) === local) matches.add(at);
  }
  return Array.from(matches);
}

// Clamp to the final day if the sixth month has fewer days than the first.
function lastEndDate(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return '';
  const [year, month, date] = day.split('-').map(Number);
  const last = new Date(Date.UTC(year, month + 6, 0));
  if (last.getUTCFullYear() > 9999) return '9999-12-31';
  last.setUTCDate(Math.min(date, last.getUTCDate()));
  return last.toISOString().slice(0, 10);
}

function project({ day, time, zone, minutes, cadence, count, through }: Draft): Preview {
  if (!zone || !day || !time || !minutes) return { message: 'Choose the time zone, first visit and length to see all the dates.' };
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || !/^\d\d:\d\d$/.test(time)) return { message: 'Check the first date and time.' };
  const [year, month, date] = day.split('-').map(Number);
  const monthly = cadence === 'Every month';
  if (monthly && date > 28) return { message: 'Some months are shorter. Pick a first visit from the 1st to the 28th.' };

  if (through !== null && (!through || through < day || through > lastEndDate(day))) {
    return { message: 'Choose an end date within six months of the first visit.' };
  }

  const dateLabel = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  const clock = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  const visits: Visit[] = [];
  const step = cadence === 'Every week' ? 7 : 14;
  // Inspect a possible 27th date so a longer term is never silently shortened.
  const limit = through === null ? count : 27;
  for (let i = 0; i < limit; i++) {
    const calendar = new Date(Date.UTC(year, month - 1 + (monthly ? i : 0), date + (monthly ? 0 : step * i)));
    if (calendar.getUTCFullYear() > 9999) return { message: 'Choose an earlier first visit.' };
    const local = calendar.toISOString().slice(0, 10);
    if (through !== null && local > through) break;
    if (i === 26) return { message: 'That would include more than 26 visits. Choose an earlier end date.' };
    const candidates = instant(local + 'T' + time, zone);
    if (candidates.length !== 1) {
      const issue = candidates.length ? 'occurs twice' : 'doesn’t exist';
      return { message: `On ${local}, ${time} ${issue} in ${zone}. Choose another start time or date.` };
    }
    const start = candidates[0];
    const end = start + minutes * 60_000;
    const until = start - DAY;
    const finish = dateLabel.format(end) === dateLabel.format(start) ? '' : dateLabel.format(end) + ', ';
    visits.push({
      start, day: dateLabel.format(start),
      hours: `${clock.format(start)} – ${finish}${clock.format(end)}`,
      cutoff: `${dateLabel.format(until)}, ${clock.format(until)}`,
    });
  }
  return visits.length < 2 ? { message: 'Choose an end date that includes at least two visits.' } : { visits };
}

const field = 'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-app-border bg-app-surface px-2 py-2 text-base text-app-text';
const card = 'min-w-0 space-y-3 rounded-2xl border border-app-border bg-app-surface p-4';
const chip = 'inline-flex min-h-11 items-center gap-1 rounded-full border border-app-border px-3 py-2 aria-pressed:border-app-info aria-pressed:bg-app-info-bg aria-pressed:font-semibold aria-pressed:text-app-info';

function VisitEditor({ name, zone, minutes }: { name: string; zone: string; minutes: number }) {
  const [open, setOpen] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [draft, setDraft] = useState<Draft>({
    day: '', time: '', zone, minutes: [30, 60, 120, 240].includes(minutes) ? minutes : 0,
    cadence: 'Every 2 weeks', count: 12, through: null,
  });
  const [budget, setBudget] = useState('');
  const [skip, setSkip] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const edit = (next: Partial<Draft>) => {
    setDraft((prior) => ({ ...prior, ...next }));
    setSkip(0);
    setNow(Date.now());
  };
  const result = useMemo(() => project(draft), [draft]);
  const dates = 'visits' in result ? result.visits : null;
  const first = dates?.[0];
  const total = dates?.length ?? 0;
  const chosen = dates?.[skip - 1];
  const following = dates?.[skip];
  const cutoff = chosen ? chosen.start - DAY : undefined;
  const skipped = cutoff !== undefined && now < cutoff ? chosen : null;
  // A skip changes which visits would happen, never the original numbering or term.
  const kept = dates?.filter(visit => visit !== skipped) ?? [];
  const firstKept = kept[0];
  const lastKept = kept[kept.length - 1];

  // Re-evaluate a simulated skip at its exact boundary, including after returning to this tab.
  useEffect(() => {
    if (!open || !first) return;
    const refresh = () => setNow(Date.now());
    const boundary = cutoff !== undefined && cutoff > now ? Math.min(cutoff, first.start) : first.start;
    const timer = boundary > now ? window.setTimeout(refresh, Math.min(DAY, boundary - now)) : undefined;
    window.addEventListener('focus', refresh);
    return () => { window.clearTimeout(timer); window.removeEventListener('focus', refresh); };
  }, [open, first, cutoff, now]);

  const today = draft.zone ? toField(new Date(now), draft.zone).slice(0, 10) : '';
  const alternative = draft.day.slice(0, 8) + '28';
  // This is the poster's own planning amount, never a prior charge or an agreed rate.
  const entered = /^(\d{1,6})(?:\.(\d{0,2}))?$/.exec(budget.trim());
  const cents = entered ? Number(entered[1]) * 100 + Number((entered[2] || '').padEnd(2, '0')) : 0;
  const close = () => { setChoosing(false); setOpen(false); };

  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => { setNow(Date.now()); setOpen(true); }}
        className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-app-border bg-app-surface p-3 text-sm font-semibold text-app-info hover:bg-app-hover">
        <CalendarDays className="h-5 w-5 shrink-0" aria-hidden />
        <span className="min-w-0 break-words">Preview repeat visits with {name}</span>
      </button>
      <BottomSheet open={open} onClose={close} title="Preview repeat visits" tall className="lg:max-w-4xl">
        <div className="grid items-start gap-4 text-sm text-app-text lg:grid-cols-2">
          <div className="col-span-full space-y-1">
            <p className="break-words text-lg font-bold">Visits with {name}</p>
            <p>Private draft. Nothing is sent, booked or charged. Availability hasn’t been checked.</p>
            <p className="text-app-text-secondary">You can reopen this draft here until you reload the page.</p>
          </div>
          <div className={card}>
            <button type="button" aria-haspopup="dialog" className="min-h-11 w-full break-words text-left font-semibold text-app-info"
              onClick={() => setChoosing(true)}>
              {draft.zone ? `Visit time zone · ${draft.zone.replace(/_/g, ' ')} · Change` : 'Choose the time zone where the work happens'}
            </button>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              <label className="min-w-0">First visit
                <input type="date" autoComplete="off" min={today} max="9999-12-31" className={field}
                  value={draft.day} onChange={(e) => edit({ day: e.target.value })} />
              </label>
              <label className="min-w-0">Start time
                <input type="time" autoComplete="off" className={field} value={draft.time}
                  onChange={(e) => edit({ time: e.target.value })} />
              </label>
              <label className="min-w-0">Length of each visit
                <select className={field} value={draft.minutes} onChange={(e) => edit({ minutes: Number(e.target.value) })}>
                  <option value={0}>Choose a length</option>
                  <option value={30}>30 minutes</option>
                  <option value={60}>1 hour</option>
                  <option value={120}>2 hours</option>
                  <option value={240}>4 hours</option>
                </select>
              </label>
              <label className="min-w-0">Budget per visit ($, optional)
                <input type="text" inputMode="decimal" autoComplete="off" placeholder="Enter amount" value={budget}
                  aria-invalid={Boolean(budget && !cents)} onChange={e => setBudget(e.target.value)} className={field} />
                {budget && !cents && <span role="alert" className="text-xs text-app-text-secondary">Enter a positive amount up to $999,999.99.</span>}
              </label>
            </div>
            <fieldset className="min-w-0">
              <legend className="mb-2 font-semibold">How often</legend>
              <div className="flex flex-wrap gap-2">
                {cadences.map((choice) => (
                  <button type="button" key={choice} aria-pressed={choice === draft.cadence}
                    onClick={() => { if (draft.cadence !== choice) edit({ cadence: choice }); }}
                    className={chip}>
                    {choice === draft.cadence && <Check className="h-4 w-4" aria-hidden />}{choice}
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset className="min-w-0">
              <legend className="mb-2 font-semibold">For how long</legend>
              <div className="flex flex-wrap gap-2">
                {[6, 12, 26, 'End date'].map(term => {
                  const selected = typeof term === 'number' ? draft.through === null && draft.count === term : draft.through !== null;
                  return (
                    <button key={term} type="button" aria-pressed={selected} className={chip}
                      onClick={() => {
                        if (!selected) edit(typeof term === 'number' ? { count: term, through: null } : { through: '' });
                      }}>
                      {selected && <Check className="h-4 w-4" aria-hidden />}{typeof term === 'number' ? term + ' visits' : term}
                    </button>
                  );
                })}
              </div>
              <label className="mt-3 block">
                {draft.through !== null ? (
                  <>Last day to include
                    <input className={field} type="date" min={draft.day || today} max={lastEndDate(draft.day)}
                      value={draft.through} onChange={e => edit({ through: e.target.value })} />
                  </>
                ) : (
                  <>Number of visits
                    <select className={field} value={draft.count} onChange={e => edit({ count: Number(e.target.value) })}>
                      {Array.from({ length: 25 }, (_, i) => <option key={i} value={i + 2}>{i + 2} visits</option>)}
                    </select>
                  </>
                )}
              </label>
            </fieldset>
          </div>
          {'message' in result || !first || first.start <= now ? (
            <div className={card} role="status">
              <p>{'message' in result ? result.message : 'Choose a first visit in the future.'}</p>
              {draft.cadence === 'Every month' && Number(draft.day.slice(8)) > 28 && alternative >= today && (
                <button type="button" className="min-h-11 font-semibold text-app-info" onClick={() => edit({ day: alternative })}>
                  Use the 28th of each month
                </button>
              )}
            </div>
          ) : (
            <div className={card}>
              <div role="status">
                <p className="font-semibold">{draft.cadence} · {skipped ? kept.length + ' of ' : ''}{total} visits</p>
                <p>{firstKept.day}{lastKept !== firstKept && ` to ${lastKept.day}`}</p>
                <p>{skipped ? `Visit ${result.visits.indexOf(firstKept) + 1} of ${total}` : 'First visit'} · {firstKept.hours}</p>
                <p className="mt-1 text-app-text-secondary">The local start time stays the same when clocks change. No automatic renewal.</p>
              </div>
              <label className="block">Try one free skip
                <select className={field} value={skip} onChange={(e) => { setNow(Date.now()); setSkip(Number(e.target.value)); }}>
                  <option value={0}>Keep all visits</option>
                  {result.visits.map((visit, i) => <option key={visit.start} value={i + 1}>Visit {i + 1} · {visit.day}</option>)}
                </select>
              </label>
              <div className="text-app-text-secondary" role="status">
                {chosen ? skipped ? (
                  <div className="space-y-1">
                    <p>Visit {skip} would be free to skip before {chosen.cutoff} if no money is on hold.</p>
                    <p className="font-semibold text-app-text">
                      {following
                        ? <>After the skip, visit {skip + 1} of {total} would be {following.day}, {following.hours}.</>
                        : <>The last visit would be {lastKept.day}. No new date would be added.</>}
                    </p>
                    <p>{kept.length === 1 ? '1 visit' : kept.length + ' visits'} would remain. The schedule would still end {result.visits[total - 1].day}.</p>
                  </div>
                ) : <p>The free skip deadline was {chosen.cutoff}. All dates remain in this preview.</p>
                  : <p>Either person could skip for free more than 24 hours before a visit if no money is on hold.</p>}
              </div>
              {cents > 0 && (
                <div className="space-y-1 rounded-xl bg-app-surface-sunken p-3" role="status">
                  <p className="font-semibold">Your budget</p>
                  <p className="flex justify-between"><span>Per visit</span><span>{formatCurrency(cents / 100)}</span></p>
                  <p className="flex justify-between"><span>If all {total} happen</span><span>{formatCurrency(cents * total / 100)}</span></p>
                  {skipped && <p className="flex justify-between"><span>With one skip</span><span>{formatCurrency(cents * (total - 1) / 100)}</span></p>}
                  <p className="flex justify-between font-semibold"><span>Charged today</span><span>$0</span></p>
                  <p className="text-xs text-app-text-secondary">You and {name} would still need to agree on the work, dates and price.</p>
                </div>
              )}
              <ol aria-label="Visit dates" tabIndex={0}
                className="divide-y divide-app-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-app-info lg:max-h-60 lg:overflow-y-auto">
                {result.visits.map((visit, i) => (
                  <li key={visit.start} className="py-2">
                    <p className="font-semibold">Visit {i + 1} · {visit === skipped ? 'Skipped in preview' : 'Proposed'}</p>
                    <p>{visit.day}</p>
                    <p className="text-app-text-secondary">{visit.hours}</p>
                  </li>
                ))}
              </ol>
            </div>
          )}
          <button type="button" onClick={close} className="col-span-full min-h-11 w-full rounded-xl bg-sky-700 px-4 py-3 font-semibold text-white hover:bg-sky-800">
            Close preview
          </button>
        </div>
      </BottomSheet>
      <TimezoneSelector open={choosing} value={draft.zone} onSelect={(next) => {
        const zone = validZone(next);
        if (zone !== draft.zone) edit({ zone });
      }}
        onClose={() => setChoosing(false)} />
    </>
  );
}
