'use client';

import { useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowUpLeft, Clock, MapPin, Navigation, Search, Store, Tag } from 'lucide-react';
import * as api from '@pantopus/api';
import { searchFailedText } from '@/lib/searchText';
import type { BusinessMapGroup, BusinessSuggestion } from '@pantopus/api';
import type { Box, Point } from '@/components/reinvented/pulse/listApi';

const RECENT_KEY = 'pantopus.businessMap.recents.';
const MAX_RECENTS = 5;

export interface RecentSearch {
  id: string;
  label: string;
  kind: 'query' | 'address' | 'place';
  latitude?: number;
  longitude?: number;
}

export function readRecents(account: string): RecentSearch[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(RECENT_KEY + account) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((r) => r && typeof r.label === 'string' && typeof r.id === 'string').slice(0, MAX_RECENTS);
  } catch {
    return [];
  }
}

export function saveRecent(account: string, next: RecentSearch): RecentSearch[] {
  const prev = readRecents(account).filter((r) => r.label.toLowerCase() !== next.label.toLowerCase());
  const list = [next, ...prev].slice(0, MAX_RECENTS);
  try {
    window.localStorage.setItem(RECENT_KEY + account, JSON.stringify(list));
  } catch {
    // Storage unavailable; keep working without persistence.
  }
  return list;
}

export function clearRecents(account: string): void {
  try {
    window.localStorage.removeItem(RECENT_KEY + account);
  } catch {
    // Ignore storage errors.
  }
}

function formatMiles(meters: number | null): string | null {
  if (meters == null || !Number.isFinite(meters)) return null;
  const miles = meters / 1609.344;
  if (miles < 0.1) return '<0.1 mi';
  if (miles < 10) return `${miles.toFixed(1)} mi`;
  return `${Math.round(miles)} mi`;
}

/** Highlight matching query substring inside a suggestion title (Google Maps style). */
function HighlightTitle({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <strong className="bm-suggest-match">{text.slice(idx, idx + q.length)}</strong>
      {text.slice(idx + q.length)}
    </>
  );
}

function KindIcon({ kind }: { kind: BusinessSuggestion['kind'] }) {
  if (kind === 'address') return <Navigation size={16} aria-hidden />;
  if (kind === 'place') return <MapPin size={16} aria-hidden />;
  if (kind === 'category') return <Tag size={16} aria-hidden />;
  return <Store size={16} aria-hidden />;
}

interface Props {
  account: string;
  open: boolean;
  typed: string;
  center: Point | null;
  box: Box | null;
  groups: BusinessMapGroup[];
  filters: { open_now: boolean; on_pantopus: boolean; verified: boolean };
  recents: RecentSearch[];
  activeIndex: number;
  onActiveIndex(index: number): void;
  onPickSuggestion(item: BusinessSuggestion): void;
  onPickRecent(item: RecentSearch): void;
  onClearRecents(): void;
  onSubmitQuery(query: string): void;
  /** The suggestions, and the words they answer: null while the answer is on its way. */
  onSuggestionsChange?(items: BusinessSuggestion[], answered: string | null): void;
}

