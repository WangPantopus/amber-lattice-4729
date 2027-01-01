'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, CheckCircle, Flag, RefreshCw, ShieldAlert } from 'lucide-react';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { formatTimeAgo } from '@pantopus/ui-utils';
import { toast } from '@/components/ui/toast-store';
import { confirmStore } from '@/components/ui/confirm-store';
import ReportedCard from './ReportedCard';

type AdminReport = api.admin.AdminReport;
type ReportStatus = api.admin.ReportStatus;
type ReportPerson = api.admin.ReportPerson;

const KIND_LABELS: Record<string, string> = { user: 'Person', post: 'Post', reply: 'Reply', gig: 'Task', listing: 'Item for sale', train: 'Support Train', message: 'Message between homes' };
const REASON_LABELS: Record<string, string> = {
  spam: 'Spam',
  harassment: 'Harassment',
  inappropriate: 'Inappropriate',
  misinformation: 'Misinformation',
  safety: 'Safety',
  scam: 'Scam',
  prohibited: 'Prohibited',
  counterfeit: 'Counterfeit',
  other: 'Other',
};
const TABS: { status: ReportStatus; label: string }[] = [
  { status: 'pending', label: 'To review' },
  { status: 'resolved', label: 'Resolved' },
  { status: 'dismissed', label: 'Dismissed' },
];

function personLabel(p: ReportPerson | null | undefined) {
  if (!p) return 'Unknown account';
  if (p.name && p.username) return `${p.name} (@${p.username})`;
  return p.name || (p.username ? `@${p.username}` : 'Unnamed account');
}

/** The post or reply was deleted since; the report itself says what it was about. */
const isDeleted = (report: AdminReport) => (report.target as { deleted?: boolean } | null)?.deleted === true;

function targetHref(report: AdminReport): string | null {
  if (report.kind === 'message') return null;
  if (report.kind === 'post') return isDeleted(report) ? null : `/app/feed/post/${report.target_id}`;
  if (report.kind === 'reply') {
    const post = (report.target as { post?: { id: string; missing?: boolean } } | null)?.post;
    return post && !post.missing ? `/app/feed/post/${post.id}` : null;
  }
  if (report.kind === 'gig') return `/app/gigs/${report.target_id}`;
  if (report.kind === 'train') return (report.target as { status?: string } | null)?.status === 'taken down' ? null : `/app/support-trains/${report.target_id}`;
  if (report.kind === 'listing') return !report.target_id || (report.target as { status?: string } | null)?.status === 'taken down' ? null : `/app/marketplace/${report.target_id}`;
  const username = (report.target as ReportPerson | null)?.username;
  return username ? `/${username}` : null;
}

// A post or reply under a made-up name shows the name, never the person behind it.
function writerLabel(t: Record<string, any>, by: ReportPerson | null | undefined) {
  return t.made_up_name ? `${t.made_up_name} (made-up name)` : personLabel(by);
}

const REPLY_STATE_LABELS: Record<string, string> = { held: 'hidden until reviewed', removed: 'removed' };

