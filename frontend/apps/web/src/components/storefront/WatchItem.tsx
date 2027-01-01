'use client';

// "Watch this item", in an item's sheet: we tell its owner once when it is back, when one comes to a price of their choosing
// with tax, or when a pickup time opens on a day. The server decides with the bag's own total, right before it tells.

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Bell } from 'lucide-react';
import { listings, type PublicCatalogItem, type ShopWatchWish } from '@pantopus/api';
import { soldAt } from './bag';
import { AllWatches, isOver, useShopWatches, useWatchChange, WATCH_DAYS, WatchRow } from './ShopWatches';
import { commerceAt, pausedNow } from './storeWords';
import type { StorefrontValue } from './Storefront';

const TERMS = [30, 60, 90];
const START = 'start';
/** A day at the shop, by its own clock, as a date field has it: near midnight it may be another one than here. */
function dateIn(days: number, timeZone?: string) {
  const at = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  try {
    return at.toLocaleDateString('en-CA', { timeZone });
  } catch {
    return at.toLocaleDateString('en-CA');
  }
}
/** "$7", "7.5" and "7.50" in cents; null for what is no price. */
function centsOf(typed: string): number | null {
  const plain = typed.replace(/[$,\s]/g, '');
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(plain)) return null;
  return Math.round(Number(plain) * 100);
}

/**
 * `optionIds`: the options chosen so far, and `ready`, whether that is all it takes; `choices`: where to choose them, for an item
 * that can't be ordered now, whose sheet shows none. `onMissing`: shows which one is still to be chosen.
 */
