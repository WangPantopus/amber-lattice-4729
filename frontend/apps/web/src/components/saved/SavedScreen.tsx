'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, Search, X } from 'lucide-react';
import { getAuthToken, saved as savedApi } from '@pantopus/api';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import { toast } from '@/components/ui/toast-store';
import { findFromSearch } from '@/components/deals/paths';
import { isServerBehind } from '@/lib/optionalRead';
import { useItemDeals } from '@/lib/takenCareOf';
import SavedIcon from './SavedIcon';
import {
  isSavedCategory, removedWords, removeWords, SAVED_COUNTS_KEY, SAVED_KEY, savedHref, savedWhen, type SavedCategoryKey, type SavedItem,
} from './saved';

// Saved: everything a person saved, whatever it is, newest save first, one category at a time or all together. It
// opens from the Record tab of their own profile, from "View" after a save, and at the older addresses of saved tasks
// and saved items.

/** The line under the title, for the category on screen. */
const LINE: Record<SavedCategoryKey, string> = {
  posts: 'Posts you saved', plans: 'Plans you saved', tasks: 'Tasks you saved', items: 'Items you saved',
  products: 'Products and services you saved', businesses: 'Businesses you follow or saved',
  offers: 'Offers you saved', places: 'Places you saved', guide: 'Field cards and steps you saved', searches: 'Searches you saved',
};

const day = (at: string) => {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};

/** A row taken off stays in its place, so nothing moves under a finger, with the way back on it. */
type Taken = { undo: string | null; busy: boolean };

function Picture({ item }: { item: SavedItem }) {
  const [failed, setFailed] = useState(false);
  const past = item.available && !item.over ? '' : 'grayscale opacity-60';
  if (!item.image_url || failed) return <SavedIcon category={item.category} className={`h-14 w-14 rounded-xl ${past}`} />;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- any host a person's picture may come from
    <img src={item.image_url} alt="" loading="lazy" onError={() => setFailed(true)} className={`h-14 w-14 shrink-0 rounded-xl bg-app-surface-sunken object-cover ${past}`} />
  );
}

function Row({ item, taken, handles = false, onRemove, onUndo }: { item: SavedItem; taken?: Taken; /** Pantopus can look for what a search for items is about. */ handles?: boolean; onRemove: () => void; onUndo: () => void }) {
  if (taken) {
    return (
      <li className="flex min-h-[5rem] items-center gap-3 py-3 pl-4 pr-3" data-testid={`saved-row-${item.key}`} data-taken="true">
        <span role="status" className="min-w-0 flex-1">
          <span className="block text-[0.9375rem] leading-5 text-app-secondary">{removedWords(item)}</span>
          {item.following || !item.available ? null : <span className="mt-0.5 block truncate text-[0.8125rem] leading-[1.125rem] text-app-muted">{item.title}</span>}
        </span>
        {taken.undo || taken.busy ? (
          <button type="button" autoFocus aria-disabled={taken.busy} onClick={onUndo} data-testid="saved-undo"
            className="min-h-[2.75rem] shrink-0 rounded-xl px-4 text-sm font-semibold text-app-link hover-bg-app aria-disabled:opacity-60">Undo</button>
        ) : null}
      </li>
    );
  }
  const live = item.available && !item.over;
  const words = (
    <>
      <Picture item={item} />
      <span className="min-w-0 flex-1">
        <span className={`line-clamp-2 break-words text-[0.9375rem] font-semibold leading-5 ${live ? 'text-app' : 'text-app-muted'}`}>{item.title}</span>
        {item.subtitle || item.status ? (
          <span className="mt-0.5 line-clamp-2 break-words text-[0.8125rem] leading-[1.25rem] text-app-secondary">
            {item.status ? <span className="mr-1.5 inline-block rounded-full bg-app-surface-sunken px-2 text-xs font-semibold leading-5 text-app-strong">{item.status}</span> : null}
            {item.subtitle}
          </span>
        ) : null}
        <span className="mt-0.5 block text-xs leading-4 text-app-muted">{[item.label, day(item.saved_at) && `Saved ${day(item.saved_at)}`].filter(Boolean).join(' · ')}</span>
      </span>
    </>
  );
  const look = 'flex min-w-0 flex-1 items-center gap-3.5 py-3 pl-4 pr-1 text-left';
  return (
    <li className="flex items-center" data-testid={`saved-row-${item.key}`}>
      {item.link ? <Link href={item.link} className={`${look} hover-bg-app`}>{words}</Link> : <div className={look}>{words}</div>}
      {handles && item.kind === 'item_search' ? (
        <Link href={findFromSearch(item.id)} data-testid="saved-handle" className="flex min-h-[2.75rem] max-w-[7.5rem] shrink-0 items-center rounded-lg px-2 text-right text-[0.8125rem] font-semibold leading-[1.125rem] text-app-link hover-bg-app">Let Pantopus handle it<span className="sr-only">: {item.title}</span></Link>
      ) : null}
      {item.removable ? (
        <button type="button" onClick={onRemove} aria-label={removeWords(item)} title={removeWords(item)}
          className="mr-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-app-link hover-bg-app">
          <Bookmark className="h-5 w-5 fill-current" aria-hidden="true" />
        </button>
      ) : null}
    </li>
  );
}

