'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Info, Store } from 'lucide-react';
import * as api from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { toast } from '@/components/ui/toast-store';
import { apiError } from '@/components/money/money';

function monthText(month: string | null) {
  if (!month) return '';
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}
function dayText(at: string) {
  return new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/**
 * Businesses that know me (board U1): every business that keeps a record of the person, and "Hide me from this
 * business". Hiding takes them off its customer list; Pantopus keeps a private note that they met, so the business is
 * never charged twice for finding them (decision S5).
 */
export default function KnownBusinessesPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data, error, isLoading } = useQuery({ queryKey: ['my-businesses'], queryFn: () => api.businessMoney.getMyBusinesses(), retry: false });
  const [picked, setPicked] = useState<api.businessMoney.KnownBusiness | null>(null);
  const [busy, setBusy] = useState(false);

  const hide = async () => {
    if (!picked) return;
    setBusy(true);
    try {
      const r = await api.businessMoney.hideMeFrom(picked.business_user_id);
      toast.success(r.text);
      setPicked(null);
      await queryClient.invalidateQueries({ queryKey: ['my-businesses'] });
    } catch (e) {
      toast.error(apiError(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-app">
      <div className="mx-auto max-w-2xl px-4 py-6">
        <div className="mb-4 flex items-center gap-3">
          <button aria-label="Back" onClick={() => router.back()} className="rounded-lg p-1.5 hover:bg-surface-muted"><ArrowLeft className="h-5 w-5 text-app" /></button>
          <h1 className="text-xl font-bold text-app">Businesses that know me</h1>
        </div>
        {isLoading && <p className="text-sm text-app-secondary">Loading…</p>}
        {error && <p role="alert" className="text-sm text-red-600">{apiError(error).message}</p>}
        {data && (
          <>
            <p className="mb-4 text-sm text-app-secondary">{data.note}</p>
            <ul className="divide-y divide-app rounded-2xl border border-app bg-surface">
              {data.businesses.map((b) => (
                <li key={b.business_user_id} className={`flex items-center gap-3 px-4 py-3 ${b.hidden_at ? 'opacity-60' : ''}`}>
                  {b.logo_url
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={b.logo_url} alt="" className="h-11 w-11 rounded-xl object-cover" />
                    : <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-violet-100"><Store className="h-5 w-5 text-violet-600" aria-hidden /></span>}
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-app">{b.business_name}</p>
                    <p className="text-sm text-app-secondary">
                      {b.hidden_at ? `Hidden on ${dayText(b.hidden_at)}. It no longer sees you.` : `Since ${monthText(b.first_met)} · ${b.paid_count} paid`}
                    </p>
                  </div>
                  {b.hidden_at
                    ? <span className="rounded-full bg-surface-muted px-2.5 py-1 text-xs font-medium text-app-secondary">Hidden</span>
                    : <button type="button" onClick={() => setPicked(b)} className="rounded-lg border border-app px-3 py-1.5 text-sm font-semibold text-app hover:bg-surface-muted">Hide me</button>}
                </li>
              ))}
              {data.businesses.length === 0 && <li className="px-4 py-6 text-center text-sm text-app-secondary">No business keeps a record of you.</li>}
            </ul>
          </>
        )}
      </div>
      <BottomSheet open={Boolean(picked)} onClose={() => setPicked(null)} title={picked?.business_name}
        subhead={picked ? `Knows you as ${picked.knows_you_as || 'you'} · since ${monthText(picked.first_met)}` : undefined}
        footer={(
          <div className="space-y-2">
            <button type="button" disabled={busy} onClick={() => void hide()} className="h-12 w-full rounded-xl bg-primary-600 font-semibold text-white hover:bg-primary-700 disabled:opacity-50">
              {busy ? 'Hiding…' : 'Hide me from this business'}
            </button>
            <button type="button" onClick={() => setPicked(null)} className="h-11 w-full font-semibold text-primary-700">Not now</button>
          </div>
        )}>
        <ul className="space-y-3 text-sm text-app">
          <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden />You leave its customer list. It can&apos;t see what you bought any more.</li>
          <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden />Your receipts and your messages with it stay where they are.</li>
          <li className="flex gap-2"><Info className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden />Pantopus keeps a private note that you two have met, so the business is never charged twice for finding you.</li>
        </ul>
      </BottomSheet>
    </div>
  );
}