function TargetSummary({ report }: { report: AdminReport }) {
  const t = report.target as Record<string, any> | null;
  if (!t) return <p className="text-sm text-app-text-secondary">This {(KIND_LABELS[report.kind] || 'item').toLowerCase()} no longer exists.</p>;
  if (report.kind === 'user' && report.review) {
    return (
      <div className="space-y-1">
        <p className="text-sm text-app-text whitespace-pre-wrap line-clamp-6">{report.review.comment || 'A review without words.'}</p>
        <p className="text-xs text-app-text-muted">
          {report.review.rating} of 5 stars{report.review.of ? `, for ${personLabel(report.review.of)}` : ''} · Written by {personLabel(t as ReportPerson)}
        </p>
      </div>
    );
  }
  if (report.kind === 'user') return <p className="text-sm font-medium text-app-text">{personLabel(t as ReportPerson)}</p>;
  // 90 days after it was closed a report keeps neither the words nor the person (backend/jobs/closedReportsCleanup.js).
  const deleted = t.deleted || (report.kind === 'listing' && !report.target_id);
  if (deleted && !t.title && !t.excerpt && !t.made_up_name && !t.author && !t.seller) {
    return <p className="text-sm text-app-text-secondary">Deleted since. What it said was kept until 90 days after this report was closed.</p>;
  }
  if (report.kind === 'reply') {
    const post = t.post as { title: string | null; excerpt: string; archived: boolean; missing?: boolean } | undefined;
    return (
      <div className="space-y-1">
        {t.excerpt && <p className="text-sm text-app-text line-clamp-3">{t.excerpt}</p>}
        <p className="text-xs text-app-text-muted">
          Replied by {writerLabel(t, t.author)}
          {t.deleted ? ' · deleted since' : ''}
          {REPLY_STATE_LABELS[t.moderation_state] ? ` · ${REPLY_STATE_LABELS[t.moderation_state]}` : ''}
        </p>
        {post && !post.missing && (
          <p className="text-xs text-app-text-secondary line-clamp-2">
            On the post: {post.title ? String(post.title).replace(/_/g, ' ') : post.excerpt}
            {post.archived ? ' · archived' : ''}
          </p>
        )}
      </div>
    );
  }
  const by = report.kind === 'gig' ? t.poster : report.kind === 'listing' ? t.seller : t.author;
  return (
    <div className="space-y-1">
      {t.title && <p className="text-sm font-medium text-app-text">{['listing', 'train'].includes(report.kind) ? t.title : String(t.title).replace(/_/g, ' ')}</p>}
      {t.excerpt && <p className="text-sm text-app-text-secondary line-clamp-3">{t.excerpt}</p>}
      <p className="text-xs text-app-text-muted">
        {report.kind === 'message' ? 'Sent by ' : 'Posted by '}{writerLabel(t, by)}
        {t.archived ? ' · archived' : ''}
        {t.deleted ? ' · deleted since' : ''}
        {t.status ? ` · ${report.kind === 'listing' && !report.target_id ? 'deleted by its seller since' : String(t.status).replace(/_/g, ' ')}` : ''}
      </p>
    </div>
  );
}

