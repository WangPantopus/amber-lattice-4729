'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { Link2, MessageSquareText, RotateCw, Sparkles, Users } from 'lucide-react';
import type { BusinessInsights, InsightsPeriod, LocalPotential } from '@pantopus/api';
import MetricTile from '../shared/MetricTile';
import { businessTabHref } from '../workspaceTabs';
import { formatCents } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import { useBusinessInsights, useNow } from '../insights/useBusinessInsights';
import { useCanShareMoment } from '../insights/useCanShareMoment';
import {
  PERIODS, count, isWaveF, isZeroData, legacyTrend, minutesWords, periodWords, plural, shownTrend, sourceLabel, updatedWords,
} from '../insights/insightsFormat';
import {
  CardSkeleton, ChartSkeleton, InsightCard, KpiSkeleton, KpiTile, Pill, SectionUnavailable, ShareBar, StatRow, TrendPill,
} from '../insights/InsightsParts';

// The chart is the heaviest piece and sits below the numbers: it loads after them, in a placeholder of its own size.
const InsightsDailyChart = dynamic(() => import('../insights/InsightsDailyChart'), { ssr: false, loading: () => <ChartSkeleton /> });
const MomentComposer = dynamic(() => import('./BusinessMomentComposer'), { ssr: false });

interface InsightsTabProps {
  businessId: string;
  /** The business's handle, for "Share your page link". */
  businessUsername?: string | null;
  /** The member's permissions (the workspace's rule); the server checks every call again. */
  can?: (permission: string) => boolean;
}

const PERIOD_NAMES: Record<InsightsPeriod, string> = { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days' };

/**
 * Business Insights (Wave F, spec §5.2): is Pantopus working for this business? Seven cards from one request per
 * window: the headline numbers, views by day and where people came from, the counts of map opens, page views and
 * button taps, Pulse and Moments, quotes and bookings, customers, and the verified homes nearby. Money is drawn only
 * when the server sends it (finance.view). A section the server couldn't count says so on its own line.
 */
export default function InsightsTab({ businessId, businessUsername = null, can = () => true }: InsightsTabProps) {
  const [period, setPeriod] = useState<InsightsPeriod>('30d');
  const insights = useBusinessInsights(businessId, period);
  const data = insights.data;
  const now = useNow();

  if (insights.isError && !data) {
    return (
      <div className="rounded-xl border border-app-border bg-app-surface p-6 text-center" role="alert">
        <p className="text-sm font-semibold text-app-text">Couldn’t load your Insights</p>
        <p className="mt-1 text-sm text-app-text-secondary">Check your connection and try again.</p>
        <button type="button" onClick={() => void insights.refetch()}
          className="mt-3 rounded-lg bg-violet-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-violet-700">
          Try again
        </button>
      </div>
    );
  }

  // The older payload (business_insights_v2 off, or an older server): the page as it was.
  if (data && !isWaveF(data)) return <LegacyInsights insights={data} />;

  return (
    <div className="space-y-4">
      <Header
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
      {data ? (
        <WaveFInsights
          data={data}
          period={period}
          businessId={businessId}
          businessUsername={businessUsername}
          can={can}
          onRetry={() => void insights.refresh()}
          retrying={insights.refreshing}
        />
      ) : (
        <InsightsSkeleton />
      )}
    </div>
  );
}

function Header({ period, onPeriod, updated, updatedAt, refreshing, onRefresh }: {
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
      <h2 className="text-lg font-semibold text-app-text">Insights</h2>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {updated && (
          <span className="text-xs text-app-text-secondary" title={updatedAt ? new Date(updatedAt).toLocaleString() : undefined}>
            {updated}
          </span>
        )}
        <div role="group" aria-label="Time period" className="inline-flex rounded-lg border border-app-border bg-app-surface p-0.5">
          {PERIODS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => onPeriod(p)}
              aria-pressed={period === p}
              aria-label={PERIOD_NAMES[p]}
              className={`min-w-[3rem] rounded-md px-3 py-1.5 text-sm font-semibold transition ${
                period === p ? 'bg-violet-600 text-white' : 'text-app-text-secondary hover:bg-app-hover hover:text-app-text'
              }`}
            >
              {p}
            </button>
          ))}
        </div>
        <button type="button" onClick={onRefresh} disabled={refreshing} aria-label="Refresh Insights"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-app-border bg-app-surface text-app-text-secondary hover:bg-app-hover disabled:opacity-60">
          <RotateCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} aria-hidden />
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
        <CardSkeleton height={292} className="lg:col-span-2" />
        <CardSkeleton height={236} />
        <CardSkeleton height={236} />
        <CardSkeleton height={236} />
        <CardSkeleton height={236} />
        <CardSkeleton height={260} className="lg:col-span-2" />
      </div>
    </div>
  );
}

