'use client';

// Ask the map & unified 5-type Pulse search (CONTRACT 9b + unified suggest + grounded AI answer card):
//   - Empty focus: starter chips ("What's around", "This weekend", "Food & coffee", "Lost and found") + recent searches.
//   - Typing: live 5-type autocomplete (Places & addresses · Nearby businesses · Posts & Moments · Plans · People)
//     via POST /api/reinvented/suggest (body only, never in URL or logs) + prominent "Ask the map" sparkle action.
//   - Submitting: calls POST /api/reinvented/map/ask, lighting matching post/moment/plan pins and surfacing a
//     grounded answer card with clickable citations and All-time fallback recovery.

import { useEffect, useRef, useState } from 'react';
import {
  Calendar,
  Clock,
  Coffee,
  FileText,
  MapPin,
  Navigation,
  Search,
  Sparkles,
  Store,
  User,
  UserRoundSearch,
  X,
} from 'lucide-react';
import type { Ring } from '@pantopus/api/endpoints/moments';
import { post } from '@pantopus/api/client';
import { isSwitchedOff, useRereadSwitch } from '../switchOff';
import { searchError } from './AtlasSearch';
import { mayBePlace, placeMeant, readsAsAddress } from '@/lib/placeWords';
import { searchFailedText } from '@/lib/searchText';
import { findPlaces } from './findPlaces';
import { isServerBehind } from '@/lib/optionalRead';
import type { PulseAnswer } from './PulseAnswerCard';
import type { Box, MapData, MapTime, Point } from './listApi';
import './search.css';

interface Match {
  type: 'moment' | 'post' | 'plan';
  id: string;
  words: string[];
}

export interface PulseSuggestStarter {
  id: string;
  label: string;
  query: string;
  icon: string;
}

export interface PulseSuggestPlace {
  id: string;
  kind: 'address' | 'place';
  title: string;
  subtitle?: string | null;
  label: string;
  lat: number;
  lng: number;
  is_address: boolean;
  distance_m?: number | null;
}

export interface PulseSuggestBusiness {
  id: string;
  kind: 'business' | 'listing';
  title: string;
  subtitle?: string | null;
  category?: string | null;
  lat?: number | null;
  lng?: number | null;
  distance_m?: number | null;
  serves_area?: boolean;
  open_now?: boolean | null;
  on_pantopus?: boolean;
  verified?: boolean;
  business_user_id?: string | null;
  username?: string | null;
  listing_id?: string | null;
}

export interface PulseSuggestPost {
  id: string;
  kind: 'post' | 'moment';
  title: string;
  subtitle?: string | null;
  author_name?: string | null;
  lat?: number | null;
  lng?: number | null;
  created_at?: string | null;
  outside_time?: boolean;
}

export interface PulseSuggestPlan {
  id: string;
  kind: 'plan';
  title: string;
  subtitle?: string | null;
  lat?: number | null;
  lng?: number | null;
  starts_at?: string | null;
  place_name?: string | null;
}

export interface PulseSuggestPerson {
  id: string;
  kind: 'person';
  title: string;
  subtitle?: string | null;
  username: string;
  avatar_url?: string | null;
}

interface SuggestResponse {
  intent: string;
  starters: PulseSuggestStarter[];
  places: PulseSuggestPlace[];
  businesses: PulseSuggestBusiness[];
  posts: PulseSuggestPost[];
  plans: PulseSuggestPlan[];
  people: PulseSuggestPerson[];
}

const DEFAULT_STARTERS: PulseSuggestStarter[] = [
  { id: 'whats-around', label: "What's around", query: "What's around", icon: 'sparkles' },
  { id: 'this-weekend', label: 'This weekend', query: "What's happening this weekend?", icon: 'calendar' },
  { id: 'food-coffee', label: 'Food & coffee', query: 'Best coffee and food nearby', icon: 'coffee' },
  { id: 'lost-found', label: 'Lost and found', query: 'Lost and found', icon: 'search' },
];

const RECENT_STORAGE_PREFIX = 'pantopus.pulse.recentAsks.';
const MAX_RECENTS = 4;

