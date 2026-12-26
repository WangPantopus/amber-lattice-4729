'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, EyeOff, Pause, Play, Square } from 'lucide-react';
import { mailCampaignMoney, mailCampaigns } from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { apiError, formatCents } from '@/components/money/money';
import CampaignResults from './CampaignResults';

type Metrics = mailCampaignMoney.MailCampaignMetrics;
type Status = mailCampaignMoney.MailCampaignStatus;

const REFRESH_MS = 20000;

const STATUS_WORDS: Record<Status, string> = {
  draft: 'Draft', funding_pending: 'Waiting for payment', funded: 'Paid · being checked', scheduled: 'Scheduled', dispatching: 'Going out',
  active: 'Active', paused: 'Paused', budget_exhausted: 'Budget used up', settling: 'Ended · settling', completed: 'Completed',
  cancelled: 'Cancelled', disputed: 'On hold · payment disputed',
};

export function campaignStatusTone(status: Status): string {
  if (status === 'active' || status === 'dispatching') return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300';
  if (status === 'paused' || status === 'budget_exhausted' || status === 'funding_pending' || status === 'disputed') return 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200';
  if (status === 'scheduled' || status === 'funded') return 'border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950/30 dark:text-sky-200';
  return 'border-app-border bg-app-surface-sunken text-app-text-secondary';
}

export function campaignStatusWords(status: Status): string {
  return STATUS_WORDS[status] || status;
}

function day(iso: string | null): string {
  return iso ? new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : '';
}

function statusLine(campaign: Metrics['campaign']): string {
  const words = campaignStatusWords(campaign.status);
  if (campaign.status === 'scheduled' && campaign.starts_at) return `${words} · arrives ${day(campaign.starts_at)}, 7:00 a.m.`;
  if ((campaign.status === 'active' || campaign.status === 'paused' || campaign.status === 'budget_exhausted') && campaign.ends_at) return `${words} · ends ${day(campaign.ends_at)}`;
  if (campaign.status === 'completed' && campaign.settled_at) return `${words} · closed ${day(campaign.settled_at)}`;
  return words;
}

const BAR_TONES: Record<string, string> = {
  delivered: 'bg-violet-600', opened: 'bg-violet-500', verified_read: 'bg-violet-400', clipped: 'bg-amber-500', redeemed: 'bg-emerald-600',
};

/**
 * A count the server withheld: it, or one you could work out from it, covers fewer than `k` homes. So it can be more than
 * `k` itself. Said calmly, never as a zero or an error.
 */
function Withheld({ k }: { k: number }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-app-text-secondary" title={`This number, or one you could work out from it, covers fewer than ${k} homes.`}>
      <EyeOff className="h-3 w-3" aria-hidden="true" /> Kept private
    </span>
  );
}

/**
 * One campaign's results: the page the server writes for every app (`page`, drawn by CampaignResults), with its pause,
 * resume and end. A campaign that isn't paid for yet has none and shows what follows here: its budget, its status and the
 * counts. Every figure is the server's aggregate; there is no per-home data to show, and small counts are withheld.
 */
