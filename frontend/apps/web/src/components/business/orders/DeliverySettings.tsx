'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Minus } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { CommerceSettings, DeliverySettings as Delivery, DeliverySettingsPatch, DeliveryTime } from '@pantopus/api/endpoints/storefrontOrders';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { apiError, formatCents, parseDollars } from '@/components/money/money';
import { noticeText } from '@/components/storefront/storeWords';
import { toast } from '@/components/ui/toast-store';
import { useDebouncedText } from '@/hooks/useDebouncedText';
import BroughtItems from './BroughtItems';

export const CARD = 'rounded-2xl border border-app-border bg-app-surface p-4';
export const FIELD = 'h-11 w-full rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text disabled:opacity-60';
export const LABEL = 'mb-1.5 block text-sm font-semibold text-app-text';
/** Monday first, as the shop plans its week. 0 is Sunday. */
const WEEK: [number, string][] = [[1, 'Monday'], [2, 'Tuesday'], [3, 'Wednesday'], [4, 'Thursday'], [5, 'Friday'], [6, 'Saturday'], [0, 'Sunday']];
/** How long before its time an order has to be in, in minutes: an hour to a week. */
const NOTICES = [60, 120, 240, 720, 1440, 2880, 4320, 5760, 7200, 10080];
export const LINES = [3500, 5000, 7500];

/** "11", "1:30 PM". */
const clock = (time: string, half: boolean) => {
  const [hour, minute] = time.split(':');
  return `${Number(hour) % 12 || 12}${minute === '00' ? '' : `:${minute}`}${half ? (Number(hour) < 12 ? ' AM' : ' PM') : ''}`;
};
/** "11–1"; with AM and PM where that could be read two ways. */
const span = ({ from, to }: DeliveryTime) => {
  const half = !(from >= '07:00' && to <= '18:59' && Number(to.slice(0, 2)) - Number(from.slice(0, 2)) < 12);
  return `${clock(from, half)}–${clock(to, half)}`;
};
/** The hours while a time is being typed anew are no hours. */
const full = ({ from, to }: DeliveryTime) => Boolean(from && to);
const daysText = (times: DeliveryTime[]) => {
  const all = WEEK.flatMap(([day, name]) => times.filter((one) => one.day === day).map((one) => ({ name, one })));
  if (all.length === 0) return 'Choose days';
  if (all.length === 1) return full(all[0].one) ? `${all[0].name}, ${span(all[0].one)}` : all[0].name;
  const same = all.every(({ one }) => full(one) && one.from === all[0].one.from && one.to === all[0].one.to);
  return `${all.map(({ name }) => name.slice(0, 3)).join(', ')}${same ? `, ${span(all[0].one)}` : ''}`;
};

export const dollars = (cents: number | null) => (cents === null ? '' : formatCents(cents));
export type Problem = { field: string; text: string };

export function Toggle({ label, checked, disabled, describedBy, field, onChange }: { label: string; checked: boolean; disabled?: boolean; describedBy?: string; field?: string; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} aria-describedby={describedBy} data-field={field} disabled={disabled} onClick={() => onChange(!checked)}
      className={`relative h-[30px] w-[50px] shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${checked ? 'bg-green-700' : 'bg-gray-400 dark:bg-gray-600'}`}>
      <span aria-hidden className={`absolute left-0.5 top-0.5 h-[26px] w-[26px] rounded-full bg-white transition-transform motion-reduce:transition-none ${checked ? 'translate-x-5' : ''}`} />
    </button>
  );
}

function Row({ label, value, tone = 'text-app-text-secondary', strong }: { label: string; value: string; tone?: string; strong?: boolean }) {
  return <div className={`flex items-baseline justify-between gap-4 ${strong ? 'text-base font-bold text-app-text' : `text-sm ${tone}`}`}><dt>{label}</dt><dd className={strong || tone !== 'text-app-text-secondary' ? '' : 'text-app-text'}>{value}</dd></div>;
}

