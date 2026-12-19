import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useMoneyHub } from '@/components/business/money/useMoneyHub';
import { useCanShareMoment } from '@/components/business/insights/useCanShareMoment';
import { useBusinessInsights, useNow } from '@/components/business/insights/useBusinessInsights';
import { count, isWaveF, legacyTrend, plural, shownTrend, updatedWords } from '@/components/business/insights/insightsFormat';
import { KpiSkeleton, KpiTile } from '@/components/business/insights/InsightsParts';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { kindLabel } from '@/components/business/shared/catalogItemForm';
import { formatCents } from '@/components/money/money';
import * as api from '@pantopus/api';
import type {
  BusinessUser,
  BusinessProfile,
  BusinessLocation,
  OnboardingStatus,
  FoundingOfferStatus,
} from '@pantopus/api';
import type { LucideIcon } from 'lucide-react';
import { MapPin, Package, Users, FileText, Sparkles, BarChart3, Contact, Receipt, Mailbox } from 'lucide-react';
import { toast } from '@/components/ui/toast-store';
import { safeHttpUrl } from '@/lib/safeHttpUrl';

const MomentComposer = dynamic(() => import('./BusinessMomentComposer'), { ssr: false });

interface OverviewTabProps {
  business: BusinessUser;
  profile: BusinessProfile;
  locations: BusinessLocation[];
  team: Record<string, any>[];
  catalog: Record<string, any>[];
  pages: Record<string, any>[];
  businessId: string;
  onboarding: OnboardingStatus | null;
  foundingOffer: FoundingOfferStatus | null;
  onUpdate: () => void;
  /** The member's permissions (the workspace's rule); the server checks every call again. */
  can?: (permission: string) => boolean;
  /** Wave F (business_insights_v2): the live week, the action queue and quick actions in place of the static counts. */
  liveHome?: boolean;
  /** Whether Wave F is on isn't known yet: the live week's placeholders hold its place. */
  liveHomePending?: boolean;
  /** Wave E: Mail & Offers is open for this person (business_mail_campaigns and ads.view). */
  mailOffers?: boolean;
  /** Wave D: this person may bring the catalog in (and the server can read one). */
  canImport?: boolean;
}