export default function CampaignDashboard({ businessId, campaignId, canManage, onBack, onDraft, onScan, onOrderingSettings, onTotals, onPunchCard }: {
  businessId: string; campaignId: string; canManage: boolean; onBack: () => void;
  /** Opens a draft in the composer, on one of its steps. */
  onDraft: (draftId: string, step: mailCampaigns.CampaignDraftStep, said: string) => void;
  /** Opens Scan coupon; null for someone who can't. */
  onScan: (() => void) | null;
  /** Opens the ordering settings; null for someone who can't. */
  onOrderingSettings: (() => void) | null;
  /** Opens the 90-day totals. */
  onTotals: () => void;
  /** Opens the punch card; null for someone who can't set one up. */
  onPunchCard: (() => void) | null;
}) {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'pause' | 'resume' | 'end' | null>(null);
  const [comparing, setComparing] = useState(false);
  const [acting, setActing] = useState(false);
  // The earlier campaigns the owner chose to compare with; until then, the server's own pick.
  const chosen = useRef<string[] | null>(null);
  const [readAt, setReadAt] = useState<number | null>(null);
  // Only the newest read counts: one that left before a choice was made never puts the old comparison back.
  const turn = useRef(0);

  const load = useCallback(async (): Promise<boolean> => {
    const mine = ++turn.current;
    try {
      const answer = await mailCampaignMoney.getMailCampaignMetrics(businessId, campaignId, chosen.current);
      if (mine !== turn.current) return true;
      setMetrics(answer);
      setReadAt(Date.now());
      setError('');
      return true;
    } catch (e) {
      if (mine === turn.current) setError(apiError(e).message);
      return false;
    }
  }, [businessId, campaignId]);

  const compareWith = async (ids: string[]): Promise<boolean> => {
    const before = chosen.current;
    chosen.current = ids;
    setComparing(true);
    const worked = await load();
    setComparing(false);
    if (!worked) { chosen.current = before; toast.error("Couldn't compare those just now. Try again."); }
    return worked;
  };

  // A suggestion's button opens a draft, a setting or the scanner. It never sends anything.
  const canAct = (action: mailCampaignMoney.ResultsAction) => (action.kind === 'draft' ? canManage && Boolean(action.change)
    : action.kind === 'scan_coupon' ? Boolean(onScan) : action.kind === 'ordering_settings' ? Boolean(onOrderingSettings)
      : action.kind === 'totals' ? true : action.kind === 'remind' ? canManage : action.kind === 'punch_card' ? canManage && Boolean(onPunchCard) : false);
  const suggested = async (action: mailCampaignMoney.ResultsAction) => {
    if (action.kind === 'scan_coupon') { onScan?.(); return; }
    if (action.kind === 'ordering_settings') { onOrderingSettings?.(); return; }
    if (action.kind === 'totals') { onTotals(); return; }
    if (action.kind === 'punch_card') { onPunchCard?.(); return; }
    if (action.kind === 'remind') {
      setActing(true);
      try {
        toast.success((await mailCampaigns.remindAboutMailing(businessId, campaignId)).text);
        await load();
      } catch (e) {
        toast.error(apiError(e).message);
      } finally {
        setActing(false);
      }
      return;
    }
    if (action.kind !== 'draft' || !action.change) return;
    setActing(true);
    try {
      const { campaign: draft, step, said } = await mailCampaigns.draftCampaignAgain(businessId, campaignId, action.change);
      onDraft(draft.id, step, said);
    } catch (e) {
      toast.error(apiError(e).message);
      setActing(false);
    }
  };

  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  // Back from the bank's own page after paying (3-D Secure): the same confirm step finishes it.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('paid') !== '1') return;
    params.delete('paid');
    window.history.replaceState(window.history.state, '', `${window.location.pathname}?${params.toString()}`);
    mailCampaignMoney.confirmMailCampaignFunding(businessId, campaignId).then(() => load()).catch((e) => toast.error(apiError(e).message));
  }, [businessId, campaignId, load]);

  const act = async (what: 'pause' | 'resume' | 'end') => {
    if (what === 'end') {
      // The server's words: what homes keep, and what really goes back to the card.
      const asked = metrics?.page?.head.end_question ?? { title: 'End this campaign?', body: 'This can’t be undone.', confirm: 'End', keep: 'Don’t end it' };
      const yes = await confirmStore.open({ title: asked.title, description: asked.body, confirmLabel: asked.confirm, cancelLabel: asked.keep, variant: 'destructive' });
      if (!yes) return;
    }
    setBusy(what);
    try {
      const call = what === 'pause' ? mailCampaignMoney.pauseMailCampaign : what === 'resume' ? mailCampaignMoney.resumeMailCampaign : mailCampaignMoney.endMailCampaign;
      const answer = await call(businessId, campaignId);
      toast.success(what === 'pause' ? 'Paused. No new reads are billed.' : what === 'resume' ? 'Running again.'
        : answer.refund ? `Ended. About ${answer.refund.estimated_text} goes back to your card after ${day(answer.refund.after)}${answer.refund.fee_cents > 0 ? ` (a ${formatCents(answer.refund.fee_cents)} fee is kept on a campaign ended unused)` : ''}.` : 'Ended.');
      await load();
    } catch (e) {
      toast.error(apiError(e).message);
    } finally {
      setBusy(null);
    }
  };

  if (!metrics) {
    return (
      <div className="space-y-4">
        <BackBar onBack={onBack} title="Campaign" />
        {error ? <p role="alert" className="text-sm text-app-text-secondary">{error} <button type="button" onClick={() => void load()} className="font-semibold text-violet-600 hover:underline">Try again</button></p>
          : <LoadingResults />}
      </div>
    );
  }

  const { campaign, budget, funnel, k_anonymity_min: k } = metrics;
  const note = campaign.format === 'customer_note';
  // The last answer stays while a newer one can't be read, and says so.
  const stale = error ? (
    <p role="status" className="text-sm text-app-text-secondary" data-testid="results-stale">
      Couldn&apos;t refresh this. {readAt ? `What you see is from ${new Date(readAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}. ` : ''}
      <button type="button" onClick={() => void load()} className="font-semibold text-violet-600 hover:underline">Try again</button>
    </p>
  ) : null;

  if (metrics.page) {
    return (
      <div className="space-y-3" data-testid="campaign-dashboard">
        {stale}
        <CampaignResults
          businessId={businessId} page={metrics.page} title={note ? 'Note' : 'Campaign'} onMargin={canManage ? () => void load() : null}
          back={<BackButton onBack={onBack} />}
          controls={{
            busy, endLabel: metrics.page.head.end_label,
            onPause: canManage && campaign.can_pause ? () => void act('pause') : null,
            onResume: canManage && campaign.can_resume ? () => void act('resume') : null,
            onEnd: canManage && campaign.can_end ? () => void act('end') : null,
          }}
          onAction={(action) => void suggested(action)} actionBusy={acting} canAct={canAct}
          onCompare={compareWith} comparing={comparing}
        />
      </div>
    );
  }
  // Only a coupon brings recorded sales. A postcard still has its comparison with paper.
  const coupon = !note && !metrics.sales.suppressed;
  const delivered = funnel.find((f) => f.key === 'delivered');
  const spentPct = budget && budget.funded_cents > 0 ? Math.min(100, Math.round((budget.spent_cents / budget.funded_cents) * 100)) : 0;

  return (
    <div className="space-y-5" data-testid="campaign-dashboard">
      {stale}
      <BackBar onBack={onBack} title={campaign.name || 'Campaign'} sub="Totals only. No home, name or address is ever shown here." />

      {/* Status and its controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-bold ${campaignStatusTone(campaign.status)}`} data-testid="campaign-status">{statusLine(campaign)}</span>
        {canManage && (campaign.can_pause || campaign.can_resume || campaign.can_end) ? (
          <div className="flex flex-wrap gap-2">
            {campaign.can_pause ? (
              <button type="button" onClick={() => void act('pause')} disabled={busy !== null} className={control}><Pause className="h-4 w-4" aria-hidden="true" /> {busy === 'pause' ? 'Pausing…' : 'Pause'}</button>
            ) : null}
            {campaign.can_resume ? (
              <button type="button" onClick={() => void act('resume')} disabled={busy !== null} className={control}><Play className="h-4 w-4" aria-hidden="true" /> {busy === 'resume' ? 'Resuming…' : 'Resume'}</button>
            ) : null}
            {campaign.can_end ? (
              <button type="button" onClick={() => void act('end')} disabled={busy !== null} className={control}><Square className="h-4 w-4" aria-hidden="true" /> {busy === 'end' ? 'Ending…' : note ? 'End note' : 'End & refund unused'}</button>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Budget meter */}
      {budget ? (
        <section aria-label="Budget" className="space-y-2 rounded-xl border border-app-border bg-app-surface p-4" data-testid="budget-meter">
          <div className="flex flex-wrap justify-between gap-2 text-sm">
            <span className="font-semibold text-app-text">Budget</span>
            <span className="font-bold tabular-nums text-app-text">{budget.spent_text} spent of {budget.funded_text} · {budget.billed_reads.toLocaleString()} of {budget.total_reads.toLocaleString()} reads</span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-app-surface-sunken" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={spentPct} aria-label="Budget spent">
            <div className="h-full rounded-full bg-violet-600" style={{ width: `${spentPct}%` }} />
          </div>
          <div className="flex flex-wrap justify-between gap-2 text-xs tabular-nums text-app-text-secondary">
            <span>
              {formatCents(budget.price_per_read_cents)} for each verified read
              {budget.released_reads > 0 ? ` · ${budget.released_reads} flagged ${budget.released_reads === 1 ? 'read was' : 'reads were'} credited back` : ''}
            </span>
            <span>
              {budget.refunded_cents > 0 ? `${formatCents(budget.refunded_cents)} refunded to your card`
                : budget.refund_pending_cents > 0 ? `${formatCents(budget.refund_pending_cents)} on its way back to your card`
                  : campaign.status === 'settling' ? `${formatCents(budget.refundable_cents)} goes back to your card, 48 hours after it ended`
                    : `${formatCents(budget.refundable_cents)} goes back to your card if unspent`}
              {/* A campaign ended unused within the hour, after the month's one refund in full: the server's fee. */}
              {budget.cancellation_fee_cents > 0 ? ` · ${formatCents(budget.cancellation_fee_cents)} fee kept (ended unused)` : ''}
            </span>
          </div>
        </section>
      ) : note ? (
        <p className="rounded-xl border border-app-border bg-app-surface p-4 text-sm text-app-text-secondary">A free note to your own customers and followers. Nothing is charged.</p>
      ) : (
        <p className="rounded-xl border border-app-border bg-app-surface p-4 text-sm text-app-text-secondary">Not paid for yet. Nothing has been sent.</p>
      )}

      {/* Funnel */}
      <section aria-label="Funnel" className="space-y-3 rounded-xl border border-app-border bg-app-surface p-4" data-testid="campaign-funnel">
        {funnel.map((step) => {
          const width = step.key === 'delivered' ? (step.count ? 100 : 0) : step.rate_of_delivered ?? 0;
          return (
            <div key={step.key} className="space-y-1">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="text-app-text">{step.label}</span>
                {step.suppressed || step.count == null ? <Withheld k={k} /> : (
                  <strong className={`tabular-nums ${step.key === 'redeemed' ? 'text-emerald-700 dark:text-emerald-300' : 'text-app-text'}`}>
                    {step.count.toLocaleString()}{step.rate_of_delivered != null ? ` (${step.rate_of_delivered}%)` : step.key === 'delivered' && step.count > 0 ? ' (100%)' : ''}
                  </strong>
                )}
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-app-surface-sunken">
                {step.suppressed || step.count == null
                  ? <div className="h-full w-full bg-[repeating-linear-gradient(135deg,transparent,transparent_6px,rgb(var(--app-border))_6px,rgb(var(--app-border))_8px)]" />
                  : <div className={`h-full rounded-full ${BAR_TONES[step.key] || 'bg-violet-600'}`} style={{ width: `${Math.min(100, Math.max(width > 0 ? 1.5 : 0, width))}%` }} />}
              </div>
              {step.key === 'redeemed' && !step.suppressed && (step.count ?? 0) > 0 ? (
                <p className="text-xs text-app-text-secondary">
                  {metrics.redeemed.online.suppressed || metrics.redeemed.in_store.suppressed
                    ? 'On Pantopus and in store, together.'
                    : `${metrics.redeemed.online.count ?? 0} on Pantopus · ${metrics.redeemed.in_store.count ?? 0} in store`}
                </p>
              ) : null}
            </div>
          );
        })}
      </section>

      {/* What it brought */}
      {!note ? (
        <div className={`grid grid-cols-1 gap-3 ${coupon ? 'sm:grid-cols-3' : ''}`}>
          {coupon ? <Kpi label="Attributed sales" value={metrics.sales.attributed_text ?? '—'} k={k} sub="Orders and scans that used the coupon" /> : null}
          {coupon ? <Kpi label="Return on ad spend" value={metrics.sales.roas == null ? '—' : `${metrics.sales.roas}x`} k={k} tone="good"
            sub={metrics.sales.cost_per_customer_cents != null ? `${formatCents(metrics.sales.cost_per_customer_cents)} for each customer` : 'Sales for each dollar spent'} /> : null}
          <Kpi label="Saved vs. paper" value={metrics.paper_comparison.suppressed ? null : metrics.paper_comparison.saved_text} k={k} tone="accent"
            sub={metrics.paper_comparison.paper_cost_text ? `Paper would cost about ${metrics.paper_comparison.paper_cost_text}` : `${formatCents(metrics.paper_comparison.per_home_cents)} a home by post`} />
        </div>
      ) : null}

      {coupon && metrics.sales.note ? <p className="text-sm text-app-text-secondary" data-testid="sales-note">{metrics.sales.note}</p> : null}

      {!note && !metrics.paper_comparison.suppressed && metrics.paper_comparison.paper_cost_text && delivered?.count ? (
        <p className="rounded-xl border border-app-border bg-app-surface-sunken p-4 text-sm leading-6 text-app-text" data-testid="paper-callout">
          Sending {delivered.count.toLocaleString()} paper postcards would cost about <strong>{metrics.paper_comparison.paper_cost_text}</strong>, read or not.
          {metrics.paper_comparison.saved_text ? <> So far you have saved <strong>{metrics.paper_comparison.saved_text}</strong></> : null}
          {(() => {
            const redeemed = funnel.find((f) => f.key === 'redeemed');
            return redeemed && !redeemed.suppressed && redeemed.count
              ? <>{metrics.paper_comparison.saved_text ? ' and brought in ' : ' You have brought in '}<strong>{redeemed.count} verified {redeemed.count === 1 ? 'order' : 'orders'}</strong>{metrics.sales.cost_per_customer_cents != null ? <> at <strong>{formatCents(metrics.sales.cost_per_customer_cents)} a customer</strong></> : null}.</>
              : metrics.paper_comparison.saved_text ? '.' : null;
          })()}
        </p>
      ) : null}

      <p className="text-xs text-app-text-secondary">
        {metrics.updated_at ? `Counted ${new Date(metrics.updated_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}. ` : ''}
        {metrics.privacy_note ?? `Counts under ${k} are kept private so no household can be told apart.`}
      </p>
    </div>
  );
}