function readRecentAsks(account: string | null | undefined): string[] {
  if (!account || typeof window === 'undefined') return [];
  try {
    const raw = JSON.parse(window.localStorage.getItem(RECENT_STORAGE_PREFIX + account) || '[]');
    return Array.isArray(raw) ? raw.filter((x) => typeof x === 'string' && x.trim().length >= 2).slice(0, MAX_RECENTS) : [];
  } catch {
    return [];
  }
}

function writeRecentAsk(account: string | null | undefined, query: string): string[] {
  const clean = query.trim();
  if (!account || clean.length < 2 || typeof window === 'undefined') return [];
  const next = [clean, ...readRecentAsks(account).filter((r) => r.toLowerCase() !== clean.toLowerCase())].slice(0, MAX_RECENTS);
  try {
    window.localStorage.setItem(RECENT_STORAGE_PREFIX + account, JSON.stringify(next));
  } catch {
    // Ignore storage errors.
  }
  return next;
}

function formatMiles(meters: number | null | undefined): string | null {
  if (meters == null || !Number.isFinite(meters)) return null;
  const mi = meters / 1609.344;
  if (mi < 0.1) return '<0.1 mi';
  if (mi < 10) return `${mi.toFixed(1)} mi`;
  return `${Math.round(mi)} mi`;
}

/** What was asked and what matched, with optional grounded answer & recovery info; null while nothing is asked. */
export interface Lit {
  q: string;
  matches: Match[];
  more: boolean;
  /** The part of the map that was asked about: the answer says nothing of any other. */
  box?: Box;
  intent?: string;
  answer?: PulseAnswer | null;
  fallbackTime?: string | null;
  fallbackCount?: number;
}

const boxKey = (b: Box | null | undefined) => (b ? `${b.south},${b.west},${b.north},${b.east}` : '');

/** The same part of the map: Back restores it to about a pixel, which can round a side to the next thousandth. */
function samePart(a: Box, b: Box | null): boolean {
  if (!b) return false;
  const near = (one: number, other: number, span: number) => Math.abs(one - other) <= Math.max(0.0011, span / 200);
  const tall = a.north - a.south, broad = a.east - a.west;
  return near(a.south, b.south, tall) && near(a.north, b.north, tall) && near(a.west, b.west, broad) && near(a.east, b.east, broad);
}

/**
 * The lit pins while the map still shows the part that was asked about, else null. After the map moved, the pins that
 * came into view were dimmed though nothing had been asked about them.
 */
export function litFor(lit: Lit | null, box: Box | null): Lit | null {
  return lit && (!lit.box || samePart(lit.box, box)) ? lit : null;
}

/** A place or street address picked in the lens: its name with its region and its point. */
export interface FoundPlace extends Point {
  label: string;
  /** 'address' for street addresses (flies closer and omits Follow); town/place otherwise. */
  kind?: string;
}

const MOST_PLACES = 4;
const noAddress = (words: string) => `No address found for “${words}”. Check the spelling, or add the city and state.`;
const NO_PLACES = { q: '', places: [], failed: null };
const NOT_ASKED = { key: '', result: null, failed: null };

/** Place lookup when `placesOnly` (Explore mode, where no map box is sent). The last places stay until the next answer. */
function usePlaces(
  words: string,
  near: { lat: number; lng: number } | null,
  on: boolean,
  again = 0,
): { places: FoundPlace[]; settled: boolean; failed: string | null } {
  const [found, setFound] = useState<{ q: string; places: FoundPlace[]; failed: string | null }>(NO_PLACES);
  const q = words.trim().slice(0, 100);
  const nearKey = near ? `${near.lat.toFixed(2)},${near.lng.toFixed(2)}` : '';
  const asking = on && q.length >= 3;
  useEffect(() => {
    if (!asking) {
      setFound(NO_PLACES);
      return undefined;
    }
    const stop = new AbortController();
    const wait = window.setTimeout(() => {
      const [lat, lng] = nearKey ? nearKey.split(',').map(Number) : [NaN, NaN];
      findPlaces(q, Number.isFinite(lat) ? { lat, lng } : null, stop.signal)
        .then((rows) => {
          if (stop.signal.aborted) return;
          const places = rows.map((p) => ({ label: [p.name, p.region].filter(Boolean).join(', '), latitude: p.latitude, longitude: p.longitude, kind: p.kind }));
          setFound({ q, places: places.filter((p, i) => places.findIndex((o) => o.label === p.label) === i).slice(0, MOST_PLACES), failed: null });
        })
        .catch((e) => !stop.signal.aborted && setFound({ q, places: [], failed: searchFailedText(e, 'Couldn’t look that up.') }));
    }, 240);
    return () => {
      window.clearTimeout(wait);
      stop.abort();
    };
  }, [q, nearKey, asking, again]);
  const settled = asking && found.q === q;
  return { places: asking ? found.places : [], settled, failed: settled ? found.failed : null };
}

