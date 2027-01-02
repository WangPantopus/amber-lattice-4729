'use client';

// Filters on the new Pulse (PHASE-5 piece B; coord/CONTRACT.md §10a): one row under the header (a Filters button with a
// count, then the kinds as quick taps), a sheet from the bottom with What, When, From, Posted to and State, and one plain line that
// says what is on, with one tap to clear. The same filters hold on List and on Map; the map's time row is the When. The
// choice is kept on this device for this person; "New since your last visit" is the time this person last opened Pulse
// here. A Heads-up is a post like any other: What and the time narrow it too (founder, 2026-11-30). The list sends the
// map's time row as `time`, so it lists what the map draws.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useDialogFocusTrap } from '@/lib/useDialogFocusTrap';
import { ChevronRight, SlidersHorizontal, X } from 'lucide-react';
import { CHIP_WORDS, DEFAULT_TIME, MAP_TIMES, MAP_TIME_WORDS, type Chip, type MapTime } from './listApi';

export type Kind = Exclude<Chip, 'all'>;
export const KINDS: readonly Kind[] = ['live', 'posts', 'ask', 'spots', 'learn', 'plans', 'sports'];
/** Moments (they fade) and Posts (they stay) lead What, side by side: the two words the whole of Pulse is told in. */
const LEAD_KINDS: readonly Kind[] = ['live', 'posts'];
const KIND_HINTS: Partial<Record<Kind, string>> = { live: 'fade', posts: 'stay' };
export type FilterState = 'unanswered' | 'room';

export interface Filters {
  kinds: Kind[];
  from: 'everyone' | 'connections';
  /** Posted to: everyone it reached (no narrowing) or connections only (founder, 2026-11-30). `from` is who wrote it. */
  shared: 'everyone' | 'connections';
  state: FilterState[];
  /** New since your last visit. */
  fresh: boolean;
}
export const NO_FILTERS: Filters = { kinds: [], from: 'everyone', shared: 'everyone', state: [], fresh: false };

/** The sheet's When: the map's time row, the same six in the same order ("When" and the time row are one setting). */
const WHENS: { time: MapTime; label: string }[] = MAP_TIMES.map((time) => ({ time, label: MAP_TIME_WORDS[time] }));
const STATE_WORDS: Record<FilterState, string> = { unanswered: 'Unanswered questions', room: 'Plans with room' };

const isKind = (v: unknown): v is Kind => typeof v === 'string' && (KINDS as readonly string[]).includes(v);

/** How many filters are on, the When included when it isn't the default (All time). */
export function filterCount(f: Filters, time: MapTime) {
  return f.kinds.length + (f.from === 'connections' ? 1 : 0) + (f.shared === 'connections' ? 1 : 0) + f.state.length
    + (f.fresh ? 1 : 0) + (time !== DEFAULT_TIME ? 1 : 0);
}

/** The list's `when` for a server that doesn't read `time` yet: it had none for Live, This week and All time. */
function listWhen(time: MapTime): string | null {
  return time === 'today' || time === 'tonight' || time === 'weekend' ? time : null;
}

/**
 * §10a's fields for the list (`list`: with the map's time row as `time`, so it keeps what the map draws, and `when` beside
 * it) or the map (neither: its time row is its own `time`; null when nothing is on).
 */
export function filterParams(f: Filters, time: MapTime, since: string | null, on: 'list' | 'map'): Record<string, string> | null {
  const p: Record<string, string> = {};
  if (f.kinds.length) p.kinds = f.kinds.join(',');
  if (on === 'list') {
    p.time = time;
    const when = listWhen(time);
    if (when) p.when = when;
  }
  if (f.from === 'connections') p.from = 'connections';
  if (f.shared === 'connections') p.shared = 'connections';
  if (f.state.length) p.state = f.state.join(',');
  if (f.fresh && since) p.since = since;
  return Object.keys(p).length ? p : null;
}