export default function AdminReportsPage() {
  const router = useRouter();
  const [status, setStatus] = useState<ReportStatus>('pending');
  const [reports, setReports] = useState<AdminReport[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState<string | null>(null);
  // "Report this card": the one report whose card is open (each opening is logged on the server).
  const [cardOpen, setCardOpen] = useState<string | null>(null);
  // Opened from the alert email's link, "back" could leave the app, so a non-admin sees a message here.
  const [denied, setDenied] = useState(false);

  useEffect(() => { if (!getAuthToken()) router.push('/login'); }, [router]);

  const fetchReports = useCallback(async () => {
    try {
      const result = await api.admin.getReports(status);
      setReports(result.reports || []);
      setTotal(result.total || 0);
    } catch (err: any) {
      if (err?.statusCode === 403 || err?.status === 403) {
        setDenied(true);
        return;
      }
      toast.error('Failed to load reports');
    }
  }, [status]);

  useEffect(() => {
    setLoading(true);
    fetchReports().finally(() => setLoading(false));
  }, [fetchReports]);

  const closeReport = async (report: AdminReport, outcome: 'resolved' | 'dismissed') => {
    if (acting) return;
    setActing(`${report.kind}:${report.id}`);
    try {
      await api.admin.resolveReport(report.kind, report.id, outcome);
      toast.success(outcome === 'resolved' ? 'Marked resolved' : 'Dismissed');
      setReports((list) => list.filter((r) => !(r.kind === report.kind && r.id === report.id)));
      setTotal((n) => Math.max(0, n - 1));
    } catch (err: any) {
      toast.error(err?.message || 'Failed to update the report');
      fetchReports();
    } finally {
      setActing(null);
    }
  };

  const removePost = async (report: AdminReport) => {
    if (acting) return;
    const confirmed = await confirmStore.open({
      title: 'Remove this post?',
      description: 'Only its author will still see it, and they can’t restore it. Every open report on it is closed.',
      confirmLabel: 'Remove post',
      variant: 'destructive',
    });
    if (!confirmed) return;
    setActing(`${report.kind}:${report.id}`);
    try {
      await api.admin.removeReportedPost(report.id);
      toast.success('Post removed');
      fetchReports();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to remove the post');
      fetchReports();
    } finally {
      setActing(null);
    }
  };

  const removeReply = async (report: AdminReport) => {
    if (acting) return;
    const confirmed = await confirmStore.open({
      title: 'Remove this reply?',
      description: 'Others will no longer see it, and its writer is told it was removed. Every open report on it is closed.',
      confirmLabel: 'Remove reply',
      variant: 'destructive',
    });
    if (!confirmed) return;
    setActing(`${report.kind}:${report.id}`);
    try {
      await api.admin.removeReportedReply(report.id);
      toast.success('Reply removed');
      fetchReports();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to remove the reply');
      fetchReports();
    } finally {
      setActing(null);
    }
  };

  const removeListing = async (report: AdminReport) => {
    if (acting) return;
    const confirmed = await confirmStore.open({
      title: 'Take this item down?',
      description: ['sold', 'traded'].includes((report.target as { status?: string } | null)?.status ?? '')
        ? 'It was sold already, and that sale stands: money goes back only through Handovers or Refunds. Its page closes for everybody but the two people, and it can’t go on sale again. The seller is told, and every open report on it is closed.'
        : 'It goes off sale and only its seller still sees it, who is told and can’t put it back. A sale that is under way ends, and a card that is held is let go. Every open report on it is closed.',
      confirmLabel: 'Take it down',
      variant: 'destructive',
    });
    if (!confirmed) return;
    setActing(`${report.kind}:${report.id}`);
    try {
      const result = await api.admin.removeReportedListing(report.id);
      toast.success(result.removed ? 'Item taken down' : 'The item was already gone; report closed');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to take the item down');
    } finally {
      fetchReports();
      setActing(null);
    }
  };

  const removeTrain = async (report: AdminReport) => {
    if (acting) return;
    const confirmed = await confirmStore.open({
      title: 'Take this Support Train down?',
      description: `It ends for good, and only its organizer, the person it is for and whoever signed up still see it. Those with a day ahead read that they aren’t needed, and every open report on it is closed.${(report.target as { gifts?: boolean } | null)?.gifts ? ' Money that was given stays given: it goes back only through Refunds.' : ''}`,
      confirmLabel: 'Take it down',
      variant: 'destructive',
    });
    if (!confirmed) return;
    setActing(`${report.kind}:${report.id}`);
    try {
      const result = await api.admin.removeReportedTrain(report.id);
      toast.success(result.removed ? 'Support Train taken down' : 'It was already gone; report closed');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to take it down');
    } finally {
      fetchReports();
      setActing(null);
    }
  };

  const removeReview = async (report: AdminReport) => {
    if (acting) return;
    const confirmed = await confirmStore.open({
      title: 'Remove this review?',
      description: 'It is deleted for good, with no undo, and its writer can’t review that business again. They are told, the rating changes at once, and every open report on it is closed.',
      confirmLabel: 'Remove review',
      variant: 'destructive',
    });
    if (!confirmed) return;
    setActing(`${report.kind}:${report.id}`);
    try {
      await api.admin.removeReportedReview(report.id);
      toast.success('Review removed');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to remove the review');
    } finally {
      fetchReports();
      setActing(null);
    }
  };

  return (
    <div className="min-h-screen bg-app-surface">
      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-app-border bg-app-surface">
        <button onClick={() => router.back()} className="p-1.5 hover:bg-app-hover rounded-lg transition" aria-label="Back"><ArrowLeft className="w-5 h-5 text-app-text" /></button>
        <h1 className="text-xl font-bold text-app-text flex-1">Reports</h1>
        {status === 'pending' && !denied && (
          <span className="bg-violet-600 text-white text-xs font-bold px-2.5 py-1 rounded-full min-w-[24px] text-center" data-testid="admin-reports-count">{total}</span>
        )}
        <button onClick={() => { setLoading(true); fetchReports().finally(() => setLoading(false)); }} className="p-1.5 hover:bg-app-hover rounded-lg transition" aria-label="Refresh">
          <RefreshCw className={`w-4.5 h-4.5 text-app-text-secondary ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="max-w-3xl mx-auto p-4">
        <div className={`flex gap-2 mb-4 ${denied ? 'hidden' : ''}`} role="tablist">
          {TABS.map((tab) => (
            <button
              key={tab.status}
              role="tab"
              aria-selected={status === tab.status}
              onClick={() => setStatus(tab.status)}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${status === tab.status ? 'bg-violet-600 text-white' : 'text-app-text-secondary hover:bg-app-hover'}`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {denied ? (
          <div className="flex flex-col items-center justify-center py-24 text-center" data-testid="admin-reports-denied">
            <ShieldAlert className="w-14 h-14 text-app-text-muted mb-4" />
            <p className="text-lg font-semibold text-app-text">Admins only</p>
            <p className="text-sm text-app-text-secondary mt-1">You do not have admin access.</p>
            <Link href="/app" className="mt-4 px-4 py-2 rounded-lg text-sm font-medium border border-app-border text-app-text hover:bg-app-hover transition">
              Back to Pantopus
            </Link>
          </div>
        ) : loading ? (
          <div className="flex items-center justify-center py-24"><div className="animate-spin h-8 w-8 border-2 border-violet-600 border-t-transparent rounded-full" /></div>
        ) : reports.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-24">
            <CheckCircle className="w-14 h-14 text-emerald-500 mb-4" />
            <p className="text-lg font-semibold text-app-text">{status === 'pending' ? 'All caught up!' : 'Nothing here yet'}</p>
            <p className="text-sm text-app-text-secondary mt-1">{status === 'pending' ? 'No reports to review' : `No ${status} reports`}</p>
          </div>
        ) : (
          <ul className="space-y-3" data-testid="admin-reports-list">
            {reports.map((report) => {
              const key = `${report.kind}:${report.id}`;
              const href = targetHref(report);
              return (
                <li key={key} className="rounded-xl border border-app-border bg-app-surface p-4">
                  <div className="flex flex-wrap items-center gap-2 mb-2">
                    <span className="text-[10px] font-semibold uppercase px-2 py-1 rounded bg-slate-100 text-slate-700">{report.review ? 'Review' : KIND_LABELS[report.kind] || report.kind}</span>
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase px-2 py-1 rounded bg-red-50 text-red-700">
                      <Flag className="w-3 h-3" />{REASON_LABELS[report.reason] || report.reason}
                    </span>
                    {report.shared_card ? (
                      <span className="text-[10px] font-semibold uppercase px-2 py-1 rounded bg-amber-50 text-amber-800">Shares a card</span>
                    ) : null}
                    <span className="text-xs text-app-text-muted ml-auto">{formatTimeAgo(report.created_at)}</span>
                  </div>
                  <TargetSummary report={report} />
                  {report.when_reported && (
                    <p className="mt-2 text-sm text-app-text whitespace-pre-wrap break-words rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 dark:border-amber-800 dark:bg-amber-950/30" data-testid="admin-report-before">
                      <span className="font-medium">When it was reported: </span>
                      {[report.when_reported.title, report.when_reported.words].filter(Boolean).join('\n') || 'no words'}
                    </p>
                  )}
                  {report.details && (
                    <p className="mt-2 text-sm text-app-text whitespace-pre-wrap rounded-lg bg-app-surface-sunken px-3 py-2">{report.details}</p>
                  )}
                  <p className="mt-2 text-xs text-app-text-muted">Reported by {personLabel(report.reporter)}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {report.shared_card ? (
                      <button
                        type="button"
                        onClick={() => setCardOpen((open) => (open === report.id ? null : report.id))}
                        aria-expanded={cardOpen === report.id}
                        data-testid="admin-open-reported-card"
                        className="px-3 py-1.5 rounded-lg text-sm font-medium border border-app-border text-app-text hover:bg-app-hover transition"
                      >
                        {cardOpen === report.id ? 'Close the card' : 'Open the card'}
                      </button>
                    ) : null}
                    {href && (
                      <Link href={href} className="px-3 py-1.5 rounded-lg text-sm font-medium border border-app-border text-app-text hover:bg-app-hover transition">
                        Open {report.kind === 'reply' ? 'post' : (KIND_LABELS[report.kind] || 'item').toLowerCase()}
                      </Link>
                    )}
                    {status === 'pending' && !report.closable && (
                      <span className="text-xs text-app-text-muted">Reports on messages between homes can’t be closed here yet.</span>
                    )}
                    {status === 'pending' && report.closable && (
                      <>
                        {report.kind === 'post' && !isDeleted(report) && (
                          <button
                            onClick={() => removePost(report)}
                            disabled={acting === key}
                            className="px-3 py-1.5 rounded-lg text-sm font-semibold bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 transition"
                          >
                            Remove post
                          </button>
                        )}
                        {report.kind === 'listing' && report.target && report.target_id && (report.target as { status?: string }).status !== 'taken down' && (
                          <button
                            onClick={() => removeListing(report)}
                            disabled={acting === key}
                            className="px-3 py-1.5 rounded-lg text-sm font-semibold bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 transition"
                          >
                            Take it down
                          </button>
                        )}
                        {report.kind === 'train' && report.target && (report.target as { status?: string }).status !== 'taken down' && (
                          <button
                            onClick={() => removeTrain(report)}
                            disabled={acting === key}
                            className="px-3 py-1.5 rounded-lg text-sm font-semibold bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 transition"
                          >
                            Take it down
                          </button>
                        )}
                        {report.kind === 'user' && report.review && (
                          <button
                            onClick={() => removeReview(report)}
                            disabled={acting === key}
                            className="px-3 py-1.5 rounded-lg text-sm font-semibold bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 transition"
                          >
                            Remove review
                          </button>
                        )}
                        {report.kind === 'reply' && !isDeleted(report) && (report.target as { moderation_state?: string } | null)?.moderation_state !== 'removed' && (
                          <button
                            onClick={() => removeReply(report)}
                            disabled={acting === key}
                            className="px-3 py-1.5 rounded-lg text-sm font-semibold bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 transition"
                          >
                            Remove reply
                          </button>
                        )}
                        <button
                          onClick={() => closeReport(report, 'resolved')}
                          disabled={acting === key}
                          className="px-3 py-1.5 rounded-lg text-sm font-semibold bg-violet-600 text-white hover:bg-violet-700 disabled:opacity-50 transition"
                        >
                          Resolved
                        </button>
                        <button
                          onClick={() => closeReport(report, 'dismissed')}
                          disabled={acting === key}
                          className="px-3 py-1.5 rounded-lg text-sm font-medium text-app-text-secondary hover:bg-app-hover disabled:opacity-50 transition"
                        >
                          Dismiss
                        </button>
                      </>
                    )}
                    {status !== 'pending' && report.resolved_at && (
                      <span className="text-xs text-app-text-muted">Closed {formatTimeAgo(report.resolved_at)}</span>
                    )}
                  </div>
                  {report.shared_card && cardOpen === report.id ? (
                    <ReportedCard reportId={report.id} reporter={personLabel(report.reporter)} />
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
