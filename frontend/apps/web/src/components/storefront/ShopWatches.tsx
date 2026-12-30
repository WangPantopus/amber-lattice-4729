'use client';

// A person's shop watches: "Your watches", where they pause, go on, start again and stop, and the row each one has there and
// in its item's sheet (./WatchItem.tsx). Only they ever see them, and a watch never buys or holds anything.

import { useRef, useState, type RefObject } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { listings, type ShopWatch, type ShopWatchList } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { savedChanged } from '@/components/saved/saved';

/** What shows a watch reads again when this changes: the watches for words (./FewFound.tsx) begin with it too. */
export const WATCHES_KEY = ['shop-watches'] as const;
const ALL_KEY = [...WATCHES_KEY, 'all'] as const;
export const WATCH_DAYS = 30;

const dayOf = (at: string) => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
/** "5:02 PM", or with its day when that isn't today. */
function whenOf(at: string) {
  const time = new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return new Date(at).toDateString() === new Date().toDateString() ? time : `${dayOf(at)}, ${time}`;
}
/** A watch for a pickup day ends as that day does. */
const lastDay = (watch: ShopWatch) => dayOf(watch.pickup_day ? `${watch.pickup_day}T12:00:00` : watch.ends_at);
export const isOver = (watch: ShopWatch) => watch.state === 'told' || watch.state === 'ended';
/** Starting it again now would have it go on longer, by a day at least. */
const goesOnLonger = (watch: ShopWatch) => isOver(watch) || Date.parse(watch.ends_at) < Date.now() + (WATCH_DAYS - 1) * 24 * 60 * 60 * 1000;

export function useShopWatches(on = true) {
  return useQuery({ queryKey: ALL_KEY, queryFn: () => listings.getShopWatches(), enabled: on, refetchOnMount: 'always' });
}

/** At ten the server refuses another one: here it is said with the button that helps. */
export const FULL = 'You’re watching 10 things already. Stop one of your watches first.';

/**
 * Runs one change at a time, and has everything that shows a watch read again after it. `home`: goes on a title that takes the
 * focus when the button that was pressed is gone. `said`: what came of it, for somebody who can't see it.
 */
export function useWatchChange(home: RefObject<HTMLElement | null>) {
  const client = useQueryClient();
  const [said, setSaid] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  const change = async (id: string, run: () => Promise<unknown>, done: string) => {
    setBusy(id);
    setProblem(null);
    setSaid('');
    let came = '';
    try {
      await run();
      came = done;
      return true;
    } catch (err) {
      const { statusCode, code } = err as { statusCode?: number; code?: string };
      const known = (statusCode === 400 || statusCode === 404) && err instanceof Error;
      setProblem({ id, text: code === 'WATCH_LIMIT' ? FULL : known ? err.message : 'That didn’t work. Try again.' });
      return false;
    } finally {
      await client.invalidateQueries({ queryKey: WATCHES_KEY });
      savedChanged(client);
      setBusy(null);
      setSaid(came);
      // Once the list without it is drawn.
      setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) home.current?.focus(); }, 100);
    }
  };
  return { busy, problem, change, said };
}

const ALREADY = { stock: 'It’s in stock now, so we’ll tell you the next time it comes back.', price: 'It costs that now, so we’ll tell you the next time it does.', pickup: 'A time is open now, so we’ll tell you the next time one opens.' };

function stateWords(watch: ShopWatch): string {
  if (watch.state === 'told') return `We told you${watch.told_at ? ` on ${dayOf(watch.told_at)}` : ''}, so this watch is over.`;
  if (watch.state === 'ended') return `Ended ${lastDay(watch)}.`;
  if (watch.state === 'paused') return `Paused. It ends ${lastDay(watch)} either way.`;
  if (watch.resting) return `Everything is paused, so this watch rests too. Resume in Taken care of. It ends ${lastDay(watch)} either way.`;
  const checked = !watch.checked_at ? (watch.check_late ? 'We haven’t been able to check yet.' : 'Not checked yet.')
    : watch.check_late ? `We couldn’t check since ${whenOf(watch.checked_at)}, so things may have changed.` : `Last checked ${whenOf(watch.checked_at)}.`;
  return `Watching until ${lastDay(watch)}. ${watch.so_already && watch.wish ? `${ALREADY[watch.wish]} ` : ''}${checked}`;
}

const quiet = 'inline-flex min-h-[40px] items-center rounded-lg px-2.5 text-xs font-semibold text-app-link hover:bg-app-hover aria-disabled:opacity-60';