export default function WatchItem({ item, store, soldOut, optionIds, ready, choices, onMissing }: {
  item: PublicCatalogItem;
  store: Pick<StorefrontValue, 'commerce' | 'places' | 'place' | 'signedIn'>;
  soldOut: boolean;
  optionIds: string[];
  ready: boolean;
  choices?: ReactNode;
  onMissing: () => void;
}) {
  const place = store.place && soldAt(item, store.place.id) ? store.place : store.places.find((one) => soldAt(item, one.id)) ?? null;
  const commerce = commerceAt(store.commerce, place);
  const later = commerce.scheduled_pickup_enabled === true && !pausedNow(commerce);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [wish, setWish] = useState<ShopWatchWish>(soldOut ? 'stock' : 'price');
  const [price, setPrice] = useState('');
  const [day, setDay] = useState('');
  const [days, setDays] = useState(WATCH_DAYS);
  const [wrong, setWrong] = useState<string | null>(null);
  const [replaced, setReplaced] = useState(false);
  const form = useRef<HTMLDivElement>(null);
  // The button that was pressed is gone, and on a phone the form opens below what is in view.
  useEffect(() => {
    if (!open) return;
    form.current?.focus({ preventScroll: true });
    form.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [open]);
  const read = useShopWatches(store.signedIn);
  const home = useRef<HTMLHeadingElement>(null);
  const changes = useWatchChange(home);
  const mine = (read.data?.watches ?? []).filter((watch) => watch.item_id === item.id);

  if (!store.signedIn) {
    // Only where it is all there is to do.
    return !soldOut ? null : (
      <p className="text-sm text-app-text-secondary" data-testid="watch-sign-in">
        <Link href={`/login?redirectTo=${encodeURIComponent(`${window.location.pathname}?order=1&item=${item.id}`)}`} className="inline-flex min-h-[40px] items-center font-semibold text-app-link hover:underline">Sign in</Link> and we can tell you when it’s back.
      </p>
    );
  }

  const start = async () => {
    if (changes.busy !== null) return;
    setWrong(null);
    setReplaced(false);
    if (!ready) { onMissing(); return; }
    const cents = centsOf(price);
    if (wish === 'price' && (cents === null || cents < 50)) { setWrong('Type a price of $0.50 or more, like 7.50.'); return; }
    if (wish === 'pickup' && !day) { setWrong('Choose a day.'); return; }
    let updated = false;
    const started = await changes.change(START, async () => ({ updated } = await listings.startShopWatch({
      item_id: item.id, option_ids: optionIds, wish, ...(place ? { location_id: place.id } : {}),
      ...(wish === 'price' ? { max_total_cents: cents! } : {}), ...(wish === 'pickup' ? { pickup_day: day } : { days }),
    })), 'The watch has started.');
    if (started) { setOpen(false); setPrice(''); setDay(''); setReplaced(updated); }
  };

  const wishes: { key: ShopWatchWish; words: string; more?: ReactNode }[] = [
    ...(soldOut ? [{ key: 'stock' as const, words: 'It’s back in stock' }] : []),
    { key: 'price', words: soldOut ? 'It’s back and costs no more than my price' : 'It costs no more than my price', more: (
      <div>
        <label htmlFor={`${id}-price`} className="mb-1 block text-xs text-app-text-secondary">The most you’d pay for one, tax included</label>
        <span className="flex h-11 w-36 items-center rounded-xl border border-app-border bg-app-surface px-3 text-app-text focus-within:border-violet-600">
          <span aria-hidden className="mr-1 text-app-text-secondary">$</span>
          <input id={`${id}-price`} inputMode="decimal" autoComplete="off" value={price} onChange={(e) => setPrice(e.target.value.replace(/^\s*\$/, ''))} maxLength={9} className="w-full bg-transparent text-base outline-none sm:text-sm" />
        </span>
      </div>
    ) },
    ...(later ? [{ key: 'pickup' as const, words: soldOut ? 'It’s back, with a pickup time on a day I choose' : 'A pickup time opens on a day I choose', more: (
      <div>
        <label htmlFor={`${id}-day`} className="mb-1 block text-xs text-app-text-secondary">The day you’d pick it up, at the shop. The watch ends with it.</label>
        <input id={`${id}-day`} type="date" value={day} min={dateIn(0, place?.timezone)} max={dateIn(89, place?.timezone)} onChange={(e) => setDay(e.target.value)} className="h-11 rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text sm:text-sm" />
      </div>
    ) }] : []),
  ];

  return (
    <section aria-labelledby={`${id}-title`} className="rounded-xl border border-app-border px-3" data-testid="watch-item">
      <div className="flex items-start gap-3 py-3">
        <Bell className="mt-0.5 h-5 w-5 shrink-0 text-violet-700" aria-hidden />
        <div className="min-w-0 flex-1">
          <h4 ref={home} tabIndex={-1} id={`${id}-title`} className="text-sm font-semibold text-app-text outline-none">Watch this item</h4>
          <p className="text-xs leading-5 text-app-text-secondary">
            {soldOut ? 'We can tell you once, when it’s back.' : later ? 'We can tell you once, when it costs less or a pickup time opens.' : 'We can tell you once, when it costs less.'} Only you see it, and nothing is bought or held.
          </p>
        </div>
        {!open && (
          <button type="button" onClick={() => setOpen(true)} disabled={read.isPending} data-testid="watch-open"
            className="min-h-[40px] shrink-0 rounded-xl border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-60">{mine.some((watch) => !isOver(watch)) ? 'Add another' : 'Watch'}</button>
        )}
      </div>

      {open && (
        <div ref={form} tabIndex={-1} role="group" aria-label={`Watch ${item.name}`} className="scroll-mb-4 space-y-4 border-t border-app-border-subtle py-3 outline-none">
          {choices}
          <fieldset>
            <legend className="mb-1 text-sm font-semibold text-app-text">Tell me when</legend>
            {wishes.map(({ key, words, more }) => (
              <div key={key}>
                <label className="flex min-h-[40px] cursor-pointer items-center gap-2.5 text-sm text-app-text">
                  <input type="radio" name={`${id}-wish`} checked={wish === key} onChange={() => { setWish(key); setWrong(null); }} className="h-4 w-4 accent-violet-600" /> {words}
                </label>
                {wish === key && more && <div className="pb-2 pl-[1.625rem]">{more}</div>}
              </div>
            ))}
          </fieldset>
          {wish !== 'pickup' && (
            <fieldset>
              <legend className="mb-1 text-sm font-semibold text-app-text">For how long</legend>
              <div className="flex gap-2">
                {TERMS.map((term) => (
                  <label key={term} className={`flex min-h-[40px] cursor-pointer items-center rounded-xl border px-3 text-sm focus-within:ring-2 focus-within:ring-violet-600 ${days === term ? 'border-violet-600 bg-violet-50 font-semibold text-app-text' : 'border-app-border text-app-text hover:bg-app-hover'}`}>
                    <input type="radio" name={`${id}-days`} checked={days === term} onChange={() => setDays(term)} className="sr-only" /> {term} days
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {place && store.places.length > 1 && <p className="text-xs text-app-text-secondary">For pickup at {place.label || place.address}.</p>}
          {(wrong || changes.problem?.id === START) && <p role="alert" className="text-xs font-medium text-red-600">{wrong || changes.problem?.text}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={() => void start()} aria-disabled={changes.busy !== null} data-testid="watch-start"
              className="min-h-[44px] flex-1 rounded-xl bg-violet-600 px-4 text-sm font-bold text-white hover:bg-violet-700 aria-disabled:opacity-60">Start watching</button>
            <button type="button" onClick={() => { setOpen(false); setWrong(null); home.current?.focus(); }} className="min-h-[44px] rounded-xl px-4 text-sm font-semibold text-app-text hover:bg-app-hover">Cancel</button>
          </div>
        </div>
      )}

      <p role="status" className={replaced ? 'border-t border-app-border-subtle py-3 text-xs text-app-text-secondary' : 'sr-only'}>{replaced ? 'You had this watch already, so we changed it.' : changes.said}</p>
      {read.isError && !read.data && <p role="alert" className="border-t border-app-border-subtle py-3 text-xs text-app-text-secondary">We couldn’t check what you’re watching. <button type="button" onClick={() => void read.refetch()} className="font-semibold text-app-link hover:underline">Try again</button></p>}
      {mine.length > 0 && (
        <ul className="divide-y divide-app-border-subtle border-t border-app-border-subtle">
          {[...mine].sort((a, b) => Number(isOver(a)) - Number(isOver(b))).map((watch) => <WatchRow key={watch.id} watch={watch} changes={changes} />)}
        </ul>
      )}
      <div className={read.data?.watches.length ? 'border-t border-app-border-subtle py-1' : undefined}><AllWatches overTable shown={Boolean(read.data?.watches.length)} /></div>
    </section>
  );
}