function WaveFInsights({ data, period, businessId, businessUsername, can, onRetry, retrying }: {
  data: BusinessInsights;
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
  const go = (href: string) => router.push(href);
  const caps = data.capabilities || { can_view_finance: false };
  const span = periodWords(period);
  const showRevenue = caps.can_view_finance === true;
  const openMoment = canShare && meId ? () => setMomentOpen(true) : null;
  const canInbox = can('inbox.reply');
  const asksHref = `${businessTabHref(businessId, 'inbox')}&section=mentions`;

  const composer = momentOpen && meId && (
    <MomentComposer
      account={meId}
      initialBusinessId={businessId}
      onClose={() => setMomentOpen(false)}
      onDone={(msg: string) => { setMomentOpen(false); toast.success(msg); }}
    />
  );

  if (isZeroData(data)) {
    return (
      <div className="space-y-4">
        <section className="rounded-xl border border-violet-200 bg-app-business-bg/60 p-6 dark:border-violet-800" aria-label="Getting started with Insights">
          <h3 className="text-base font-semibold text-app-text">Your Insights will fill in as people find your page</h3>
          <p className="mt-1 text-sm text-app-text-secondary">
            Views, button taps, quotes and customers show up here as they happen. A few ways to get the first ones:
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {businessUsername && (
              <button type="button" onClick={() => void copyPageLink(businessUsername)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-violet-700">
                <Link2 className="h-4 w-4" aria-hidden /> Share your page link
              </button>
            )}
            {openMoment && (
              <button type="button" onClick={openMoment}
                className="inline-flex items-center gap-1.5 rounded-lg border border-violet-300 bg-app-surface px-3.5 py-2 text-sm font-semibold text-violet-700 hover:bg-app-hover">
                <Sparkles className="h-4 w-4" aria-hidden /> Share a Business Moment
              </button>
            )}
            {canInbox && (
              <button type="button" onClick={() => go(asksHref)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-app-border bg-app-surface px-3.5 py-2 text-sm font-semibold text-app-text hover:bg-app-hover">
                <MessageSquareText className="h-4 w-4" aria-hidden /> Check nearby Pulse asks
              </button>
            )}
          </div>
        </section>
        <LocalPotentialCard businessId={businessId} potential={data.local_potential} mailOn={caps.mail_campaigns_on === true && can('ads.view')} />
        {composer}
      </div>
    );
  }

  const views = data.views;
  const funnel = data.funnel;
  const customers = data.customers;
  const revenue = data.revenue;

  return (
    <div className="space-y-4">
      {/* Headline numbers */}
      <div className={`grid grid-cols-2 gap-3 ${showRevenue ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
        <KpiTile label="Page views" value={count(views?.total)} sub={capital(span)} unavailable={!views}
          trend={shownTrend(data, legacyTrend(views))} period={period} />
        <KpiTile label="Button taps" value={count(funnel?.action_taps?.total)} unavailable={!funnel}
          sub={`Call, route, message, quote… · ${span}`} trend={shownTrend(data, funnel?.action_taps?.trend)} period={period} />
        <KpiTile label="Customers · all time" value={count(customers?.total)} unavailable={!customers} period={period}
          onOpen={can('insights.view') ? () => go(businessTabHref(businessId, 'customers')) : undefined} openLabel="Open Customers"
          sub={customers ? (
            <>
              <span className="flex flex-wrap items-center gap-1">
                <span>+{count(customers.new_in_period)} new · {span}</span>
                <TrendPill trend={shownTrend(data, customers.trend)} period={period} />
              </span>
              {customers.repeat_rate != null && customers.paid_customers > 0 && (
                <span className="block">{customers.repeat_rate}% of paying customers came back</span>
              )}
            </>
          ) : null} />
        {showRevenue && (
          <KpiTile label="Revenue" value={revenue ? formatCents(revenue.sales_cents ?? revenue.gross_cents) : ''} unavailable={!revenue} period={period}
            sub={revenue ? `${plural(revenue.sales_count ?? revenue.paid_transactions, 'sale', 'sales')} · ${span}` : null}
            trend={shownTrend(data, revenue?.sales_count != null ? revenue.sales_trend : revenue?.trend)}
            onOpen={can('finance.view') ? () => go(businessTabHref(businessId, 'money')) : undefined} openLabel="Open Money" />
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* 1 · Views over time and where people found you */}
        <InsightCard title="Views over time" eyebrow={capital(span)} className="lg:col-span-2">
          {!views ? (
            <SectionUnavailable what="your page views" onRetry={onRetry} retrying={retrying} />
          ) : (
            <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
              <div className="md:col-span-2">
                <p className="mb-1 text-sm text-app-text-secondary">
                  <span className="font-semibold text-app-text">{plural(views.total, 'page view', 'page views')}</span> in the {span}
                </p>
                <InsightsDailyChart days={views.by_day || []} periodLabel={span} timezone={data.timezone} />
              </div>
              <div>
                <h4 className="mb-1 text-sm font-semibold text-app-text">Where people found you</h4>
                {(views.by_source || []).length === 0 ? (
                  <p className="text-sm text-app-text-secondary">No page views in the {span} yet.</p>
                ) : (
                  <SourceBars sources={views.by_source} />
                )}
              </div>
            </div>
          )}
        </InsightCard>

        {/* 2 · Map opens, page views and button taps */}
        <DiscoveryCard data={data} span={span} />

        {/* 3 · Pulse and Moments */}
        <PresenceCard data={data} span={span} onShareMoment={openMoment} asksHref={canInbox ? asksHref : null} go={go}
          onRetry={onRetry} retrying={retrying} />

        {/* 4 · Quotes and bookings */}
        <ServicesCard data={data} span={span} reviewsHref={can('reviews.view') ? businessTabHref(businessId, 'reviews') : null} go={go}
          onRetry={onRetry} retrying={retrying} />

        {/* 5 · Customers and retention */}
        <CustomersCard data={data} span={span} showRevenue={showRevenue}
          customersHref={businessTabHref(businessId, 'customers')}
          statementHref={can('finance.view') ? `${businessTabHref(businessId, 'money')}&section=statement` : null}
          go={go} onRetry={onRetry} retrying={retrying} />

        {/* 6 · Verified homes nearby */}
        <LocalPotentialCard businessId={businessId} potential={data.local_potential} mailOn={caps.mail_campaigns_on === true && can('ads.view')}
          className="lg:col-span-2" />
      </div>
      {composer}
    </div>
  );
}

function capital(words: string): string {
  return words.charAt(0).toUpperCase() + words.slice(1);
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

function SourceBars({ sources }: { sources: NonNullable<BusinessInsights['views']>['by_source'] }) {
  const sorted = [...sources].sort((a, b) => b.count - a.count);
  const max = sorted[0]?.count || 0;
  return (
    <div>
      {sorted.map((s) => <ShareBar key={s.source} label={sourceLabel(s)} value={s.count} max={max} />)}
    </div>
  );
}

const TAP_WORDS: Array<{ key: 'directions' | 'call' | 'message' | 'quote' | 'website' | 'book'; label: string }> = [
  { key: 'directions', label: 'Directions' },
  { key: 'call', label: 'Call' },
  { key: 'message', label: 'Message' },
  { key: 'quote', label: 'Ask for a quote' },
  { key: 'website', label: 'Website' },
  { key: 'book', label: 'Book' },
];

function DiscoveryCard({ data, span }: { data: BusinessInsights; span: string }) {
  const f = data.funnel;
  const caps = data.capabilities;
  if (!f) {
    return (
      <InsightCard title="How people reach you" eyebrow={capital(span)}>
        <SectionUnavailable what="map opens and button taps" />
      </InsightCard>
    );
  }
  const showMap = caps?.business_map_on === true || f.map_card_opens > 0;
  const taps = TAP_WORDS
    .filter((t) => t.key !== 'book' || caps?.public_scheduling_on === true || (f.action_taps.book ?? 0) > 0)
    .map((t) => ({ ...t, n: Number(f.action_taps[t.key] ?? 0) }))
    .filter((t) => t.n > 0)
    .sort((a, b) => b.n - a.n);
  const steps = [
    showMap && { label: 'Map card opens', value: f.map_card_opens },
    { label: 'Page views', value: f.profile_views ?? data.views?.total ?? null },
    { label: 'Button taps', value: f.action_taps.total },
  ].filter(Boolean) as Array<{ label: string; value: number | null }>;
  return (
    <InsightCard title="How people reach you" eyebrow={capital(span)}>
      <dl className={`grid gap-2 ${steps.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
        {steps.map((s) => (
          <div key={s.label} className="rounded-lg bg-app-surface-sunken px-3 py-2.5">
            <dt className="text-xs text-app-text-secondary">{s.label}</dt>
            <dd className="text-xl font-bold tabular-nums text-app-text">{s.value == null ? '—' : count(s.value)}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-xs text-app-text-muted">
        Each is counted on its own: people can open your page without the map, so these aren’t steps of one path.
      </p>
      <h4 className="mt-4 text-xs font-semibold uppercase tracking-wide text-app-text-secondary">Buttons tapped</h4>
      {taps.length === 0 ? (
        <p className="mt-1 text-sm text-app-text-secondary">No button taps in the {span}.</p>
      ) : (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Buttons tapped">
          {taps.map((t) => <li key={t.key}><Pill>{t.label} · <span className="ml-1 font-semibold tabular-nums text-app-text">{count(t.n)}</span></Pill></li>)}
        </ul>
      )}
    </InsightCard>
  );
}

function PresenceCard({ data, span, onShareMoment, asksHref, go, onRetry, retrying }: {
  data: BusinessInsights;
  span: string;
  onShareMoment: (() => void) | null;
  asksHref: string | null;
  go: (href: string) => void;
  onRetry: () => void;
  retrying: boolean;
}) {
  const caps = data.capabilities;
  const momentsOn = caps?.business_moments_on === true;
  const repliesOn = caps?.business_pulse_replies_on === true;
  if (!momentsOn && !repliesOn) return null;
  const p = data.presence;
  const m = p?.moments;
  const r = p?.pulse_replies;
  const quota = r?.unsolicited_quota;
  const top = m?.top_moment;
  return (
    <InsightCard title="Pulse & Moments" eyebrow={capital(span)}>
      {!p ? (
        <SectionUnavailable what="Pulse and Moments" onRetry={onRetry} retrying={retrying} />
      ) : (
        <div className="space-y-4">
          {momentsOn && (
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wide text-app-text-secondary">Business Moments</h4>
              {!m ? <SectionUnavailable what="your Moments" /> : (
                <>
                  <StatRow label="Posted" value={<>{count(m.posted_count)}{m.live_now_count > 0 && <span className="ml-1 text-xs font-medium text-green-700">· {count(m.live_now_count)} live now</span>}</>} />
                  <StatRow label="Views" value={count(m.total_views)} />
                  <StatRow label="Action chip taps" value={count(m.action_taps)} />
                  {top && (
                    <div className="mt-2 rounded-lg bg-app-surface-sunken px-3 py-2.5 text-sm">
                      <p className="text-xs font-medium text-app-text-secondary">Top Moment</p>
                      {top.caption && <p className="mt-0.5 line-clamp-2 text-app-text">“{top.caption}”</p>}
                      <p className="mt-0.5 text-xs text-app-text-secondary">
                        {plural(top.views, 'view', 'views')} · {plural(top.action_taps, 'tap', 'taps')}{top.action_label ? ` on “${top.action_label}”` : ''}
                      </p>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
          {repliesOn && (
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wide text-app-text-secondary">Pulse replies</h4>
              {!r ? <SectionUnavailable what="your Pulse replies" /> : (
                <>
                  <StatRow label="Replies sent" value={count(r.replies_sent)} />
                  <StatRow label="Marked Helpful" value={count(r.helpful_count)} />
                  {quota && <StatRow label="Unprompted replies left this week" value={`${count(quota.remaining)} of ${count(quota.limit)}`} />}
                </>
              )}
            </div>
          )}
          {(onShareMoment || (asksHref && (r?.matched_asks_open ?? 0) > 0)) && (
            <div className="flex flex-wrap gap-2 pt-1">
              {momentsOn && onShareMoment && (
                <button type="button" onClick={onShareMoment}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-700">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden /> Share a Moment
                </button>
              )}
              {repliesOn && asksHref && (r?.matched_asks_open ?? 0) > 0 && (
                <button type="button" onClick={() => go(asksHref)}
                  className="rounded-lg border border-app-border px-3 py-1.5 text-xs font-semibold text-app-text hover:bg-app-hover">
                  View {plural(r?.matched_asks_open, 'nearby ask', 'nearby asks')} →
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </InsightCard>
  );
}

function ServicesCard({ data, span, reviewsHref, go, onRetry, retrying }: {
  data: BusinessInsights;
  span: string;
  reviewsHref: string | null;
  go: (href: string) => void;
  onRetry: () => void;
  retrying: boolean;
}) {
  const s = data.services;
  const reviews = data.reviews;
  const showBookings = Boolean(s && (data.capabilities?.public_scheduling_on === true || s.bookings_completed > 0 || s.bookings_cancelled > 0));
  const median = minutesWords(s?.median_response_minutes);
  const unreplied = reviews?.unreplied_count ?? 0;
  return (
    <InsightCard title="Quotes & bookings" eyebrow={capital(span)}>
      {!s ? (
        <SectionUnavailable what="quotes and bookings" onRetry={onRetry} retrying={retrying} />
      ) : (
        <div className="divide-y divide-app-border-subtle">
          <div className="pb-2">
            <StatRow label="Quote requests" value={count(s.quote_requests)} />
            <StatRow label="Quotes sent" value={count(s.quotes_sent)} />
            <StatRow
              label="Quotes accepted"
              hint={s.quote_acceptance_rate != null ? `${s.quote_acceptance_rate}% of quotes sent` : undefined}
              value={`${count(s.quotes_accepted)} of ${count(s.quotes_sent)}`}
            />
            <StatRow label="Typical first reply" hint="Median time to answer a quote request" value={median ?? '—'} />
          </div>
          {/* Wave D: pickup orders from the page; absent from an older server. */}
          {s.orders_completed != null && (s.orders_completed > 0 || s.order_acceptance_rate != null) && (
            <div className="py-2">
              <StatRow label="Orders picked up" value={count(s.orders_completed)} />
              {s.order_acceptance_rate != null && <StatRow label="Orders accepted" hint="Of the orders you answered, or that ran out" value={`${s.order_acceptance_rate}%`} />}
            </div>
          )}
          {showBookings && (
            <div className="py-2">
              <StatRow label="Bookings completed" value={count(s.bookings_completed)} />
              <StatRow label="Bookings cancelled" value={count(s.bookings_cancelled)} />
            </div>
          )}
        </div>
      )}
      <div className="mt-2 border-t border-app-border-subtle pt-2">
        {!reviews ? (
          <SectionUnavailable what="reviews" />
        ) : reviews.count > 0 && reviews.average_rating != null ? (
          <StatRow
            label="New reviews"
            hint={`Average of ${plural(reviews.count, 'new review', 'new reviews')}`}
            value={<>{Number(reviews.average_rating).toFixed(1)}<span className="text-amber-500" aria-hidden>★</span><span className="sr-only"> stars</span> · {count(reviews.count)}</>}
          />
        ) : (
          <StatRow label="New reviews" value="0" />
        )}
        {unreplied > 0 && reviewsHref && (
          <button type="button" onClick={() => go(reviewsHref)} className="mt-1 text-xs font-semibold text-violet-700 hover:underline">
            {plural(unreplied, 'review is', 'reviews are')} waiting for your reply →
          </button>
        )}
      </div>
    </InsightCard>
  );
}

function CustomersCard({ data, span, showRevenue, customersHref, statementHref, go, onRetry, retrying }: {
  data: BusinessInsights;
  span: string;
  showRevenue: boolean;
  customersHref: string;
  statementHref: string | null;
  go: (href: string) => void;
  onRetry: () => void;
  retrying: boolean;
}) {
  const c = data.customers;
  const rev = data.revenue;
  return (
    <InsightCard title="Customers & retention">
      {!c ? (
        <SectionUnavailable what="your customers" onRetry={onRetry} retrying={retrying} />
      ) : (
        <>
          <StatRow label="Customers" hint="All time" value={count(c.total)} />
          <StatRow label="New customers" hint={capital(span)} value={
            <span className="inline-flex items-center gap-1.5">{count(c.new_in_period)}<TrendPill trend={shownTrend(data, c.trend)} period={data.period} /></span>
          } />
          <StatRow
            label="Came back"
            hint={c.repeat_rate != null && c.paid_customers > 0
              ? 'Share of paying customers who paid more than once'
              : 'No paying customers yet'}
            value={c.repeat_rate != null && c.paid_customers > 0
              ? `${count(c.repeat_customers)} of ${count(c.paid_customers)} · ${c.repeat_rate}%`
              : '—'}
          />
          {c.by_source && (
            <>
              <StatRow label="Brought by Pantopus" hint="All time" value={count(c.by_source.pantopus)} />
              <StatRow label="Your own customers" hint="All time" value={count(c.by_source.own)} />
            </>
          )}
        </>
      )}
      {showRevenue && (
        <div className="mt-3 border-t border-app-border-subtle pt-3">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-app-text-secondary">Revenue · {span}</h4>
          {!rev ? <SectionUnavailable what="revenue" onRetry={onRetry} retrying={retrying} /> : (
            <>
              <StatRow label="Paid by customers" hint={`${plural(rev.paid_transactions, 'payment', 'payments')}${rev.tips_cents ? `, ${formatCents(rev.tips_cents)} of it tips` : ''}`}
                value={formatCents(rev.gross_cents)} />
              {rev.refunded_cents > 0 && <StatRow label="Refunded" value={formatCents(rev.refunded_cents)} />}
              {(rev.fees_cents ?? 0) > 0 && <StatRow label="Fees" hint="Pantopus and card fees" value={formatCents(rev.fees_cents)} />}
              <StatRow label="Yours after refunds and fees" hint="As your Monthly Statement counts it" value={formatCents(rev.net_cents)} />
              {(rev.pickup_orders ?? 0) > 0 && (
                <StatRow label="Paid to you at pickup" hint={`${plural(rev.pickup_orders, 'order', 'orders')}. You took this money yourself, so it isn’t in your payouts or your Monthly Statement`}
                  value={formatCents(rev.pickup_cents)} />
              )}
              {(rev.covered_orders ?? 0) > 0 && (
                <StatRow label="Orders a gift card or reward paid for" hint="A gift card’s money counts on the day it was sold" value={count(rev.covered_orders)} />
              )}
              {rev.avg_order_cents != null && <StatRow label="Average payment" value={formatCents(rev.avg_order_cents)} />}
              {rev.by_basis && (
                <>
                  <StatRow label="From customers Pantopus brought" value={formatCents(rev.by_basis.pantopus_cents)} />
                  <StatRow label="From your own customers" value={formatCents(rev.by_basis.own_cents)} />
                </>
              )}
            </>
          )}
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => go(customersHref)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-700">
          <Users className="h-3.5 w-3.5" aria-hidden /> Open Customers →
        </button>
        {showRevenue && statementHref && (
          <button type="button" onClick={() => go(statementHref)}
            className="rounded-lg border border-app-border px-3 py-1.5 text-xs font-semibold text-app-text hover:bg-app-hover">
            Monthly Statement →
          </button>
        )}
      </div>
    </InsightCard>
  );
}

/**
 * Verified homes near the business (F-INV-3): the server's rounded bands only, for each distance it offers. Below ten
 * homes it says "Growing nearby"; a home-based business is read around its general area, never its address.
 */
function LocalPotentialCard({ businessId, potential: inPayload, mailOn, className = '' }: {
  businessId: string;
  potential: LocalPotential | null | undefined;
  mailOn: boolean;
  className?: string;
}) {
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
  const mailReady = Boolean(mail?.available && mailOn && mail.href);

  return (
    <InsightCard title="Verified homes nearby" eyebrow="Local potential" className={className}>
      {potential === undefined ? (
        <p className="text-sm text-app-text-secondary">Not available yet.</p>
      ) : !potential && alone.isLoading ? (
        <div className="h-24 animate-pulse rounded-lg bg-app-surface-sunken" aria-busy="true" aria-label="Loading verified homes nearby" />
      ) : !potential ? (
        <SectionUnavailable what="verified homes nearby" onRetry={() => void alone.refetch()} retrying={alone.isFetching} />
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <div>
            {radii.length > 0 ? (
              <>
                <div role="group" aria-label="Distance" className="inline-flex rounded-lg border border-app-border p-0.5">
                  {radii.map((r) => (
                    <button key={r.radius_miles} type="button" onClick={() => setRadius(r.radius_miles)} aria-pressed={radius === r.radius_miles}
                      aria-label={`Within ${r.radius_miles} ${r.radius_miles === 1 ? 'mile' : 'miles'}`}
                      className={`rounded-md px-3 py-1 text-sm font-semibold ${radius === r.radius_miles ? 'bg-violet-600 text-white' : 'text-app-text-secondary hover:bg-app-hover'}`}>
                      {r.radius_miles} mi
                    </button>
                  ))}
                </div>
                {shown && (
                  <div className="mt-3" aria-live="polite">
                    <p className="text-2xl font-bold text-app-text">{shown.display}</p>
                    <p className="text-sm text-app-text-secondary">
                      within {shown.radius_miles} {shown.radius_miles === 1 ? 'mile' : 'miles'} of {potential.is_home_based ? 'your general area' : 'your storefront'}
                    </p>
                  </div>
                )}
              </>
            ) : (
              <p className="text-sm text-app-text-secondary">Add your business location to see verified homes nearby.</p>
            )}
            {demand?.display && demand.tier !== 'none' && (
              <p className="mt-3 text-sm">
                <span className="block font-semibold text-app-text">{demand.display}</span>
                <span className="block text-xs text-app-text-secondary">Pulse asks nearby in your categories</span>
              </p>
            )}
            <p className="mt-3 text-xs text-app-text-muted">
              Shown in rounded ranges and never below 10 homes, so no single home can be picked out.
              {potential.is_home_based ? ' Measured around your general area, never your address.' : ''}
            </p>
          </div>
          {mail && (
            <div className="rounded-lg border border-violet-200 bg-app-business-bg/50 p-4 dark:border-violet-800">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-app-business">Digital Mailbox</p>
              <p className="mt-1 text-sm font-semibold text-app-text">{mail.headline}</p>
              <p className="mt-1 text-xs text-app-text-secondary">{mail.subcopy}</p>
              <p className="mt-1 text-xs text-app-text-muted">Mailers reach verified homes that haven&apos;t turned local offers off.</p>
              {mailReady ? (
                <a href={mail.href!} className="mt-3 inline-flex rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-700">
                  Send a Digital Mailer
                </a>
              ) : !mail.available ? (
                <span className="mt-3 inline-flex cursor-default rounded-lg bg-app-surface-sunken px-3 py-1.5 text-xs font-semibold text-app-text-secondary" aria-disabled="true">
                  Coming soon
                </span>
              ) : null}
            </div>
          )}
        </div>
      )}
    </InsightCard>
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
