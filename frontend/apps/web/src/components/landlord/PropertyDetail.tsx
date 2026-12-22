'use client';

/**
 * PropertyDetail — Tabbed view for a single property.
 * Tabs: Units, Requests, Leases. Notices and Settings (NoticesTab, SettingsTab) have no backend routes or tables yet,
 * so they aren't offered; a ?tab=notices|settings link opens Units (decided 2026-09-23, "route item 9").
 */

import { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import * as api from '@pantopus/api';
import type { landlord } from '@pantopus/api';
import { extractApiError } from '@pantopus/ui-utils';
import UnitsTab from './UnitsTab';
import RequestsTab from './RequestsTab';
import LeasesTab from './LeasesTab';

type PropertyTab = 'units' | 'requests' | 'leases';

const TAB_CONFIG: { key: PropertyTab; label: string }[] = [
  { key: 'units', label: 'Units' },
  { key: 'requests', label: 'Requests' },
  { key: 'leases', label: 'Leases' },
];

// ── Verification tier badge ─────────────────────────────────

const TIER_CONFIG: Record<string, { label: string; bg: string; text: string }> = {
  weak: { label: 'Unverified', bg: 'bg-app-surface-sunken', text: 'text-app-text-secondary' },
  standard: { label: 'Standard', bg: 'bg-blue-100', text: 'text-blue-700' },
  strong: { label: 'Strong', bg: 'bg-emerald-100', text: 'text-emerald-700' },
  legal: { label: 'Legal', bg: 'bg-purple-100', text: 'text-purple-700' },
};

// ── Props ───────────────────────────────────────────────────

type Props = {
  homeId: string;
};

// ── Main component ──────────────────────────────────────────

export default function PropertyDetail({ homeId }: Props) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const tab: PropertyTab = TAB_CONFIG.find((t) => t.key === requestedTab)?.key ?? 'units';

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState<landlord.PropertyDetail | null>(null);
  const lifetime = useRef({ active: true, generation: 0 });
  const [detailGeneration, setDetailGeneration] = useState(0);

  const loadDetail = useCallback(async () => {
    const generation = ++lifetime.current.generation;
    const current = () => lifetime.current.active && lifetime.current.generation === generation;
    if (!current()) return;
    setLoading(true); setDetail(null); setError('');
    try {
      const data = await api.landlord.getPropertyDetail(homeId);
      if (!current()) return;
      if (!data || data.home?.id !== homeId || !data.authority
        || ![data.units, data.leases, data.pending_requests, data.occupants].every(Array.isArray)) {
        throw new Error('Could not confirm this property’s details. Reopen the property to retry.');
      }
      setDetail(data); setDetailGeneration(generation);
    } catch (err: unknown) {
      if (current()) setError(extractApiError(err, 'Failed to load property details'));
    } finally {
      if (current()) setLoading(false);
    }
  }, [homeId]);

  useEffect(() => {
    const scope = lifetime.current;
    scope.active = true;
    void loadDetail();
    const changed = () => { void loadDetail(); };
    const storage = (event: StorageEvent) => {
      if (event.key === null || event.key === api.AUTH_SESSION_CHANGE_KEY) changed();
    };
    const unsubscribe = api.onTokenChange(changed);
    window.addEventListener('storage', storage);
    return () => {
      scope.active = false; ++scope.generation;
      unsubscribe(); window.removeEventListener('storage', storage);
    };
  }, [loadDetail]);
  const isCurrent = () => lifetime.current.active && lifetime.current.generation === detailGeneration
    && detail?.home.id === homeId;
  const refreshCurrent = () => { if (isCurrent()) void loadDetail(); };

  const handleTabChange = (newTab: PropertyTab) => {
    // Opening the address you're on goes back to the page's top (instrumentation-client.ts); an open tab stays put.
    if (newTab === tab) return;
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', newTab);
    router.push(`?${params.toString()}`, { scroll: false });
  };

  // Count badges
  const requestCount = detail?.pending_requests?.length ?? 0;

  // ── Loading ─────────────────────────────────────────────
  if (loading || (detail !== null && detail.home.id !== homeId)) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-6">
        <div className="flex flex-col items-center justify-center py-16">
          <div className="w-10 h-10 border-2 border-app-border border-t-primary-500 rounded-full animate-spin" />
          <p className="text-sm text-app-text-secondary mt-4">Loading property...</p>
        </div>
      </div>
    );
  }

  // ── Error ───────────────────────────────────────────────
  if (error || !detail) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-6">
        <div className="rounded-xl border border-red-200 bg-red-50 p-4">
          <p className="text-sm text-red-700">{error || 'Property not found'}</p>
          <button
            type="button"
            onClick={() => router.push('/app/landlord/properties')}
            className="mt-2 text-sm text-red-600 font-medium hover:text-red-700"
          >
            &larr; Back to properties
          </button>
        </div>
      </div>
    );
  }

  const { home, units, leases, pending_requests, occupants, authority } = detail;
  const homeNames = Object.fromEntries([home, ...units].map((item) => [item.id, item.name || 'Unnamed property']));
  const tierConfig = TIER_CONFIG[authority?.verification_tier || 'weak'] || TIER_CONFIG.weak;

  return (
    <div className="max-w-5xl mx-auto px-4 py-6">
      {/* Back + header */}
      <button
        type="button"
        onClick={() => router.push('/app/landlord/properties')}
        className="text-sm text-primary-600 hover:text-primary-700 font-medium transition-colors mb-4"
      >
        &larr; All Properties
      </button>

      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold text-app-text">{home.name || 'Unnamed Property'}</h1>
            <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium ${tierConfig.bg} ${tierConfig.text}`}>
              {tierConfig.label}
            </span>
          </div>
          {home.home_type && (
            <p className="text-sm text-app-text-secondary mt-1 capitalize">{home.home_type.replace('_', ' ')}</p>
          )}
        </div>

        {/* Summary stats */}
        <div className="flex items-center gap-4 text-sm text-app-text-secondary">
          <span>{units.length} unit{units.length === 1 ? '' : 's'}</span>
          <span>{leases.filter((l) => l.state === 'active').length} active lease{leases.filter((l) => l.state === 'active').length === 1 ? '' : 's'}</span>
          <span>{occupants.length} occupant{occupants.length === 1 ? '' : 's'}</span>
        </div>
      </div>

      {/* Tabs */}
      <div className="border-b border-app-border mb-6">
        <nav className="flex items-center gap-1 -mb-px">
          {TAB_CONFIG.map((t) => {
            const isActive = tab === t.key;
            const badge = t.key === 'requests' && requestCount > 0 ? requestCount : null;

            return (
              <button
                key={t.key}
                type="button"
                onClick={() => handleTabChange(t.key)}
                className={`relative px-4 py-3 text-sm font-medium transition-colors ${
                  isActive
                    ? 'text-app-text border-b-2 border-gray-900'
                    : 'text-app-text-secondary hover:text-app-text-strong'
                }`}
              >
                {t.label}
                {badge !== null && (
                  <span className="ml-1.5 inline-flex items-center justify-center w-5 h-5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-700">
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Tab content */}
      <div key={detailGeneration} className="animate-fade-in">
        {tab === 'units' && (
          <UnitsTab
            homeId={homeId}
            actorId={detail.actor_id}
            authorityId={authority?.id || ''}
            units={units}
            leases={leases}
            occupants={occupants}
            onRefresh={refreshCurrent}
            isCurrent={isCurrent}
          />
        )}
        {tab === 'requests' && (
          <RequestsTab
            homeId={homeId}
            homeNames={homeNames}
            authorityId={authority?.id || ''}
            requests={pending_requests as landlord.TenantRequest[]}
            onRefresh={refreshCurrent}
            isCurrent={isCurrent}
          />
        )}
        {tab === 'leases' && (
          <LeasesTab
            homeId={homeId}
            homeNames={homeNames}
            leases={leases}
            onRefresh={refreshCurrent}
            isCurrent={isCurrent}
          />
        )}
      </div>
    </div>
  );
}