export default function OverviewTab({
  business,
  profile,
  locations,
  team,
  catalog,
  pages,
  businessId,
  onboarding,
  foundingOffer,
  onUpdate,
  can = () => false,
  liveHome = false,
  liveHomePending = false,
  mailOffers = false,
  canImport = false,
}: OverviewTabProps) {
  const router = useRouter();
  const [momentOpen, setMomentOpen] = useState(false);
  const dashPath = `/app/businesses/${businessId}/dashboard`;
  // The server lists this business among those this person may post Moments for: verified, with a public storefront,
  // their role allowing it, and Business Moments on.
  const { canShare: canShareMoment, meId } = useCanShareMoment(businessId);
  // Wave F: this week, live (the same cached read Insights uses for 7d).
  const canInsights = can('insights.view');
  const week = useBusinessInsights(businessId, '7d', canInsights);
  const weekData = week.data && isWaveF(week.data) ? week.data : null;
  const live = canInsights && (liveHomePending || (liveHome && !week.isError && !(week.data && !weekData)));
  // What founding gives, in the server's words (money loop): without them the banner says nothing about money.
  const foundingText = useMoneyHub(businessId).data?.fee_rule?.founding_text || null;

  // Onboarding checklist dismissal
  const [checklistDismissed, setChecklistDismissed] = useState(false);
  useEffect(() => {
    try {
      const dismissed = localStorage.getItem(`pantopus_onboarding_dismissed_${businessId}`);
      if (dismissed === 'true') setChecklistDismissed(true);
    } catch {}
  }, [businessId]);

  const dismissChecklist = () => {
    setChecklistDismissed(true);
    try { localStorage.setItem(`pantopus_onboarding_dismissed_${businessId}`, 'true'); } catch {}
  };

  // Founding offer banner dismissal
  const [foundingDismissed, setFoundingDismissed] = useState(false);
  useEffect(() => {
    try {
      const dismissed = localStorage.getItem(`pantopus_founding_dismissed_${businessId}`);
      if (dismissed === 'true') setFoundingDismissed(true);
    } catch {}
  }, [businessId]);

  const [claimingSlot, setClaimingSlot] = useState(false);

  const claimFoundingSlot = async () => {
    setClaimingSlot(true);
    try {
      const res = await api.businesses.claimFoundingOffer(businessId);
      toast.success(res.message);
      onUpdate();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to claim founding slot';
      toast.error(msg);
    } finally {
      setClaimingSlot(false);
    }
  };

  // Map action paths to tabs
  const actionToTab = (action: string | null): string | null => {
    if (!action) return null;
    if (action.includes('/locations')) return 'locations';
    if (action.includes('/catalog')) return 'catalog';
    if (action.includes('/profile')) return 'profile';
    if (action.includes('/verification') || action.includes('/settings')) return 'settings';
    if (action.includes('/pages')) return 'pages';
    if (action.includes('/team')) return 'team';
    return null;
  };

  const websiteHref = safeHttpUrl(profile?.website);
  const websiteName = websiteHref ? new URL(websiteHref).hostname.replace(/^www\./, '') : null;

  // Quick stats
  const stats: { label: string; value: number; icon: LucideIcon; tab: string; one: string; many: string }[] = [
    { label: 'Locations', value: locations.length, icon: MapPin, tab: 'locations', one: 'location', many: 'locations' },
    { label: 'Catalog items', value: catalog.length, icon: Package, tab: 'catalog', one: 'catalog item', many: 'catalog items' },
    { label: 'Team members', value: team.length, icon: Users, tab: 'team', one: 'team member', many: 'team members' },
    { label: 'Pages', value: pages.length, icon: FileText, tab: 'pages', one: 'page', many: 'pages' },
  ];

  // Use backend onboarding if available, fall back to legacy checks
  const hasOnboarding = onboarding && onboarding.checklist && onboarding.total_count > 0;
  const showChecklist = hasOnboarding && onboarding.completed_count < onboarding.total_count && !checklistDismissed;

  // Legacy setup checklist (fallback)
  const checks = [
    { label: 'Add a description', done: !!profile?.description },
    { label: 'Add a location', done: locations.length > 0 },
    { label: 'Add a catalog item', done: catalog.length > 0 },
    { label: 'Publish your profile', done: profile?.is_published },
  ];
  const checksDone = checks.filter((c) => c.done).length;
  const showLegacyChecklist = !hasOnboarding && checksDone < checks.length;

  // Profile completeness
  const completeness = onboarding?.profile_completeness ?? profile?.profile_completeness ?? null;
  const showCompleteness = completeness !== null && completeness < 100;
  const completenessColor = completeness != null
    ? completeness <= 33 ? 'bg-red-500' : completeness <= 66 ? 'bg-yellow-500' : 'bg-green-500'
    : 'bg-surface-muted';

  // Founding offer visibility
  const userHasSlot = foundingOffer?.user_businesses?.some((b) => b.business_user_id === businessId);
  const showFoundingBanner = foundingOffer && foundingOffer.is_offer_active && !userHasSlot && !foundingDismissed;

  return (
    <div className="space-y-6">
      {/* Founding Business Banner */}
      {showFoundingBanner && (
        <div className="rounded-xl border border-amber-300 bg-gradient-to-r from-amber-50 to-yellow-50 dark:from-amber-950/40 dark:to-yellow-950/40 p-5 relative">
          <button
            onClick={() => {
              setFoundingDismissed(true);
              try { localStorage.setItem(`pantopus_founding_dismissed_${businessId}`, 'true'); } catch {}
            }}
            className="absolute top-3 left-3 text-amber-700 hover:text-amber-800 text-sm font-medium"
            aria-label="Dismiss founding business banner"
          >
            Dismiss
          </button>
          <div className="flex items-center justify-between gap-4 flex-wrap pl-16">
            <div>
              <div className="text-sm font-semibold text-amber-900">
                Become a Founding Business — {foundingOffer.slots_remaining} spots remaining!
              </div>
              <div className="text-xs text-amber-700 mt-1">
                {foundingText || 'Join the first 50 businesses on Pantopus as a Founding Business.'}
              </div>
            </div>
            <button
              onClick={claimFoundingSlot}
              disabled={claimingSlot}
              className="px-4 py-2 rounded-lg bg-amber-700 text-white text-sm font-semibold hover:bg-amber-800 disabled:opacity-50 transition whitespace-nowrap"
            >
              {claimingSlot ? 'Claiming…' : 'Claim your spot'}
            </button>
          </div>
        </div>
      )}

      {/* Onboarding Checklist (backend-driven) */}
      {showChecklist && (
        <div className="rounded-xl border border-app bg-surface p-5 relative">
          <button
            onClick={dismissChecklist}
            className="absolute top-3 right-3 text-app-muted hover:text-app-secondary text-sm font-medium"
            aria-label="Dismiss Getting Started checklist"
          >
            Dismiss
          </button>
          <div className="flex items-center justify-between mb-2 pr-14">
            <div className="text-sm font-semibold text-app">Getting Started</div>
            <div className="text-xs text-app-secondary">{onboarding!.completed_count} of {onboarding!.total_count} complete</div>
          </div>
          <div className="w-full bg-surface-muted rounded-full h-2 mb-3">
            <div
              className="bg-sky-600 h-2 rounded-full transition-all"
              style={{ width: `${(onboarding!.completed_count / onboarding!.total_count) * 100}%` }}
            />
          </div>
          <div className="space-y-1.5">
            {onboarding!.checklist.map((item) => {
              const targetTab = actionToTab(item.action);
              return (
                <div key={item.key} className="flex items-center justify-between text-sm">
                  <div className="flex items-center gap-2">
                    <span className={item.done ? 'text-green-600' : 'text-app-muted'}>{item.done ? '✓' : '○'}</span>
                    <span className={item.done ? 'text-app-muted line-through' : 'text-app'}>{item.label}</span>
                  </div>
                  {!item.done && targetTab && (
                    <button
                      onClick={() => router.push(
                        // Verification is on the legal settings page; the Settings tab only links to it.
                        item.action?.includes('/verification')
                          ? `/app/business/${businessId}/settings/legal`
                          : `${dashPath}?tab=${targetTab}`,
                      )}
                      className="text-sky-600 hover:text-sky-800 text-xs"
                      aria-label={item.label}
                    >
                      &rarr;
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Legacy setup progress (fallback when no backend onboarding) */}
      {showLegacyChecklist && (
        <div className="rounded-xl border border-violet-200 bg-violet-50 p-5">
          <div className="text-sm font-semibold text-violet-800 mb-2">
            Setup Progress ({checksDone}/{checks.length})
          </div>
          <div className="w-full bg-violet-200 rounded-full h-2 mb-3">
            <div
              className="bg-violet-600 h-2 rounded-full transition-all"
              style={{ width: `${(checksDone / checks.length) * 100}%` }}
            />
          </div>
          <div className="space-y-1.5">
            {checks.map((c, i) => (
              <div key={i} className="flex items-center gap-2 text-sm">
                <span className={c.done ? 'text-green-600' : 'text-app-muted'}>{c.done ? '✓' : '○'}</span>
                <span className={c.done ? 'text-app-secondary line-through' : 'text-app'}>{c.label}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Profile Completeness */}
      {showCompleteness && (
        <div className="rounded-xl border border-app bg-surface p-4">
          <div className="flex items-center justify-between mb-2">
            <div className="text-sm font-medium text-app-strong">Profile Completeness: {completeness}%</div>
          </div>
          <div className="w-full bg-surface-muted rounded-full h-2">
            <div
              className={`${completenessColor} h-2 rounded-full transition-all`}
              style={{ width: `${completeness}%` }}
            />
          </div>
        </div>
      )}

      {/* Wave D: an empty catalog is one tap from a full one, most of all right after a claim that found the website. */}
      {canImport && catalog.length === 0 && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-violet-200 bg-app-business-bg p-5" data-testid="overview-import">
          <div className="min-w-0 max-w-2xl">
            <div className="flex items-center gap-2 text-sm font-semibold text-app"><Sparkles className="h-4 w-4 text-app-business" aria-hidden />{websiteName ? 'Import your menu and services automatically' : 'Import your catalog in 60 seconds'}</div>
            <p className="mt-0.5 text-xs text-app-secondary">
              {websiteName ? `Pantopus reads the items, prices and photos on ${websiteName}. You check them before anything goes on your page.` : 'From your website, a photo of your menu, your register or a spreadsheet. You check it before anything goes on your page.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {websiteName && <button type="button" onClick={() => router.push(`${dashPath}?tab=catalog&import=url&read=1`)} data-testid="overview-import-website" className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700">Read {websiteName}</button>}
            <button type="button" onClick={() => router.push(`${dashPath}?tab=catalog`)} className={websiteName ? 'rounded-lg border border-app-strong px-4 py-2 text-sm font-semibold text-app-strong hover:bg-surface-raised' : 'rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700'}>{websiteName ? 'Another way' : 'Start'}</button>
          </div>
        </div>
      )}

      {live ? (
        <LiveWeek
          businessId={businessId}
          data={weekData}
          loading={!weekData}
          can={can}
          business={business}
          canShareMoment={canShareMoment}
          onShareMoment={() => setMomentOpen(true)}
          go={(href) => router.push(href)}
          mailOffers={mailOffers}
        />
      ) : (
        <>
          {/* Stats grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {stats.map((s) => (
              <button
                key={s.label}
                onClick={() => router.push(`${dashPath}?tab=${s.tab}`)}
                className="rounded-xl border border-app bg-surface p-4 text-left hover:border-app-strong transition"
              >
                <div className="mb-1"><s.icon className="w-6 h-6 text-app-secondary" /></div>
                <div className="text-2xl font-bold text-app">{s.value}</div>
                <div className="text-xs text-app-secondary">{s.label}</div>
              </button>
            ))}
          </div>

          {canShareMoment && (
            <div className="rounded-xl border border-violet-200 dark:border-violet-800 bg-violet-50/60 dark:bg-violet-950/25 p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-app flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-violet-600" />
                  Share a Business Moment
                </div>
                <p className="text-xs text-app-secondary mt-0.5">
                  Pin a 6h or 24h update to your storefront on the Pulse map with an optional action chip.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMomentOpen(true)}
                className="rounded-lg bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-violet-700 transition"
              >
                Share a Moment
              </button>
            </div>
          )}

          {mailOffers && (
            <div className="rounded-xl border border-app bg-surface p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-app flex items-center gap-1.5">
                  <Mailbox className="w-4 h-4 text-violet-600" />
                  Mail &amp; Offers
                </div>
                <p className="text-xs text-app-secondary mt-0.5">
                  Send a coupon or a postcard to verified homes nearby, and pay only when a home reads it.
                </p>
              </div>
              <button
                type="button"
                onClick={() => router.push(`${dashPath}?tab=mail`)}
                className="rounded-lg border border-app-strong px-3.5 py-2 text-xs font-semibold text-app-strong hover:bg-surface-raised transition"
              >
                Open Mail &amp; Offers
              </button>
            </div>
          )}
        </>
      )}

      {momentOpen && meId && (
        <MomentComposer
          account={meId}
          initialBusinessId={businessId}
          onClose={() => setMomentOpen(false)}
          onDone={(msg) => {
            setMomentOpen(false);
            toast.success(msg);
          }}
        />
      )}

      {/* Rating (the live week shows it as a tile when the member can't see money) */}
      {business?.review_count != null && business.review_count > 0 && !(live && !(weekData?.capabilities?.can_view_finance)) && (
        <div className="rounded-xl border border-app bg-surface p-5">
          <div className="flex items-center gap-3">
            <div className="text-3xl font-bold text-app">{business.average_rating?.toFixed(1)}</div>
            <div>
              <div className="text-yellow-500 text-lg">{'★'.repeat(Math.round(business.average_rating || 0))}</div>
              <div className="text-xs text-app-secondary">{business.review_count} reviews</div>
            </div>
          </div>
        </div>
      )}

      {/* Recent catalog */}
      {catalog.length > 0 && (
        <div className="rounded-xl border border-app bg-surface p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-app">Catalog</h3>
            <button onClick={() => router.push(`${dashPath}?tab=catalog`)} className="text-xs text-violet-600 hover:underline">
              View all
            </button>
          </div>
          <div className="space-y-2">
            {catalog.slice(0, 5).map((item: Record<string, any>) => (
              <div key={item.id} className="flex items-center justify-between py-1.5">
                <div>
                  <div className="text-sm font-medium text-app">{item.name}</div>
                  <div className="text-xs text-app-secondary capitalize">{kindLabel(item.kind)}</div>
                </div>
                {item.price_cents != null && (
                  <div className="text-sm font-semibold text-app-strong">
                    ${(item.price_cents / 100).toFixed(2)}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Business snapshot: the counts the live week replaced, one tap away. */}
      {live && (
        <nav aria-label="Business snapshot" className="flex flex-wrap items-center gap-x-1 gap-y-1 text-sm text-app-secondary">
          {stats.map((s, i) => (
            <span key={s.label} className="inline-flex items-center gap-1">
              {i > 0 && <span aria-hidden className="text-app-muted">·</span>}
              <button type="button" onClick={() => router.push(`${dashPath}?tab=${s.tab}`)} className="inline-flex items-center gap-1 hover:text-app-strong hover:underline">
                <s.icon className="h-3.5 w-3.5" aria-hidden />
                {plural(s.value, s.one, s.many)}
              </button>
            </span>
          ))}
        </nav>
      )}
    </div>
  );
}

/** "2 new orders" (Wave D): above everything on Overview and in a stronger colour, since each waits only minutes for an answer. */
export function NewOrdersPill({ count: orders, onOpen }: { count: number; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} data-testid="pending-orders"
      className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-700">
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" aria-hidden />
      {plural(orders, 'new order', 'new orders')}
    </button>
  );
}

/**
 * This week, live (Wave F §5.1): what needs an answer (shown only while something does), four numbers for the last 7
 * days, and the quick actions. Revenue only for a member with finance.view (the server sends it to no one else);
 * otherwise the business's rating.
 */
function LiveWeek({ businessId, data, loading, can, business, canShareMoment, onShareMoment, go, mailOffers = false }: {
  mailOffers?: boolean;
  businessId: string;
  data: api.BusinessInsights | null;
  loading: boolean;
  can: (permission: string) => boolean;
  business: BusinessUser;
  canShareMoment: boolean;
  onShareMoment: () => void;
  go: (href: string) => void;
}) {
  const tab = (key: Parameters<typeof businessTabHref>[1], extra = '') => `${businessTabHref(businessId, key)}${extra}`;
  const q = data?.action_queue || null;
  // Said only when the numbers are more than a minute old (the server may answer from a recent copy).
  const updated = updatedWords(data?.generated_at, useNow());
  const queue = q ? [
    can('inbox.reply') && (q.unread_messages ?? 0) > 0 && { key: 'unread', text: plural(q.unread_messages, 'unread message', 'unread messages'), href: tab('inbox') },
    (can('quotes.manage') || can('finance.view')) && (q.pending_quotes ?? 0) > 0 && { key: 'quotes', text: plural(q.pending_quotes, 'pending quote', 'pending quotes'), href: tab('quotes') },
    can('inbox.reply') && (q.matched_pulse_asks ?? 0) > 0 && { key: 'asks', text: plural(q.matched_pulse_asks, 'nearby Pulse ask', 'nearby Pulse asks'), href: tab('inbox', '&section=mentions') },
    can('reviews.view') && (q.unreplied_reviews ?? 0) > 0 && { key: 'reviews', text: plural(q.unreplied_reviews, 'unreplied review', 'unreplied reviews'), href: tab('reviews') },
  ].filter(Boolean) as Array<{ key: string; text: string; href: string }> : [];
  const liveMoments = q?.live_moments ?? data?.presence?.moments?.live_now_count ?? 0;
  const finance = data?.capabilities?.can_view_finance === true;
  const c = data?.customers;
  const f = data?.funnel;
  const quoteRequests = data?.services?.quote_requests;
  // The all-time rating, as the public page shows it: the server's all-time pair when it sends it, else the business's.
  const allTime = data?.reviews?.average_rating_all_time;
  const reviewTotal = allTime != null ? data?.reviews?.total_count ?? 0 : business?.review_count ?? 0;
  const rating = allTime != null ? allTime : reviewTotal ? business?.average_rating ?? null : null;
  const actionButton = 'inline-flex items-center gap-1.5 rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm font-medium text-app-text hover:bg-app-hover';

  return (
    <div className="space-y-4">
      {queue.length > 0 && (
        <nav aria-label="Needs your attention" className="flex flex-wrap gap-2">
          {queue.map((item) => (
            <button key={item.key} type="button" onClick={() => go(item.href)}
              className="inline-flex items-center gap-1.5 rounded-full border border-violet-200 bg-app-business-bg px-3 py-1.5 text-sm font-semibold text-app-business hover:border-violet-400 dark:border-violet-800">
              <span className="h-1.5 w-1.5 rounded-full bg-violet-600" aria-hidden />
              {item.text}
            </button>
          ))}
        </nav>
      )}

      <section aria-label="This week">
        <h2 className="mb-2 text-sm font-semibold text-app-text">
          This week <span className="font-normal text-app-text-secondary">· last 7 days{updated ? ` · ${updated}` : ''}</span>
        </h2>
        {loading || !data ? (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-busy="true"><KpiSkeleton /><KpiSkeleton /><KpiSkeleton /><KpiSkeleton /></div>
        ) : (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiTile label="Page views" value={count(data.views?.total)} unavailable={!data.views} sub="Last 7 days" trend={shownTrend(data, legacyTrend(data.views))} period="7d"
              onOpen={() => go(tab('insights'))} openLabel="Open Insights" />
            <KpiTile label="Inquiries & quotes" value={count(f?.action_taps?.total)} unavailable={!f} period="7d"
              trend={shownTrend(data, f?.action_taps?.trend)}
              sub={`Button taps${quoteRequests != null ? ` · ${plural(quoteRequests, 'quote request', 'quote requests')}` : ''}`}
              onOpen={() => go(tab('insights'))} openLabel="Open Insights" />
            <KpiTile label="Customers · all time" value={count(c?.total)} unavailable={!c} period="7d"
              sub={c ? `+${count(c.new_in_period)} new in last 7 days${c.repeat_rate != null && c.paid_customers > 0 ? ` · ${c.repeat_rate}% of paying came back` : ''}` : null}
              onOpen={() => go(tab('customers'))} openLabel="Open Customers" />
            {finance ? (
              <KpiTile label="Revenue" value={data.revenue ? formatCents(data.revenue.gross_cents) : ''} unavailable={!data.revenue} period="7d"
                sub="Paid by customers · last 7 days" trend={shownTrend(data, data.revenue?.trend)}
                onOpen={() => go(tab('money'))} openLabel="Open Money" />
            ) : (
              <KpiTile label="Rating & reviews" period="7d"
                value={rating != null && reviewTotal > 0 ? <>{Number(rating).toFixed(1)}<span className="text-amber-500" aria-hidden>★</span><span className="sr-only"> stars</span></> : '—'}
                sub={reviewTotal ? `${plural(reviewTotal, 'review', 'reviews')} all time${data.reviews?.count ? ` · ${count(data.reviews.count)} new this week` : ''}` : 'No reviews yet'}
                onOpen={can('reviews.view') ? () => go(tab('reviews')) : undefined} openLabel="Open Reviews" />
            )}
          </div>
        )}
      </section>

      <div className="flex flex-wrap gap-2" aria-label="Quick actions" role="group">
        {canShareMoment && (
          <button type="button" onClick={onShareMoment}
            className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-2 text-sm font-semibold text-white hover:bg-violet-700">
            <Sparkles className="h-4 w-4" aria-hidden /> Share a Moment
            {liveMoments > 0 && <span className="rounded-full bg-white/20 px-1.5 text-xs">{count(liveMoments)} live</span>}
          </button>
        )}
        {can('finance.manage') && (
          <button type="button" onClick={() => go(tab('money', '&section=invoices'))} className={actionButton}>
            <Receipt className="h-4 w-4 text-app-text-secondary" aria-hidden /> Create Pay-Link / Invoice
          </button>
        )}
        {can('insights.view') && (
          <button type="button" onClick={() => go(tab('insights'))} className={actionButton}>
            <BarChart3 className="h-4 w-4 text-app-text-secondary" aria-hidden /> View Insights
          </button>
        )}
        {can('insights.view') && (
          <button type="button" onClick={() => go(tab('customers'))} className={actionButton}>
            <Contact className="h-4 w-4 text-app-text-secondary" aria-hidden /> Customers
          </button>
        )}
        {mailOffers && (
          <button type="button" onClick={() => go(tab('mail'))} className={actionButton}>
            <Mailbox className="h-4 w-4 text-app-text-secondary" aria-hidden /> Mail &amp; Offers
          </button>
        )}
      </div>
    </div>
  );
}
