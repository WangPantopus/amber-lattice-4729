'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy } from 'lucide-react';
import * as api from '@pantopus/api';
import type { serviceBooking } from '@pantopus/api';
import type { ServiceWay, VisitInTheWay } from '@pantopus/types';
import { copyToClipboard } from '@pantopus/utils';
import BottomSheet from '@/components/ui/BottomSheet';
import { toast } from '@/components/ui/toast-store';
import { apiError, formatCents, parseDollars } from '@/components/money/money';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { WayWords } from '@/components/business/public/ServiceAction';
import { decodeError } from '@/components/scheduling/decodeError';
import { chosenNeeds, NeedsPicker, VisitsInTheWay, visitsOf, type NeedsChoice } from '@/components/scheduling/business/needs';

import AddOnsEditor, { draftsOf, rowsOf, type AddOnRow } from './AddOnsEditor';

export const serviceBookingKey = (businessId: string, itemId?: string) => ['service-booking', businessId, ...(itemId ? [itemId] : [])] as const;

// On, but the page customers book on is off or paused: the switch still works, and one press opens the page.
const STILL_ON = new Set(['PAGE_PAUSED', 'PAGE_OFF']);
// On too, and settled by choosing what it needs again and saving.
const NEEDS_ELSEWHERE = 'NEEDS_ELSEWHERE';
const LENGTHS = [15, 30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 480];

function lengthText(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? `${hours} hr` : '', rest ? `${rest} min` : ''].filter(Boolean).join(' ');
}

function fixHref(businessId: string, itemId: string, fix: string | null | undefined): { href: string; label: string } | null {
  if (fix === 'hours' || fix === 'location') return { href: businessTabHref(businessId, 'locations'), label: fix === 'hours' ? 'Add your hours' : 'Add your address' };
  if (fix === 'phone' || fix === 'website') return { href: `/app/business/${encodeURIComponent(businessId)}/settings/profile`, label: fix === 'phone' ? 'Add your phone' : 'Add your website' };
  if (fix === 'payouts') return { href: `${businessTabHref(businessId, 'money')}&section=payouts`, label: 'Set up payouts' };
  if (fix === 'service') return { href: `/app/business/${businessId}/catalog/${itemId}/edit`, label: 'Edit the service' };
  return null;
}

interface Draft {
  on: boolean;
  pay: string;
  deposit: string;
  cancel: string | null;
  minutes: number;
  approve: boolean;
  staff: string[];
  where: string | null;
  needs: NeedsChoice;
  addOns: AddOnRow[];
  /** The list this was changed from: somebody else's save meanwhile is never written over. */
  addOnsSeen: AddOnRow[];
}

const dollars = (cents: number | null | undefined) => (cents ? (cents % 100 ? (cents / 100).toFixed(2) : String(cents / 100)) : '');

function draftOf(booking: serviceBooking.ServiceBooking): Draft {
  return { on: booking.on, pay: booking.pay, deposit: dollars(booking.deposit_cents), cancel: booking.cancel ?? null, minutes: booking.duration_min, approve: booking.requires_approval, staff: booking.staff_user_ids, where: booking.where ?? null, needs: chosenNeeds(booking.needs), addOns: rowsOf(booking.add_ons), addOnsSeen: rowsOf(booking.add_ons) };
}

