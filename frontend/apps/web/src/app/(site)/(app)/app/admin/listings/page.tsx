'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, RefreshCw, ShieldAlert } from 'lucide-react';
import { getAuthToken } from '@pantopus/api';
import CorrectionsTab from './CorrectionsTab';
import ReportsTab from './ReportsTab';
import SuggestedTab from './SuggestedTab';

type Tab = 'reports' | 'suggested' | 'corrections';
const TABS: { key: Tab; label: string }[] = [
  { key: 'reports', label: 'Reports' },
  { key: 'suggested', label: 'Suggested' },
  { key: 'corrections', label: 'Corrections' },
];
const isTab = (value: string | null): value is Tab => TABS.some((tab) => tab.key === value);

/**
 * The business map's review queue (/api/admin/business-listing-*): reports about a listing, businesses people say are
 * missing, and the corrections that are live. Everything here shows on the map within a second of the decision.
 */
export default function AdminListingsPage() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('reports');
  const [counts, setCounts] = useState<Partial<Record<Tab, number>>>({});
  const [refresh, setRefresh] = useState(0);
  // Opened from the alert email's link, "back" could leave the app, so a non-admin sees a message here.
  const [denied, setDenied] = useState(false);

  useEffect(() => { if (!getAuthToken()) router.push('/login'); }, [router]);
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('tab');
    if (isTab(asked)) setTab(asked);
  }, []);

  const choose = (next: Tab) => {
    setTab(next);
    router.replace(next === 'reports' ? '/app/admin/listings' : `/app/admin/listings?tab=${next}`, { scroll: false });
  };
  const onDenied = useCallback(() => setDenied(true), []);
  const countReports = useCallback((n: number) => setCounts((c) => ({ ...c, reports: n })), []);
  const countSuggested = useCallback((n: number) => setCounts((c) => ({ ...c, suggested: n })), []);

  return (
    <div className="min-h-screen bg-app-surface">
      <div className="flex items-center gap-3 px-4 py-3 border-b border-app-border bg-app-surface">
        <button onClick={() => router.back()} className="p-1.5 hover:bg-app-hover rounded-lg transition" aria-label="Back"><ArrowLeft className="w-5 h-5 text-app-text" /></button>
        <h1 className="text-xl font-bold text-app-text flex-1">Business listings</h1>
        {!denied && (
          <button onClick={() => setRefresh((n) => n + 1)} className="p-1.5 hover:bg-app-hover rounded-lg transition" aria-label="Refresh">
            <RefreshCw className="w-4.5 h-4.5 text-app-text-secondary" />
          </button>
        )}
      </div>

      <div className="max-w-3xl mx-auto p-4">
        {denied ? (
          <div className="flex flex-col items-center justify-center py-24 text-center" data-testid="admin-listings-denied">
            <ShieldAlert className="w-14 h-14 text-app-text-muted mb-4" />
            <p className="text-lg font-semibold text-app-text">Admins only</p>
            <p className="text-sm text-app-text-secondary mt-1">You do not have admin access.</p>
            <Link href="/app" className="mt-4 px-4 py-2 rounded-lg text-sm font-medium border border-app-border text-app-text hover:bg-app-hover transition">
              Back to Pantopus
            </Link>
          </div>
        ) : (
          <>
            <div className="flex gap-2 mb-4" role="tablist">
              {TABS.map(({ key, label }) => (
                <button
                  key={key}
                  role="tab"
                  aria-selected={tab === key}
                  onClick={() => choose(key)}
                  className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${tab === key ? 'bg-violet-600 text-white' : 'text-app-text-secondary hover:bg-app-hover'}`}
                >
                  {label}{counts[key] ? ` (${counts[key]})` : ''}
                </button>
              ))}
            </div>
            {tab === 'reports' && <ReportsTab refresh={refresh} onDenied={onDenied} onCount={countReports} />}
            {tab === 'suggested' && <SuggestedTab refresh={refresh} onDenied={onDenied} onCount={countSuggested} />}
            {tab === 'corrections' && <CorrectionsTab refresh={refresh} onDenied={onDenied} />}
          </>
        )}
      </div>
    </div>
  );
}