/** The one plain line that says what is on. */
export function filterWords(f: Filters, time: MapTime): string {
  const parts: string[] = [];
  if (f.kinds.length) parts.push(f.kinds.map((k) => CHIP_WORDS[k]).join(', '));
  if (time !== DEFAULT_TIME) parts.push(MAP_TIME_WORDS[time]);
  if (f.from === 'connections') parts.push('Connections only');
  if (f.shared === 'connections') parts.push('Posted to connections');
  for (const s of f.state) parts.push(STATE_WORDS[s]);
  if (f.fresh) parts.push('New since your last visit');
  return parts.join(' · ');
}

const store = {
  read(key: string): string | null {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  write(key: string, value: string) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      /* a private window or blocked storage: the choice lasts this visit only */
    }
  },
};

/** How often this person turned each kind on in the Filters card (kept on this device, per person). */
export type KindsUsed = Partial<Record<Kind, number>>;

/**
 * The filters and the When, kept on this device for this person, and the time they last opened Pulse here (read once,
 * then this visit is written as the next "last visit"). Also how often each kind was turned on, so the card's What lists
 * the most used first (LEAD-8, 10:13: PHASE-5 B's quick taps live at the top of the Filters card, not on the map).
 */
export function useKeptFilters(account: string | null, time: MapTime, setTime: (t: MapTime) => void, persistTime = true) {
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [used, setUsed] = useState<KindsUsed>({});
  const usedNow = useRef(used);
  usedNow.current = used;
  const [since, setSince] = useState<string | null>(null);
  // Whose kept choice has been read: the list and the map wait for it, so the tab's first reads already carry it.
  const [readFor, setReadFor] = useState<string | null>(null);
  const loaded = useRef<string | null>(null);
  useEffect(() => {
    if (!account) {
      loaded.current = null;
      setFilters(NO_FILTERS);
      setUsed({});
      setSince(null);
      setReadFor(null);
      return;
    }
    if (loaded.current === account) return;
    loaded.current = account;
    // This browser tab's own boundary first. The page mounts again on every Back from a post and after any trip to another
    // tab, and each mount read the visit the last one had written a moment before: "New since your last visit" emptied.
    // Only a tab that has none takes the device's last visit, keeps it for itself, and writes this one as the next.
    const mineKey = `pantopus.pulse.since.${account}`;
    let mine: string | null = null;
    try {
      mine = window.sessionStorage.getItem(mineKey);
    } catch {
      /* storage blocked: the device's last visit each time, as before */
    }
    const last = mine ?? store.read(`pantopus.pulse.visit.${account}`);
    const lastVisit = last && Number.isFinite(Date.parse(last)) ? last : null;
    let nextFilters: Filters = NO_FILTERS;
    try {
      // The When is kept as `when` since All time became the default (2026-12-03). The `time` kept before is not read: a
      // "live" there was most often only the old default, written on the first visit, and would hold the person on Live.
      const kept = JSON.parse(store.read(`pantopus.pulse.filters.${account}`) || 'null') as Partial<Filters & { when: MapTime }> | null;
      if (kept && typeof kept === 'object') {
        nextFilters = {
          kinds: Array.isArray(kept.kinds) ? kept.kinds.filter(isKind) : [],
          from: kept.from === 'connections' ? 'connections' : 'everyone',
          shared: kept.shared === 'connections' ? 'connections' : 'everyone',
          state: Array.isArray(kept.state) ? kept.state.filter((s): s is FilterState => s === 'unanswered' || s === 'room') : [],
          // "New since your last visit" is on only while a last visit is kept here (it sends that time as `since`).
          fresh: kept.fresh === true && !!lastVisit,
        };
        if (kept.when && MAP_TIMES.includes(kept.when)) setTime(kept.when);
      }
    } catch {
      /* nothing kept, or unreadable: no filters */
    }
    setFilters(nextFilters);
    let counts: KindsUsed = {};
    try {
      const u = JSON.parse(store.read(`pantopus.pulse.kinds-used.${account}`) || 'null') as Record<string, unknown> | null;
      if (u && typeof u === 'object')
        counts = Object.fromEntries(
          Object.entries(u).filter(([k, v]) => isKind(k) && typeof v === 'number' && Number.isFinite(v) && v > 0),
        ) as KindsUsed;
    } catch {
      /* nothing kept: the brief's order */
    }
    setUsed(counts);
    setSince(lastVisit);
    if (mine === null) {
      try {
        // Kept even when there was no last visit (empty), so the next mount in this tab doesn't take this one for it.
        window.sessionStorage.setItem(mineKey, lastVisit ?? '');
      } catch {
        /* storage blocked */
      }
    }
    // The device's last visit is still each time Pulse opened here: another tab opened later starts from it.
    store.write(`pantopus.pulse.visit.${account}`, new Date().toISOString());
    setReadFor(account);
  }, [account, setTime]);
  useEffect(() => {
    // Wait until state from the load effect has committed (`readFor === account`), otherwise the same commit
    // where `loaded.current` flips would overwrite saved filters with the initial NO_FILTERS state.
    if (!account || readFor !== account) return;
    // Do not overwrite the user's saved When preference when First Look widens time automatically for one visit (it widens
    // only from Live, so Live is what was kept).
    store.write(`pantopus.pulse.filters.${account}`, JSON.stringify({ ...filters, when: persistTime ? time : 'live' }));
  }, [account, readFor, filters, time, persistTime]);
  // A kind turned on in the card counts once more for this person.
  const countKind = useCallback(
    (k: Kind) => {
      const next = { ...usedNow.current, [k]: (usedNow.current[k] || 0) + 1 };
      setUsed(next);
      if (account) store.write(`pantopus.pulse.kinds-used.${account}`, JSON.stringify(next));
    },
    [account],
  );
  return { filters, setFilters, since, ready: !!account && readFor === account, used, countKind };
}

