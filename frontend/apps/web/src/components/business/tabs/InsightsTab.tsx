'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { RotateCw } from 'lucide-react';
import type { BusinessInsights, InsightsAction, InsightsPage, InsightsPeriod, LocalPotential } from '@pantopus/api';
import MetricTile from '../shared/MetricTile';
import { businessTabHref } from '../workspaceTabs';
import { schedulingHref } from '@/components/scheduling/schedulingOwner';
import { isLaunchCutPath } from '@/lib/featureFlags';
import { toast } from '@/components/ui/toast-store';
import { useBusinessInsights, useNow } from '../insights/useBusinessInsights';
import { useCanShareMoment } from '../insights/useCanShareMoment';
import InsightsPageView from '../insights/InsightsPage';
import { PERIODS, isWaveF, periodWords, updatedWords } from '../insights/insightsFormat';
import { CardSkeleton, ChartSkeleton, KpiSkeleton, SectionUnavailable } from '../insights/InsightsParts';

// The chart is the heaviest piece and sits below the numbers: it loads after them, in a placeholder of its own size.
const InsightsDailyChart = dynamic(() => import('../insights/InsightsDailyChart'), { ssr: false, loading: () => <ChartSkeleton /> });
const MomentComposer = dynamic(() => import('./BusinessMomentComposer'), { ssr: false });

interface InsightsTabProps {
  businessId: string;
  businessName?: string | null;
  /** The business's handle, for "Share your page link". */
  businessUsername?: string | null;
  /** The member's permissions (the workspace's rule); the server checks every call again. */
  can?: (permission: string) => boolean;
}

const PERIOD_LABELS: Record<InsightsPeriod, string> = { '7d': '7 days', '30d': '30 days', '90d': '90 days' };

/**
 * Business Insights: is Pantopus working for this business? The page is the server's, written once for the website and the
 * apps (insights/InsightsPage.tsx draws it); this file reads it, and does what its buttons say.
 */
export default function InsightsTab({ businessId, businessName = null, businessUsername = null, can = () => true }: InsightsTabProps) {
  const [period, setPeriod] = useState<InsightsPeriod>('30d');
  const insights = useBusinessInsights(businessId, period);
  const data = insights.data;
  const now = useNow();
  const failed = (insights.isError && !data) || Boolean(data && isWaveF(data) && !data.page);

  // The older payload (business_insights_v2 off, or an older server): the page as it was.
  if (data && !isWaveF(data)) return <LegacyInsights insights={data} />;

  return (
    <div className="space-y-4">
      <Header
        name={businessName}
        period={period}
        onPeriod={setPeriod}
        updated={updatedWords(data?.generated_at, now)}
        updatedAt={data?.generated_at}
        refreshing={insights.refreshing}
        onRefresh={async () => {
          const ok = await insights.refresh();
          if (!ok) toast.error('Couldn’t refresh your Insights. Please try again.');
        }}
      />
      {failed ? (
        <div className="rounded-xl border border-app-border bg-app-surface p-6 text-center" role="alert">
          <p className="text-base font-semibold text-app-text">Couldn’t load your Insights</p>
          <p className="mt-1 text-sm text-app-text-secondary">Check your connection and try again.</p>
          <button type="button" onClick={() => void (data ? insights.refresh() : insights.refetch())}
            className="mt-4 inline-flex min-h-[44px] items-center rounded-lg bg-violet-600 px-5 text-sm font-semibold text-white hover:bg-violet-700">
            Try again
          </button>
        </div>
      ) : data?.page ? (
        <Loaded data={data} page={data.page} period={period} businessId={businessId} businessUsername={businessUsername} can={can}
          onRetry={() => void insights.refresh()} retrying={insights.refreshing} />
      ) : (
        <InsightsSkeleton />
      )}
    </div>
  );
}

function Header({ name, period, onPeriod, updated, updatedAt, refreshing, onRefresh }: {
  name: string | null;
  period: InsightsPeriod;
  onPeriod: (p: InsightsPeriod) => void;
  /** "Updated 3 min ago" when the numbers aren't fresh; null when they are. */
  updated: string | null;
  updatedAt?: string;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="text-xl font-bold text-app-text">Insights</h2>
        {(name || updated) && (
          <p className="text-[13px] text-app-text-secondary" title={updatedAt ? new Date(updatedAt).toLocaleString() : undefined}>{[name, updated].filter(Boolean).join(' · ')}</p>
        )}
      </div>
      <div className="flex w-full items-center gap-2 sm:w-auto">
        <div role="group" aria-label="Time period" className="flex flex-1 rounded-xl bg-app-surface-sunken p-1">
          {PERIODS.map((p) => (
            <button key={p} type="button" onClick={() => onPeriod(p)} aria-pressed={period === p} aria-label={`Last ${PERIOD_LABELS[p]}`}
              className={`min-h-[40px] flex-1 whitespace-nowrap rounded-lg px-4 text-sm font-semibold transition sm:min-w-[5.5rem] ${
                period === p ? 'bg-app-surface text-app-text shadow-sm' : 'text-app-text-secondary hover:text-app-text'}`}>
              {PERIOD_LABELS[p]}
            </button>
          ))}
        </div>
        <button type="button" onClick={onRefresh} disabled={refreshing} aria-label="Refresh Insights"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-app-border bg-app-surface px-3 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-60 sm:px-4">
          <RotateCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} aria-hidden /> <span className="hidden sm:inline">Refresh</span>
        </button>
      </div>
    </div>
  );
}

function InsightsSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading Insights">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiSkeleton /><KpiSkeleton /><KpiSkeleton /><KpiSkeleton />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <CardSkeleton height={236} />
        <CardSkeleton height={320} />
        <CardSkeleton height={320} />
        <CardSkeleton height={236} />
      </div>
    </div>
  );
}

function Loaded({ data, page, period, businessId, businessUsername, can, onRetry, retrying }: {
  data: BusinessInsights;
  page: InsightsPage;
  period: InsightsPeriod;
  businessId: string;
  businessUsername: string | null;
  can: (permission: string) => boolean;
  onRetry: () => void;
  retrying: boolean;
}) {
  const router = useRouter();
  const { canShare, meId } = useCanShareMoment(businessId);
  const [momentOpen, setMomentOpen] = useState(false);
  const tab = (key: Parameters<typeof businessTabHref>[1], extra = '') => `${businessTabHref(businessId, key)}${extra}`;
  const hrefs: Partial<Record<InsightsAction, string>> = {
    customers: tab('customers'), money: tab('money'), statement: tab('money', '&section=statement'), reviews: tab('reviews'),
    asks: tab('inbox', '&section=mentions'), offer: tab('mail', '&view=new'), note: tab('mail', '&view=new&format=customer_note'),
    // Its services and team hours, where the page itself opens them.
    ...(isLaunchCutPath('/app/scheduling/event-types') ? {} : { booking: schedulingHref('/app/scheduling', { ownerType: 'business', ownerId: businessId }) }),
  };
  const act = (action: InsightsAction, itemId?: string) => {
    if (action === 'share_moment') setMomentOpen(true);
    else if (action === 'share_page') void copyPageLink(businessUsername!);
    else if (action === 'item') router.push(itemId ? `/app/business/${businessId}/catalog/${itemId}/edit` : tab('catalog'));
    else if (hrefs[action]) router.push(hrefs[action]!);
  };
  // The server leaves out what this person's role can't do; here, what this page can't.
  const able = (action: InsightsAction) => (action === 'share_moment' ? canShare && Boolean(meId) : action === 'share_page' ? Boolean(businessUsername) : action === 'item' || Boolean(hrefs[action]));

  return (
    <>
      <InsightsPageView page={page} act={act} can={able} onRetry={onRetry} retrying={retrying}
        views={data.views ? <InsightsDailyChart days={data.views.by_day || []} periodLabel={periodWords(period)} timezone={data.timezone} /> : null}
        homes={<NearbyHomes businessId={businessId} potential={data.local_potential} mailOn={data.capabilities?.mail_campaigns_on === true && can('ads.view')} canSend={can('ads.manage')} />} />
      {momentOpen && meId && (
        <MomentComposer account={meId} initialBusinessId={businessId} onClose={() => setMomentOpen(false)}
          onDone={(msg: string) => { setMomentOpen(false); toast.success(msg); }} />
      )}
    </>
  );
}

async function copyPageLink(username: string) {
  const link = `${window.location.origin}/b/${encodeURIComponent(username)}`;
  try {
    await navigator.clipboard.writeText(link);
    toast.success('Your page link is copied');
  } catch {
    toast.info(link);
  }
}

/**
 * Verified homes near the business (F-INV-3): the server's rounded bands only, for each distance it offers. Below ten
 * homes it says "Growing nearby"; a home-based business is read around its general area, never its address.
 */
