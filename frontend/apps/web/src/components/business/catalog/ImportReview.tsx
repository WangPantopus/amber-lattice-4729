'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import type { ImportItem, ImportJob, PublishItem, PublishResult } from '@pantopus/api/endpoints/catalogImport';
import { catalogImport } from '@pantopus/api';
import Drawer from '@/components/storefront/Drawer';
import { plural } from '@/components/business/insights/insightsFormat';
import { CATALOG_KINDS, kindLabel } from '../shared/catalogItemForm';
import { centsFromPriceInput, priceInputFromCents } from '../shared/catalogPrice';
import { importProblem, MODE, modeOf, sourceLine } from './importWords';

/** One read item as it is being edited: typed text stays as typed until it is a price. */
interface Row extends ImportItem { price: string; minutes: string }

const rowsOf = (job: ImportJob): Row[] => job.items.map((item) => ({ ...item, price: priceInputFromCents(item.price_cents), minutes: item.duration_minutes ? String(item.duration_minutes) : '' }));
const NO_CATEGORY = '';

/** Everything that was read, on one screen: leave out what you don't want, fix a price or a name, and publish. */
export default function ImportReview({ businessId, job, payoutReady, orderingOn, onPublished, onStartOver, onClose }: {
  businessId: string;
  job: ImportJob;
  payoutReady: boolean;
  orderingOn: boolean;
  onPublished: (result: PublishResult) => void;
  onStartOver: () => void;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<Row[]>(() => rowsOf(job));
  const [ordering, setOrdering] = useState(true);
  const [booking, setBooking] = useState(true);
  const [replace, setReplace] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const set = (tempId: string, change: Partial<Row>) => setRows((now) => now.map((row) => (row.temp_id === tempId ? { ...row, ...change } : row)));

  const kept = rows.filter((row) => row.selected);
  const repeated = kept.filter((row) => row.duplicate_of_item_id);
  const modes = useMemo(() => {
    const count = { order_pickup: 0, book_online: 0, ask_quote: 0, display_only: 0 };
    for (const row of kept) count[modeOf(row)] += 1;
    return count;
  }, [kept]);
  const groups = useMemo(() => {
    const named = [...job.categories].sort((a, b) => a.sort_order - b.sort_order).map((category) => ({ id: category.temp_id, name: category.name }));
    const known = new Set(named.map((group) => group.id));
    return [...named, { id: NO_CATEGORY, name: named.length ? 'Other' : 'Items' }]
      .map((group) => ({ ...group, rows: rows.filter((row) => (row.category_temp_id && known.has(row.category_temp_id) ? row.category_temp_id : NO_CATEGORY) === group.id) }))
      .filter((group) => group.rows.length > 0);
  }, [job.categories, rows]);
  const wrong = (row: Row): string | null => {
    if (!row.selected) return null;
    if (!row.name.trim()) return 'Give it a name.';
    if (centsFromPriceInput(row.price) === 'invalid') return 'Enter a price like 12.50, or leave it empty.';
    if (row.minutes.trim() && !(/^\d{1,4}$/.test(row.minutes.trim()) && Number(row.minutes) > 0)) return 'Enter minutes, like 45.';
    return null;
  };
  const broken = kept.filter((row) => wrong(row)).length;

  const publish = async () => {
    setBusy(true);
    setProblem('');
    const used = new Set(kept.map((row) => row.category_temp_id));
    const items: PublishItem[] = kept.map((row) => ({
      temp_id: row.temp_id, category_temp_id: row.category_temp_id && job.categories.some((category) => category.temp_id === row.category_temp_id) ? row.category_temp_id : null,
      name: row.name.trim(), description: row.description, kind: row.kind, price_cents: row.price_cents, price_max_cents: row.price_max_cents, price_unit: row.price_unit,
      duration_minutes: row.duration_minutes, modifiers: row.modifiers, source_image_url: row.source_image_url,
      is_orderable: modeOf(row) === 'order_pickup', enable_booking: booking && modeOf(row) === 'book_online',
    }));
    try {
      onPublished(await catalogImport.publishJob(businessId, job.id, {
        categories: job.categories.filter((category) => used.has(category.temp_id)), items,
        auto_enable_booking: booking, enable_ordering_now: ordering && modes.order_pickup > 0, replace_duplicates: replace,
      }));
    } catch (error) {
      const refused = importProblem(error);
      setProblem(refused.text);
      setBusy(false);
      if (refused.code === 'IMPORT_EXPIRED' || refused.code === 'NOT_FOUND') onStartOver();
    }
  };

  const input = 'h-10 w-full rounded-lg border border-app-border bg-app-surface px-2.5 text-base text-app-text sm:text-sm';
  const toggle = (label: string, detail: string, checked: boolean, onChange: (on: boolean) => void) => (
    <label className="flex cursor-pointer items-start justify-between gap-4 rounded-xl bg-app-surface-sunken p-3">
      <span className="min-w-0"><span className="block text-sm font-semibold text-app-text">{label}</span><span className="mt-0.5 block text-xs text-app-text-secondary">{detail}</span></span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-violet-600" />
    </label>
  );

  const body = (
    <div className="space-y-4" data-testid="import-review">
      <div>
        <p className="text-sm text-app-text-secondary">{sourceLine(job)}</p>
        {job.progress_message && <p className="text-sm font-semibold text-app-text">{job.progress_message}</p>}
      </div>
      {(job.warnings ?? []).map((warning) => <p key={warning} role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-app-text">{warning}</p>)}
      {rows.some((row) => row.confidence === 'ai_extracted') && (
        <p role="status" className="rounded-xl border border-violet-200 bg-violet-50 p-3 text-sm text-app-text">These were read from {job.lane === 'url' ? 'the words on your website' : job.lane === 'pdf' ? 'your PDF' : 'your photos'}. Check the prices before you publish.</p>
      )}
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="font-semibold text-app-text">{kept.length} of {plural(rows.length, 'item', 'items')} selected</span>
        <button type="button" className="font-semibold text-violet-700 hover:underline" onClick={() => setRows((now) => now.map((row) => ({ ...row, selected: kept.length !== rows.length })))}>{kept.length === rows.length ? 'Clear all' : 'Select all'}</button>
      </div>
      {groups.map((group) => (
        <section key={group.id || 'other'} aria-label={group.name}>
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-app-text-secondary">{group.name}</h3>
          <ul className="space-y-2">
            {group.rows.map((row) => {
              const mode = MODE[modeOf(row)];
              const timed = !['product', 'menu_item'].includes(row.kind);
              const issue = wrong(row);
              return (
                <li key={row.temp_id} className={`rounded-xl border p-3 ${row.selected ? 'border-app-border bg-app-surface' : 'border-app-border-subtle bg-app-surface-sunken opacity-70'}`} data-testid="import-row">
                  <div className="flex items-start gap-3">
                    <input type="checkbox" checked={row.selected} onChange={(e) => set(row.temp_id, { selected: e.target.checked })} aria-label={`Keep ${row.name}`} className="mt-2.5 h-5 w-5 shrink-0 accent-violet-600" />
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap gap-2">
                        <input value={row.name} maxLength={200} disabled={!row.selected} aria-label="Name" onChange={(e) => set(row.temp_id, { name: e.target.value })} className={`${input} min-w-[10rem] flex-1 font-semibold`} />
                        <div className="relative w-28">
                          <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-app-text-muted" aria-hidden>$</span>
                          <input value={row.price} inputMode="decimal" disabled={!row.selected} placeholder="No price" aria-label={`Price of ${row.name}`} className={`${input} pl-6 text-right tabular-nums`}
                            onChange={(e) => {
                              const cents = centsFromPriceInput(e.target.value);
                              // A typed price is the price: the range that was printed goes.
                              set(row.temp_id, { price: e.target.value, price_cents: cents === 'invalid' ? row.price_cents : cents, price_max_cents: null });
                            }} />
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <select value={row.kind} disabled={!row.selected} aria-label={`Type of ${row.name}`} onChange={(e) => set(row.temp_id, { kind: e.target.value })} className="h-8 rounded-lg border border-app-border bg-app-surface px-2 text-xs capitalize text-app-text">
                          {(CATALOG_KINDS.includes(row.kind) ? CATALOG_KINDS : [...CATALOG_KINDS, row.kind]).map((kind) => <option key={kind} value={kind}>{kindLabel(kind)}</option>)}
                        </select>
                        {timed && (
                          <label className="inline-flex items-center gap-1 text-app-text-secondary">
                            <input value={row.minutes} inputMode="numeric" disabled={!row.selected} placeholder="—" aria-label={`Minutes for ${row.name}`} className="h-8 w-14 rounded-lg border border-app-border bg-app-surface px-2 text-right text-xs text-app-text"
                              onChange={(e) => set(row.temp_id, { minutes: e.target.value, duration_minutes: /^\d{1,4}$/.test(e.target.value.trim()) ? Number(e.target.value) : null })} /> min
                          </label>
                        )}
                        <span className={`rounded-full px-2 py-1 font-semibold ${mode.tone}`}>{mode.label}</span>
                        {row.modifiers.length > 0 && <span className="text-app-text-secondary">{plural(row.modifiers.length, 'choice', 'choices')}: {row.modifiers.map((group) => group.name).join(', ')}</span>}
                        {row.price_max_cents !== null && <span className="text-app-text-secondary">up to ${priceInputFromCents(row.price_max_cents)}</span>}
                        {row.in_stock === false && <span className="rounded-full bg-red-100 px-2 py-1 font-semibold text-red-700">Sold out</span>}
                        {row.confidence === 'ai_extracted' && row.price_cents !== null && <span className="rounded-full bg-amber-100 px-2 py-1 font-semibold text-amber-700">Check the price</span>}
                        {row.duplicate_of_item_id && <span className="text-app-text-secondary">Already in your catalog · {replace ? 'will update' : 'left as it is'}</span>}
                      </div>
                      {row.description && <p className="line-clamp-2 text-xs text-app-text-secondary">{row.description}</p>}
                      {issue && <p role="alert" className="text-xs text-red-600">{issue}</p>}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <div className="space-y-2">
        {modes.order_pickup > 0 && !orderingOn && toggle('Take pickup orders now', payoutReady ? 'People pay by card, or at your counter.' : 'Starts with pay at pickup, up to $50 an order, until card payments are set up.', ordering, setOrdering)}
        {modes.book_online > 0 && toggle('Make timed services bookable online', 'Uses your weekly hours.', booking, setBooking)}
        {repeated.length > 0 && toggle(`Update ${plural(repeated.length, 'item', 'items')} you already have`, 'Off leaves them exactly as they are.', replace, setReplace)}
      </div>
    </div>
  );
  const footer = (
    <div>
      {problem && <p role="alert" className="mb-2 text-sm text-red-600">{problem}</p>}
      <button type="button" disabled={busy || kept.length === 0 || broken > 0} onClick={() => void publish()} data-testid="import-publish"
        className="h-12 w-full rounded-xl bg-violet-600 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50">
        {busy ? 'Publishing…' : broken > 0 ? `Fix ${plural(broken, 'item', 'items')} to publish` : kept.length === 0 ? 'Nothing selected' : `Publish ${plural(kept.length, 'item', 'items')}`}
      </button>
      <button type="button" disabled={busy} onClick={onStartOver} className="mt-2 w-full text-center text-sm font-semibold text-app-text-secondary hover:underline">Start over another way</button>
    </div>
  );
  return <Drawer title="Check and publish" wide onClose={onClose} locked={busy} footer={footer}>{body}</Drawer>;
}

/** What publishing did, and the one or two things still worth doing. */
export function ImportResult({ result, businessId, pageHref, payoutsHref, onClose }: {
  result: PublishResult;
  businessId: string;
  pageHref: string | null;
  payoutsHref: string | null;
  onClose: () => void;
}) {
  const did = [
    result.created_count > 0 && `${plural(result.created_count, 'new item', 'new items')}`,
    result.updated_count > 0 && `${result.updated_count} updated`,
    (result.skipped_count ?? 0) > 0 && `${result.skipped_count} left as they were`,
  ].filter(Boolean).join(' · ');
  const now = [
    result.orderable_count > 0 && `${plural(result.orderable_count, 'item', 'items')} people can order for pickup`,
    result.bookable_count > 0 && `${plural(result.bookable_count, 'service', 'services')} people can book online`,
    (result.quote_count ?? 0) > 0 && `${plural(result.quote_count, 'service', 'services')} people can ask a quote for`,
  ].filter(Boolean) as string[];
  const blocked = [result.ordering_blocked, result.booking_blocked].filter((row): row is NonNullable<typeof row> => Boolean(row));
  return (
    <div className="space-y-4" data-testid="import-result">
      <div className="rounded-2xl border border-green-200 bg-green-50 p-5">
        <h3 className="text-lg font-bold text-app-text">{result.ordering_enabled && result.orderable_count > 0 ? 'Your storefront is open!' : 'Your catalog is live!'}</h3>
        <p className="mt-1 text-sm text-app-text">{did}</p>
        {now.length > 0 && <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-app-text">{now.map((line) => <li key={line}>{line}</li>)}</ul>}
        {(result.images_pending_count ?? 0) > 0 && <p className="mt-2 text-xs text-app-text-secondary">{plural(result.images_pending_count, 'photo is', 'photos are')} still being copied and will show up by {result.images_pending_count === 1 ? 'itself' : 'themselves'}.</p>}
      </div>
      {blocked.map((row) => (
        <p key={row.code} className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-app-text">
          {row.text} {row.fix && <Link href={`/app/businesses/${businessId}/dashboard?tab=locations`} className="font-semibold underline">{row.fix === 'hours' ? 'Set your hours' : 'Add your address'}</Link>}
        </p>
      ))}
      {result.ordering_enabled && !result.payout_ready && payoutsHref && (
        <div className="rounded-xl border border-app-border p-4">
          <p className="text-sm text-app-text">Orders start with pay at pickup. Set up card payments when you’re ready, and people can pay ahead.</p>
          <Link href={payoutsHref} className="mt-2 inline-block text-sm font-semibold text-violet-700 hover:underline">Set up card payments</Link>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {pageHref && <Link href={pageHref} target="_blank" className="inline-flex h-11 flex-1 items-center justify-center rounded-xl bg-violet-600 px-4 text-sm font-bold text-white hover:bg-violet-700">See your page</Link>}
        <button type="button" onClick={onClose} className="h-11 flex-1 rounded-xl border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover">Done</button>
      </div>
    </div>
  );
}