const control = 'inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-app-border bg-app-surface px-3 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50';

export function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" onClick={onBack} aria-label="Back to Mail & Offers" className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg text-app-text-secondary hover:bg-app-hover hover:text-app-text">
      <ArrowLeft className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}

/** The page's own shape in gray: the three answers, the budget, then the sections. */
function LoadingResults() {
  const block = 'animate-pulse rounded-xl bg-app-surface-sunken motion-reduce:animate-none';
  return (
    <div className="space-y-4" role="status" aria-label="Loading the campaign">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3"><div className={`h-36 ${block}`} /><div className={`h-36 ${block}`} /><div className={`h-36 ${block} hidden xl:block`} /></div>
      <div className={`h-20 ${block}`} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3"><div className={`h-16 lg:h-80 ${block}`} /><div className={`h-16 lg:h-64 ${block}`} /><div className={`h-16 lg:h-72 ${block}`} /></div>
    </div>
  );
}

function BackBar({ onBack, title, sub }: { onBack: () => void; title: string; sub?: string }) {
  return (
    <div className="flex items-center gap-3">
      <BackButton onBack={onBack} />
      <div className="min-w-0">
        <h2 className="truncate text-base font-bold text-app-text">{title}</h2>
        {sub ? <p className="text-xs text-app-text-secondary">{sub}</p> : null}
      </div>
    </div>
  );
}

function Kpi({ label, value, sub, k, tone }: { label: string; value: string | null; sub: string; k: number; tone?: 'good' | 'accent' }) {
  return (
    <div className="rounded-xl border border-app-border bg-app-surface p-4">
      <p className="text-xs font-medium text-app-text-secondary">{label}</p>
      {value == null ? <p className="mt-1.5"><Withheld k={k} /></p> : (
        <p className={`mt-1 text-2xl font-extrabold tabular-nums ${tone === 'good' ? 'text-emerald-700 dark:text-emerald-300' : tone === 'accent' ? 'text-violet-700 dark:text-violet-300' : 'text-app-text'}`}>{value}</p>
      )}
      <p className="mt-0.5 text-xs text-app-text-secondary">{sub}</p>
    </div>
  );
}
