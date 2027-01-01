'use client';

import { useCallback, useEffect, useState } from 'react';
import * as api from '@pantopus/api';
import { formatTimeAgo } from '@pantopus/ui-utils';
import { GROUPS } from '@/components/businessMap/groups';
import { toast } from '@/components/ui/toast-store';
import { addressLine, buttonClass, Empty, errorOf, Loading, mapHref, phoneLine, StatusChips } from './shared';

type Submission = api.admin.ListingSubmission;
type Status = 'open' | 'approved' | 'rejected';

const STATUSES: { key: Status; label: string }[] = [
  { key: 'open', label: 'To review' },
  { key: 'approved', label: 'On the map' },
  { key: 'rejected', label: 'Rejected' },
];
const EMPTY: Record<Status, [string, string]> = {
  open: ['All caught up!', 'No suggested businesses to review'],
  approved: ['Nothing here yet', 'No suggested business is on the map'],
  rejected: ['Nothing here yet', 'No rejected suggestions'],
};
const groupLabel = (key: string) => GROUPS.find((g) => g.key === key)?.label || 'Business';

/** Businesses people say are missing. Each was already checked: not a PO box, not a home, not already listed. */
export default function SuggestedTab({ refresh, onDenied, onCount }: {
  refresh: number;
  onDenied: () => void;
  onCount: (n: number) => void;
}) {
  const [status, setStatus] = useState<Status>('open');
  const [rows, setRows] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { submissions } = await api.admin.getListingSubmissions(status);
      setRows(submissions || []);
      if (status === 'open') onCount((submissions || []).length);
    } catch (err) {
      const { status: code, message } = errorOf(err, 'Failed to load suggestions');
      if (code === 403) onDenied();
      else toast.error(message);
    }
  }, [status, onCount, onDenied]);

  useEffect(() => {
    setLoading(true);
    load().finally(() => setLoading(false));
  }, [load, refresh]);

  const decide = async (row: Submission, action: () => Promise<unknown>, done: string) => {
    if (acting) return;
    setActing(row.id);
    try {
      await action();
      toast.success(done);
    } catch (err) {
      toast.error(errorOf(err, 'Failed to update the suggestion').message);
    } finally {
      setActing(null);
      await load();
    }
  };

  return (
    <>
      <StatusChips value={status} options={STATUSES} onChange={setStatus} />
      {loading ? <Loading /> : rows.length === 0 ? <Empty title={EMPTY[status][0]} body={EMPTY[status][1]} /> : (
        <ul className="space-y-3" data-testid="admin-listing-submissions">
          {rows.map((row) => (
            <li key={row.id} className="rounded-xl border border-app-border bg-app-surface p-4">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="text-sm font-semibold text-app-text">{row.name}</p>
                  <p className="text-sm text-app-text-secondary">{[row.category || groupLabel(row.category_group), addressLine(row)].join(' · ')}</p>
                  <p className="text-xs text-app-text-muted break-words">
                    {phoneLine(row.phone_e164) ? `${phoneLine(row.phone_e164)} · ` : ''}
                    {row.website ? <><a href={row.website} target="_blank" rel="noopener noreferrer" className="underline hover:text-app-text">Website</a>{' · '}</> : null}
                    <a href={mapHref(row.lat, row.lng)} target="_blank" rel="noopener noreferrer" className="underline hover:text-app-text">See its pin</a>
                  </p>
                </div>
                <span className="text-xs text-app-text-muted shrink-0">{formatTimeAgo(row.created_at)}</span>
              </div>
              {row.note && <p className="mt-2 text-sm text-app-text whitespace-pre-wrap break-words rounded-lg bg-app-surface-sunken px-3 py-2">{row.note}</p>}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {status === 'open' && (
                  <>
                    <button type="button" className={buttonClass.primary} disabled={acting === row.id} onClick={() => decide(row, () => api.admin.approveListingSubmission(row.id), 'It’s on the map')}>
                      Put it on the map
                    </button>
                    <button type="button" className={buttonClass.quiet} disabled={acting === row.id} onClick={() => decide(row, () => api.admin.rejectListingSubmission(row.id), 'Rejected')}>
                      Reject
                    </button>
                  </>
                )}
                {status === 'approved' && (
                  <button type="button" className={buttonClass.plain} disabled={acting === row.id} onClick={() => decide(row, () => api.admin.rejectListingSubmission(row.id), 'Taken off the map')}>
                    Take it off the map
                  </button>
                )}
                {status !== 'open' && row.reviewed_at && <span className="text-xs text-app-text-muted">Decided {formatTimeAgo(row.reviewed_at)}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