const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** The one row: Filters (with its count), then the kinds this place has as quick taps; and the plain line under it. */
export function FilterRow({
  filters,
  time,
  chips,
  hidden,
  onFilters,
  onClear,
  onOpen,
}: {
  filters: Filters;
  time: MapTime;
  /** The kinds the server says this place has (its first page's `chips`). */
  chips: Chip[];
  /** The list scrolled down: the row steps aside until it scrolls up. */
  hidden: boolean;
  onFilters(f: Filters): void;
  onClear(): void;
  onOpen(): void;
}) {
  const count = filterCount(filters, time);
  // The quick taps: the place's kinds, and any kind already on (so it can be taken off here too).
  const quick = KINDS.filter((k) => chips.includes(k) || filters.kinds.includes(k));
  const words = filterWords(filters, time);
  return (
    <div className="rp-filters" data-hidden={hidden || undefined}>
      <div className="rp-chips" role="group" aria-label="Show">
        <button type="button" className="rp-filter-button" aria-haspopup="dialog" data-on={count > 0 || undefined} onClick={onOpen}>
          <SlidersHorizontal size={15} aria-hidden />
          Filters
          {count > 0 && <span className="rp-filter-count">{count}</span>}
        </button>
        {quick.map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={filters.kinds.includes(k)}
            onClick={() => onFilters({ ...filters, kinds: toggle(filters.kinds, k) })}
          >
            {CHIP_WORDS[k]}
          </button>
        ))}
      </div>
      {words && (
        <p className="rp-filter-line">
          <span>{words}</span>
          <button type="button" onClick={onClear}>
            Clear
          </button>
        </p>
      )}
    </div>
  );
}