function NearbyHomes({ businessId, potential: inPayload, mailOn, canSend }: { businessId: string; potential: LocalPotential | null | undefined; mailOn: boolean; canSend: boolean }) {
  // A section that timed out with the rest (null) is read on its own (GET …/local-potential, kept five minutes there).
  const alone = useQuery({
    queryKey: ['business-local-potential', businessId],
    queryFn: () => api.businesses.getLocalPotential(businessId),
    enabled: inPayload === null,
    staleTime: 5 * 60_000,
    retry: 1,
  });
  const potential = inPayload === null ? alone.data ?? null : inPayload;
  const radii = useMemo(() => potential?.radii || [], [potential]);
  const [radius, setRadius] = useState<number | null>(null);
  useEffect(() => {
    if (radius != null && radii.some((r) => r.radius_miles === radius)) return;
    const preferred = radii.find((r) => r.radius_miles === potential?.default_radius_miles) || radii[0];
    setRadius(preferred ? preferred.radius_miles : null);
  }, [radii, potential?.default_radius_miles, radius]);
  const shown = radii.find((r) => r.radius_miles === radius) || null;
  const demand = potential?.category_demand_30d;
  const mail = potential?.mail_cta;

  if (potential === undefined) return <p className="text-sm text-app-text-secondary">Not available yet.</p>;
  if (!potential) {
    return alone.isLoading ? <div className="h-24 animate-pulse rounded-lg bg-app-surface-sunken" aria-busy="true" aria-label="Loading verified homes nearby" />
      : <SectionUnavailable what="verified homes nearby" onRetry={() => void alone.refetch()} retrying={alone.isFetching} />;
  }
  return (
    <div className="space-y-3">
      {radii.length > 0 ? (
        <>
          <div role="group" aria-label="Distance" className="flex rounded-xl bg-app-surface-sunken p-1">
            {radii.map((r) => (
              <button key={r.radius_miles} type="button" onClick={() => setRadius(r.radius_miles)} aria-pressed={radius === r.radius_miles}
                aria-label={`Within ${r.radius_miles} ${r.radius_miles === 1 ? 'mile' : 'miles'}`}
                className={`min-h-[40px] flex-1 rounded-lg text-sm font-semibold ${radius === r.radius_miles ? 'bg-app-surface text-app-text shadow-sm' : 'text-app-text-secondary hover:text-app-text'}`}>
                {r.radius_miles} mi
              </button>
            ))}
          </div>
          {shown && (
            <div aria-live="polite">
              <p className="text-xl font-bold text-app-text">{shown.display}</p>
              <p className="text-[13px] text-app-text-secondary">
                within {shown.radius_miles} {shown.radius_miles === 1 ? 'mile' : 'miles'} of {potential.is_home_based ? 'your general area' : 'your storefront'}
              </p>
            </div>
          )}
        </>
      ) : (
        <p className="text-sm text-app-text-secondary">Add your business location to see verified homes nearby.</p>
      )}
      {demand?.display && demand.tier !== 'none' && (
        <p className="text-sm font-semibold text-app-text">{demand.display}<span className="block text-[13px] font-normal text-app-text-secondary">Pulse asks nearby in your categories, last 30 days</span></p>
      )}
      <p className="text-[13px] leading-5 text-app-text-secondary">
        Shown in rounded ranges and never below 10 homes, so no single home can be picked out.
        {potential.is_home_based ? ' Measured around your general area, never your address.' : ''}
      </p>
      {mail && (
        <div className="space-y-2 border-t border-app-border-subtle pt-3">
          <p className="text-[13px] font-semibold text-app-business">Digital Mailbox</p>
          <p className="text-sm font-semibold text-app-text">{mail.headline}</p>
          <p className="text-[13px] leading-5 text-app-text-secondary">{mail.subcopy} Mailers reach verified homes that haven’t turned local offers off.</p>
          {mail.available && mailOn && mail.href ? (
            <a href={mail.href} className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-app-business-bg px-4 text-sm font-semibold text-app-business hover:brightness-95 dark:hover:brightness-110">
              {canSend ? 'Send local mail' : 'Open Mail & Offers'}
            </a>
          ) : !mail.available ? (
            <span className="inline-flex rounded-lg bg-app-surface-sunken px-3 py-1.5 text-xs font-semibold text-app-text-secondary">Coming soon</span>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Insights as they were before Wave F (the server's older payload). */
function LegacyInsights({ insights }: { insights: BusinessInsights }) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <MetricTile label="Views (30d)" value={insights?.views?.total ?? 0} />
        <MetricTile label="Followers" value={insights?.followers?.total ?? 0} />
        <MetricTile label="Avg Rating" value={insights?.reviews?.average_rating ? Number(insights.reviews.average_rating).toFixed(2) : '0.00'} />
      </div>
      <div className="bg-surface rounded-xl border border-app p-4">
        <div className="text-sm font-semibold text-app mb-2">Top Sources</div>
        <div className="space-y-1">
          {(insights?.views?.by_source || []).map((s: { source: string; count: number }) => (
            <div key={s.source} className="flex items-center justify-between text-sm">
              <span className="text-app-secondary">{s.source}</span>
              <span className="font-medium text-app">{s.count}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
