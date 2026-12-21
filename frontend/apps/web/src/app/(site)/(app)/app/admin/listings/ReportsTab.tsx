'use client';

import { useCallback, useEffect, useState } from 'react';
import * as api from '@pantopus/api';
import { formatTimeAgo } from '@pantopus/ui-utils';
import { toast } from '@/components/ui/toast-store';
import CorrectionForm from './CorrectionForm';
import { Badge, buttonClass, CorrectionSummary, Empty, errorOf, ListingSummary, Loading, StatusChips } from './shared';

type Report = api.admin.ListingReport;
type Status = api.admin.ListingReportStatus;

const KINDS: Record<api.admin.ListingReportKind, string> = {
  closed: 'Closed',
  wrong_place: 'Wrong place',
  not_a_business: 'Not a business',
  duplicate: 'Duplicate',
  remove_my_listing: 'Owner asks to remove it',
  other: 'Something else',
};
// Accepting one of these takes the listing off the map (backend/services/businessMap/exclusions.js HIDING_KINDS).
const HIDES = new Set(['closed', 'not_a_business', 'duplicate', 'remove_my_listing']);
const STATUSES: { key: Status; label: string }[] = [
  { key: 'open', label: 'To review' },
  { key: 'accepted', label: 'Accepted' },
  { key: 'rejected', label: 'Rejected' },
];
const EMPTY: Record<Status, [string, string]> = {
  open: ['All caught up!', 'No reports to review'],
  accepted: ['Nothing here yet', 'No accepted reports'],
  rejected: ['Nothing here yet', 'No rejected reports'],
};

function outcomeLine(report: Report) {
  if (report.status === 'rejected') return 'Rejected';
  if (HIDES.has(report.kind)) return 'Off the map';
  return report.override ? 'Corrected' : 'Handled';
}

export default function ReportsTab({ refresh, onDenied, onCount }: {
  refresh: number;
  onDenied: () => void;
  onCount: (n: number) => void;
}) {
  const [status, setStatus] = useState<Status>('open');
  const [reports, setReports] = useState<Report[]>([]);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState<string | null>(null);
  const [correcting, setCorrecting] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { reports: rows } = await api.admin.getListingReports(status);
      setReports(rows || []);
      if (status === 'open') onCount((rows || []).length);
    } catch (err) {
      const { status: code, message } = errorOf(err, 'Failed to load reports');
      if (code === 403) onDenied();
      else toast.error(message);
    }
  }, [status, onCount, onDenied]);

  useEffect(() => {
    setLoading(true);
    setCorrecting(null);
    load().finally(() => setLoading(false));
  }, [load, refresh]);

  const decide = async (report: Report, action: () => Promise<unknown>, done: string) => {
    if (acting) return;
    setActing(report.id);
    try {
      await action();
      toast.success(done);
    } catch (err) {
      toast.error(errorOf(err, 'Failed to update the report').message);
    } finally {
      setActing(null);
      await load();
    }
  };

  return (
    <>
      <StatusChips value={status} options={STATUSES} onChange={setStatus} />
      {loading ? <Loading /> : reports.length === 0 ? <Empty title={EMPTY[status][0]} body={EMPTY[status][1]} /> : (
        <ul className="space-y-3" data-testid="admin-listing-reports">
          {reports.map((report) => {
            const busy = acting === report.id;
            const fromWebsite = report.override?.source === 'website_verified';
            const waiting = report.status === 'open' && report.override;
            return (
              <li key={report.id} className="rounded-xl border border-app-border bg-app-surface p-4">
                <div className="flex flex-wrap items-center gap-2 mb-2">
                  {fromWebsite && !report.reporter_user_id
                    ? <Badge tone="violet">Its website says otherwise</Badge>
                    : <Badge tone={HIDES.has(report.kind) ? 'red' : 'amber'}>{KINDS[report.kind] || report.kind}</Badge>}
                  <span className="text-xs text-app-text-muted ml-auto">{formatTimeAgo(report.created_at)}</span>
                </div>
                <ListingSummary listing={report.listing} id={report.pantopus_id} />
                {report.note && (
                  <p className="mt-2 text-sm text-app-text whitespace-pre-wrap break-words rounded-lg bg-app-surface-sunken px-3 py-2">{report.note}</p>
                )}
                {report.override && (
                  <CorrectionSummary override={report.override} label={waiting ? 'Proposed correction' : 'Corrected to'} />
                )}
                {correcting === report.id ? (
                  <CorrectionForm
                    listing={report.listing}
                    override={report.override ? { ...report.override, note: null } : null}
                    submitLabel="Accept and correct"
                    onCancel={() => setCorrecting(null)}
                    onSubmit={async (correction) => {
                      await api.admin.acceptListingReport(report.id, correction);
                      toast.success('Corrected on the map');
                      await load();
                    }}
                  />
                ) : report.status === 'open' ? (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {waiting && (
                      <button type="button" className={buttonClass.primary} disabled={busy} onClick={() => decide(report, () => api.admin.acceptListingReport(report.id), 'Corrected on the map')}>
                        Use this correction
                      </button>
                    )}
                    {HIDES.has(report.kind) ? (
                      <button type="button" className={buttonClass.danger} disabled={busy} onClick={() => decide(report, () => api.admin.acceptListingReport(report.id), 'Taken off the map')}>
                        Take it off the map
                      </button>
                    ) : (
                      <button type="button" className={waiting ? buttonClass.plain : buttonClass.primary} disabled={busy} onClick={() => setCorrecting(report.id)}>
                        {waiting ? 'Change it first' : 'Correct the listing'}
                      </button>
                    )}
                    {report.kind === 'other' && !waiting && (
                      <button type="button" className={buttonClass.plain} disabled={busy} onClick={() => decide(report, () => api.admin.acceptListingReport(report.id), 'Marked handled')}>
                        Mark handled
                      </button>
                    )}
                    <button type="button" className={buttonClass.quiet} disabled={busy} onClick={() => decide(report, () => api.admin.rejectListingReport(report.id), 'Rejected')}>
                      Reject
                    </button>
                  </div>
                ) : (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="text-xs text-app-text-muted">
                      {outcomeLine(report)}{report.reviewed_at ? ` ${formatTimeAgo(report.reviewed_at)}` : ''}
                    </span>
                    <button type="button" className={buttonClass.quiet} disabled={busy} onClick={() => decide(report, () => api.admin.reopenListingReport(report.id), 'Undone: it waits for review again')}>
                      Undo
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