const NOTHING_FOUND: SuggestResponse = { intent: 'search', starters: [], places: [], businesses: [], posts: [], plans: [], people: [] };

async function placesNamed(q: string, near: { lat: number; lng: number } | null, signal: AbortSignal): Promise<PulseSuggestPlace[]> {
  const rows = (await findPlaces(q, near, signal)).map((p): PulseSuggestPlace => {
    const label = [p.name, p.region].filter(Boolean).join(', ');
    const address = p.kind === 'address';
    return { id: label, kind: address ? 'address' : 'place', title: p.name, label, lat: p.latitude, lng: p.longitude, is_address: address };
  });
  return rows.filter((p, i) => rows.findIndex((o) => o.label === p.label) === i).slice(0, MOST_PLACES);
}

/** Unified 5-type suggest hook (`POST /api/reinvented/suggest`, 180 ms debounce). The last answer stays until the next one. */
function usePulseSuggest(
  words: string,
  box: Box | null,
  time: MapTime,
  on: boolean,
): { result: SuggestResponse | null; loading: boolean; settled: boolean; failed: string | null; retry(): void } {
  const [state, setState] = useState<{ key: string; result: SuggestResponse | null; failed: string | null }>(NOT_ASKED);
  const [again, setAgain] = useState(0);
  const q = words.trim().slice(0, 100);
  const asking = on && q.length >= 2;
  const key = `${q}|${boxKey(box)}|${time}`;
  useEffect(() => {
    if (!asking) {
      setState(NOT_ASKED);
      return undefined;
    }
    const stop = new AbortController();
    const wait = window.setTimeout(() => {
      const body: Record<string, unknown> = { q, time };
      if (box) {
        body.south = box.south;
        body.west = box.west;
        body.north = box.north;
        body.east = box.east;
      }
      post<SuggestResponse>('/api/reinvented/suggest', body, { signal: stop.signal })
        .catch(async (e) => {
          // A server not updated yet has no such search: towns and addresses are still found the older way.
          if (!isServerBehind(e)) throw e;
          const near = box ? { lat: (box.south + box.north) / 2, lng: (box.west + box.east) / 2 } : null;
          return { ...NOTHING_FOUND, places: q.length >= 3 ? await placesNamed(q, near, stop.signal) : [] };
        })
        .then((result) => !stop.signal.aborted && setState({ key, result, failed: null }))
        .catch((e) => !stop.signal.aborted && setState({ key, result: null, failed: searchFailedText(e) }));
    }, 180);
    return () => {
      window.clearTimeout(wait);
      stop.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, asking, again]);
  const settled = state.key === key;
  return {
    result: asking ? state.result : null,
    loading: asking && !settled,
    settled: asking && settled,
    failed: asking && settled ? state.failed : null,
    retry: () => {
      setState(NOT_ASKED);
      setAgain((n) => n + 1);
    },
  };
}

/** Asks the map (CONTRACT 9b): what to light, and what the answer card says. */
export async function askMap(q: string, box: Box, time: MapTime, signal?: AbortSignal): Promise<Lit> {
  const answer = await post<{
    matches: Match[];
    more: boolean;
    intent?: string;
    answer?: PulseAnswer | null;
    fallback_time?: string | null;
    fallback_count?: number;
  }>('/api/reinvented/map/ask', { q, ...box, time }, signal ? { signal } : undefined);
  return {
    q,
    matches: answer.matches || [],
    more: !!answer.more,
    box,
    intent: answer.intent,
    answer: answer.answer ?? null,
    fallbackTime: answer.fallback_time ?? null,
    fallbackCount: answer.fallback_count ?? 0,
  };
}

/**
 * The pins that light, by the map's pin key, among what the map holds now (a wider time brings its own rings): a Moment
 * lights its ring (or the reader's own kept pin); a post lights its mark; a plan lights its ticket.
 */
export function pinKeys(matches: Match[], data: MapData | undefined): Map<string, string[]> {
  const ringOf = new Map<string, Ring>();
  for (const ring of data?.rings || []) for (const m of ring.moments || []) ringOf.set(m.id, ring);
  const out = new Map<string, string[]>();
  for (const m of matches) {
    const key = m.type === 'post'
      ? `mark:${m.id}`
      : m.type === 'plan'
        ? `ticket:${m.id}`
        : ringOf.has(m.id)
          ? `ring:${ringOf.get(m.id)!.id}`
          : `kept:${m.id}`;
    out.set(key, [...new Set([...(out.get(key) || []), ...(m.words || [])])]);
  }
  return out;
}

function StarterIcon({ icon }: { icon: string }) {
  if (icon === 'calendar') return <Calendar size={13} aria-hidden />;
  if (icon === 'coffee') return <Coffee size={13} aria-hidden />;
  if (icon === 'search') return <Search size={13} aria-hidden />;
  return <Sparkles size={13} aria-hidden />;
}

export default function AskTheMap({
  account = null,
  box,
  time,
  lit,
  shown,
  onLit,
  onSearch,
  searchAlways = false,
  near = null,
  onPlace,
  onFollow,
  onOpenPost,
  onOpenMoment,
  onOpenPlan,
  onOpenBusiness,
  onOpenPerson,
  onCloseLens,
  placesOnly = false,
  scope = '',
}: {
  account?: string | null;
  box: Box | null;
  time: MapTime;
  lit: Lit | null;
  /** How many lit pins the map draws now. */
  shown: number;
  onLit(lit: Lit | null): void;
  onSearch?(words: string): void;
  searchAlways?: boolean;
  near?: { lat: number; lng: number } | null;
  onPlace?(place: FoundPlace): void;
  onFollow?(place: FoundPlace): Promise<string>;
  onOpenPost?(postId: string): void;
  onOpenMoment?(momentId: string): void;
  onOpenPlan?(planId: string): void;
  onOpenBusiness?(biz: PulseSuggestBusiness): void;
  onOpenPerson?(person: PulseSuggestPerson): void;
  onCloseLens?(): void;
  placesOnly?: boolean;
  scope?: string;
}) {
  const reread = useRereadSwitch();
  const [text, setText] = useState(lit?.q ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [recents, setRecents] = useState<string[]>(() => readRecentAsks(account));
  const asking = useRef(0);
  const askAbort = useRef<AbortController | null>(null);
  const askingBusyRef = useRef(false);
  const view = String(time);
  const here = boxKey(box);
  const asked = useRef<string | null>(null);
  const [moved, setMoved] = useState(false);

  useEffect(() => {
    setRecents(readRecentAsks(account));
  }, [account]);

  useEffect(() => {
    asking.current += 1;
    askAbort.current?.abort();
    askAbort.current = null;
    askingBusyRef.current = false;
    if (asked.current !== null && asked.current !== here) setMoved(true);
    asked.current = null;
    setBusy(false);
    setError('');
  }, [view, here, scope]);

  useEffect(
    () => () => {
      asking.current += 1;
      askAbort.current?.abort();
      askAbort.current = null;
      askingBusyRef.current = false;
    },
    [],
  );

  const stale = !!lit && !!box && !litFor(lit, box);
  useEffect(() => {
    if (!stale) return;
    setMoved(true);
    onLit(null);
  }, [stale, onLit]);

  async function ask(overrideQuery?: string) {
    const q = (overrideQuery ?? text).trim().slice(0, 100);
    if (busy || askingBusyRef.current || !box || q.length < 2) return;
    if (overrideQuery != null) setText(q);
    askingBusyRef.current = true;
    setBusy(true);
    setError('');
    setMoved(false);
    askAbort.current?.abort();
    const controller = new AbortController();
    askAbort.current = controller;
    const mine = ++asking.current;
    asked.current = here;
    if (account) setRecents(writeRecentAsk(account, q));
    try {
      const next = await askMap(q, box, time, controller.signal);
      if (mine !== asking.current || controller.signal.aborted) return;
      onLit(next);
      if (next.answer) onCloseLens?.();
    } catch (e) {
      if (controller.signal.aborted) return;
      if (isSwitchedOff(e)) void reread();
      else if (mine === asking.current) setError(searchError(e));
    } finally {
      if (mine === asking.current) {
        askAbort.current = null;
        askingBusyRef.current = false;
        setBusy(false);
        asked.current = null;
      }
    }
  }

  const [again, setAgain] = useState(0);
  const { places: explorePlaces, settled: placesSettled, failed: placesFailed } = usePlaces(text, near, placesOnly && !!onPlace && !busy, again);
  const { result: unified, loading: suggestLoading, settled: suggestSettled, failed: suggestFailed, retry: retrySuggest } = usePulseSuggest(text, box, time, !placesOnly && !busy);
  const [following, setFollowing] = useState<Record<string, 'busy' | 'done'>>({});
  const [followError, setFollowError] = useState('');

  async function follow(place: FoundPlace) {
    if (!onFollow || following[place.label]) return;
    setFollowing((f) => ({ ...f, [place.label]: 'busy' }));
    setFollowError('');
    const err = await onFollow(place);
    setFollowing((f) => {
      const next = { ...f };
      if (err) delete next[place.label];
      else next[place.label] = 'done';
      return next;
    });
    if (err) setFollowError(err);
  }

  const words = text.trim().slice(0, 100);
  const count = shown;
  const shownPlaces: FoundPlace[] = placesOnly
    ? explorePlaces
    : (unified?.places || []).map((p) => ({
      label: p.label,
      latitude: p.lat,
      longitude: p.lng,
      kind: p.is_address ? 'address' : 'place',
    }));
  const address = readsAsAddress(words);
  const readPlace = (p: FoundPlace) => {
    const [title, ...region] = p.label.split(',');
    return { title, region: region.join(','), address: p.kind === 'address' };
  };
  /** The words Return was pressed on before their places were here: gone to, or asked, once they are. */
  const [entered, setEntered] = useState<string | null>(null);
  function enter() {
    const settled = placesOnly ? placesSettled : suggestSettled;
    if (onPlace && !settled && (placesOnly ? words.length >= 3 : mayBePlace(words))) {
      setEntered(words);
      return;
    }
    const meant = onPlace && (placesOnly ? shownPlaces[0] : placeMeant(words, shownPlaces, readPlace));
    if (meant) onPlace(meant);
    else if (!placesOnly) void ask();
    else if (placesFailed) setAgain((n) => n + 1);
  }
  const enterNow = useRef(enter);
  enterNow.current = enter;
  const landed = placesOnly ? placesSettled : suggestSettled;
  useEffect(() => {
    if (entered === null || (entered === words && !landed)) return;
    setEntered(null);
    if (entered === words) enterNow.current();
  }, [entered, words, landed]);
  const businesses = unified?.businesses || [];
  const posts = unified?.posts || [];
  const plans = unified?.plans || [];
  const people = unified?.people || [];
  const isQuestionIntent = unified?.intent === 'overview'
    || unified?.intent === 'weekend'
    || unified?.intent === 'tonight'
    || unified?.intent === 'question';
  const hasAnyGrouped = shownPlaces.length > 0 || businesses.length > 0 || posts.length > 0 || plans.length > 0 || people.length > 0;

  return (
    <div className="am-ask">
      <form
        className="am-form"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          enter();
        }}
      >
        <Search size={15} aria-hidden="true" />
        <input
          autoCorrect="off"
          value={text}
          maxLength={100}
          onChange={(e) => setText(e.target.value)}
          placeholder={placesOnly ? 'Find a town, place, or address' : 'Ask the map, or search places, posts, businesses…'}
          aria-label={placesOnly ? 'Find a place' : 'Ask the map or search'}
          enterKeyHint="search"
          disabled={busy}
        />
        {(lit || text) && (
          <button
            type="button"
            className="am-clear"
            aria-label="Clear and show every pin"
            onClick={() => {
              setText('');
              setError('');
              asking.current += 1;
              askAbort.current?.abort();
              askAbort.current = null;
              askingBusyRef.current = false;
              setBusy(false);
              onLit(null);
            }}
          >
            <X size={15} />
          </button>
        )}
      </form>

      {/* Starter chips & recent searches when empty */}
      {!placesOnly && words.length < 2 && box && (
        <div className="am-starters">
          <div className="am-starter-chips" role="list" aria-label="Quick prompts">
            {DEFAULT_STARTERS.map((s) => (
              <button
                key={s.id}
                type="button"
                role="listitem"
                className="am-starter-chip"
                disabled={busy}
                onClick={() => void ask(s.query)}
              >
                <StarterIcon icon={s.icon} />
                <span>{s.label}</span>
              </button>
            ))}
          </div>
          {recents.length > 0 && (
            <ul className="am-places" aria-label="Recent searches">
              <li className="am-group-label">Recent</li>
              {recents.map((r) => (
                <li key={r} className="am-place">
                  <button
                    type="button"
                    className="am-place-go"
                    onClick={() => {
                      if (!readsAsAddress(r)) return void ask(r);
                      setText(r);
                      setEntered(r.trim().slice(0, 100));
                    }}
                  >
                    <Clock size={14} aria-hidden="true" />
                    <span className="am-row-text">
                      <span className="am-row-title">{r}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Prominent Ask-the-map action at the top for questions/overviews */}
      {!placesOnly && words.length >= 2 && box && (isQuestionIntent || !hasAnyGrouped) && (
        <ul className="am-places" aria-label="Ask the map">
          <li className="am-place">
            <button type="button" className="am-place-go am-ask-row" disabled={busy} onClick={() => void ask()}>
              <Sparkles size={15} aria-hidden="true" />
              <span className="am-row-text">
                <span className="am-row-title">{busy ? 'Asking the map…' : `Ask the map: “${words}”`}</span>
                <span className="am-row-sub">Answer from posts, plans &amp; businesses in view</span>
              </span>
            </button>
          </li>
        </ul>
      )}

      {/* Unified 5-type live results */}
      {hasAnyGrouped && (
        <div className="am-suggest-scroll kept-results" aria-busy={suggestLoading}>
          {shownPlaces.length > 0 && (
            <ul className="am-places" aria-label="Places and addresses">
              {!placesOnly && <li className="am-group-label">Places &amp; addresses</li>}
              {shownPlaces.map((p) => (
                <li key={p.label} className="am-place">
                  <button type="button" className="am-place-go" onClick={() => onPlace?.(p)}>
                    {p.kind === 'address' ? <Navigation size={15} aria-hidden="true" /> : <MapPin size={15} aria-hidden="true" />}
                    <span className="am-row-text">
                      <span className="am-row-title">{p.label}</span>
                    </span>
                  </button>
                  {onFollow && p.kind !== 'address' && (
                    <button
                      type="button"
                      className="am-place-follow"
                      aria-label={following[p.label] === 'done' ? `Following ${p.label}` : `Follow ${p.label}`}
                      disabled={!!following[p.label]}
                      onClick={() => void follow(p)}
                    >
                      {following[p.label] === 'done' ? 'Following' : 'Follow'}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {!placesOnly && businesses.length > 0 && (
            <ul className="am-places" aria-label="Nearby businesses">
              <li className="am-group-label">Businesses nearby</li>
              {businesses.map((b) => {
                const dist = formatMiles(b.distance_m);
                const sub = [b.subtitle || b.category, b.open_now === true ? 'Open' : null].filter(Boolean).join(' · ');
                return (
                  <li key={b.id} className="am-place">
                    <button
                      type="button"
                      className="am-place-go"
                      onClick={() => {
                        onOpenBusiness?.(b);
                        onCloseLens?.();
                      }}
                    >
                      <Store size={15} aria-hidden="true" />
                      <span className="am-row-text">
                        <span className="am-row-title">{b.title}</span>
                        {sub && <span className="am-row-sub">{sub}</span>}
                      </span>
                      {dist && <span className="am-row-dist">{dist}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {!placesOnly && plans.length > 0 && (
            <ul className="am-places" aria-label="Upcoming plans">
              <li className="am-group-label">Plans &amp; events</li>
              {plans.map((pl) => (
                <li key={pl.id} className="am-place">
                  <button
                    type="button"
                    className="am-place-go"
                    onClick={() => {
                      onOpenPlan?.(pl.id);
                      onCloseLens?.();
                    }}
                  >
                    <Calendar size={15} aria-hidden="true" />
                    <span className="am-row-text">
                      <span className="am-row-title">{pl.title}</span>
                      {pl.subtitle && <span className="am-row-sub">{pl.subtitle}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {!placesOnly && posts.length > 0 && (
            <ul className="am-places" aria-label="Posts and moments">
              <li className="am-group-label">Posts &amp; moments</li>
              {posts.map((pt) => (
                <li key={`${pt.kind}:${pt.id}`} className="am-place">
                  <button
                    type="button"
                    className="am-place-go"
                    onClick={() => {
                      if (pt.kind === 'moment') onOpenMoment?.(pt.id);
                      else onOpenPost?.(pt.id);
                      onCloseLens?.();
                    }}
                  >
                    <FileText size={15} aria-hidden="true" />
                    <span className="am-row-text">
                      <span className="am-row-title">{pt.title}</span>
                      {pt.subtitle && <span className="am-row-sub">{pt.subtitle}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {!placesOnly && people.length > 0 && (
            <ul className="am-places" aria-label="People">
              <li className="am-group-label">People</li>
              {people.map((person) => (
                <li key={person.id} className="am-place">
                  <button
                    type="button"
                    className="am-place-go"
                    onClick={() => {
                      onOpenPerson?.(person);
                      onCloseLens?.();
                    }}
                  >
                    <User size={15} aria-hidden="true" />
                    <span className="am-row-text">
                      <span className="am-row-title">{person.title}</span>
                      {person.subtitle && <span className="am-row-sub">{person.subtitle}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {/* Under the list, so it stays in sight however long the list is. */}
      {hasAnyGrouped && !placesOnly && words.length >= 2 && box && !isQuestionIntent && (
        <ul className="am-places" aria-label="Ask the map">
          <li className="am-place">
            <button type="button" className="am-place-go am-ask-row" disabled={busy} onClick={() => void ask()}>
              <Sparkles size={15} aria-hidden="true" />
              <span className="am-row-text">
                <span className="am-row-title">{busy ? 'Asking the map…' : `Ask the map: “${words}”`}</span>
              </span>
            </button>
          </li>
        </ul>
      )}

      {(suggestLoading || entered !== null) && words.length >= 2 && !hasAnyGrouped && (
        <p className="am-said" role="status">
          Searching nearby…
        </p>
      )}
      {suggestFailed && (
        <p className="am-said" role="alert">
          {suggestFailed}{' '}
          <button type="button" className="am-again" onClick={retrySuggest}>
            Try again
          </button>
        </p>
      )}
      {!placesOnly && suggestSettled && !suggestFailed && !lit && !error && (address ? !placeMeant(words, shownPlaces, readPlace) : !hasAnyGrouped) && (
        <p className="am-said" role="status">
          {address ? noAddress(words) : 'Nothing nearby by that name. Ask the map, or try another word.'}
        </p>
      )}
      {followError && (
        <p className="am-said" role="alert">
          {followError}
        </p>
      )}
      {onSearch && (text.trim() || searchAlways) && (
        <button type="button" className="rp-lens-more" onClick={() => onSearch(text.trim().slice(0, 100))}>
          <UserRoundSearch size={16} aria-hidden />
          <span>{text.trim() ? `Search all of Pantopus for “${text.trim().slice(0, 100)}”` : 'Search people and places'}</span>
        </button>
      )}
      {placesOnly && placesFailed && (
        <p className="am-said" role="alert">
          {placesFailed}{' '}
          <button type="button" className="am-again" onClick={() => setAgain((n) => n + 1)}>
            Try again
          </button>
        </p>
      )}
      {placesOnly && placesSettled && !placesFailed && !explorePlaces.length && (
        <p className="am-said" role="status">
          {`No place found for “${words}”. Check the spelling, or add the state or country.`}
        </p>
      )}
      {(lit || error) && (
        <p className="am-said" role="status">
          {error
            || (lit?.answer
              ? lit.answer.headline
              : count
                ? `${count} lit for “${lit!.q}”${lit!.more ? ', and more beyond these' : ''}`
                : readsAsAddress(lit!.q)
                  ? shownPlaces.length ? 'To go to an address, pick it from the list.' : noAddress(lit!.q)
                  : `Nothing here for “${lit!.q}”. Move the map or try other words.`)}
        </p>
      )}
      {moved && !lit && !error && !busy && !placesOnly && (
        <p className="am-said" role="status">
          The map moved. Ask again for this area.
        </p>
      )}
    </div>
  );
}
