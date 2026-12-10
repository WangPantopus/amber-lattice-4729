'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronRight, Search, Store } from 'lucide-react';
import { useMyHomeCenter } from '@/lib/myHomes';
import { findBusinesses, refusalOf, type FindResult } from './claimApi';
import { SecondaryButton, SourceBadge, Notice } from './parts';

// K1 · Find your business. One box (name, phone or licence number), results from public records, business listings
// and the map as one list. Picking a row claims nothing.

export default function FindStep({ query, onQueryChange, businessId, onPick, onManual, claimMode }: {
  query: string;
  onQueryChange: (q: string) => void;
  businessId?: string | null;
  onPick: (result: FindResult) => void;
  onManual: () => void;
  claimMode: boolean;
}) {
  const near = useMyHomeCenter();
  const [results, setResults] = useState<FindResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { inputRef.current?.focus(); }, []);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults(null);
      setError('');
      setSearching(false);
      return undefined;
    }
    const controller = new AbortController();
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const answer = await findBusinesses({
          q,
          ...(near ? { lat: near.lat, lng: near.lng } : {}),
          ...(businessId ? { business_id: businessId } : {}),
        }, controller.signal);
        if (controller.signal.aborted) return;
        setResults(answer.results || []);
        const s = answer.sources || {};
        setUnavailable(s.records === 'unavailable' && s.catalog === 'unavailable' && s.map === 'unavailable');
        setError('');
      } catch (e) {
        if (controller.signal.aborted) return;
        setResults(null);
        setError(refusalOf(e).message);
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 300);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, near, businessId]);

  return (
    <div className="space-y-4" data-testid="claim-find">
      <label className="block">
        <span className="block text-sm font-medium text-app-text-strong mb-1">Business name, phone or licence number</span>
        <span className="flex items-center gap-2 rounded-lg border border-app-border bg-app-surface px-3 focus-within:ring-2 focus-within:ring-violet-500 focus-within:border-violet-500">
          <Search className="h-4 w-4 shrink-0 text-app-text-secondary" aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="e.g. Main Street Bakery"
            autoComplete="off"
            data-testid="claim-find-input"
            className="w-full bg-transparent py-2 text-sm text-app-text outline-none"
          />
        </span>
      </label>

      {searching && results === null && <p className="text-sm text-app-text-secondary">Looking…</p>}
      {error && <Notice tone="warn">{error}</Notice>}
      {unavailable && (
        <Notice tone="warn">Search isn&apos;t available right now. You can enter your business yourself.</Notice>
      )}

      {results && results.length > 0 && (
        <div>
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-app-text-secondary" data-testid="claim-find-count">
            {results.length} found{near ? ' near you' : ''}
          </div>
          <ul className="divide-y divide-app-border rounded-xl border border-app-border bg-app-surface">
            {results.map((r) => (
              <li key={r.candidate_id}>
                <button
                  type="button"
                  onClick={() => onPick(r)}
                  data-testid="claim-find-result"
                  className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-app-hover"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">
                    <Store className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="break-words text-sm font-semibold text-app-text">{r.name}</span>
                      {(r.already_claimed || r.claimed_by_this_business) && (
                        <span className="shrink-0 rounded-full bg-app-surface-sunken px-2 py-0.5 text-[11px] font-medium text-app-text-secondary">
                          {r.claimed_by_this_business ? 'Yours' : 'Claimed'}
                        </span>
                      )}
                    </span>
                    <span className="block truncate text-xs text-app-text-secondary">
                      {[placeLine(r), r.category].filter(Boolean).join(' · ')}
                    </span>
                    <span className="mt-1 flex flex-wrap gap-1">
                      <SourceBadge source={r.source} label={r.source === 'map_place' ? 'On the map' : r.source_label} />
                      {(r.also || []).map((a) => (
                        <SourceBadge key={a.candidate_id} source={a.candidate_id.startsWith('osm:') ? 'map_place' : 'catalog'} label={a.source_label} />
                      ))}
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-app-text-secondary" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {results && results.length === 0 && !unavailable && (
        <p className="text-sm text-app-text-secondary" data-testid="claim-find-none">
          Nothing found for &ldquo;{query.trim()}&rdquo;. Try its phone or licence number, or enter it yourself.
        </p>
      )}

      <div className="border-t border-app-border pt-4">
        <p className="mb-3 text-xs text-app-text-secondary">Picking one claims nothing. You prove it&apos;s yours on the next step.</p>
        {!claimMode && (
          <SecondaryButton onClick={onManual} testId="claim-find-manual">My business isn&apos;t listed — enter manually</SecondaryButton>
        )}
      </div>
    </div>
  );
}

export function placeLine(r: Pick<FindResult, 'city' | 'state'>): string {
  return [r.city, r.state].filter(Boolean).join(', ');
}
