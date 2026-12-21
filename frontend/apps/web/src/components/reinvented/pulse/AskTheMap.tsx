'use client';

// Ask the map (Pulse, reinvented, phase 4; coord/CONTRACT.md §9b): type "cozy study cafe" and the matching pins in view
// light up while the rest dim. The words and the map's own box go in a POST body, never in an address, and are never
// kept. The server answers only what this reader's map already shows for the time in view; the map lights those.
//
// The same field finds places too (founder, 2026-11-29): as the words are typed, up to four towns or places come first
// ("Seattle, WA", from today's place lookup, the one Places you follow uses), and picking one takes the map there; the
// action that lights matching pins in view comes under them, unchanged.

import { useEffect, useRef, useState } from 'react';
import { MapPin, Navigation, Search, Sparkles, UserRoundSearch, X } from 'lucide-react';
import { geo } from '@pantopus/api';
import type { Ring } from '@pantopus/api/endpoints/moments';
import { post } from '@pantopus/api/client';
import { isSwitchedOff, useRereadSwitch } from '../switchOff';
import { searchError } from './AtlasSearch';
import type { Box, MapData, MapTime, Point } from './listApi';
import './search.css';

interface Match {
  type: 'moment' | 'post';
  id: string;
  words: string[];
}

/** The lit pins, by the map's pin key, with the words each matched; null while nothing is asked. */
export interface Lit {
  q: string;
  pins: Map<string, string[]>;
  more: boolean;
  /** The part of the map that was asked about: the answer says nothing of any other. */
  box?: Box;
}

const boxKey = (b: Box | null | undefined) => (b ? `${b.south},${b.west},${b.north},${b.east}` : '');

/**
 * The lit pins while the map still shows the part that was asked about, else null. After the map moved, the pins that
 * came into view were dimmed though nothing had been asked about them.
 */
export function litFor(lit: Lit | null, box: Box | null): Lit | null {
  return lit && (!lit.box || boxKey(lit.box) === boxKey(box)) ? lit : null;
}

/** A place or street address picked in the lens: its name with its region and its point. */
export interface FoundPlace extends Point {
  label: string;
  /** 'address' for street addresses (flies closer and omits Follow); town/place otherwise. */
  kind?: string;
}

/** How many places the lens offers above its words' own action. */
const MOST_PLACES = 4;

/**
 * The towns and places for the typed words, from today's place lookup (GET /api/geo/autocomplete, as Places you follow
 * picks with): street addresses left out, each named with its region. The lookup asks from three letters on.
 */
function usePlaces(
  words: string,
  near: { lat: number; lng: number } | null,
  on: boolean,
  again = 0,
): { places: FoundPlace[]; said: 'none' | 'failed' | null } {
  const [found, setFound] = useState<{ q: string; places: FoundPlace[]; failed?: boolean }>({ q: '', places: [] });
  const q = words.trim().slice(0, 100);
  const nearKey = near ? `${near.lat.toFixed(2)},${near.lng.toFixed(2)}` : '';
  useEffect(() => {
    if (!on || q.length < 3) return undefined;
    const stop = new AbortController();
    const wait = window.setTimeout(() => {
      const [lat, lng] = nearKey ? nearKey.split(',').map(Number) : [NaN, NaN];
      geo
        .autocompleteWithAbort(q, stop.signal, Number.isFinite(lat) ? { near: { lat, lng } } : undefined)
        .then(({ suggestions }) => {
          const seen = new Set<string>();
          const places: FoundPlace[] = [];
          for (const s of suggestions || []) {
            if (!s.center || (!s.center.lat && !s.center.lng)) continue;
            const label = [s.primary_text, s.secondary_text].filter(Boolean).join(', ').trim();
            if (!label || seen.has(label)) continue;
            seen.add(label);
            places.push({ label, latitude: s.center.lat, longitude: s.center.lng, kind: s.kind });
            if (places.length >= MOST_PLACES) break;
          }
          setFound({ q, places });
        })
        // A failed lookup only leaves the places out: the words still ask the map. It is kept apart from "no place by
        // that name", so the field that finds places only can say which it was.
        .catch(() => !stop.signal.aborted && setFound({ q, places: [], failed: true }));
    }, 300);
    return () => {
      window.clearTimeout(wait);
      stop.abort();
    };
  }, [q, nearKey, on, again]);
  const mine = on && q.length >= 3 && found.q === q;
  return { places: mine ? found.places : [], said: !mine || found.places.length ? null : found.failed ? 'failed' : 'none' };
}