/** The sheet from the bottom: What (several at once), When, From, Posted to, State. */
export function FilterSheet({
  filters,
  time,
  since,
  onFilters,
  onTime,
  onClose,
  onLeftOut,
  used = {},
  onKindOn,
  floating = false,
}: {
  filters: Filters;
  time: MapTime;
  since: string | null;
  onFilters(f: Filters): void;
  onTime(t: MapTime): void;
  onClose(): void;
  /** "What Pulse leaves out": the choices that hold every day (deals, safety alerts, politics, muted topics). */
  onLeftOut(): void;
  /** How often each kind was turned on here: What lists the most used first (ties in the brief's order). */
  used?: KindsUsed;
  onKindOn?(k: Kind): void;
  /** From 1,024 px (PHASE-6 N): a card floating at the map's right, under the top line, not a sheet from the bottom. */
  floating?: boolean;
}) {
  // The order is taken when the card opens, so the chips never move under the pointer while it is open.
  // Moments and Posts stay first, beside each other; the rest by use.
  const [kindOrder] = useState(() => [
    ...LEAD_KINDS,
    ...KINDS.filter((k) => !LEAD_KINDS.includes(k)).sort((a, b) => (used[b] || 0) - (used[a] || 0)),
  ]);
  // Escape closes it, Tab stays inside it while it is open, and the focus goes back where it was (LEAD-7's look, 08:39: Tab
  // left the card for the tab bar).
  const sheet = useDialogFocusTrap<HTMLDivElement>(onClose);
  const chip = (on: boolean, label: string, act: () => void, disabled = false, hint?: string) => (
    <button key={label} type="button" aria-pressed={on} disabled={disabled} onClick={act}>
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
    </button>
  );
  return (
    <>
      <div className="rp-filter-scrim" aria-hidden onClick={onClose} data-float={floating || undefined} />
      <div
        ref={sheet}
        className="rp-filter-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Filters"
        aria-keyshortcuts={floating ? 'F' : undefined}
        tabIndex={-1}
        data-float={floating || undefined}
      >
        <header>
          <h2>Filters</h2>
          <button type="button" className="rp-filter-close" aria-label="Close filters" onClick={onClose}>
            <X size={18} aria-hidden />
          </button>
        </header>
        <section role="group" aria-label="What">
          <h3>What</h3>
          <div className="rp-filter-chips">
            {kindOrder.map((k) =>
              chip(
                filters.kinds.includes(k),
                CHIP_WORDS[k],
                () => {
                  if (!filters.kinds.includes(k)) onKindOn?.(k);
                  onFilters({ ...filters, kinds: toggle(filters.kinds, k) });
                },
                false,
                KIND_HINTS[k],
              ),
            )}
          </div>
        </section>
        <section role="group" aria-label="When">
          <h3>When</h3>
          <div className="rp-filter-chips">{WHENS.map((w) => chip(time === w.time, w.label, () => onTime(w.time)))}</div>
        </section>
        <section role="group" aria-label="From">
          <h3>From</h3>
          <div className="rp-filter-chips">
            {chip(filters.from === 'everyone', 'Everyone', () => onFilters({ ...filters, from: 'everyone' }))}
            {chip(filters.from === 'connections', 'Connections only', () => onFilters({ ...filters, from: 'connections' }))}
          </div>
        </section>
        <section role="group" aria-label="Posted to">
          <h3>Posted to</h3>
          <div className="rp-filter-chips">
            {chip(filters.shared === 'everyone', 'All', () => onFilters({ ...filters, shared: 'everyone' }))}
            {chip(filters.shared === 'connections', 'Connections only', () => onFilters({ ...filters, shared: 'connections' }))}
          </div>
        </section>
        <section role="group" aria-label="State">
          <h3>State</h3>
          <div className="rp-filter-chips">
            {chip(filters.state.includes('unanswered'), STATE_WORDS.unanswered, () => onFilters({ ...filters, state: toggle(filters.state, 'unanswered') }))}
            {chip(filters.state.includes('room'), STATE_WORDS.room, () => onFilters({ ...filters, state: toggle(filters.state, 'room') }))}
            {chip(filters.fresh, 'New since your last visit', () => onFilters({ ...filters, fresh: !filters.fresh }), !since && !filters.fresh)}
          </div>
          {!since && <small>This is your first visit on this device, so everything is new.</small>}
        </section>
        <button type="button" className="rp-filter-left-out" aria-haspopup="dialog" onClick={onLeftOut}>
          <span>
            What Pulse leaves out
            <small>Deals, safety alerts, politics and muted topics</small>
          </span>
          <ChevronRight size={18} aria-hidden />
        </button>
        <footer>
          <button
            type="button"
            className="rp-button rp-button-quiet"
            disabled={!filterCount(filters, time)}
            onClick={() => {
              onFilters(NO_FILTERS);
              onTime(DEFAULT_TIME);
            }}
          >
            Clear all
          </button>
          <button type="button" className="rp-button" onClick={onClose}>
            Show results
          </button>
        </footer>
      </div>
    </>
  );
}