/** One watch and what can be done with it. `named`: with the name of what it is for, which its own item's sheet says already. */
export function WatchRow({ watch, named = false, changes }: { watch: ShopWatch; named?: boolean; changes: ReturnType<typeof useWatchChange> }) {
  const { busy, problem, change } = changes;
  const doing = busy !== null;
  const words = watch.kind === 'words';
  const paused = watch.state === 'paused';
  const about = [watch.options_text, words ? `From shops or people${watch.radius_miles ? ` within ${watch.radius_miles} mi` : ''}` : watch.wish_text, named ? watch.business_name : null, watch.location_name].filter(Boolean).join(' · ');
  // Not `disabled`, which would drop the focus.
  const act = (run: () => Promise<unknown>, done: string) => ({ 'aria-disabled': doing, onClick: () => { if (!doing) void change(watch.id, run, done); }, className: quiet });
  const name = named ? ` “${watch.title}”` : '';
  return (
    <li className="py-3" data-testid={`watch-${watch.id}`} data-state={watch.state}>
      {named && (watch.link
        // A page of its own load: a shop's page reads what a link asks for once, as it opens.
        ? <a href={watch.link} className="flex min-h-[40px] items-center text-sm font-semibold text-app-text [overflow-wrap:anywhere] hover:underline">{words ? `“${watch.title}”` : watch.title}</a>
        : <p className="text-sm font-semibold text-app-text [overflow-wrap:anywhere]">{watch.title}</p>)}
      <p className={named ? 'text-xs leading-5 text-app-text-secondary' : 'text-sm font-semibold text-app-text'}>{about}</p>
      <p className="text-xs leading-5 text-app-text-secondary">{stateWords(watch)}</p>
      <div className="-ml-2.5 mt-0.5 flex flex-wrap">
        {!isOver(watch) && (
          <button type="button" aria-label={`${paused ? 'Go on' : 'Pause'}${name}`} {...act(() => listings.pauseShopWatch(watch.id, !paused), paused ? 'The watch goes on.' : 'The watch is paused.')}>{paused ? 'Go on' : 'Pause'}</button>
        )}
        {/* A pickup day can't be watched longer than it lasts. */}
        {!watch.pickup_day && watch.state !== 'paused' && goesOnLonger(watch) && (
          <button type="button" aria-label={`${isOver(watch) ? 'Watch again for' : 'Extend to'} ${WATCH_DAYS} days from today${name}`} {...act(() => listings.renewShopWatch(watch.id, WATCH_DAYS), `Watching for ${WATCH_DAYS} days from today.`)}>
            {isOver(watch) ? `Watch again for ${WATCH_DAYS} days` : `Extend to ${WATCH_DAYS} days from today`}
          </button>
        )}
        <button type="button" aria-label={`${isOver(watch) ? 'Remove' : 'Stop'}${name}`} {...act(() => listings.deleteSavedSearch(watch.id), isOver(watch) ? 'The watch is removed.' : 'The watch is stopped.')}>{isOver(watch) ? 'Remove' : 'Stop'}</button>
      </div>
      {problem?.id === watch.id && <p role="alert" className="mt-1 text-xs font-medium text-red-600">{problem.text}</p>}
    </li>
  );
}

function Watches({ list }: { list: ShopWatchList }) {
  const home = useRef<HTMLHeadingElement>(null);
  const changes = useWatchChange(home);
  const on = list.watches.filter((watch) => !isOver(watch));
  const over = list.watches.filter(isOver);
  const running = on.some((watch) => watch.state === 'running');
  const paused = on.some((watch) => watch.state === 'paused');
  const doing = changes.busy !== null;
  const all = (pause: boolean) => ({
    'aria-disabled': doing, className: quiet,
    onClick: () => { if (!doing) void changes.change('all', () => listings.pauseShopWatches(pause), pause ? 'All watches are paused.' : 'All watches go on.'); },
  });
  if (!list.watches.length) {
    return <p className="py-4 text-sm text-app-text-secondary">You’re not watching for anything. Search for something to buy, or open an item, and choose “Watch”.</p>;
  }
  return (
    <div className="space-y-4">
      {on.length > 0 && (
        <section aria-labelledby="watches-on">
          <h4 ref={home} tabIndex={-1} id="watches-on" className="text-sm font-semibold text-app-text outline-none">Watching</h4>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-app-text-secondary">{list.places_taken} of {list.places} places used. A paused watch keeps its place.</p>
            <span className="-mx-2.5 flex">
              {on.length > 1 && running && <button type="button" {...all(true)} data-testid="pause-all">Pause all</button>}
              {on.length > 1 && paused && <button type="button" {...all(false)} data-testid="go-on-all">Go on with all</button>}
            </span>
          </div>
          {changes.problem?.id === 'all' && <p role="alert" className="text-xs font-medium text-red-600">{changes.problem.text}</p>}
          <ul className="divide-y divide-app-border-subtle">{on.map((watch) => <WatchRow key={watch.id} watch={watch} named changes={changes} />)}</ul>
        </section>
      )}
      {over.length > 0 && (
        <section aria-labelledby="watches-over">
          <h4 ref={on.length ? undefined : home} tabIndex={-1} id="watches-over" className="text-sm font-semibold text-app-text outline-none">Over</h4>
          <ul className="divide-y divide-app-border-subtle">{over.map((watch) => <WatchRow key={watch.id} watch={watch} named changes={changes} />)}</ul>
        </section>
      )}
      <p role="status" className="sr-only">{changes.said}</p>
    </div>
  );
}

/** "Your watches", all of them. `overTable`: opened from a sheet that is open already. */
export function WatchesSheet({ onClose, overTable = false }: { onClose: () => void; overTable?: boolean }) {
  const read = useShopWatches();
  return (
    <BottomSheet open overTable={overTable} onClose={onClose} title="Your watches" subhead="Only you see them. We don’t send any during your quiet hours.">
      {read.data ? <Watches list={read.data} />
        : read.isError ? <p role="alert" className="py-4 text-sm text-app-text-secondary">We couldn’t load your watches. <button type="button" onClick={() => void read.refetch()} className="min-h-[40px] font-semibold text-app-link hover:underline">Try again</button></p>
        : <div role="status" aria-label="Loading your watches" className="space-y-2 py-2">{[0, 1, 2].map((n) => <div key={n} className="h-16 animate-pulse rounded-lg bg-app-surface-sunken" />)}</div>}
    </BottomSheet>
  );
}

/** The way to all of them, as a line of text. Kept on the page also when not `shown`: the sheet stays open while its last watch goes. */
export function AllWatches({ shown, overTable }: { shown: boolean; overTable?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" hidden={!shown} onClick={() => setOpen(true)} className="min-h-[40px] text-xs font-semibold text-app-link hover:underline" data-testid="all-watches">Your watches</button>
      {open && <WatchesSheet overTable={overTable} onClose={() => setOpen(false)} />}
    </>
  );
}
