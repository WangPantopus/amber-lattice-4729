'use client';

// Core, Growth and Pro beside a business's own month (V2.2 M13). Only Pantopus's admins open it; no business sees any of this, and nothing on
// it can be bought or started.

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, ChevronLeft, ChevronRight, ShieldAlert } from 'lucide-react';
import { getAuthToken, planComparison } from '@pantopus/api';
import type { PlanComparison as Comparison } from '@pantopus/api/endpoints/planComparison';
import PlanComparison from '@/components/business/plans/PlanComparison';

const PATH = '/app/admin/plans';
const STEP = 'inline-flex h-11 w-11 items-center justify-center rounded-lg border border-app-border text-app-text hover:bg-app-hover aria-disabled:opacity-40';
const statusOf = (err: unknown) => (err as { statusCode?: number } | null)?.statusCode;
const textOf = (err: unknown) => (err instanceof Error && err.message ? err.message : 'We couldn’t read this right now. Please try again.');
const monthText = (month: string) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const moved = (month: string, by: number) => {
  const [year, of] = month.split('-').map(Number);
  return new Date(Date.UTC(year, of - 1 + by, 1)).toISOString().slice(0, 7);
};
type Found = { id: string; name: string; username: string | null };

export default function AdminPlansPage() {
  const router = useRouter();
  const params = useSearchParams();
  const business = params.get('business');
  const month = params.get('month');
  const id = useId();
  const [denied, setDenied] = useState(false);
  const [words, setWords] = useState('');
  const [matches, setMatches] = useState<Found[] | null>(null);
  const [found, setFound] = useState<Comparison | null>(null);
  // This month where the business is: what the server answered when no month was asked for.
  const [latest, setLatest] = useState<{ business: string; month: string } | null>(null);
  const [problem, setProblem] = useState('');
  const reads = useRef(0);

  const failed = useCallback((err: unknown) => { if (statusOf(err) === 403) setDenied(true); else setProblem(textOf(err)); }, []);
  const load = useCallback(async () => {
    const read = ++reads.current;
    setProblem('');
    if (!business) { setFound(null); return; }
    try {
      const answer = await planComparison.read(business, month);
      if (read !== reads.current) return;
      setFound(answer);
      if (!month) setLatest({ business, month: answer.month });
    } catch (err) {
      if (read === reads.current) failed(err);
    }
  }, [business, month, failed]);

  useEffect(() => {
    if (!getAuthToken()) { router.push(`/login?redirectTo=${encodeURIComponent(`${PATH}${params.size ? `?${params}` : ''}`)}`); return; }
    void load();
  }, [router, params, load]);

  useEffect(() => {
    const q = words.trim();
    if (q.length < 2) { setMatches(null); return undefined; }
    let current = true;
    const timer = setTimeout(() => {
      planComparison.findBusinesses(q).then((answer) => { if (current) setMatches(answer.businesses); }).catch((err) => { if (current) failed(err); });
    }, 250);
    return () => { current = false; clearTimeout(timer); };
  }, [words, failed]);

  const go = (next: { business: string; month?: string | null }) => {
    const query = new URLSearchParams({ business: next.business, ...(next.month ? { month: next.month } : {}) });
    router.push(`${PATH}?${query}`);
  };
  // What is on the page is of the business and month in the address, or it isn't drawn.
  const same = found?.business.id === business ? found : null;
  const shown = same && (!month || same.month === month) ? same : null;
  // The month that was asked for, also while its numbers are on their way: the arrows stay where they are, with the focus.
  const asked = month || same?.month || null;
  const last = latest?.business === business ? latest.month : new Date().toISOString().slice(0, 7);
  const named = (one: string) => `${monthText(one)}${one >= last ? ' so far' : ''}`;

  return (
    <div className="min-h-screen bg-app-surface-sunken">
      <div className="flex items-center gap-3 border-b border-app-border bg-app-surface px-4 py-3">
        <button type="button" onClick={() => router.back()} className="-my-2 -ml-2 inline-flex h-11 w-11 items-center justify-center rounded-lg transition hover:bg-app-hover" aria-label="Back"><ArrowLeft className="h-5 w-5 text-app-text" /></button>
        <h1 className="flex-1 text-xl font-bold text-app-text">Core, Growth and Pro</h1>
      </div>
      <div className="mx-auto max-w-5xl space-y-6 p-4 pb-40">
        {denied ? (
          <div className="flex flex-col items-center justify-center py-24 text-center" data-testid="admin-plans-denied">
            <ShieldAlert className="mb-4 h-14 w-14 text-app-text-muted" />
            <p className="text-lg font-semibold text-app-text">Admins only</p>
            <p className="mt-1 text-sm text-app-text-secondary">You do not have admin access.</p>
            <Link href="/app" className="mt-4 rounded-lg border border-app-border px-4 py-2 text-sm font-medium text-app-text transition hover:bg-app-hover">Back to Pantopus</Link>
          </div>
        ) : (
          <>
            <p className="text-sm text-app-text-secondary">Only Pantopus sees this page. No business does, and nothing on it can be bought or started.</p>
            <div>
              <label htmlFor={id} className="mb-1 block text-sm font-semibold text-app-text">Business</label>
              <input id={id} type="search" value={words} onChange={(event) => setWords(event.target.value)} placeholder="Type a part of its name" autoComplete="off"
                className="h-11 w-full max-w-md rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text sm:text-sm" />
              <p role="status" className="sr-only">{matches ? `${matches.length} ${matches.length === 1 ? 'business' : 'businesses'} found` : ''}</p>
              {matches && (
                <ul className="mt-2 max-w-md divide-y divide-app-border-subtle rounded-xl border border-app-border bg-app-surface" data-testid="plan-matches">
                  {matches.length === 0 && <li className="p-3 text-sm text-app-text-secondary">No business has that in its name.</li>}
                  {matches.map((one) => (
                    <li key={one.id}>
                      <button type="button" onClick={() => { setWords(''); setMatches(null); go({ business: one.id }); }} className="flex min-h-[44px] w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-app-hover">
                        <span className="min-w-0 truncate text-sm text-app-text">{one.name}</span>
                        {one.username && <span className="shrink-0 text-xs text-app-text-secondary">@{one.username}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {problem && (
              <div role="alert" className="rounded-xl border border-app-border bg-app-surface p-4 text-sm text-app-text">
                {problem} <button type="button" onClick={() => void load()} className="font-semibold text-violet-700 hover:underline">Try again</button>
              </div>
            )}
            {same && asked && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-lg font-semibold text-app-text" data-testid="plan-business">{same.business.name}</p>
                <div className="flex items-center gap-2">
                  <button type="button" className={STEP} aria-label="The month before" onClick={() => go({ business: same.business.id, month: moved(asked, -1) })}><ChevronLeft className="h-5 w-5" aria-hidden /></button>
                  <span className="min-w-[8.5rem] text-center text-sm text-app-text" aria-live="polite">{named(asked)}</span>
                  <button type="button" className={STEP} aria-label="The month after" aria-disabled={asked >= last} onClick={() => { if (asked < last) go({ business: same.business.id, month: moved(asked, 1) }); }}><ChevronRight className="h-5 w-5" aria-hidden /></button>
                </div>
              </div>
            )}
            {business && !shown && !problem && <div role="status" aria-label="Loading the comparison" className="h-64 animate-pulse rounded-xl bg-app-surface motion-reduce:animate-none" />}
            {shown && <PlanComparison found={shown} monthText={named(shown.month)} />}
          </>
        )}
      </div>
    </div>
  );
}
