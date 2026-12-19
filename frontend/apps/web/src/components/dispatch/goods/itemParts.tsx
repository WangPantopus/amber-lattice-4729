'use client';

import { useRef, useState } from 'react';
import { BadgeCheck, ImagePlus, MapPin, X } from 'lucide-react';
import * as api from '@pantopus/api';
import type { dispatchGoods } from '@pantopus/api';
import { formatCents } from '@/components/money/money';

export const CARD = 'rounded-2xl border border-app bg-surface p-5 dark:bg-surface-dark';
export const PRIMARY = 'min-h-[44px] rounded-xl bg-primary-600 px-4 text-[15px] font-semibold text-white hover:bg-primary-700 disabled:opacity-60';
export const QUIET = 'min-h-[44px] rounded-xl border border-app-border px-4 text-[15px] font-semibold text-app-text hover:bg-app-hover disabled:opacity-60';
export const FIELD = 'w-full rounded-xl border border-app-border bg-app-surface px-3.5 py-2.5 text-base text-app-text placeholder:text-app-text-muted focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-500/30 md:text-sm';

const MODE_WORDS: Record<string, string> = { item_sale: 'For sale', item_rent: 'To rent', item_borrow: 'To borrow', item_free: 'Free' };
export const modeWords = (mode?: string | null) => (mode ? MODE_WORDS[mode] ?? null : null);

/** The price line for an item, from the server's texts where it sent them. */
export function priceLine(value: { route_mode?: string | null; price_text?: string | null; price_cents?: number | null; scope?: dispatchGoods.ItemScope | null }): string | null {
  const terms = value.scope?.terms;
  if (value.route_mode === 'item_free') return 'Free';
  if (value.route_mode === 'item_borrow') return terms?.max_days ? `Free to borrow, up to ${terms.max_days} day${terms.max_days === 1 ? '' : 's'}` : 'Free to borrow';
  if (value.route_mode === 'item_rent' && terms?.rent_day_cents) {
    return `${formatCents(terms.rent_day_cents)} a day${terms.deposit_cents ? ` · ${formatCents(terms.deposit_cents)} deposit` : ''}`;
  }
  if (value.price_text) return value.price_text;
  const cents = terms?.ask_cents ?? value.price_cents;
  return cents ? formatCents(cents) : null;
}

/** The item as anyone allowed to read it sees it: photos, title, condition, price, area, description, facts. */
export function ItemSummary({ value }: { value: dispatchGoods.ItemDispatch }) {
  const specs = value.scope?.item_specs ?? null;
  const photos = (specs?.photos ?? []).filter((p) => p?.url);
  const where = [value.area_label, value.distance_label || value.distance_text].filter(Boolean).join(' · ');
  const price = priceLine(value);
  return (
    <section data-testid="item.summary" className={CARD}>
      {photos.length > 0 ? (
        <ul className="-mx-1 mb-4 flex snap-x gap-2 overflow-x-auto px-1" aria-label="Photos">
          {photos.map((photo, i) => (
            <li key={photo.id || photo.url} className="h-40 w-40 shrink-0 snap-start overflow-hidden rounded-xl bg-app-surface-sunken sm:h-48 sm:w-48">
              <a href={photo.url} target="_blank" rel="noreferrer noopener" className="block h-full w-full">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photo.url} alt={`Photo ${i + 1}`} className="h-full w-full object-cover" />
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-[19px] font-bold leading-6 text-app-text">{specs?.title || 'Item'}</h2>
        {price ? <p className="text-lg font-bold tabular-nums text-app-text">{price}</p> : null}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-app-text-secondary">
        {modeWords(value.route_mode) ? <span className="font-medium text-app-text">{modeWords(value.route_mode)}</span> : null}
        {specs?.condition ? <span>{specs.condition.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())}</span> : null}
        {where ? <span className="inline-flex items-center gap-1"><MapPin aria-hidden className="h-3.5 w-3.5" />{where}</span> : null}
        {value.scope?.terms?.verified_only !== false ? <span className="inline-flex items-center gap-1"><BadgeCheck aria-hidden className="h-3.5 w-3.5 text-emerald-600" />Verified homes only</span> : null}
      </div>
      {specs?.description ? <p className="mt-3 whitespace-pre-wrap break-words text-[15px] leading-6 text-app-text">{specs.description}</p> : null}
      {(specs?.facts ?? []).length > 0 || specs?.brand || specs?.model ? (
        <dl className="mt-3 grid grid-cols-[minmax(0,8rem)_1fr] gap-x-3 gap-y-1 rounded-xl bg-app-surface-sunken px-3.5 py-3 text-[13px]">
          {specs?.brand ? <><dt className="text-app-text-secondary">Brand</dt><dd className="text-app-text">{specs.brand}</dd></> : null}
          {specs?.model ? <><dt className="text-app-text-secondary">Model</dt><dd className="text-app-text">{specs.model}</dd></> : null}
          {(specs?.facts ?? []).map((fact) => (
            <div key={fact.label} className="contents"><dt className="text-app-text-secondary">{fact.label}</dt><dd className="break-words text-app-text">{fact.value}</dd></div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}

type Photo = { key: string; file: File; preview: string; id?: string };

/** Photos picked on this device, uploaded once each when sent (POST /api/files/upload strips their location). */
export function usePhotoPicker(max = 6) {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const add = (files: FileList | null) => {
    if (!files) return;
    const added = [...files].filter((f) => f.type.startsWith('image/')).slice(0, Math.max(0, max - photos.length))
      .map((file) => ({ key: `${file.name}-${file.size}-${file.lastModified}`, file, preview: URL.createObjectURL(file) }));
    setPhotos((now) => [...now, ...added]);
  };
  const remove = (key: string) => setPhotos((now) => {
    const gone = now.find((p) => p.key === key);
    if (gone) URL.revokeObjectURL(gone.preview);
    return now.filter((p) => p.key !== key);
  });
  const upload = async (): Promise<string[]> => {
    const done: Photo[] = [];
    for (const photo of photos) done.push(photo.id ? photo : { ...photo, id: (await api.dispatch.uploadPhoto(photo.file)).file.id });
    setPhotos(done);
    return done.map((p) => p.id as string);
  };
  const clear = () => { photos.forEach((p) => URL.revokeObjectURL(p.preview)); setPhotos([]); };
  const view = (busy: boolean, label = 'Add photos', testId = 'item.photos') => (
    <div data-testid={testId}>
      {photos.length > 0 ? (
        <ul className="mb-2 flex gap-2 overflow-x-auto" aria-label="Photos to send">
          {photos.map((photo, i) => (
            <li key={photo.key} className="relative h-20 w-20 shrink-0 overflow-hidden rounded-lg bg-app-surface-sunken">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo.preview} alt={`Photo ${i + 1}`} className="h-full w-full object-cover" />
              {!busy ? (
                <button type="button" aria-label={`Remove photo ${i + 1}`} onClick={() => remove(photo.key)}
                  className="absolute right-0.5 top-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80">
                  <X aria-hidden className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {photos.length < max ? (
        <>
          <button type="button" disabled={busy} onClick={() => input.current?.click()} data-testid={`${testId}.add`}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-app-border px-3 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">
            <ImagePlus aria-hidden className="h-4 w-4" /> {label}
          </button>
          <input ref={input} type="file" accept="image/*" multiple hidden data-testid={`${testId}.input`}
            onChange={(event) => { add(event.target.files); event.target.value = ''; }} />
        </>
      ) : null}
    </div>
  );
  return { photos, count: photos.length, upload, clear, view };
}
