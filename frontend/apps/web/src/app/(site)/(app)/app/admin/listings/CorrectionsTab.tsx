'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Search } from 'lucide-react';
import * as api from '@pantopus/api';
import { formatTimeAgo } from '@pantopus/ui-utils';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import CorrectionForm from './CorrectionForm';
import { Badge, buttonClass, CorrectionSummary, errorOf, inputClass, ListingSummary, Loading } from './shared';

type Found = api.admin.ListingLookupResult;
type Override = api.admin.ListingOverride;

const FROM: Record<Override['source'], string> = {
  admin: 'Written by an admin',
  report: 'From a report',
  website_verified: 'From its website',
};

/** The corrections that are live now, and a way to correct any listing without waiting for a report. */
export default function CorrectionsTab({ refresh, onDenied }: { refresh: number; onDenied: () => void }) {
  const [overrides, setOverrides] = useState<Override[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<string | null>(null);
  const [acting, setActing] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [found, setFound] = useState<Found[] | null>(null);
  const [finding, setFinding] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await api.admin.getListingOverrides();
      setOverrides(result.overrides || []);
    } catch (err) {
      const { status, message } = errorOf(err, 'Failed to load corrections');
      if (status === 403) onDenied();
      else toast.error(message);
    }
  }, [onDenied]);

  useEffect(() => {
    setLoading(true);
    load().finally(() => setLoading(false));
  }, [load, refresh]);

  const find = async (event: FormEvent) => {
    event.preventDefault();
    if (finding || q.trim().length < 2) return;
    setFinding(true);
    setEditing(null);
    try {
      const { listings } = await api.admin.findListings({ q: q.trim(), city: city.trim() || undefined, state: state.trim() || undefined });
      setFound(listings || []);
    } catch (err) {
      toast.error(errorOf(err, 'Failed to search listings').message);
    } finally {
      setFinding(false);
    }
  };

  const save = async (id: string, correction: api.admin.ListingCorrection) => {
    await api.admin.saveListingOverride(id, correction);
    toast.success('Corrected on the map');
    setEditing(null);
    setFound((rows) => rows?.map((row) => (row.id === id ? { ...row, corrected: true } : row)) ?? null);
    await load();
  };

  const remove = async (override: Override) => {
    if (acting) return;
    const confirmed = await confirmStore.open({
      title: 'Remove this correction?',
      description: 'The listing goes back to what its source says.',
      confirmLabel: 'Remove correction',
      variant: 'destructive',
    });
    if (!confirmed) return;
    setActing(override.pantopus_id);
    try {
      await api.admin.deleteListingOverride(override.pantopus_id);
      setFound((rows) => rows?.map((row) => (row.id === override.pantopus_id ? { ...row, corrected: false } : row)) ?? null);
      toast.success('Correction removed');
    } catch (err) {
      toast.error(errorOf(err, 'Failed to remove the correction').message);
    } finally {
      setActing(null);
      await load();
    }
  };

  return (
    <>
      <form onSubmit={find} className="flex flex-wrap items-end gap-2 mb-4" role="search">
        <label className="text-xs text-app-text-muted flex flex-col gap-1 flex-1 min-w-[14rem]">
          Find a listing by name or id
          <input className={inputClass} value={q} maxLength={200} onChange={(e) => setQ(e.target.value)} />
        </label>
        <label className="text-xs text-app-text-muted flex flex-col gap-1 w-36">City<input className={inputClass} value={city} maxLength={120} onChange={(e) => setCity(e.target.value)} /></label>
        <label className="text-xs text-app-text-muted flex flex-col gap-1 w-20">State<input className={inputClass} value={state} maxLength={2} onChange={(e) => setState(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} /></label>
        <button type="submit" className={`${buttonClass.primary} inline-flex items-center gap-1.5`} disabled={finding || q.trim().length < 2}>
          <Search className="w-4 h-4" />{finding ? 'Finding…' : 'Find'}
        </button>
      </form>

      {found && (
        <section className="mb-6" aria-label="Listings found">
          {found.length === 0 ? <p className="text-sm text-app-text-secondary">No listing with that name. Try fewer words, or add the city and state.</p> : (
            <ul className="space-y-3" data-testid="admin-listing-lookup">
              {found.map((row) => {
                const live = overrides.find((o) => o.pantopus_id === row.id) || null;
                return (
                  <li key={row.id} className="rounded-xl border border-app-border bg-app-surface p-4">
                    {(row.hidden || row.claimed || row.corrected) && (
                      <div className="flex flex-wrap gap-2 mb-2">
                        {row.hidden && <Badge tone="red">Off the map</Badge>}
                        {row.claimed && <Badge tone="violet">Claimed</Badge>}
                        {row.corrected && <Badge>Corrected</Badge>}
                      </div>
                    )}
                    <ListingSummary listing={row} id={row.id} />
                    {editing === `found:${row.id}` ? (
                      <CorrectionForm listing={row} override={live} submitLabel="Save the correction" onCancel={() => setEditing(null)} onSubmit={(c) => save(row.id, c)} />
                    ) : (
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        {row.claimed
                          ? <span className="text-xs text-app-text-muted">Its owner keeps this one up to date on their page.</span>
                          : <button type="button" className={buttonClass.plain} onClick={() => setEditing(`found:${row.id}`)}>{live ? 'Change the correction' : 'Correct it'}</button>}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      <h2 className="text-sm font-semibold text-app-text mb-3">Live corrections</h2>
      {loading ? <Loading /> : overrides.length === 0 ? <p className="text-sm text-app-text-secondary">No listing is corrected yet.</p> : (
        <ul className="space-y-3" data-testid="admin-listing-overrides">
          {overrides.map((override) => (
            <li key={override.pantopus_id} className="rounded-xl border border-app-border bg-app-surface p-4">
              <div className="flex items-center gap-2 mb-2">
                <Badge>{FROM[override.source] || override.source}</Badge>
                {override.updated_at && <span className="text-xs text-app-text-muted ml-auto">{formatTimeAgo(override.updated_at)}</span>}
              </div>
              <ListingSummary listing={override.listing ?? null} id={override.pantopus_id} />
              <CorrectionSummary override={override} label="Corrected to" />
              {override.note && <p className="mt-2 text-xs text-app-text-muted break-words">{override.note}</p>}
              {editing === `live:${override.pantopus_id}` ? (
                <CorrectionForm listing={override.listing ?? null} override={override} submitLabel="Save the correction" onCancel={() => setEditing(null)} onSubmit={(c) => save(override.pantopus_id, c)} />
              ) : (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button type="button" className={buttonClass.plain} onClick={() => setEditing(`live:${override.pantopus_id}`)}>Change</button>
                  <button type="button" className={buttonClass.quiet} disabled={acting === override.pantopus_id} onClick={() => remove(override)}>Remove</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