export default function BusinessSearchSuggest({
  open,
  typed,
  center,
  box,
  groups,
  filters,
  recents,
  activeIndex,
  onActiveIndex,
  onPickSuggestion,
  onPickRecent,
  onClearRecents,
  onSubmitQuery,
  onSuggestionsChange,
}: Props) {
  const [debounced, setDebounced] = useState(typed.trim());
  useEffect(() => {
    const trimmed = typed.trim();
    if (trimmed.length < 2) {
      setDebounced('');
      return undefined;
    }
    const t = window.setTimeout(() => setDebounced(trimmed), 180);
    return () => window.clearTimeout(t);
  }, [typed]);

  const groupsParam = groups.length ? [...groups].sort().join(',') : undefined;
  const centerKey = center ? `${center.latitude.toFixed(3)},${center.longitude.toFixed(3)}` : '';

  const suggestRead = useQuery({
    queryKey: ['businessMap', 'suggest', debounced, centerKey, groupsParam ?? '', filters.open_now, filters.on_pantopus, filters.verified],
    queryFn: ({ signal }) =>
      api.businesses.suggestBusinesses(
        {
          q: debounced,
          ...(center ? { lat: center.latitude, lng: center.longitude } : {}),
          ...(box ? { south: box.south, west: box.west, north: box.north, east: box.east } : {}),
          ...(groupsParam ? { groups: groupsParam } : {}),
          ...(filters.open_now ? { open_now: true } : {}),
          ...(filters.on_pantopus ? { on_pantopus: true } : {}),
          ...(filters.verified ? { verified: true } : {}),
          include_addresses: 1,
          limit: 10,
        },
        { signal },
      ),
    enabled: open && debounced.length >= 2,
    // The last words' suggestions stay until the next ones are here.
    placeholderData: debounced.length >= 2 ? keepPreviousData : undefined,
    staleTime: 20_000,
    retry: 0,
  });

  const suggestions = useMemo(
    () => (debounced.length >= 2 ? suggestRead.data?.suggestions ?? [] : []),
    [debounced.length, suggestRead.data?.suggestions],
  );
  const answered = debounced.length >= 2 && !suggestRead.isPending && !suggestRead.isPlaceholderData ? debounced : null;
  useEffect(() => {
    onSuggestionsChange?.(suggestions, answered);
  }, [suggestions, answered, onSuggestionsChange]);

  if (!open) return null;

  const trimmed = typed.trim();
  if (trimmed.length < 2) {
    if (!recents.length) return null;
    return (
      <div id="bm-suggest-listbox" className="bm-suggest" role="listbox" aria-label="Recent searches" data-testid="business-map-suggest">
        <div className="bm-suggest-head">
          <span>Recent</span>
          <button type="button" className="bm-suggest-clear" onMouseDown={(e) => e.preventDefault()} onClick={onClearRecents}>
            Clear
          </button>
        </div>
        <ul className="bm-suggest-list">
          {recents.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className="bm-suggest-row"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onPickRecent(item)}
              >
                <span className="bm-suggest-left">
                  <span className="bm-suggest-icon">
                    <Clock size={16} aria-hidden />
                  </span>
                </span>
                <span className="bm-suggest-body">
                  <span className="bm-suggest-title">{item.label}</span>
                  <span className="bm-suggest-sub">{item.kind === 'address' ? 'Address' : item.kind === 'place' ? 'Area' : 'Search'}</span>
                </span>
                <ArrowUpLeft size={15} className="bm-suggest-arrow" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="bm-suggest" role="listbox" aria-label="Search suggestions" data-testid="business-map-suggest">
      <ul className="bm-suggest-list kept-results" aria-busy={suggestRead.isPlaceholderData}>
        {suggestions.map((item, idx) => {
          const dist = formatMiles(item.distance_m);
          return (
            <li key={item.id} role="option" aria-selected={idx === activeIndex}>
              <button
                type="button"
                className="bm-suggest-row"
                data-active={idx === activeIndex || undefined}
                onMouseEnter={() => onActiveIndex(idx)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onPickSuggestion(item)}
              >
                <span className="bm-suggest-left">
                  <span className="bm-suggest-icon" data-kind={item.kind}>
                    <KindIcon kind={item.kind} />
                  </span>
                  {dist && <span className="bm-suggest-dist">{dist}</span>}
                </span>
                <span className="bm-suggest-body">
                  <span className="bm-suggest-title">
                    <HighlightTitle text={item.title} query={trimmed} />
                  </span>
                  {item.subtitle && <span className="bm-suggest-sub">{item.subtitle}</span>}
                </span>
                {item.on_pantopus ? (
                  <span className="bm-tag bm-tag-pantopus">{item.verified ? 'Verified' : 'On Pantopus'}</span>
                ) : (
                  <ArrowUpLeft size={15} className="bm-suggest-arrow" aria-hidden />
                )}
              </button>
            </li>
          );
        })}
        <li>
          <button
            type="button"
            className="bm-suggest-row bm-suggest-footer"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onSubmitQuery(trimmed)}
          >
            <span className="bm-suggest-left">
              <span className="bm-suggest-icon" data-kind="search">
                <Search size={16} aria-hidden />
              </span>
            </span>
            <span className="bm-suggest-body">
              <span className="bm-suggest-title">{`Search for “${trimmed}”`}</span>
              <span className="bm-suggest-sub">{suggestRead.isFetching ? 'Finding matches…' : suggestRead.isError ? searchFailedText(suggestRead.error, 'Suggestions didn’t load. Search the map instead.') : 'Show all results on the map'}</span>
            </span>
          </button>
        </li>
      </ul>
    </div>
  );
}
