'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronRight, Globe, Search, Store } from 'lucide-react';
import { useMyHomeCenter } from '@/lib/myHomes';
import { findBusinesses, fromWebsite, looksLikeWebsite, refusalOf, type FindResult } from './claimApi';
import { PrimaryButton, SecondaryButton, SourceBadge, Notice } from './parts';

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
  // What was typed in the website box; until then it holds a website typed in the search box.
  const [typedSite, setTypedSite] = useState<string | null>(null);
  const site = typedSite ?? (looksLikeWebsite(query) ? query.trim() : '');
  const [reading, setReading] = useState(false);
  const [siteError, setSiteError] = useState('');
  const readingSite = useRef<AbortController | null>(null);

  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => () => readingSite.current?.abort(), []);

  const readSite = async () => {
    if (!site.trim() || reading) return;
    const controller = new AbortController();
    readingSite.current = controller;
    setReading(true);
    setSiteError('');
    try {
      const { results: found } = await fromWebsite(site.trim(), controller.signal);
      if (controller.signal.aborted) return;
      // Already on a list with this website: the owner says which one is theirs.
      if (found.length > 1) {
        setResults(found);
        inputRef.current?.scrollIntoView({ block: 'center' });
      } else if (found[0]) onPick(found[0]);
    } catch (e) {
      if (!controller.signal.aborted) setSiteError(refusalOf(e).message);
    } finally {
      if (!controller.signal.aborted) setReading(false);
    }
  };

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
        <span className="block text-sm font-medium text-app-text-strong mb-1">Business name, phone or license number</span>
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
          Nothing found for &ldquo;{query.trim()}&rdquo;. Try its phone or license number{claimMode ? '' : ', or paste its website below'}.
        </p>
      )}

      {!claimMode && (
        <form
          onSubmit={(e) => { e.preventDefault(); void readSite(); }}
          className="rounded-xl border border-app-border bg-app-surface p-4"
          data-testid="claim-website"
        >
          <label className="block">
            <span className="block text-sm font-semibold text-app-text">Not on the list? Paste your website</span>
            <span id="claim-website-how" className="mt-0.5 block text-xs text-app-text-secondary">We read it and fill in your page. You check it before anyone sees it.</span>
            <span className="mt-3 flex items-center gap-2 rounded-lg border border-app-border bg-app-surface px-3 focus-within:ring-2 focus-within:ring-violet-500 focus-within:border-violet-500">
              <Globe className="h-4 w-4 shrink-0 text-app-text-secondary" aria-hidden="true" />
              <input
                value={site}
                onChange={(e) => { setTypedSite(e.target.value); setSiteError(''); }}
                placeholder="yourbusiness.com"
                aria-label="Your website"
                aria-describedby="claim-website-how"
                type="text"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoComplete="url"
                data-testid="claim-website-input"
                className="w-full bg-transparent py-2 text-sm text-app-text outline-none"
              />
            </span>
          </label>
          {siteError && <div className="mt-3"><Notice tone="warn" testId="claim-website-error">{siteError}</Notice></div>}
          <div className="mt-3">
            <PrimaryButton type="submit" disabled={!site.trim() || reading} testId="claim-website-read">
              {reading ? 'Reading your website…' : 'Fill in my page'}
            </PrimaryButton>
          </div>
        </form>
      )}

      <div className="border-t border-app-border pt-4">
        <p className="mb-3 text-xs text-app-text-secondary">Picking one claims nothing. You prove it&apos;s yours on the next step.</p>
        {!claimMode && (
          <SecondaryButton onClick={onManual} testId="claim-find-manual">Enter it yourself instead</SecondaryButton>
        )}
      </div>
    </div>
  );
}

export function placeLine(r: Pick<FindResult, 'city' | 'state'>): string {
  return [r.city, r.state].filter(Boolean).join(', ');
}