/** "Try it on an order": one example order with what is typed now. The server works out every amount. */
export function Example({ way = 'delivery', businessId, fee, line, least, taxed, mine }: { way?: 'delivery' | 'shipping'; businessId: string; /** May change the amounts. */ mine: boolean; fee: number | null; line: number | null | undefined; least: number | null | undefined; taxed: boolean }) {
  const id = useId();
  const [withOffer, setWithOffer] = useState(true);
  const usable = fee !== null && line !== undefined && least !== undefined;
  const now = usable ? JSON.stringify({ fee_cents: fee, free_from_cents: line, min_order_cents: least }) : '';
  const asked = useDebouncedText(now, 250);
  const example = useQuery({
    queryKey: [`${way}-example`, businessId, asked, withOffer],
    queryFn: async () => (await (way === 'shipping' ? storefrontOrders.getShippingExample : storefrontOrders.getDeliveryExample)(businessId, { ...JSON.parse(asked), with_offer: withOffer })).example,
    enabled: asked !== '',
    placeholderData: keepPreviousData,
    retry: 1,
  });
  const told = usable && !example.isError ? example.data : undefined;
  const settling = asked !== now || example.isPlaceholderData;
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-testid={`${way}-example`}>
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h3 id={`${id}-title`} className="text-lg font-bold text-app-text">Try it on an order</h3>
        <span className="text-sm text-app-text-secondary">Example</span>
      </div>
      {!usable ? <p className="text-sm text-app-text-secondary">{mine ? 'Finish the amounts to see an example order.' : 'There’s no example until the prices are set.'}</p>
        : example.isError ? (
          <div role="alert" className="text-sm text-app-text-secondary">{apiError(example.error).message}{' '}
            <button type="button" onClick={() => void example.refetch()} className="font-semibold text-violet-700 hover:underline dark:text-violet-300">Try again</button>
          </div>
        ) : !told ? <div className="h-72 animate-pulse rounded-xl bg-app-surface-sunken" aria-label="Working out an example" />
          : (
            <>
              <div className="mb-3 flex items-center justify-between gap-4">
                <span className="text-sm font-semibold text-app-text">With a {told.offer_text} Local Offer</span>
                <Toggle label={`With a ${told.offer_text} Local Offer`} checked={withOffer} onChange={setWithOffer} />
              </div>
              <div aria-live="polite" aria-busy={settling} className={settling ? 'opacity-60' : ''}>
                <div className={`mb-3 rounded-xl px-3.5 py-3 ${told.free ? 'bg-green-100 dark:bg-green-900/40' : 'bg-app-surface-sunken'}`}>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                    <span className="font-bold text-app-text">{told.counts_text} counts</span>
                    <span className={`font-bold ${told.free ? 'text-green-800 dark:text-green-300' : 'text-app-text-secondary'}`} data-testid="delivery-verdict">{told.verdict}</span>
                  </div>
                  {told.note && <p className="mt-0.5 text-sm text-app-text-secondary">{told.note}</p>}
                </div>
                {told.rows && (
                  <dl className="space-y-2.5">
                    <Row label="Items after specials" value={told.rows.items_text} />
                    {told.rows.offer_text && <Row label="Local Offer" value={told.rows.offer_text} tone="text-green-700 dark:text-green-400" />}
                    <Row label={way === 'shipping' ? 'Shipping' : 'Delivery'} value={told.rows.shipping_text ?? told.rows.delivery_text ?? ''} />
                    <Row label={taxed ? 'Customer pays, before tax' : 'Customer pays'} value={told.rows.customer_pays_text} strong />
                  </dl>
                )}
                {told.rows && told.keeps && (
                  <>
                    <dl className="mt-3 space-y-2.5 border-t border-app-border pt-3">
                      <Row label={told.keeps.pantopus_label} value={told.keeps.pantopus_text} />
                      <Row label="Card processing" value={told.keeps.card_text} />
                      <div className="flex items-baseline justify-between gap-4 text-lg font-bold text-app-text"><dt>You keep</dt><dd data-testid="delivery-you-keep">{told.keeps.you_keep_text}</dd></div>
                    </dl>
                    <p className="mt-2 text-sm text-app-text-secondary">{told.keeps.shipping_note ?? told.keeps.delivery_note}</p>
                    <p className="mt-2 text-sm text-app-text-secondary">{told.keeps.brought_note}</p>
                  </>
                )}
              </div>
            </>
          )}
    </section>
  );
}

