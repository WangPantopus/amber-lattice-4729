'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Minus } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { CommerceSettings, ShippingSettings as Shipping, ShippingSettingsPatch } from '@pantopus/api/endpoints/storefrontOrders';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { apiError, formatCents, parseDollars } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import BroughtItems from './BroughtItems';
import { CARD, COUNTS, dollars, Example, FIELD, LABEL, LINES, Toggle, type Problem } from './DeliverySettings';

const KEYS = ['enabled', 'fee_cents', 'free_from_cents', 'leaves_within_days'] as const;
const DAYS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

function Form({ businessId, settings, shipping }: { businessId: string; settings: CommerceSettings; shipping: Shipping }) {
  const id = useId();
  const queryClient = useQueryClient();
  const [before, setBefore] = useState(shipping);
  const broken = (key: string) => before.wrong.includes(key);
  const draftOf = (from: Shipping) => ({
    enabled: from.enabled, fee: dollars(from.fee_cents), days: from.leaves_within_days ?? 2,
    line: from.wrong.includes('free_from_cents') ? null : from.free_from_cents === null ? 'never' as const : LINES.includes(from.free_from_cents) ? from.free_from_cents : 'other' as const,
    other: from.free_from_cents !== null && !LINES.includes(from.free_from_cents) ? dollars(from.free_from_cents) : '',
  });
  const [draft, setDraft] = useState(() => draftOf(shipping));
  const [items, setItems] = useState(shipping.items ?? null);
  const [itemsOpen, setItemsOpen] = useState(false);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [busy, setBusy] = useState(false);
  const set = (field: string, change: Partial<typeof draft>) => { setDraft((now) => ({ ...now, ...change })); setProblems((now) => now.filter((one) => one.field !== field)); };
  const edit = settings.can_edit;
  const money = settings.can_edit && settings.can_edit_money;
  // Undefined: what is typed is no amount.
  const fee = parseDollars(draft.fee);
  const line = draft.line === 'never' ? null : draft.line === 'other' ? parseDollars(draft.other) || undefined : draft.line ?? undefined;

  const root = useRef<HTMLDivElement>(null);
  const show = (found: Problem[]) => {
    setProblems(found);
    requestAnimationFrame(() => { root.current?.querySelector<HTMLElement>(`[data-field="${found[0]?.field}"]`)?.focus(); });
  };
  const save = async () => {
    const found: Problem[] = [];
    if (money && (fee === null || fee > 10000)) found.push({ field: 'fee_cents', text: 'Enter $0 to $100, like 6.99.' });
    if (money && (line === undefined || (line ?? 0) > 1000000)) found.push({ field: 'free_from_cents', text: draft.line === null ? 'Choose when shipping is free, or Never.' : 'Enter an amount up to $10,000.' });
    if (found.length) { show(found); return; }
    const wanted: Required<ShippingSettingsPatch> = { enabled: draft.enabled, fee_cents: fee, free_from_cents: line as number | null, leaves_within_days: draft.days };
    // Only what changed: something a colleague just changed isn't put back. The first time all of it, as it stands on the screen.
    const change = Object.fromEntries((money ? KEYS : ['leaves_within_days'] as const).filter((key) => before.unset.includes(key) || broken(key) || wanted[key] !== before[key]).map((key) => [key, wanted[key]])) as ShippingSettingsPatch;
    if (Object.keys(change).length === 0) { toast.success('Saved.'); return; }
    setBusy(true);
    try {
      const { commerce_settings: now } = await storefrontOrders.updateCommerceSettings(businessId, { shipping: change });
      queryClient.setQueryData(['shipping-settings', businessId], now);
      if (now.shipping) { setBefore(now.shipping); setDraft(draftOf(now.shipping)); }
      setProblems([]);
      toast.success(now.shipping?.ships ? 'Saved. You ship now.' : 'Saved.');
    } catch (error) {
      const field = (error as { data?: { field?: string } } | null)?.data?.field?.replace(/^shipping\./, '');
      show([{ field: field && (KEYS as readonly string[]).includes(field) ? field : 'save', text: apiError(error).message }]);
    } finally {
      setBusy(false);
    }
  };
  // What stands in the way may be over with them; what is being typed stays as it is.
  const itemsSaved = (now: Shipping['items'] | null) => {
    setItems(now ?? null);
    storefrontOrders.getCommerceSettings(businessId).then(({ commerce_settings: { shipping: own } }) => {
      if (own) setBefore((last) => ({ ...last, why_not: own.why_not, can_turn_on: own.can_turn_on, ships: own.ships }));
    }).catch(() => {});
  };

  const said = (field: string) => problems.find((one) => one.field === field)?.text ?? (broken(field) && (money || (edit && field === 'leaves_within_days')) ? 'This wasn’t saved right. Choose it again.' : undefined);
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
      {itemsOpen && <BroughtItems businessId={businessId} way="shipping" mayPrice={money} onClose={() => setItemsOpen(false)} onSaved={(now) => itemsSaved(now as Shipping['items'] | null)} />}
      <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-6">
        <section aria-labelledby={`${id}-own`} className={CARD}>
          <div className="flex items-center justify-between gap-4 border-b border-app-border pb-4">
            <div>
              <h3 id={`${id}-own`} className="font-bold text-app-text">Shipping</h3>
              <p className="text-sm text-app-text-secondary">{before.state ? `You send it by a carrier, within ${before.state}` : 'You send it by a carrier, within your state'}</p>
            </div>
            <Toggle label="Shipping" checked={draft.enabled} disabled={!money || locked || busy} field="enabled" describedBy={note ? `${id}-enabled` : undefined} onChange={(enabled) => set('enabled', { enabled })} />
          </div>
          {note && <p id={`${id}-enabled`} role="status" className="mt-4 rounded-xl bg-app-surface-sunken p-3 text-sm text-app-text" data-testid="shipping-why-not">{note}</p>}
          {edit && !money && <p className="mt-4 text-sm text-app-text-secondary" data-testid="shipping-no-money">You can change when it leaves and what you ship. Only someone who manages the money can change prices or turn this on.</p>}
          <fieldset disabled={busy} className="mt-4 grid grid-cols-2 items-start gap-x-2.5 gap-y-4">
            <legend className="sr-only">What you charge, when it leaves and what you ship</legend>
            <div>
              <label htmlFor={`${id}-fee`} className={LABEL}>You charge</label>
              <input id={`${id}-fee`} inputMode="decimal" placeholder="$0.00" value={draft.fee} disabled={!money} onChange={(e) => set('fee_cents', { fee: e.target.value })} onBlur={() => { if (fee !== null) set('fee_cents', { fee: formatCents(fee) }); }} className={FIELD} {...about('fee_cents')} />
              {wrong('fee_cents')}
            </div>
            <div>
              <label htmlFor={`${id}-days`} className={LABEL}>Leaves within</label>
              <select id={`${id}-days`} value={draft.days} disabled={!edit} onChange={(e) => set('leaves_within_days', { days: Number(e.target.value) })} className={FIELD} {...about('leaves_within_days')}>
                {DAYS.map((days) => <option key={days} value={days}>{days} business {days === 1 ? 'day' : 'days'}</option>)}
              </select>
              {wrong('leaves_within_days')}
            </div>
            <div className="col-span-2">
              <span id={`${id}-items`} className={LABEL}>Items you ship</span>
              <button type="button" aria-labelledby={`${id}-items ${id}-items-now`} disabled={!before.can_choose_items} onClick={() => setItemsOpen(true)} data-testid="shipped-items-open" className={`${FIELD.replace('h-11', 'min-h-11')} py-2 text-left leading-tight`}>
                <span id={`${id}-items-now`} className={items?.shipped ? '' : 'text-app-text-secondary'}>{!items?.shipped ? 'Choose items' : items.shipped === items.orderable ? `All ${items.orderable}` : `${items.shipped} of ${items.orderable}`}</span>
              </button>
            </div>
          </fieldset>
          <p className="mt-2 text-sm text-app-text-secondary">Business days are Monday to Friday, counted from when you accept the order. A big item can cost more to ship: add that where you choose your items. Buyers always see it, also when shipping is free.</p>
          <fieldset disabled={busy} className="mt-4">
            <legend className={LABEL}>Free shipping from</legend>
            <div className="flex flex-wrap gap-1.5 sm:gap-2">
              {LINES.map((cents) => chip(cents, `$${cents / 100}`))}
              {chip('never', 'Never')}
              {chip('other', 'Other')}
            </div>
            {draft.line === 'other' && (
              <input aria-label="Free shipping from, another amount" inputMode="decimal" placeholder="$60.00" value={draft.other} disabled={!money} onChange={(e) => set('free_from_cents', { other: e.target.value })}
                onBlur={() => { if (line) set('free_from_cents', { other: formatCents(line) }); }} className={`${FIELD} mt-2.5 sm:max-w-[12rem]`} {...about('free_from_cents')} />
            )}
            {wrong('free_from_cents')}
            <p className="mt-2 text-sm text-app-text-secondary">We count your prices after specials, before coupons and rewards.</p>
          </fieldset>
        </section>
        <div className="space-y-4">
          <Example way="shipping" businessId={businessId} fee={fee !== null && fee <= 10000 ? fee : null} line={line} least={null} taxed={settings.tax_rate_bps > 0} mine={money} />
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
          <p className="mb-2 text-sm text-app-text-secondary">Changes count for new orders only.</p>
          <button type="button" disabled={busy} onClick={() => void save()} data-testid="save-shipping" className="h-12 w-full rounded-xl bg-violet-600 text-base font-bold text-white hover:bg-violet-700 disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>
        </div>
      ) : <p className="mt-4 text-sm text-app-text-secondary">Your role can see these. Ask the owner or an admin to change them.</p>}
    </div>
  );
}