function Loading() {
  return (
    <div role="status" aria-label="Loading what you saved" className="overflow-hidden rounded-[1.25rem] border border-app bg-surface">
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="flex items-center gap-3.5 border-b border-app px-4 py-3 last:border-0">
          <span className="h-14 w-14 shrink-0 animate-pulse rounded-xl bg-app-surface-sunken" />
          <span className="flex-1 space-y-2">
            <span className="block h-3.5 w-2/3 animate-pulse rounded bg-app-surface-sunken" />
            <span className="block h-3 w-1/3 animate-pulse rounded bg-app-surface-sunken" />
          </span>
        </div>
      ))}
    </div>
  );
}

export default function SavedScreen() {
  const router = useRouter();
  const client = useQueryClient();
  const asked = useSearchParams()?.get('category');
  const category = isSavedCategory(asked) ? asked : null;
  const [signedIn, setSignedIn] = useState(false);
  const handles = useItemDeals().on;
  useEffect(() => {
    if (getAuthToken()) setSignedIn(true);
    else router.replace(`/login?redirectTo=${encodeURIComponent(savedHref(category))}`);
  }, [router, category]);

  const [typed, setTyped] = useState('');
  const [words, setWords] = useState('');
  useEffect(() => {
    const wait = setTimeout(() => setWords(typed.trim()), 300);
    return () => clearTimeout(wait);
  }, [typed]);

  const list = useInfiniteQuery({
    queryKey: [...SAVED_KEY, category ?? 'all', words],
    queryFn: ({ pageParam }) => savedApi.list({ ...(category ? { category } : {}), ...(words ? { q: words } : {}), ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: '',
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    enabled: signedIn,
    // Something saved a moment ago on another page is here; a row just taken off stays until the page is left.
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    placeholderData: (before) => (words ? before : undefined),
  });

  // A server not updated yet has no such list. The posts someone saved are still in My pulse.
  const behind = isServerBehind(list.error);
  useEffect(() => { if (behind) router.replace('/app/my-pulse?tab=saved'); }, [behind, router]);

  const [taken, setTaken] = useState<Record<string, Taken>>({});
  const drop = (key: string) => setTaken((all) => Object.fromEntries(Object.entries(all).filter(([known]) => known !== key)));
  const takeOff = async (item: SavedItem) => {
    setTaken((all) => ({ ...all, [item.key]: { undo: null, busy: true } }));
    try {
      const { undo } = await savedApi.remove(item.kind, item.id);
      setTaken((all) => ({ ...all, [item.key]: { undo, busy: false } }));
      void client.invalidateQueries({ queryKey: SAVED_COUNTS_KEY });
    } catch {
      drop(item.key);
      toast.error('Couldn’t take it off Saved. Try again.');
    }
  };
  const putBack = async (item: SavedItem) => {
    const token = taken[item.key]?.undo;
    if (!token || taken[item.key]?.busy) return;
    setTaken((all) => ({ ...all, [item.key]: { undo: token, busy: true } }));
    try {
      await savedApi.undo(token);
      drop(item.key);
      void client.invalidateQueries({ queryKey: SAVED_COUNTS_KEY });
    } catch {
      setTaken((all) => ({ ...all, [item.key]: { undo: null, busy: false } }));
      toast.error('Couldn’t put it back. Save it again from its own page.');
    }
  };

  const items = useMemo(() => (list.data?.pages ?? []).flatMap((page) => page.items), [list.data]);
  const groups = useMemo(() => {
    const out: { when: string; items: SavedItem[] }[] = [];
    for (const item of items) {
      const when = savedWhen(item.saved_at);
      if (out[out.length - 1]?.when === when) out[out.length - 1].items.push(item);
      else out.push({ when, items: [item] });
    }
    return out;
  }, [items]);

  // The next page comes as the end of this one is reached; the button is there for a failed one, and for the keyboard.
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = list;
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!hasNextPage || isFetchingNextPage || isFetchNextPageError) return undefined;
    // Nothing found yet in what was looked through: go on.
    if (items.length === 0) { void fetchNextPage(); return undefined; }
    const watch = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) void fetchNextPage(); }, { rootMargin: '400px' });
    if (end.current) watch.observe(end.current);
    return () => watch.disconnect();
  }, [hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage, items.length]);

  const first = list.data?.pages[0];
  // Counts follow what was taken off here, before the list is read again.
  const gone = Object.keys(taken).map((key) => items.find((item) => item.key === key)).filter((item): item is SavedItem => !!item);
  const chips = (first?.categories ?? []).map((known) => ({ ...known, count: known.count - gone.filter((item) => item.category === known.key).length }));
  const total = (first?.total ?? 0) - gone.length;
  const chosen = useRef<HTMLButtonElement>(null);
  const chipCount = chips.length;
  useEffect(() => { chosen.current?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [category, chipCount]);
  const pick = (key: SavedCategoryKey | null) => router.replace(savedHref(key), { scroll: false });
  const chip = (on: boolean) => `min-h-[2.75rem] shrink-0 whitespace-nowrap rounded-full border px-4 text-sm font-semibold transition ${on
    ? 'border-transparent bg-primary-600 text-white' : 'border-app bg-surface text-app-strong hover-bg-app'}`;
  const looking = behind || !list.data || (items.length === 0 && hasNextPage);

  return (
    <main className="mx-auto w-full max-w-2xl px-4 pb-24 pt-6 sm:px-6">
      <h1 className="text-2xl font-bold text-app">Saved</h1>
      <p className="mt-1 text-sm text-app-secondary">{category ? LINE[category] : 'Everything you saved'}, newest first. Only you can see this list.</p>
      {(first?.total ?? 0) > 0 ? (
        <>
          <label className="mt-4 flex min-h-[2.75rem] items-center gap-2.5 rounded-xl border border-app bg-surface px-3.5 focus-within:ring-2 focus-within:ring-primary-500">
            <Search className="h-4 w-4 shrink-0 text-app-muted" aria-hidden="true" />
            <input type="text" value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="Find in Saved" aria-label="Find in Saved" maxLength={80} data-testid="saved-find"
              className="min-w-0 flex-1 bg-transparent py-2 text-base text-app outline-none placeholder:text-app-muted" />
            {typed ? (
              <button type="button" onClick={() => setTyped('')} aria-label="Clear" className="-mr-2 flex h-11 w-11 items-center justify-center text-app-muted"><X className="h-4 w-4" aria-hidden="true" /></button>
            ) : null}
          </label>
          <div role="group" aria-label="Kinds of saved things" className="-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6 lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0">
            <button ref={category ? undefined : chosen} type="button" aria-pressed={!category} onClick={() => pick(null)} className={chip(!category)}>All {total}</button>
            {chips.map((known) => (
              <button key={known.key} ref={category === known.key ? chosen : undefined} type="button" aria-pressed={category === known.key} onClick={() => pick(known.key)} data-testid={`saved-chip-${known.key}`} className={chip(category === known.key)}>
                {known.label} {known.count}
              </button>
            ))}
          </div>
        </>
      ) : null}
      <div className="mt-5">
        {list.isError && !list.data && !behind ? (
          <ErrorState title="Couldn’t load what you saved" message="Check your connection and try again." onRetry={() => void list.refetch()} />
        ) : looking ? <Loading /> : items.length === 0 ? (
          words ? (
            <EmptyState icon={Search} headingLevel={2} title={`Nothing saved with “${words}”`} description={category ? 'Try another word, or look in everything you saved.' : 'Try another word.'}
              actionLabel={category ? 'Look in everything' : undefined} onAction={category ? () => pick(null) : undefined} />
          ) : (
            <EmptyState icon={Bookmark} headingLevel={2} title={category ? 'Nothing saved here' : 'Nothing saved yet'}
              description="Tap Save on a post, a plan, a task or an item, or follow a business, and it waits for you here."
              actionLabel={category && total > 0 ? 'See everything you saved' : 'Go to Pulse'}
              onAction={() => (category && total > 0 ? pick(null) : router.push('/app/feed'))} />
          )
        ) : (
          <>
            {groups.map((group) => (
              <section key={group.when} aria-label={group.when} className="mb-6">
                <h2 className="mb-2 text-[0.8125rem] font-semibold leading-[1.125rem] text-app-secondary">{group.when}</h2>
                <ul className="divide-y divide-app overflow-hidden rounded-[1.25rem] border border-app bg-surface">
                  {group.items.map((item) => (
                    <Row key={item.key} item={item} handles={handles} taken={taken[item.key]} onRemove={() => void takeOff(item)} onUndo={() => void putBack(item)} />
                  ))}
                </ul>
              </section>
            ))}
            {hasNextPage ? (
              <div ref={end}>
                <button type="button" disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}
                  className="min-h-[2.75rem] w-full rounded-xl border border-app bg-surface text-sm font-semibold text-app-link hover-bg-app disabled:opacity-60">
                  {isFetchingNextPage ? 'Loading…' : isFetchNextPageError ? 'Couldn’t load more. Try again' : 'Show more'}
                </button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </main>
  );
}
