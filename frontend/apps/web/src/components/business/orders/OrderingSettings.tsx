'use client';

import { useEffect, useId, useState } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { CommerceSettings, CommerceSettingsPatch } from '@pantopus/api/endpoints/storefrontOrders';
import Drawer from '@/components/storefront/Drawer';
import { toast } from '@/components/ui/toast-store';
import { parseDollars } from '@/components/money/money';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { noticeText, orderProblem } from '@/components/storefront/storeWords';
import LocationWords, { changedWords, locationWordsOf, type WordsKey } from './LocationWords';

/** How long before a pickup time people have to order, in minutes: up to four days. */
const NOTICES = [15, 30, 60, 120, 240, 720, 1440, 2880, 4320, 5760];
const FIELD = 'h-11 w-full rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text disabled:opacity-60 sm:text-sm';

function Switch({ label, detail, checked, disabled, onChange }: { label: string; detail?: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className={`flex items-start justify-between gap-4 py-3 ${disabled ? 'opacity-60' : 'cursor-pointer'}`}>
      <span className="min-w-0"><span className="block text-sm font-semibold text-app-text">{label}</span>{detail && <span className="mt-0.5 block text-xs text-app-text-secondary">{detail}</span>}</span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-violet-600" />
    </label>
  );
}

/** How a business takes orders: whether, how they are paid, how long they take, tax, and where to come. */
export default function OrderingSettings({ businessId, settings, onClose, onChanged, payoutsHref }: {
  businessId: string;
  settings: CommerceSettings;
  onClose: () => void;
  onChanged: (settings: CommerceSettings) => void;
  /** Where card payments are set up, for someone who may. */
  payoutsHref: string | null;
}) {
  const id = useId();
  const [draft, setDraft] = useState(() => ({
    ordering_enabled: settings.ordering_enabled,
    prepaid_enabled: settings.prepaid_enabled,
    pay_at_pickup_enabled: settings.pay_at_pickup_enabled,
    cap: (settings.pay_at_pickup_cap_cents / 100).toFixed(0),
    prep: String(settings.default_prep_minutes),
    timeout: String(settings.accept_timeout_minutes),
    tax: settings.tax_rate_bps ? String(settings.tax_rate_bps / 100) : '',
    pickup: settings.pickup_instructions ?? '',
    car: settings.car_side_enabled === true,
    park: settings.car_side_instructions ?? '',
    auto: settings.auto_accept_prepaid,
    sms: settings.sms_alert_enabled,
    phone: settings.sms_alert_phone_e164 ?? '',
    later: settings.scheduled_pickup_enabled === true,
    tables: settings.table_requests_off !== true,
    days: String(settings.max_schedule_days ?? 7),
    lead: settings.min_schedule_lead_minutes ?? 60,
    slot: settings.slot_interval_minutes ?? 15,
    perSlot: settings.max_orders_per_slot == null ? '' : String(settings.max_orders_per_slot),
  }));
  // Words of their own for its locations, for a shop with several.
  // The locations as they were when this opened: the settings under it are read again, and what a colleague saved meanwhile would count as
  // changed here.
  const [places] = useState(settings.location_words);
  const [words, setWords] = useState(() => locationWordsOf(places));
  // Pickups booked for later (Phase C1): a server that takes none says nothing about them.
  const laterKnown = settings.scheduled_pickup_enabled !== undefined;
  // Orders brought out to the car: an older server doesn't know of it.
  const carKnown = settings.car_side_enabled !== undefined;
  // Requests for tables (contract 15): here once somebody has turned them off.
  const tablesKnown = settings.table_requests_off !== undefined;
  // Sent only when it was changed here: a colleague's "stop" is never undone by saving something else.
  const [tablesBefore] = useState(settings.table_requests_off !== true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ field?: string; text: string } | null>(null);
  const set = (change: Partial<typeof draft>) => { setDraft((now) => ({ ...now, ...change })); setTouched(true); setProblem(null); };
  const edit = settings.can_edit;
  const wordsAt = (field: WordsKey, about: string, shop: string) => places && (
    <LocationWords field={field} about={about} places={places} draft={words} shop={shop} disabled={!edit} problem={problem}
      onChange={(at, text) => { setWords((now) => ({ ...now, [at]: { ...now[at], [field]: text } })); setTouched(true); setProblem(null); }} />
  );
  const money = settings.can_edit && settings.can_edit_money;
  // What its gift cards still hold: read before card orders are turned off. Asked once, as this opens; without it nothing is said.
  const [openCards, setOpenCards] = useState<string | null>(null);
  // The way to its own delivery stands here once a shop can have it.
  const [delivery, setDelivery] = useState<'on' | 'stuck' | 'off' | null>(null);
  const [shipping, setShipping] = useState<'on' | 'stuck' | 'off' | null>(null);
  const [returns, setReturns] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    let here = true;
    if (edit) {
      storefrontOrders.getCommerceSettings(businessId).then(({ commerce_settings: { gift_cards_note: note, delivery: own, shipping: sends, returns: back } }) => {
        if (!here) return;
        setOpenCards(note ?? null);
        setDelivery(own && (own.can_turn_on || own.enabled) ? (own.delivers ? 'on' : own.enabled ? 'stuck' : 'off') : null);
        setShipping(sends && (sends.can_turn_on || sends.enabled) ? (sends.ships ? 'on' : sends.enabled ? 'stuck' : 'off') : null);
        setReturns(!back ? null : !back.chosen ? 'Not chosen yet. Say whether people can change their mind.' : back.days ? `Within ${back.days} days.` : 'No returns.');
      }).catch(() => {});
    }
    return () => { here = false; };
  }, [businessId, edit]);
  const stopsCards = settings.ordering_enabled && settings.prepaid_available && !(draft.ordering_enabled && draft.prepaid_enabled);

  const save = async () => {
    const cap = parseDollars(draft.cap);
    const prep = Number(draft.prep);
    const timeout = Number(draft.timeout);
    const tax = draft.tax.trim() === '' ? 0 : Number(draft.tax.replace('%', ''));
    if (cap === null || cap < 1000 || cap > 20000) { setProblem({ field: 'pay_at_pickup_cap_cents', text: 'Choose a limit from $10 to $200.' }); return; }
    if (!Number.isInteger(prep) || prep < 1 || prep > 240) { setProblem({ field: 'default_prep_minutes', text: 'Enter 1 to 240 minutes.' }); return; }
    if (!Number.isInteger(timeout) || timeout < 5 || timeout > 60) { setProblem({ field: 'accept_timeout_minutes', text: 'Enter 5 to 60 minutes.' }); return; }
    if (!Number.isFinite(tax) || tax < 0 || tax > 20) { setProblem({ field: 'tax_rate_bps', text: 'Enter a rate from 0 to 20, like 8.5.' }); return; }
    const days = Number(draft.days);
    const { lead } = draft;
    const perSlot = draft.perSlot.trim() === '' ? null : Number(draft.perSlot);
    if (laterKnown && draft.later) {
      if (!Number.isInteger(days) || days < 1 || days > 14) { setProblem({ field: 'max_schedule_days', text: 'Enter 1 to 14 days.' }); return; }
      if (perSlot !== null && (!Number.isInteger(perSlot) || perSlot < 1 || perSlot > 100)) { setProblem({ field: 'max_orders_per_slot', text: 'Enter 1 to 100, or leave it empty.' }); return; }
    }
    if (carKnown && draft.car && !draft.park.trim()) { setProblem({ field: 'car_side_instructions', text: 'Say where to park, so that you find each other.' }); return; }
    const digits = draft.phone.replace(/[^\d+]/g, '');
    const phone = digits === '' ? null : digits.startsWith('+') ? digits : `+1${digits.replace(/^1(?=\d{10}$)/, '')}`;
    const wanted: CommerceSettingsPatch = {
      ordering_enabled: draft.ordering_enabled, pay_at_pickup_enabled: draft.pay_at_pickup_enabled, pay_at_pickup_cap_cents: cap,
      default_prep_minutes: prep, accept_timeout_minutes: timeout, pickup_instructions: draft.pickup.trim() || null,
      ...(money ? { prepaid_enabled: draft.prepaid_enabled, tax_rate_bps: Math.round(tax * 100), auto_accept_prepaid: draft.auto } : {}),
      ...(laterKnown ? { scheduled_pickup_enabled: draft.later } : {}),
      ...(carKnown ? { car_side_enabled: draft.car, car_side_instructions: draft.park.trim() || null } : {}),
      ...(tablesKnown && draft.tables !== tablesBefore ? { table_requests_off: !draft.tables } : {}),
      ...(laterKnown && draft.later ? { max_schedule_days: days, min_schedule_lead_minutes: lead, slot_interval_minutes: draft.slot, max_orders_per_slot: perSlot } : {}),
      ...(settings.sms_alert_available ? { sms_alert_enabled: draft.sms, sms_alert_phone_e164: phone } : {}),
    };
    // Only what changed: a field someone else just changed isn't put back.
    const before = settings as unknown as Record<string, unknown>;
    const changed = Object.fromEntries(Object.entries(wanted).filter(([key, value]) => (before[key] ?? null) !== value)) as CommerceSettingsPatch;
    const own = changedWords(places, words, carKnown && draft.car ? ['pickup_instructions', 'car_side_instructions'] : ['pickup_instructions']);
    if (own) changed.location_words = own;
    if (Object.keys(changed).length === 0) { onClose(); return; }
    setBusy(true);
    setProblem(null);
    try {
      const { commerce_settings: now } = await storefrontOrders.updateCommerceSettings(businessId, changed);
      onChanged(now);
      toast.success('Saved.');
      onClose();
    } catch (error) {
      const refused = orderProblem(error);
      setProblem({ field: (error as { data?: { field?: string } } | null)?.data?.field, text: refused.text });
      setBusy(false);
    }
  };
  const wrong = (field: string) => (problem?.field === field ? <p role="alert" className="mt-1 text-xs text-red-600">{problem.text}</p> : null);
  const own = new Set(['pay_at_pickup_cap_cents', 'default_prep_minutes', 'accept_timeout_minutes', 'tax_rate_bps', 'pickup_instructions', 'car_side_instructions', 'sms_alert_phone_e164',
    'max_schedule_days', 'min_schedule_lead_minutes', 'max_orders_per_slot']);

  return (
    <Drawer title="Ordering settings" onClose={onClose} locked={busy} footer={edit && (
      <div>
        {problem && !own.has(problem.field ?? '') && !/^location_words\../.test(problem.field ?? '') && <p role="alert" className="mb-2 text-sm text-red-600">{problem.text}</p>}
        {stopsCards && openCards && <p role="status" data-testid="open-gift-cards" className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-app-text">{openCards}</p>}
        <button type="button" disabled={busy} onClick={() => void save()} data-testid="save-ordering" className="h-12 w-full rounded-xl bg-violet-600 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>
      </div>
    )}>
      {!edit && <p className="mb-3 text-sm text-app-text-secondary">Your role can see these. Ask the owner or an admin to change them.</p>}
      <div className="divide-y divide-app-border-subtle">
        <Switch label="Take orders for pickup" detail="People order from your page. Each order waits for you to accept it." checked={draft.ordering_enabled} disabled={!edit} onChange={(on) => set({ ordering_enabled: on })} />
        <div>
          <Switch label="Card, Apple Pay and Google Pay" checked={draft.prepaid_enabled} disabled={!money}
            detail={settings.payout_ready ? 'The card is charged when you accept the order.' : 'Starts once your card payments are set up.'} onChange={(on) => set({ prepaid_enabled: on })} />
          {!settings.payout_ready && payoutsHref && <a href={payoutsHref} className="mb-3 inline-block text-sm font-semibold text-violet-700 hover:underline">Set up card payments</a>}
        </div>
        <div>
          <Switch label="Pay at pickup" detail={`For people who confirmed their ${settings.pay_at_pickup_needs === 'phone_or_home' ? 'phone number or home' : 'home'} on Pantopus. They pay you at the counter; Pantopus takes nothing.`} checked={draft.pay_at_pickup_enabled} disabled={!edit} onChange={(on) => set({ pay_at_pickup_enabled: on })} />
          {draft.pay_at_pickup_enabled && (
            <div className="pb-3">
              <label htmlFor={`${id}-cap`} className="mb-1 block text-xs font-medium text-app-text-secondary">Largest order to pay at pickup ($10 to $200)</label>
              <input id={`${id}-cap`} inputMode="numeric" value={draft.cap} disabled={!edit} onChange={(e) => set({ cap: e.target.value })} className={FIELD} />
              {wrong('pay_at_pickup_cap_cents')}
            </div>
          )}
        </div>
        {settings.payout_ready && <Switch label="Accept paid orders automatically" detail="A card order is accepted, and charged, the moment it arrives." checked={draft.auto} disabled={!money} onChange={(on) => set({ auto: on })} />}
        {laterKnown && (
          <div>
            <Switch label="Scheduled pickup" detail="People can pick a day and time from your opening hours, also while you’re closed." checked={draft.later} disabled={!edit} onChange={(on) => set({ later: on })} />
            {draft.later && (
              <div className="grid grid-cols-2 gap-3 pb-4" data-testid="schedule-settings">
                <div>
                  <label htmlFor={`${id}-days`} className="mb-1 block text-xs font-medium text-app-text-secondary">Days ahead (1 to 14)</label>
                  <input id={`${id}-days`} inputMode="numeric" value={draft.days} disabled={!edit} onChange={(e) => set({ days: e.target.value })} className={FIELD} />
                  {wrong('max_schedule_days')}
                </div>
                <div>
                  <label htmlFor={`${id}-lead`} className="mb-1 block text-xs font-medium text-app-text-secondary">Least notice</label>
                  <select id={`${id}-lead`} value={draft.lead} disabled={!edit} onChange={(e) => set({ lead: Number(e.target.value) })} className={FIELD}>
                    {/* What is set elsewhere stays a choice here. */}
                    {[...new Set([...NOTICES, draft.lead])].sort((a, b) => a - b).map((minutes) => <option key={minutes} value={minutes}>{noticeText(minutes)}</option>)}
                  </select>
                  {wrong('min_schedule_lead_minutes')}
                </div>
                <div>
                  <label htmlFor={`${id}-slot`} className="mb-1 block text-xs font-medium text-app-text-secondary">Length of each time</label>
                  <select id={`${id}-slot`} value={draft.slot} disabled={!edit} onChange={(e) => set({ slot: Number(e.target.value) })} className={FIELD}>
                    {[15, 30, 60].map((minutes) => <option key={minutes} value={minutes}>{minutes === 60 ? '1 hour' : `${minutes} minutes`}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor={`${id}-per-slot`} className="mb-1 block text-xs font-medium text-app-text-secondary">Most orders each time</label>
                  <input id={`${id}-per-slot`} inputMode="numeric" placeholder="No limit" value={draft.perSlot} disabled={!edit} onChange={(e) => set({ perSlot: e.target.value })} className={FIELD} />
                  {wrong('max_orders_per_slot')}
                </div>
              </div>
            )}
          </div>
        )}
        {delivery && (
          <Link href={`${businessTabHref(businessId, 'orders')}&panel=delivery`} data-testid="open-delivery-settings"
            onClick={(event) => { if (touched) { event.preventDefault(); setProblem({ text: 'Save your changes first, or close this to drop them.' }); } else onClose(); }} className="flex items-center justify-between gap-4 py-3 hover:bg-app-hover">
            <span><span className="block text-sm font-semibold text-app-text">Your own delivery</span><span className="mt-0.5 block text-xs text-app-text-secondary">{delivery === 'on' ? 'On. What you charge, how far and when.' : delivery === 'stuck' ? 'On, but customers can’t get it right now. See why.' : 'Off. Choose what you charge, how far and when.'}</span></span>
            <ChevronRight className="h-5 w-5 shrink-0 text-app-text-secondary" aria-hidden />
          </Link>
        )}
        {shipping && (
          <Link href={`${businessTabHref(businessId, 'orders')}&panel=shipping`} data-testid="open-shipping-settings"
            onClick={(event) => { if (touched) { event.preventDefault(); setProblem({ text: 'Save your changes first, or close this to drop them.' }); } else onClose(); }} className="flex items-center justify-between gap-4 py-3 hover:bg-app-hover">
            <span><span className="block text-sm font-semibold text-app-text">Shipping</span><span className="mt-0.5 block text-xs text-app-text-secondary">{shipping === 'on' ? 'On. What you charge, when it leaves and what you ship.' : shipping === 'stuck' ? 'On, but customers can’t get it right now. See why.' : 'Off. Choose what you charge, when it leaves and what you ship.'}</span></span>
            <ChevronRight className="h-5 w-5 shrink-0 text-app-text-secondary" aria-hidden />
          </Link>
        )}
        {returns && (
          <Link href={`${businessTabHref(businessId, 'orders')}&panel=returns`} data-testid="open-return-settings"
            onClick={(event) => { if (touched) { event.preventDefault(); setProblem({ text: 'Save your changes first, or close this to drop them.' }); } else onClose(); }} className="flex items-center justify-between gap-4 py-3 hover:bg-app-hover">
            <span><span className="block text-sm font-semibold text-app-text">Returns</span><span className="mt-0.5 block text-xs text-app-text-secondary">{returns}</span></span>
            <ChevronRight className="h-5 w-5 shrink-0 text-app-text-secondary" aria-hidden />
          </Link>
        )}
        {tablesKnown && <Switch label="Table requests" detail="People can ask you for a table. Each one waits for your answer, and you see a first name and the group’s size." checked={draft.tables} disabled={!edit} onChange={(on) => set({ tables: on })} />}
        <div className="grid grid-cols-2 gap-3 py-4">
          <div>
            <label htmlFor={`${id}-prep`} className="mb-1 block text-xs font-medium text-app-text-secondary">Usually ready in (min)</label>
            <input id={`${id}-prep`} inputMode="numeric" value={draft.prep} disabled={!edit} onChange={(e) => set({ prep: e.target.value })} className={FIELD} />
            {wrong('default_prep_minutes')}
          </div>
          <div>
            <label htmlFor={`${id}-timeout`} className="mb-1 block text-xs font-medium text-app-text-secondary">Time to accept (min)</label>
            <input id={`${id}-timeout`} inputMode="numeric" value={draft.timeout} disabled={!edit} onChange={(e) => set({ timeout: e.target.value })} className={FIELD} />
            {wrong('accept_timeout_minutes')}
          </div>
          <div className="col-span-2">
            <label htmlFor={`${id}-tax`} className="mb-1 block text-xs font-medium text-app-text-secondary">Sales tax (%)</label>
            <input id={`${id}-tax`} inputMode="decimal" placeholder="0" value={draft.tax} disabled={!money} onChange={(e) => set({ tax: e.target.value })} className={FIELD} />
            <p className="mt-1 text-xs text-app-text-secondary">Added to every order. Leave it empty if your prices include tax.</p>
            {wrong('tax_rate_bps')}
          </div>
        </div>
        <div className="py-4">
          <label htmlFor={`${id}-pickup`} className="mb-1 block text-sm font-semibold text-app-text">Where to come</label>
          <textarea id={`${id}-pickup`} rows={3} maxLength={300} value={draft.pickup} disabled={!edit} onChange={(e) => set({ pickup: e.target.value })} placeholder="Walk to the left counter marked Pickup."
            className="w-full resize-none rounded-xl border border-app-border bg-app-surface px-3 py-2 text-base text-app-text disabled:opacity-60 sm:text-sm" />
          {settings.address_private && <p className="mt-1 text-xs text-app-text-secondary">Your street is private, so customers don’t see it. Say here where to come, or send it in the chat once you accept an order. Anybody filling a bag can read this.</p>}
          {wrong('pickup_instructions')}
          {wordsAt('pickup_instructions', 'Where to come', draft.pickup)}
        </div>
        {carKnown && (
          <div>
            <Switch label="Bring orders to the car" detail="People can choose it in their bag. When their order is ready they tell you they’re here, and what to look for." checked={draft.car} disabled={!edit} onChange={(on) => set({ car: on })} />
            {draft.car && (
              <div className="pb-4">
                <label htmlFor={`${id}-park`} className="mb-1 block text-xs font-medium text-app-text-secondary">Where to park</label>
                <textarea id={`${id}-park`} rows={2} maxLength={300} value={draft.park} disabled={!edit} onChange={(e) => set({ park: e.target.value })} placeholder="The two spots by the side door."
                  className="w-full resize-none rounded-xl border border-app-border bg-app-surface px-3 py-2 text-base text-app-text disabled:opacity-60 sm:text-sm" />
                <p className="mt-1 text-xs text-app-text-secondary">Anybody filling a bag can read this.</p>
                {wrong('car_side_instructions')}
                {wordsAt('car_side_instructions', 'Where to park', draft.park)}
              </div>
            )}
          </div>
        )}
        {settings.sms_alert_available && settings.sms_alert_phone_e164 !== undefined && (
          <div>
            <Switch label="Text me when an order waits" detail="One text if nobody has answered a new order after two minutes." checked={draft.sms} disabled={!edit} onChange={(on) => set({ sms: on })} />
            {draft.sms && (
              <div className="pb-3">
                <label htmlFor={`${id}-phone`} className="mb-1 block text-xs font-medium text-app-text-secondary">Mobile number</label>
                <input id={`${id}-phone`} type="tel" autoComplete="tel" value={draft.phone} disabled={!edit} onChange={(e) => set({ phone: e.target.value })} className={FIELD} />
                {wrong('sms_alert_phone_e164')}
              </div>
            )}
          </div>
        )}
      </div>
    </Drawer>
  );
}