/** What the shop sends by a carrier: what it charges, when it leaves and which items, and what an order then costs a customer and leaves the shop. */
export default function ShippingSettings({ businessId }: { businessId: string }) {
  const read = useQuery({
    queryKey: ['shipping-settings', businessId],
    queryFn: async () => (await storefrontOrders.getCommerceSettings(businessId)).commerce_settings,
    // What is being typed is never replaced by a second read.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
  });
  useEffect(() => { window.scrollTo({ top: 0 }); }, []);
  return (
    <div className="mx-auto max-w-[62rem]" data-testid="shipping-settings">
      <Link href={businessTabHref(businessId, 'orders')} className="mb-2 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-violet-700 hover:underline dark:text-violet-300"><ArrowLeft className="h-4 w-4" aria-hidden /> Orders</Link>
      <h2 className="mb-4 text-2xl font-bold text-app-text">Shipping</h2>
      {read.isPending ? <div className="grid gap-4 lg:grid-cols-2 lg:gap-6" aria-busy="true" aria-label="Loading your shipping settings">{[0, 1].map((n) => <div key={n} className="h-96 animate-pulse rounded-2xl bg-app-surface-sunken" />)}</div>
        : read.isError || !read.data.shipping ? (
          <div role="alert" className={`${CARD} text-sm text-app-text-secondary`}>
            {read.isError ? apiError(read.error).message : 'We couldn’t load your shipping settings.'}{' '}
            <button type="button" onClick={() => void read.refetch()} className="font-semibold text-violet-700 hover:underline dark:text-violet-300">Try again</button>
          </div>
        ) : <Form businessId={businessId} settings={read.data} shipping={read.data.shipping} />}
    </div>
  );
}