function Days({ times, disabled, onChange }: { times: DeliveryTime[]; disabled: boolean; onChange: (times: DeliveryTime[]) => void }) {
  const last = times[times.length - 1];
  return (
    <div className="space-y-1 rounded-xl border border-app-border p-3" data-testid="delivery-days">
      {WEEK.map(([day, name]) => {
        const one = times.find((row) => row.day === day);
        const change = (part: Partial<DeliveryTime>) => onChange(times.map((row) => (row.day === day ? { ...row, ...part } : row)));
        return (
          <div key={day} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1">
            <label className="flex min-h-11 w-32 cursor-pointer items-center gap-2.5 text-sm font-medium text-app-text">
              <input type="checkbox" checked={Boolean(one)} disabled={disabled} className="h-5 w-5 accent-violet-600"
                onChange={(e) => onChange(e.target.checked ? [...times, { day, from: last?.from || '11:00', to: last?.to || '13:00' }] : times.filter((row) => row.day !== day))} />
              {name}
            </label>
            {one && (
              <span className="flex max-w-xs flex-1 basis-56 flex-wrap items-center gap-2 text-sm text-app-text">
                <input type="time" aria-label={`${name}, from`} value={one.from} disabled={disabled} onChange={(e) => change({ from: e.target.value })} className="h-11 min-w-[8rem] flex-1 rounded-lg border border-app-border bg-app-surface px-2 text-base sm:text-sm" />
                to
                <input type="time" aria-label={`${name}, until`} value={one.to} disabled={disabled} onChange={(e) => change({ to: e.target.value })} className="h-11 min-w-[8rem] flex-1 rounded-lg border border-app-border bg-app-surface px-2 text-base sm:text-sm" />
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

export const COUNTS: { yes?: boolean; text: ReactNode }[] = [
  { yes: true, text: <><strong className="font-semibold">Your items at the price people see,</strong> after your specials</> },
  { text: 'Coupons and rewards never take it away' },
  { text: 'Tax, tips, delivery and shipping fees don’t count' },
  { text: 'A gift card is a way to pay, so it changes nothing' },
];

function Form({ businessId, settings, delivery }: { businessId: string; settings: CommerceSettings; delivery: Delivery }) {
  const id = useId();
  const queryClient = useQueryClient();
  const [before, setBefore] = useState(delivery);
  const broken = (key: string) => before.wrong.includes(key);
  const draftOf = (from: Delivery) => ({
    enabled: from.enabled, fee: dollars(from.fee_cents), miles: from.max_miles === null ? '' : String(from.max_miles), least: dollars(from.min_order_cents), times: from.times ?? [], notice: from.notice_minutes ?? 1440, seal: from.seal === true,
    // What is chosen: one of the lines, 'never', 'other', or nothing yet for a line that wasn't saved right.
    line: from.wrong.includes('free_from_cents') ? null : from.free_from_cents === null ? 'never' as const : LINES.includes(from.free_from_cents) ? from.free_from_cents : 'other' as const,
    other: from.free_from_cents !== null && !LINES.includes(from.free_from_cents) ? dollars(from.free_from_cents) : '',
  });
  const [draft, setDraft] = useState(() => draftOf(delivery));
  const [daysOpen, setDaysOpen] = useState(false);
  const [items, setItems] = useState(delivery.items ?? null);
  const [itemsOpen, setItemsOpen] = useState(false);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [busy, setBusy] = useState(false);
  const set = (field: string, change: Partial<typeof draft>) => { setDraft((now) => ({ ...now, ...change })); setProblems((now) => now.filter((one) => one.field !== field)); };
  const edit = settings.can_edit;
  const money = settings.can_edit && settings.can_edit_money;

  // Undefined: what is typed is no amount.
  const fee = parseDollars(draft.fee);
  const least = draft.least.trim() === '' ? (broken('min_order_cents') ? undefined : null) : parseDollars(draft.least) || undefined;
  const line = draft.line === 'never' ? null : draft.line === 'other' ? parseDollars(draft.other) || undefined : draft.line ?? undefined;

  const root = useRef<HTMLDivElement>(null);
  const show = (found: Problem[]) => {
    setProblems(found);
    if (found.some((one) => one.field === 'times')) setDaysOpen(true);
    requestAnimationFrame(() => { root.current?.querySelector<HTMLElement>(`[data-field="${found[0]?.field}"]`)?.focus(); });
  };

  const save = async () => {
    const miles = /^\d+$/.test(draft.miles.trim()) ? Number(draft.miles) : NaN;
    const found: Problem[] = [];
    if (money && (fee === null || fee > 10000)) found.push({ field: 'fee_cents', text: 'Enter $0 to $100, like 5.00.' });
    if (!(miles >= 1 && miles <= 50)) found.push({ field: 'max_miles', text: 'Enter 1 to 50 whole miles.' });
    if (money && (least === undefined || (least ?? 0) > 1000000)) found.push({ field: 'min_order_cents', text: 'Enter an amount up to $10,000, or leave it empty.' });
    const upside = WEEK.find(([day]) => draft.times.some((one) => one.day === day && (!full(one) || one.from >= one.to)));
    if (upside) found.push({ field: 'times', text: `Let ${upside[1]} end later than it starts.` });
    else if (draft.enabled && draft.times.length === 0) found.push({ field: 'times', text: 'Choose at least one day.' });
    if (money && (line === undefined || (line ?? 0) > 1000000)) found.push({ field: 'free_from_cents', text: draft.line === null ? 'Choose when delivery is free, or Never.' : 'Enter an amount up to $10,000.' });
    if (found.length) { show(found); return; }
    const byDay = (times: DeliveryTime[] | null) => JSON.stringify([...(times ?? [])].sort((a, b) => a.day - b.day).map(({ day, from, to }) => [day, from, to]));
    const wanted: Required<DeliverySettingsPatch> = { enabled: draft.enabled, fee_cents: fee, free_from_cents: line as number | null, min_order_cents: least as number | null, max_miles: miles, times: draft.times, notice_minutes: draft.notice, seal: draft.seal };
    const mine = money ? ['enabled', 'fee_cents', 'free_from_cents', 'min_order_cents', 'max_miles', 'times', 'notice_minutes', 'seal'] as const : ['max_miles', 'times', 'notice_minutes', 'seal'] as const;
    // Only what changed: something a colleague just changed isn't put back. The first time all of it, as it stands on the screen.
    const change = Object.fromEntries(mine.filter((key) => before.unset.includes(key) || broken(key) || (key === 'times' ? byDay(wanted.times) !== byDay(before.times) : wanted[key] !== before[key]))
      .filter((key) => key !== 'seal' || before.seal !== undefined).map((key) => [key, wanted[key]])) as DeliverySettingsPatch;
    if (Object.keys(change).length === 0) { toast.success('Saved.'); return; }
    setBusy(true);
    try {
      const { commerce_settings: now } = await storefrontOrders.updateCommerceSettings(businessId, { delivery: change });
      queryClient.setQueryData(['delivery-settings', businessId], now);
      if (now.delivery) { setBefore(now.delivery); setDraft(draftOf(now.delivery)); }
      setProblems([]);
      setDaysOpen(false);
      toast.success(now.delivery?.delivers ? 'Saved. You deliver now.' : 'Saved.');
    } catch (error) {
      const field = (error as { data?: { field?: string } } | null)?.data?.field?.replace(/^delivery\./, '');
      show([{ field: field && ['enabled', 'fee_cents', 'free_from_cents', 'min_order_cents', 'max_miles', 'times', 'notice_minutes', 'seal'].includes(field) ? field : 'save', text: apiError(error).message }]);
    } finally {
      setBusy(false);
    }
  };

  // What stands in the way may be over with them; what is being typed stays as it is.
  const itemsSaved = (now: Delivery['items'] | null) => {
    setItems(now ?? null);
    storefrontOrders.getCommerceSettings(businessId).then(({ commerce_settings: { delivery: own } }) => {
      if (own) setBefore((last) => ({ ...last, why_not: own.why_not, can_turn_on: own.can_turn_on, delivers: own.delivers }));
    }).catch(() => {});
  };

  const said = (field: string) => problems.find((one) => one.field === field)?.text ?? (broken(field) && (money || (edit && ['max_miles', 'times', 'notice_minutes'].includes(field))) ? 'This wasn’t saved right. Choose it again.' : null);
  const wrong = (field: string) => (said(field) ? <p id={`${id}-${field}`} role="alert" className="mt-1 text-sm text-red-600 dark:text-red-400">{said(field)}</p> : null);
  const about = (field: string) => ({ 'data-field': field, 'aria-invalid': Boolean(said(field)) || undefined, 'aria-describedby': said(field) ? `${id}-${field}` : undefined });
  const chip = (value: number | 'never' | 'other', label: string) => (
    <label key={value} className={`inline-flex h-11 items-center rounded-full border px-3 text-sm font-bold has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-violet-600 ${money ? 'cursor-pointer' : 'opacity-60'} ${draft.line === value ? 'border-violet-600 bg-violet-600 text-white' : 'border-app-border bg-app-surface text-app-text hover:bg-app-hover'}`}>
      <input type="radio" name={`${id}-line`} className="sr-only" checked={draft.line === value} disabled={!money} onChange={() => set('free_from_cents', { line: value })} {...(value !== 'other' && value === (draft.line ?? LINES[0]) ? { 'data-field': 'free_from_cents' } : {})} />
      {label}
    </label>
  );
  // While it was on, it can always be turned off, and on again before that is saved.
  const locked = !before.can_turn_on && !before.enabled;
  const note = said('enabled') ?? before.why_not;

  return (
    <div ref={root}>
      {itemsOpen && <BroughtItems businessId={businessId} onClose={() => setItemsOpen(false)} onSaved={(now) => itemsSaved(now as Delivery['items'] | null)} />}
      <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-6">
        <section aria-labelledby={`${id}-own`} className={CARD}>
          <div className="flex items-center justify-between gap-4 border-b border-app-border pb-4">
            <div>
              <h3 id={`${id}-own`} className="font-bold text-app-text">Local delivery</h3>
              <p className="text-sm text-app-text-secondary">You or your staff bring it</p>
            </div>
            <Toggle label="Local delivery" checked={draft.enabled} disabled={!money || locked || busy} field="enabled" describedBy={note ? `${id}-enabled` : undefined} onChange={(enabled) => set('enabled', { enabled })} />
          </div>
          {note && <p id={`${id}-enabled`} role="status" className="mt-4 rounded-xl bg-app-surface-sunken p-3 text-sm text-app-text" data-testid="delivery-why-not">{note}</p>}
          {edit && !money && <p className="mt-4 text-sm text-app-text-secondary" data-testid="delivery-no-money">You can change how far and when. Only someone who manages the money can change prices or turn this on.</p>}
          <fieldset disabled={busy} className="mt-4 grid grid-cols-2 items-start gap-x-2.5 gap-y-4">
          <legend className="sr-only">What you charge, how far and when</legend>
            <div>
              <label htmlFor={`${id}-fee`} className={LABEL}>You charge</label>
              <input id={`${id}-fee`} inputMode="decimal" placeholder="$0.00" value={draft.fee} disabled={!money} onChange={(e) => set('fee_cents', { fee: e.target.value })} onBlur={() => { if (fee !== null) set('fee_cents', { fee: formatCents(fee) }); }} className={FIELD} {...about('fee_cents')} />
              {wrong('fee_cents')}
            </div>
            <div>
              <label htmlFor={`${id}-miles`} className={LABEL}>As far as</label>
              <div className="relative">
                <input id={`${id}-miles`} inputMode="numeric" value={draft.miles} disabled={!edit} onChange={(e) => set('max_miles', { miles: e.target.value })} className={`${FIELD} pr-14`} {...about('max_miles')} />
                <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-base text-app-text-secondary">miles</span>
              </div>
              {wrong('max_miles')}
            </div>
            <div>
              <label htmlFor={`${id}-least`} className={LABEL}>Smallest order</label>
              <input id={`${id}-least`} inputMode="decimal" placeholder="None" value={draft.least} disabled={!money} onChange={(e) => set('min_order_cents', { least: e.target.value })} onBlur={() => { if (least) set('min_order_cents', { least: formatCents(least) }); }} className={FIELD} {...about('min_order_cents')} />
              {wrong('min_order_cents')}
            </div>
            <div>
              <span id={`${id}-days`} className={LABEL}>Days</span>
              <button type="button" aria-labelledby={`${id}-days ${id}-days-now`} aria-expanded={daysOpen} onClick={() => setDaysOpen((open) => !open)} className={`${FIELD.replace('h-11', 'min-h-11')} py-2 text-left leading-tight`} {...about('times')}>
                <span id={`${id}-days-now`} className={draft.times.length ? '' : 'text-app-text-secondary'}>{daysText(draft.times)}</span>
              </button>
              {!daysOpen && wrong('times')}
            </div>
            {daysOpen && <div className="col-span-2"><Days times={draft.times} disabled={!edit} onChange={(times) => set('times', { times })} />{wrong('times')}</div>}
            <div>
              <label htmlFor={`${id}-notice`} className={LABEL}>Least notice</label>
              <select id={`${id}-notice`} value={draft.notice} disabled={!edit} onChange={(e) => set('notice_minutes', { notice: Number(e.target.value) })} className={FIELD} {...about('notice_minutes')}>
                {/* What is set elsewhere stays a choice here. */}
                {[...new Set([...NOTICES, draft.notice])].sort((a, b) => a - b).map((minutes) => <option key={minutes} value={minutes}>{noticeText(minutes)}</option>)}
              </select>
              {wrong('notice_minutes')}
            </div>
            <div>
              <span id={`${id}-items`} className={LABEL}>Items you bring</span>
              <button type="button" aria-labelledby={`${id}-items ${id}-items-now`} disabled={!before.can_choose_items} onClick={() => setItemsOpen(true)} data-testid="brought-items-open" className={`${FIELD.replace('h-11', 'min-h-11')} py-2 text-left leading-tight`}>
                <span id={`${id}-items-now`} className={items?.brought ? '' : 'text-app-text-secondary'}>{!items ? 'Choose items' : items.brought ? (items.brought === items.orderable ? `All ${items.orderable}` : `${items.brought} of ${items.orderable}`) : 'None yet'}</span>
              </button>
            </div>
          </fieldset>
          <p className="mt-2 text-sm text-app-text-secondary">Miles are counted in a straight line from your shop. Least notice is how long before its time an order has to be in.</p>
          <fieldset disabled={busy} className="mt-4">
            <legend className={LABEL}>Free delivery from</legend>
            <div className="flex flex-wrap gap-1.5 sm:gap-2">
              {LINES.map((cents) => chip(cents, `$${cents / 100}`))}
              {chip('never', 'Never')}
              {chip('other', 'Other')}
            </div>
            {draft.line === 'other' && (
              <input aria-label="Free delivery from, another amount" inputMode="decimal" placeholder="$60.00" value={draft.other} disabled={!money} onChange={(e) => set('free_from_cents', { other: e.target.value })}
                onBlur={() => { if (line) set('free_from_cents', { other: formatCents(line) }); }} className={`${FIELD} mt-2.5 sm:max-w-[12rem]`} {...about('free_from_cents')} />
            )}
            {wrong('free_from_cents')}
            <p className="mt-2 text-sm text-app-text-secondary">We count your prices after specials, before coupons and rewards.</p>
          </fieldset>
          {before.seal !== undefined && (
            <div className="mt-4 border-t border-app-border pt-4" data-testid="delivery-seal-setting">
              <div className="flex items-center justify-between gap-4">
                <h4 className="font-bold text-app-text">Seal every delivery</h4>
                <Toggle label="Seal every delivery" checked={draft.seal} disabled={!edit || busy} field="seal" describedBy={`${id}-seal-about`} onChange={(seal) => set('seal', { seal })} />
              </div>
              <p id={`${id}-seal-about`} className="mt-1 text-sm text-app-text-secondary">An order leaves only with a photo of what’s in it and the number of its seal. At the door whoever brings it says whether the seal is unbroken. Your customer sees both. You need numbered seals or bags for it. This counts at once, also for orders that haven’t left yet.</p>
              {wrong('seal')}
            </div>
          )}
        </section>
        <div className="space-y-4">
          <Example businessId={businessId} fee={fee !== null && fee <= 10000 ? fee : null} line={line} least={least} taxed={settings.tax_rate_bps > 0} mine={money} />
          <section aria-labelledby={`${id}-counts`} className={CARD}>
            <h3 id={`${id}-counts`} className="mb-2 text-lg font-bold text-app-text">What counts toward free</h3>
            <ul className="space-y-2.5 text-sm text-app-text">
              {COUNTS.map((one, n) => <li key={n} className="flex gap-2.5">{one.yes ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-green-700 dark:text-green-400" aria-label="Counts:" /> : <Minus className="mt-0.5 h-4 w-4 shrink-0 text-app-text-secondary" aria-hidden />}<span>{one.text}</span></li>)}
            </ul>
          </section>
        </div>
      </div>
      {edit ? (
        // Kept in view while something is changed; its right end is left free for the page's round buttons.
        <div className="sticky bottom-[min(54px,var(--fab-lift,0px))] z-10 -mx-4 mt-4 py-3 pl-4 pr-20 max-lg:border-t max-lg:border-app-border max-lg:bg-app-surface sm:-mx-6 sm:pl-6 lg:ml-auto lg:mr-0 lg:w-[calc(50%-0.75rem)] lg:bg-app lg:pl-0 min-[1440px]:pr-0">
          {problems.length > 0 && <p role="alert" className="mb-2 text-sm text-red-600 dark:text-red-400">{problems.find((one) => one.field === 'save')?.text ?? 'Look at what is marked above.'}</p>}
          <p className="mb-2 text-sm text-app-text-secondary">{before.seal === undefined ? 'Changes count for new orders only.' : 'Except for the seal, changes count for new orders only.'}</p>
          <button type="button" disabled={busy} onClick={() => void save()} data-testid="save-delivery" className="h-12 w-full rounded-xl bg-violet-600 text-base font-bold text-white hover:bg-violet-700 disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>
        </div>
      ) : <p className="mt-4 text-sm text-app-text-secondary">Your role can see these. Ask the owner or an admin to change them.</p>}
    </div>
  );
}

/** The shop's own delivery: what it charges, how far and when, and what an order then costs a customer and leaves the shop. */
export default function DeliverySettings({ businessId }: { businessId: string }) {
  const read = useQuery({
    queryKey: ['delivery-settings', businessId],
    queryFn: async () => (await storefrontOrders.getCommerceSettings(businessId)).commerce_settings,
    // What is being typed is never replaced by a second read.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
  });
  useEffect(() => { window.scrollTo({ top: 0 }); }, []);
  return (
    <div className="mx-auto max-w-[62rem]" data-testid="delivery-settings">
      <Link href={businessTabHref(businessId, 'orders')} className="mb-2 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-violet-700 hover:underline dark:text-violet-300"><ArrowLeft className="h-4 w-4" aria-hidden /> Orders</Link>
      <h2 className="mb-4 text-2xl font-bold text-app-text">Delivery</h2>
      {read.isPending ? <div className="grid gap-4 lg:grid-cols-2 lg:gap-6" aria-busy="true" aria-label="Loading your delivery settings">{[0, 1].map((n) => <div key={n} className="h-96 animate-pulse rounded-2xl bg-app-surface-sunken" />)}</div>
        : read.isError || !read.data.delivery ? (
          <div role="alert" className={`${CARD} text-sm text-app-text-secondary`}>
            {read.isError ? apiError(read.error).message : 'We couldn’t load your delivery settings.'}{' '}
            <button type="button" onClick={() => void read.refetch()} className="font-semibold text-violet-700 hover:underline dark:text-violet-300">Try again</button>
          </div>
        ) : <Form businessId={businessId} settings={read.data} delivery={read.data.delivery} />}
    </div>
  );
}