/** A few ways to do it, as the server sends them: one that isn't possible says why. */
function Choices({ name, label, choices, value, onPick }: {
  name: string;
  label: string;
  choices: serviceBooking.ServiceChoice[];
  value: string | null;
  onPick: (key: string) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-xs text-app-text-secondary">{label}</legend>
      <div className="space-y-2">
        {choices.map((c) => (
          <label key={c.key} className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 ${value === c.key ? 'border-violet-500 bg-violet-50' : 'border-app-border'} ${c.available ? 'cursor-pointer' : 'opacity-70'}`}>
            <input type="radio" name={name} value={c.key} checked={value === c.key} disabled={!c.available} onChange={() => onPick(c.key)} className="mt-0.5 h-4 w-4 accent-violet-600" data-testid={`${name}-${c.key}`} />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-app-text">{c.label}</span>
              <span className="block text-xs text-app-text-secondary">{c.available ? c.detail : c.why_not || c.detail}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** What customers can do beside booking: any of them, each with what it needs. One that is on and lost that stays on until it is back. */
function WayChoices({ choices, picked, onPick, fixFor }: {
  choices: serviceBooking.ServiceWayChoice[];
  picked: string[];
  onPick: (keys: string[]) => void;
  fixFor: (fix: string | null) => { href: string; label: string } | null;
}) {
  return (
    <fieldset className="min-w-0" data-testid="service-ways-choices">
      <legend className="text-sm font-semibold text-app-text">What else customers can do</legend>
      <p className="mb-2 text-xs text-app-text-secondary">These show on your page for this service, beside online booking or without it.</p>
      <div className="space-y-2">
        {choices.map((c) => {
          const on = picked.includes(c.key);
          const fix = c.why_not ? fixFor(c.fix) : null;
          return (
            <div key={c.key} className={`rounded-lg border px-3 py-2.5 ${on ? 'border-violet-500 bg-violet-50' : 'border-app-border'}`}>
              <label className={`flex items-start gap-2.5 ${c.why_not && !c.on ? 'opacity-70' : 'cursor-pointer'}`}>
                <input type="checkbox" checked={on} disabled={Boolean(c.why_not) && !c.on} className="mt-0.5 h-4 w-4 accent-violet-600" data-testid={`service-way-${c.key}`}
                  onChange={(e) => onPick(choices.map((one) => one.key).filter((key) => (key === c.key ? e.target.checked : picked.includes(key))))} />
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-app-text">{c.label}</span>
                  <span className="block text-xs text-app-text-secondary">{c.detail}</span>
                </span>
              </label>
              {c.why_not && (
                <p className="mt-1 pl-[26px] text-xs text-app-warning">
                  {on && 'Not on your page now. '}{c.why_not} {fix && <Link href={fix.href} className="font-semibold underline">{fix.label}</Link>}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}

/** What the page shows for this service now, as the server answers it there. */
function WaysPreview({ preview }: { preview: serviceBooking.ServiceWays['preview'] }) {
  const list = (ways: ServiceWay[], signedIn: boolean) => (
    <ul className="mt-1.5 space-y-1.5">{ways.map((way) => <li key={way.key}><WayWords way={way} signedIn={signedIn} /></li>)}</ul>
  );
  return (
    <div className="grid gap-3 text-app-text sm:grid-cols-2" data-testid="service-ways-preview">
      <div className="min-w-0"><p className="text-xs text-app-text-secondary">Signed out</p>{list(preview.signed_out, false)}</div>
      <div className="min-w-0"><p className="text-xs text-app-text-secondary">Signed in</p>{list(preview.signed_in, true)}</div>
    </div>
  );
}

/**
 * "Allow online booking" for one service: a switch, what customers pay to book and get back, where it is and how long it takes. The rest (who
 * does it, approving each one) is under More. Everything offered, and why something isn't, is the server's answer.
 */
export default function ServiceBookingSheet({ businessId, item, onClose, onChanged }: {
  businessId: string;
  item: { id: string; name: string };
  onClose: () => void;
  onChanged?: () => void;
}) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: serviceBookingKey(businessId, item.id),
    queryFn: async () => (await api.serviceBooking.getServiceBooking(businessId, item.id)).booking,
    staleTime: 0,
  });
  const booking = query.isError ? undefined : query.data;
  const [edited, setDraft] = useState<Draft | null>(null);
  const draft = edited ?? (booking ? draftOf(booking) : null);
  const ways = booking?.ways ?? null;
  const chosen = ways?.chosen ?? [];
  const [pickedWays, setPickedWays] = useState<string[] | null>(null);
  const picked = pickedWays ?? chosen;
  const [more, setMore] = useState(false);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ message: string; fix?: string | null; visits?: VisitInTheWay[] } | null>(null);
  const patch = (change: Partial<Draft>) => {
    if (!draft) return;
    setProblem(null);
    setDraft((now) => ({ ...(now ?? draft), ...change }));
  };

  const team = useQuery({
    queryKey: ['business-members', businessId],
    queryFn: async () => (await api.businessIam.getTeamMembers(businessId)).members,
    enabled: more || Boolean(booking?.staff_required),
    staleTime: 0,
    retry: false,
  });
  const members = team.isError ? undefined : team.data?.filter((member) => member.role_base !== 'viewer' && member.user?.id);
  const needsStaff = Boolean(draft?.on && booking?.staff_required && !draft.staff.length);

  const choices = booking?.pay_choices || [];
  const choice = choices.find((c) => c.key === draft?.pay);
  const cancelChoices = (choice?.asks_cancel && booking?.cancel_choices) || [];
  // Staff with their own schedules can work without posted business hours.
  // Let the owner pick them before saving. The server checks the actual schedules.
  const needsSchedule = booking?.blocked?.code === 'HOURS_NEEDED' || booking?.blocked?.code === 'ADDRESS_NEEDED';
  const cantSwitchOn = Boolean(booking && !booking.on && booking.blocked && !needsSchedule && !STILL_ON.has(booking.blocked.code) && booking.blocked.code !== NEEDS_ELSEWHERE);
  const readOnly = booking ? !booking.can_change : true;
  // With the page off, saving it "on" again is itself the change: that opens the page.
  const changed = Boolean(booking && draft && (JSON.stringify(draft) !== JSON.stringify(draftOf(booking)) || (draft.on && booking.blocked?.code === 'PAGE_OFF')));

  const waysChanged = Boolean(ways?.choices && picked.join() !== chosen.join());
  // An extra way was chosen, so the page shows its list for this service.
  const hasWays = Boolean(ways && (ways.chosen?.length || ways.preview.signed_out.some((way) => way.key !== 'book' && way.key !== 'request_time')));

  const toggle = () => {
    if (!draft) return;
    // Switched on for the first time: something customers can do.
    const usable = choice?.available ? draft.pay : choices.find((c) => c.available)?.key || draft.pay;
    if (!draft.on && needsSchedule) setMore(true);
    patch({ on: !draft.on, ...(draft.on ? {} : { pay: usable }) });
  };

  const save = async () => {
    if (!draft || !booking) return;
    // What they can add is saved by itself, after the rest: only when it was changed here, and only over the list this opened with.
    const addOns = draft.on && booking.add_ons?.can_change && JSON.stringify(draft.addOns) !== JSON.stringify(draft.addOnsSeen) ? draftsOf(draft.addOns) : null;
    if (addOns?.problem) { setProblem({ message: addOns.problem }); return; }
    let deposit: number | null = null;
    if (changed && draft.on && draft.pay === 'deposit') {
      deposit = parseDollars(draft.deposit);
      if (!deposit) { setProblem({ message: 'Enter the deposit as a dollar amount.' }); return; }
    }
    setBusy(true);
    setProblem(null);
    let waysSaved = false;
    let bookingSaved = false;
    try {
      // First, and by itself: booking stays as it is when this is refused, and the other way round.
      if (waysChanged) {
        const saved = (await api.serviceBooking.setServiceWays(businessId, item.id, { ways: picked, seen: chosen })).booking;
        queryClient.setQueryData(serviceBookingKey(businessId, item.id), saved);
        setPickedWays(null);
        waysSaved = true;
        onChanged?.();
        if (!changed) { toast.success('Saved.'); return; }
      }
      let result = await api.serviceBooking.setServiceBooking(businessId, item.id, draft.on ? {
        on: true, pay: draft.pay, ...(draft.pay === 'deposit' ? { deposit_cents: deposit } : {}),
        ...(cancelChoices.length && draft.cancel ? { cancel: draft.cancel } : {}),
        duration_min: draft.minutes, requires_approval: draft.approve, staff_user_ids: draft.staff,
        ...(draft.where ? { where: draft.where } : {}),
        // Only what was chosen here: what somebody else chose meanwhile stays, and a service that moved waits for its choice.
        ...(booking.needs?.available && draft.needs && JSON.stringify(draft.needs) !== JSON.stringify(chosenNeeds(booking.needs)) ? { needs: draft.needs } : {}),
      } : { on: false });
      queryClient.setQueryData(serviceBookingKey(businessId, item.id), result.booking);
      if (addOns?.list) {
        // The rest is saved by now. If this isn't, only this is left to save again.
        bookingSaved = true;
        onChanged?.();
        setDraft({ ...draftOf(result.booking), addOns: draft.addOns, addOnsSeen: draft.addOnsSeen });
        const seen = draftsOf(draft.addOnsSeen).list ?? [];
        result = { ...result, booking: (await api.serviceBooking.setServiceAddOns(businessId, item.id, addOns.list, seen)).booking };
        queryClient.setQueryData(serviceBookingKey(businessId, item.id), result.booking);
      }
      setDraft(null);
      onChanged?.();
      toast.success(result.booking.on ? (booking.on ? 'Saved.' : 'Online booking is on.') : 'Online booking is off.');
      const note = result.note ?? result.booking.note;
      if (note) toast.info(note);
      if (!result.booking.on) onClose();
    } catch (error) {
      const refused = apiError(error);
      if (refused.code === 'ADD_ONS_CHANGED') {
        // The list as it is now, to change again.
        const now = (await query.refetch()).data;
        if (now) setDraft((was) => (was ? { ...was, addOns: rowsOf(now.add_ons), addOnsSeen: rowsOf(now.add_ons) } : was));
      }
      const data = (error as { data?: { fix?: string; code?: string } } | null)?.data;
      // Somebody else chose meanwhile: what is there now is shown, and nothing of theirs is undone.
      if (data?.code === 'WAYS_CHANGED') { setPickedWays(null); void query.refetch(); }
      // What was saved before this was refused is said, so that only the rest is done again.
      setProblem({ message: bookingSaved ? `Everything else is saved. The add-ons aren’t: ${refused.message}` : waysSaved ? `What else customers can do is saved. Online booking isn’t: ${refused.message}` : refused.message, fix: data?.fix, visits: visitsOf(error) });
    } finally {
      setBusy(false);
    }
  };

  // Opens the page itself; what was changed here and not saved stays as it is.
  const reopen = async () => {
    const paused = booking?.blocked?.code === 'PAGE_PAUSED';
    setBusy(true);
    setProblem(null);
    try {
      if (paused) await api.scheduling.updateBookingPage({ is_paused: false }, { ownerType: 'business', ownerId: businessId });
      const opened = paused ? null : (await api.serviceBooking.setServiceBooking(businessId, item.id, { on: true })).booking;
      if (opened) queryClient.setQueryData(serviceBookingKey(businessId, item.id), opened);
      const now = opened ?? (await query.refetch()).data;
      if (now && !now.blocked) toast.success('Customers can book again.');
      if (opened?.note) toast.info(opened.note);
      onChanged?.();
    } catch (error) {
      setProblem({ message: paused ? decodeError(error).message : apiError(error).message });
    } finally {
      setBusy(false);
    }
  };

  const fix = fixHref(businessId, item.id, booking?.blocked?.fix);
  const problemFix = fixHref(businessId, item.id, problem?.fix);

  if (preview && draft && booking && !readOnly && !query.isError) {
    return <CustomerPreview name={item.name} booking={booking} draft={draft} ways={hasWays || waysChanged ? { shown: hasWays && ways?.preview.signed_out.length ? ways.preview : null, unsaved: waysChanged || changed } : null} onClose={() => setPreview(false)} />;
  }

  return (
    <BottomSheet open onClose={() => { if (!busy) onClose(); }} title="Online booking" subhead={item.name}
      footer={booking && draft && !readOnly ? (
        <div className="space-y-2">
          {problem && (
            <div role="alert" className="text-sm text-red-600" data-testid="service-booking-error">
              {problem.message} {problemFix && <Link href={problemFix.href} className="font-semibold underline">{problemFix.label}</Link>}
              <VisitsInTheWay visits={problem.visits ?? []} owner={{ ownerType: 'business', ownerId: businessId }} />
            </div>
          )}
          <button type="button" onClick={() => setPreview(true)} disabled={busy || needsStaff || query.isError || query.isFetching}
            className="min-h-11 w-full rounded-lg border border-app-border text-sm font-semibold text-app-link hover:bg-app-hover disabled:opacity-50">
            See it as a customer
          </button>
          <button type="button" onClick={() => void save()} disabled={busy || !(changed || waysChanged) || (needsStaff && changed)} data-testid="service-booking-save"
            className="h-11 w-full rounded-lg bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>
        </div>
      ) : undefined}>
      {!booking || !draft ? (
        query.isError ? (
          <div role="alert" className="py-6 text-center">
            <p className="text-sm text-app-text-secondary">{apiError(query.error).message}</p>
            <button type="button" onClick={() => void query.refetch()} className="mt-2 text-sm font-semibold text-violet-700 hover:underline">Try again</button>
          </div>
        ) : <div className="h-40 animate-pulse rounded-xl bg-app-surface-sunken" role="status" aria-label="Loading online booking" />
      ) : (
        <>
        <fieldset disabled={readOnly || busy} className="min-w-0 space-y-4" data-testid="service-booking">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p id="service-booking-switch" className="text-sm font-semibold text-app-text">Allow online booking</p>
              <p className="text-xs text-app-text-secondary">{draft.approve ? 'Customers request a time. You confirm it.' : 'Customers can book an available time themselves.'}</p>
            </div>
            <button type="button" role="switch" aria-checked={draft.on} aria-labelledby="service-booking-switch" onClick={toggle} disabled={cantSwitchOn} data-testid="service-booking-switch"
              className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-50 ${draft.on ? 'bg-violet-600' : 'bg-app-border-strong'}`}>
              <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${draft.on ? 'left-6' : 'left-1'}`} />
            </button>
          </div>

          {readOnly && <p className="text-sm text-app-text-secondary">Your role can see this but not change it.</p>}
          {booking.blocked && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900" data-testid="service-booking-blocked">
              {needsSchedule ? 'Add business hours with a time zone, or choose someone with a work schedule.' : booking.blocked.text}{' '}
              {fix && <Link href={fix.href} className="font-semibold underline">{fix.label}</Link>}
              {booking.on && !booking.staff_required && !readOnly && STILL_ON.has(booking.blocked.code) && (
                <button type="button" onClick={() => void reopen()} data-testid="service-booking-reopen" className="font-semibold underline disabled:opacity-50">
                  {booking.blocked.code === 'PAGE_PAUSED' ? 'Take bookings again' : 'Open bookings'}
                </button>
              )}
            </div>
          )}

          {draft.on && (
            <>
              <Choices name="service-pay" label="They pay" choices={choices} value={draft.pay} onPick={(pay) => patch({ pay })} />
              {draft.pay === 'deposit' && (
                <div>
                  <label htmlFor="service-deposit" className="mb-1 block text-xs text-app-text-secondary">Deposit</label>
                  <input id="service-deposit" type="text" inputMode="decimal" autoComplete="off" value={draft.deposit} onChange={(e) => patch({ deposit: e.target.value })} placeholder="$0.00"
                    className="w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text placeholder:text-app-text-muted focus:outline-none focus:ring-1 focus:ring-violet-500 sm:max-w-40 sm:text-sm" />
                </div>
              )}
              {cancelChoices.length > 0 && (
                <Choices name="service-cancel" label="If they cancel" choices={cancelChoices} value={draft.cancel} onPick={(cancel) => patch({ cancel })} />
              )}
              {booking.where_choices && booking.where_choices.length > 0 && (
                <Choices name="service-where" label="Where" choices={booking.where_choices} value={draft.where} onPick={(where) => patch({ where })} />
              )}
              <div>
                <label htmlFor="service-length" className="mb-1 block text-xs text-app-text-secondary">How long it takes</label>
                <select id="service-length" value={draft.minutes} onChange={(e) => patch({ minutes: Number(e.target.value) })}
                  className="w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text focus:outline-none focus:ring-1 focus:ring-violet-500 sm:max-w-52 sm:text-sm">
                  {[...new Set([...LENGTHS, draft.minutes])].filter(Boolean).sort((a, b) => a - b).map((m) => <option key={m} value={m}>{lengthText(m)}</option>)}
                </select>
              </div>
              {booking.hours_text && <p className="text-xs text-app-text-secondary">{booking.hours_text}</p>}
              {booking.needs && (
                <fieldset className="min-w-0">
                  <legend className="mb-1.5 text-xs text-app-text-secondary">What it needs</legend>
                  <NeedsPicker needs={booking.needs} value={draft.needs} onChange={(needs) => patch({ needs })}
                    owner={{ ownerType: 'business', ownerId: businessId }} isClass={booking.is_class} disabled={readOnly || busy} />
                </fieldset>
              )}

              {booking.add_ons && <AddOnsEditor sheet={booking.add_ons} rows={draft.addOns} onChange={(addOns) => patch({ addOns })} />}

              {needsStaff && (
                <p role="alert" className="text-sm text-amber-800 dark:text-amber-200">
                  The people you picked can no longer take bookings. Choose who will do this service or turn off online booking.
                </p>
              )}
              {!more && !booking.staff_required ? (
                <button type="button" onClick={() => setMore(true)} className="text-sm font-semibold text-violet-700 hover:underline">More</button>
              ) : (
                <div className="space-y-4">
                  <label className="flex items-start gap-2.5">
                    <input type="checkbox" checked={draft.approve} onChange={(e) => patch({ approve: e.target.checked })} className="mt-0.5 h-4 w-4 accent-violet-600" />
                    <span><span className="block text-sm font-medium text-app-text">Approve each booking</span><span className="block text-xs text-app-text-secondary">You say yes or no before it&apos;s confirmed.</span></span>
                  </label>
                  {members && members.length > (needsSchedule || booking.staff_required ? 0 : 1) && (
                    <fieldset>
                      <legend className="mb-1.5 text-xs text-app-text-secondary">Who does it</legend>
                      <div className="space-y-1.5">
                        {members.map((member) => {
                          const id = member.user?.id;
                          if (!id) return null;
                          return (
                            <label key={id} className="flex items-center gap-2.5 text-sm text-app-text">
                              <input type="checkbox" checked={draft.staff.includes(id)} className="h-4 w-4 accent-violet-600"
                                onChange={(e) => patch({ staff: e.target.checked ? [...draft.staff, id] : draft.staff.filter((s) => s !== id) })} />
                              {member.user?.name || member.user?.username || 'Team member'}
                            </label>
                          );
                        })}
                      </div>
                      <p className="mt-1.5 text-xs text-app-text-secondary">{needsStaff ? 'Pick at least one person.' : draft.staff.length === 0 ? 'No one picked: whoever runs the business.' : draft.staff.length === 1 ? 'Customers see their free times.' : 'Whoever is free, in turn. Customers see only the business.'}</p>
                    </fieldset>
                  )}
                  {/* The team couldn't be read, or isn't this person's to read: what is saved keeps the people already picked. */}
                  {team.isError && (
                    <p className="text-xs text-app-text-secondary" data-testid="service-team-unread">
                      {(team.error as { statusCode?: number } | null)?.statusCode === 403 ? (
                        "Your role can't see the team, so who does it stays as it is."
                      ) : (
                        <>
                          We couldn&apos;t load your team, so who does it stays as it is.{' '}
                          <button type="button" onClick={() => void team.refetch()} className="font-semibold text-violet-700 hover:underline">Try again</button>
                        </>
                      )}
                    </p>
                  )}
                </div>
              )}
            </>
          )}
          {ways?.choices && <WayChoices choices={ways.choices} picked={picked} onPick={(keys) => { setProblem(null); setPickedWays(keys); }} fixFor={(key) => fixHref(businessId, item.id, key)} />}
        </fieldset>
        {readOnly && hasWays && ways && ways.preview.signed_out.length > 0 && (
          <div className="mt-4 border-t border-app-border pt-4">
            <p className="mb-2 text-sm font-semibold text-app-text">On your page</p>
            <WaysPreview preview={ways.preview} />
          </div>
        )}
        {/* Outside the fieldset: someone who can read this and not change it can still copy the link. */}
        {booking.on && !booking.staff_required && booking.book_url && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-app-border px-3 py-2">
            <span className="min-w-0 flex-1 truncate text-sm text-app-text-secondary">{booking.book_url.replace(/^https?:\/\//, '')}</span>
            <button type="button" onClick={() => void copyToClipboard(booking.book_url!).then((ok) => (ok ? toast.success('Link copied') : toast.error('Could not copy the link')))}
              className="flex shrink-0 items-center gap-1 text-sm font-semibold text-violet-700 hover:underline"><Copy className="h-3.5 w-3.5" aria-hidden /> Copy</button>
          </div>
        )}
        </>
      )}
    </BottomSheet>
  );
}

/** Only the editor's choices. Opening a live booking link would show the saved settings and miss new services. */
function CustomerPreview({ name, booking, draft, ways, onClose }: {
  name: string;
  booking: serviceBooking.ServiceBooking;
  draft: Draft;
  /** What the page shows beside booking, as it is saved; `unsaved`: something here isn't yet. Null: booking alone. */
  ways: { shown: serviceBooking.ServiceWays['preview'] | null; unsaved: boolean } | null;
  onClose: () => void;
}) {
  const pay = booking.pay_choices.find((c) => c.key === draft.pay);
  const where = booking.where_choices?.find((c) => c.key === draft.where);
  const cancel = pay?.asks_cancel && booking.cancel_choices?.find((c) => c.key === draft.cancel);
  const online = draft.pay === 'full' || draft.pay === 'deposit';
  const deposit = draft.pay === 'deposit' ? parseDollars(draft.deposit) : null;
  const invalidDeposit = draft.pay === 'deposit' && (!deposit || pay?.min_cents == null || pay.max_cents == null
    || deposit < pay.min_cents || deposit > pay.max_cents);
  const depositHint = pay?.min_cents != null && pay.max_cents != null
    ? `Use a deposit from ${formatCents(pay.min_cents)} to ${formatCents(pay.max_cents)}.`
    : 'Check the deposit before previewing payment.';
  const sameSettings = JSON.stringify(draft) === JSON.stringify(draftOf(booking));
  const issue = booking.blocked?.text
    || (!pay?.available && (pay?.why_not || 'Check how customers pay.'))
    || (draft.where && !where?.available && (where?.why_not || 'Check where the service takes place.'))
    || (invalidDeposit && depositHint);
  const guest = !online ? 'Enter a name and email. No account needed.'
    : booking.guest_payments_available === true ? 'Use a name, email and card to continue without an account.'
    : booking.guest_payments_available === false ? 'Sign in to pay for this appointment.'
    : 'The booking page will show whether payment needs a sign-in.';

  return (
    <BottomSheet open onClose={onClose} title="Preview" subhead="Nothing is saved or booked here." className="md:max-w-2xl"
      footer={<button type="button" className="min-h-11 w-full rounded-lg border border-app-border text-sm font-semibold text-app-link hover:bg-app-hover" onClick={onClose}>Go on editing</button>}>
      <div className="grid gap-3 text-sm text-app-text md:grid-cols-2">
        <div className="min-w-0 space-y-2 rounded-xl border border-app-border p-4">
          <h4 className="break-words text-lg font-semibold">{name}</h4>
          {!draft.on ? <p>Online booking would be off for this service.</p> : (
            <>
              <p className="text-app-text-secondary">{lengthText(draft.minutes)}{where?.available && ` · ${where.label}`}</p>
              {booking.fixed_price_text && <p className="flex justify-between gap-3 border-t border-app-border pt-3">
                <span className="text-app-text-secondary">Service price</span>
                <strong>{booking.fixed_price_text}</strong>
              </p>}
              {issue ? <p role="status" className="text-app-warning">{issue}</p> : (
                <>
                  <p>{deposit ? `${formatCents(deposit)} deposit, the rest after the visit` : online ? pay?.detail : 'No payment when booking'}</p>
                  {cancel && <p className="text-app-text-secondary">{cancel.label} · {cancel.detail}</p>}
                </>
              )}
            </>
          )}
        </div>
        {draft.on && !issue && (
          <div className="min-w-0 space-y-2 rounded-xl border border-app-border p-4">
            <h4 className="font-semibold">{draft.approve ? 'Request a time' : 'Book'}</h4>
            <p>{draft.approve ? 'You must approve the request before the time is confirmed.'
              : online ? 'An available time is confirmed once payment clears.' : 'Customers can confirm an available time themselves.'}</p>
            {online && draft.approve && <p>A hold goes on the card when they send the request. They are charged only if you approve.</p>}
            <div className="border-t border-app-border pt-2">
              <p className="font-semibold">Guest</p>
              <p className="text-app-text-secondary">{guest}</p>
            </div>
            <div>
              <p className="font-semibold">Signed in</p>
              <p className="text-app-text-secondary">{online ? 'The booking belongs to the paying account.' : 'Use the account email to see the booking in My bookings.'}</p>
            </div>
            {sameSettings && booking.book_url && booking.page_slug && booking.event_type_slug ? (
              <PreviewOpening page={booking.page_slug} service={booking.event_type_slug} minutes={draft.minutes} />
            ) : (
              <p className="text-xs text-app-text-secondary">Available times are checked on the booking page after you save.</p>
            )}
          </div>
        )}
        {ways && (
          <div className="min-w-0 space-y-2 rounded-xl border border-app-border p-4 md:col-span-2">
            <h4 className="font-semibold">For this service, your page shows</h4>
            {ways.shown ? <WaysPreview preview={ways.shown} /> : <p className="text-app-text-secondary">Nothing beside online booking yet.</p>}
            {ways.unsaved && <p className="text-xs text-app-text-secondary">This is what is saved. Save to see what you changed.</p>}
          </div>
        )}
      </div>
    </BottomSheet>
  );
}

/** Only read the published, unchanged service. Omit 'asked' so an owner preview never records customer demand. */
function PreviewOpening({ page, service, minutes }: { page: string; service: string; minutes: number }) {
  const openings = useQuery({
    queryKey: ['service-preview', page, service, minutes],
    queryFn: async () => {
      const now = Date.now();
      const result = await api.publicBooking.getPublicSlots(page, service, {
        from: new Date(now).toISOString(),
        to: new Date(now + 7 * 86400000).toISOString(),
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      if (result.status === 'paused') return 'Your booking page is paused.';
      if (result.status !== 'active' || result.eventType.default_duration !== minutes) return 'Check times on the booking page.';
      const first = result.slots.find((slot) => Date.parse(slot.start) > Date.now()
        && Date.parse(slot.end) - Date.parse(slot.start) === minutes * 60000);
      if (!first) return 'No openings in the next seven days.';
      const time = new Intl.DateTimeFormat(undefined, {
        weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
      }).format(new Date(first.start));
      return `First opening · ${time}`;
    },
    gcTime: 0,
    retry: false,
  });

  return (
    <p role="status" className="border-t border-app-border pt-2 text-sm font-medium">
      {openings.isFetching ? 'Checking times…' : openings.isError ? 'Couldn’t check times. Reopen the preview to try again.' : openings.data}
    </p>
  );
}