/** A Moment lights its ring (or the reader's own kept pin); a post lights its mark. */
function pinKeys(matches: Match[], data: MapData | undefined): Map<string, string[]> {
  const ringOf = new Map<string, Ring>();
  for (const ring of data?.rings || []) for (const m of ring.moments || []) ringOf.set(m.id, ring);
  const out = new Map<string, string[]>();
  for (const m of matches) {
    const key = m.type === 'post' ? `mark:${m.id}` : ringOf.has(m.id) ? `ring:${ringOf.get(m.id)!.id}` : `kept:${m.id}`;
    out.set(key, [...new Set([...(out.get(key) || []), ...m.words])]);
  }
  return out;
}

export default function AskTheMap({
  box,
  time,
  data,
  lit,
  shown,
  onLit,
  onSearch,
  searchAlways = false,
  near = null,
  onPlace,
  onFollow,
  placesOnly = false,
  scope = '',
}: {
  box: Box | null;
  time: MapTime;
  data: MapData | undefined;
  lit: Lit | null;
  /** How many lit pins the map draws now. */
  shown: number;
  onLit(lit: Lit | null): void;
  /**
   * The lens is one field for both jobs (PHASE-6 A1; LEAD-8, 11:09): under "Ask the map", the typed words can search people
   * and places in today's Discover instead.
   */
  onSearch?(words: string): void;
  /** Offer the search with no words typed too (at a phone's width, where the app's own search stepped aside). */
  searchAlways?: boolean;
  /** Favor places near this point (the person's own place). */
  near?: { lat: number; lng: number } | null;
  /** A place picked: the map goes there. Without it the lens offers no places. */
  onPlace?(place: FoundPlace): void;
  /** Follow a place found (Places you follow, CONTRACT 9c): the error words, or ''. */
  onFollow?(place: FoundPlace): Promise<string>;
  /** Where nothing on the map can be asked (The world): the field finds places only. */
  placesOnly?: boolean;
  /** Whose map it is (the reach): an ask still out when it changes is for the map just left. */
  scope?: string;
}) {
  const reread = useRereadSwitch();
  const [text, setText] = useState(lit?.q ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The ask in flight, and the time it was made for: an answer that comes back after the time row changed is for
  // another view, and lighting its pins put the wrong time's matches on the map.
  const asking = useRef(0);
  const view = String(time);
  // The same for the part of the map in view: the server answers only for the part it was sent, so an answer for
  // another part lit the wrong pins and left the ones that came into view dimmed, as if they had been asked about.
  const here = boxKey(box);
  // The part an ask still out was made for, and whether the map moved away from an ask or its answer (said in the lens
  // until the next ask).
  const asked = useRef<string | null>(null);
  const [moved, setMoved] = useState(false);
  // The time row changed: an ask still out is for the view just left. It is dropped whole (its pins, its error and
  // its "busy" all belong to that view), so the new view can be asked at once.
  useEffect(() => {
    asking.current += 1;
    if (asked.current !== null && asked.current !== here) setMoved(true);
    asked.current = null;
    setBusy(false);
    setError('');
  }, [view, here, scope]);
  // An answer held for another part of the map (the map moved after it, with the lens open or closed): it goes, and
  // the words stay in the field to ask again.
  const stale = !!lit && !!box && !litFor(lit, box);
  useEffect(() => {
    if (!stale) return;
    setMoved(true);
    onLit(null);
  }, [stale, onLit]);
  async function ask() {
    const q = text.trim().slice(0, 100);
    if (busy || !box || q.length < 2) return;
    setBusy(true);
    setError('');
    setMoved(false);
    const mine = ++asking.current;
    asked.current = here;
    try {
      const answer = await post<{ matches: Match[]; more: boolean }>('/api/reinvented/map/ask', { q, ...box, time });
      if (mine !== asking.current) return;
      onLit({ q, pins: pinKeys(answer.matches || [], data), more: !!answer.more, box });
    } catch (e) {
      if (isSwitchedOff(e)) void reread();
      // A failure of an ask that was dropped (the time changed, or Clear was pressed) is not this view's to show.
      else if (mine === asking.current) setError(searchError(e));
    } finally {
      if (mine === asking.current) {
        setBusy(false);
        asked.current = null;
      }
    }
  }
  // Where the field finds places only, Enter looks the words up again.
  const [again, setAgain] = useState(0);
  const { places, said: placesSaid } = usePlaces(text, near, !!onPlace && !busy, again);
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
  return (
    <div className="am-ask">
      <form
        className="am-form"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          // Where the field finds places only there is nothing to ask: Enter looks the words up again (it did nothing,
          // also after a lookup that failed).
          if (placesOnly) setAgain((n) => n + 1);
          else void ask();
        }}
      >
        <Search size={15} aria-hidden="true" />
        <input
          value={text}
          maxLength={100}
          onChange={(e) => setText(e.target.value)}
          placeholder={placesOnly ? 'Find a town, place, or address' : 'Ask the map, or enter an address…'}
          aria-label={placesOnly ? 'Find a place' : 'Ask the map'}
          enterKeyHint="search"
          disabled={busy}
        />
        {lit && (
          <button
            type="button"
            className="am-clear"
            aria-label="Clear and show every pin"
            onClick={() => {
              setText('');
              setError('');
              // An ask still out is dropped with it, or its answer would light the pins again after the clear.
              asking.current += 1;
              setBusy(false);
              onLit(null);
            }}
          >
            <X size={15} />
          </button>
        )}
      </form>
      {places.length > 0 && (
        <ul className="am-places" aria-label="Places">
          {places.map((p) => (
            <li key={p.label} className="am-place">
              <button type="button" className="am-place-go" onClick={() => onPlace?.(p)}>
                {p.kind === 'address' ? <Navigation size={15} aria-hidden="true" /> : <MapPin size={15} aria-hidden="true" />}
                <span>{p.label}</span>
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
          {/* The words' own action, as Enter does it: light the matching pins in view. */}
          {words.length >= 2 && box && (
            <li className="am-place">
              <button type="button" className="am-place-go" onClick={() => void ask()}>
                <Sparkles size={15} aria-hidden="true" />
                <span>{`Ask the map: “${words}”`}</span>
              </button>
            </li>
          )}
        </ul>
      )}
      {followError && (
        <p className="am-said" role="alert">
          {followError}
        </p>
      )}
      {onSearch && (text.trim() || searchAlways) && (
        <button type="button" className="rp-lens-more" onClick={() => onSearch(text.trim().slice(0, 100))}>
          <UserRoundSearch size={16} aria-hidden />
          <span>{text.trim() ? `Search people and places for “${text.trim().slice(0, 100)}”` : 'Search people and places'}</span>
        </button>
      )}
      {/* Where the field finds places only, its answer is said: a failed lookup and no place by that name both drew nothing. */}
      {placesOnly && placesSaid && (
        <p className="am-said" role="status">
          {placesSaid === 'failed' ? 'Couldn’t look that up. Try again.' : `No place found for “${words}”.`}
        </p>
      )}
      {(lit || error) && (
        <p className="am-said" role="status">
          {error || (count ? `${count} lit for “${lit!.q}”${lit!.more ? ', and more beyond these' : ''}` : `Nothing here for “${lit!.q}”. Move the map or try other words.`)}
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
