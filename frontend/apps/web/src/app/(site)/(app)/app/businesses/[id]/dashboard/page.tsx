'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter, useParams, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Building2, CalendarClock, ChevronRight, MapPin, ScanLine, SlidersHorizontal } from 'lucide-react';
import { useBusinessData } from '@/components/business/useBusinessData';
import {
  OverviewTab,
  ProfileTab,
  LocationsTab,
  CatalogTab,
  PagesTab,
  TeamTab,
  ReviewsTab,
  InsightsTab,
  SettingsTab,
  PaymentsTab,
  InvoicesTab,
  LegalTab,
  ActivityTab,
  InboxTab,
  QuotesTab,
} from '@/components/business/tabs';
import BusinessCommandCenter from '@/components/business/home/BusinessCommandCenter';
import { useBusinessNeedsYou } from '@/components/business/home/useBusinessNeedsYou';
import { useBusinessWaiting } from '@/components/business/home/useBusinessWaiting';
import { useKeepBusinessState } from '@/components/nav/BusinessState';
import MoneyTab from '@/components/business/tabs/MoneyTab';
import { PayoutHelpForTeam } from '@/components/business/tabs/PaymentsTab';
import CustomersTab, { type CustomerAccess } from '@/components/business/tabs/CustomersTab';
import { moneyHubOn, useMoneyHub } from '@/components/business/money/useMoneyHub';
import ClaimBanner from '@/components/business/claim/ClaimBanner';
import BusinessFileTab from '@/components/business/tabs/BusinessFileTab';
import MailOffersTab from '@/components/business/mail/MailOffersTab';
import ScanCouponPanel from '@/components/business/mail/ScanCouponPanel';
import { useFeatureFlag, useFeatureFlagState } from '@/hooks/useFeatureFlag';
import { localRequestsPath, useLocalRequestsOn } from '@/lib/localRequests';
import { useInsightsV2 } from '@/components/business/insights/useBusinessInsights';
import { AskBar } from '@/components/hub/TodayAskBar';
import { BUSINESS_TABS, businessAskPath, businessSectionOf, businessSectionsFor, businessTabHref, businessTabsFor, catalogTitle, isBusinessTabKey, type BusinessTabKey } from '@/components/business/workspaceTabs';
import { isLaunchCutPath } from '@/lib/featureFlags';
import { safeRedirectPath } from '@/lib/auth-utils';
import { schedulingHref } from '@/components/scheduling/schedulingOwner';
import { loyaltyThere, useLoyaltySetup } from '@/components/loyalty/useLoyaltySetup';
import { useBusinessOrdersLive } from '@/components/business/orders/useOrderQueue';
import { toast } from '@/components/ui/toast-store';
import type { Lane } from '@/components/business/catalog/importWords';
import type { PosReturn } from '@/components/business/catalog/PosPanel';
import type { CommerceSettings } from '@pantopus/api/endpoints/storefrontOrders';

// Wave D: the counter's queue, read by whoever opens it.
const CrewDaysTab = dynamic(() => import('@/components/crew-day/crew/CrewDaysTab'), { ssr: false });
const OrdersTab = dynamic(() => import('@/components/business/tabs/OrdersTab'), { ssr: false });
// Phase C1: the business's punch card.
const LoyaltyTab = dynamic(() => import('@/components/business/tabs/LoyaltyTab'), { ssr: false });
// Catalog & Hours → Registers, and Hours & booking's ordering settings (navigation simplification): the import's register
// panel and the Orders tab's settings drawer, opened from their sub-tab.
const PosPanel = dynamic(() => import('@/components/business/catalog/PosPanel'), { ssr: false });
const OrderingSettings = dynamic(() => import('@/components/business/orders/OrderingSettings'), { ssr: false });

/** What a link to the catalog asks for. */
interface CatalogLink { importLane: Lane | null; readNow: boolean; pos: PosReturn | null }
const NO_CATALOG_LINK: CatalogLink = { importLane: null, readNow: false, pos: null };

export default function BusinessDashboardPage() {
  const router = useRouter();
  const params = useParams();
  const searchParams = useSearchParams();
  const businessId = params.id as string;
  const requestedTab = searchParams.get('tab');
  const tab: BusinessTabKey = isBusinessTabKey(requestedTab) ? requestedTab : 'overview';
  // "Send invoice" from a conversation (money loop, step 1): the send form opens with that person, and closing it goes
  // back to the conversation.
  const invoiceTo = searchParams.get('invoice_to');
  const invoiceBack = invoiceTo ? safeRedirectPath(searchParams.get('back'), '') || null : null;
  const chatInvoice = invoiceTo ? { personId: invoiceTo, back: invoiceBack } : null;

  const {
    business,
    profile,
    locations,
    team,
    catalog,
    catalogTotal,
    pages,
    access,
    onboarding,
    foundingOffer,
    features,
    commerceSettings: readSettings,
    pendingOrders,
    pickupWaiting,
    tableRequests,
    crewDayRequests,
    refundAsks,
    returnAsks,
    posConnections,
    loading,
    error,
    refresh,
  } = useBusinessData(businessId);

  const can = (permission: string) => access.hasAccess && (access.isOwner || access.permissions.includes(permission));
  // The ordering settings as Orders knows them by now (a pause, a switch), until the business itself is read again.
  const [newer, setNewer] = useState<{ than: CommerceSettings | null; settings: CommerceSettings } | null>(null);
  const takeSettings = useCallback((settings: CommerceSettings) => setNewer({ than: readSettings, settings }), [readSettings]);
  const commerceSettings = newer && newer.than === readSettings ? newer.settings : readSettings;

  // The sidebar draws the same tabs, for the same roles (components/business/workspaceTabs).
  const businessFile = useFeatureFlag('business_file', { enabled: access.hasAccess });
  // Wave A: the business's money switches (read for the business) decide whether Money replaces Invoices and Payments.
  const moneyHub = useMoneyHub(businessId, access.hasAccess);
  const money = moneyHubOn(moneyHub.data);
  // Wave F: Customers straight from the workspace, and the live Overview, while business_insights_v2 is on.
  const insightsV2 = useInsightsV2(businessId, access, features?.insights_v2);
  // Wave E: Mail & Offers and the staff's "Scan coupon", while business_mail_campaigns is on for the person.
  const mailCampaignsFlag = useFeatureFlagState('business_mail_campaigns', { enabled: access.hasAccess });
  const mailCampaigns = mailCampaignsFlag.enabled;
  const canScanCoupons = mailCampaigns && (can('ads.view') || can('finance.view') || can('inbox.reply'));
  const [scanOpen, setScanOpen] = useState(false);
  const loyaltySetup = useLoyaltySetup(businessId, access.hasAccess && (can('catalog.view') || can('orders.manage')));
  const tabs = businessTabsFor(access, {
    business_file: businessFile, business_money: money, business_insights_v2: insightsV2.on, business_mail_campaigns: mailCampaigns,
    loyalty: loyaltyThere(businessId, loyaltySetup),
    // Registers: an answer with the register summary and ordering (an older server has neither).
    registers: posConnections !== null && commerceSettings !== null,
  });
  // The five pillars (navigation simplification, spec 3.4): the sidebar pins them; here, the open one's sub-tabs only.
  const sections = businessSectionsFor(tabs);
  const section = businessSectionOf(tab);
  const sectionRow = sections.find((row) => row.section.key === section.key) ?? null;
  const sectionTitle = section.key === 'catalog' ? catalogTitle(profile) : section.label;
  const [orderingOpen, setOrderingOpen] = useState(false);
  // The sidebar's Business setup opens by itself while the setup checklist is unfinished.
  const queryClient = useQueryClient();
  useEffect(() => {
    if (onboarding) queryClient.setQueryData(['business-setup-done', businessId], onboarding.completed_count >= onboarding.total_count);
  }, [onboarding, businessId, queryClient]);
  // The menu's line under the business's name: what was read here, no read of its own.
  useKeepBusinessState(businessId, business && profile && !loading ? {
    ordering: commerceSettings,
    page: profile.is_published && business.username ? `/b/${business.username}` : null,
  } : null);
  const customerAccess: CustomerAccess = { isOwner: access.isOwner, role_base: access.role_base, can, notesOn: insightsV2.on };
  const tabAllowed = tabs.some((t) => t.key === tab);
  // Wave D: orders as they come in, whichever tab is open. Somewhere else on the dashboard, a new one says so.
  const onOrders = tab === 'orders';
  // The new-order socket count doesn't include handovers. Re-read them when returning to Home.
  const lastOrders = useRef<string | null>(null);
  useEffect(() => {
    const returning = lastOrders.current === businessId && section.key === 'home';
    lastOrders.current = onOrders ? businessId : null;
    if (returning) void refresh();
  }, [businessId, onOrders, section.key, refresh]);
  const orderArrived = useCallback((order: { id: string; order_number: string; customer: { first_name: string | null } }) => {
    if (onOrders) return;
    toast.info(`New order ${order.order_number}${order.customer?.first_name ? ` from ${order.customer.first_name}` : ''}.`, 10_000,
      { label: 'Open', onClick: () => router.push(businessTabHref(businessId, 'orders')) });
  }, [onOrders, router, businessId]);
  const orders = useBusinessOrdersLive(businessId, access.hasAccess && access.permissions.includes('orders.manage'), pendingOrders, orderArrived, refresh);
  // What else waits, on Home's lines and Orders & Work's sub-tabs: only for someone who may open that list.
  const opens = (key: BusinessTabKey) => tabs.some((t) => t.key === key);
  const needs = useBusinessNeedsYou(businessId, { drawn: !loading && access.hasAccess && section.key === 'home', orders: orders.pending });
  // Home has its own list now; the counts are for the sub-tabs, and for Home while that list can't be read.
  const asked = useBusinessWaiting(businessId, {
    drawn: !loading && access.hasAccess && ((section.key === 'home' && needs.missing) || section.key === 'work'), bookings: opens('bookings'), quotes: opens('quotes') && can('quotes.manage'),
  });
  const waiting = { ...asked, orders: orders.pending, pickups: pickupWaiting, refunds: refundAsks, returns: returnAsks, tables: tableRequests, crewDays: crewDayRequests };
  // Catalog links: an import to start (?import=url), and the way back from a register's own page (?pos=connected&ticket=…),
  // read once; the ticket leaves the address at once.
  // Tabs are links on one page: each is read as it comes, and kept until the catalog has acted on it.
  const [catalogLink, setCatalogLink] = useState(NO_CATALOG_LINK);
  useEffect(() => {
    if (!searchParams.get('import') && !searchParams.get('pos')) return;
    const lane = searchParams.get('import');
    const pos = searchParams.get('pos');
    setCatalogLink({
      importLane: (['url', 'photos', 'pos', 'csv', 'template'] as const).find((key) => key === lane) ?? null,
      readNow: searchParams.get('read') === '1',
      pos: pos ? { provider: searchParams.get('provider') || '', ok: pos === 'connected', code: searchParams.get('code'), ticket: searchParams.get('ticket') } : null,
    });
    const url = new URL(window.location.href);
    for (const key of ['import', 'read', 'pos', 'provider', 'code', 'ticket']) url.searchParams.delete(key);
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`);
  }, [searchParams]);
  const forgetCatalogLink = useCallback(() => setCatalogLink(NO_CATALOG_LINK), []);
  // Booking setup is the business's booking page, services and team hours: for whoever runs its bookings, as on the phones.
  const bookingSetup = can('bookings.manage') && !isLaunchCutPath('/app/scheduling/event-types');
  // Local requests: which new public tasks are shown to the business, for whoever may send its quotes.
  const localRequestsOn = useLocalRequestsOn(can('quotes.manage'));
  const payoutsHref = !access.isOwner ? null : money ? `${businessTabHref(businessId, 'money')}&section=payouts` : businessTabHref(businessId, 'payments');
  const blockedTabLabel = BUSINESS_TABS.find((t) => t.key === tab)?.label || 'this section';

  // Older links name Invoices or Payments; while Money is on they open its section (and a Money link while it is off
  // opens Invoices).
  useEffect(() => {
    if (moneyHub.isLoading || loading) return;
    // A conversation's "Send invoice" keeps its person and its way back through either move.
    const keep = new URLSearchParams();
    for (const key of ['invoice_to', 'back']) { const value = searchParams.get(key); if (value) keep.set(key, value); }
    const kept = keep.toString() ? `&${keep.toString()}` : '';
    if (money && (tab === 'invoices' || tab === 'payments')) {
      router.replace(`${businessTabHref(businessId, 'money')}&section=${tab === 'invoices' ? 'invoices' : 'payouts'}${kept}`);
    } else if (!money && tab === 'money') {
      router.replace(`${businessTabHref(businessId, 'invoices')}${kept}`);
    }
  }, [money, moneyHub.isLoading, loading, tab, businessId, router, searchParams]);

  // A letter's "Update … stock": the item itself, over the catalog.
  const askedItem = tab === 'catalog' ? searchParams.get('item') : null;
  useEffect(() => {
    if (askedItem && /^[0-9a-f-]{36}$/i.test(askedItem)) router.replace(`/app/business/${businessId}/catalog/${askedItem}/edit`);
  }, [askedItem, businessId, router]);

  // A Mail & Offers link while the feature is off opens the overview: it isn't the person's role that keeps it shut.
  const mailOff = tab === 'mail' && mailCampaignsFlag.isFetched && !mailCampaigns;
  useEffect(() => {
    if (mailOff) router.replace(businessTabHref(businessId, 'overview'));
  }, [mailOff, businessId, router]);

  // Nor is it the role that keeps the punch card shut on a server that has none.
  const loyaltyOff = tab === 'loyalty' && (loyaltySetup.error as { statusCode?: number } | null)?.statusCode === 404;
  useEffect(() => {
    if (loyaltyOff) router.replace(businessTabHref(businessId, 'overview'));
  }, [loyaltyOff, businessId, router]);

  // Bookings is a page of its own: a link to it as a tab goes there (or to the overview while scheduling is hidden).
  const bookingsLink = tab === 'bookings' && !loading && access.hasAccess ? businessTabHref(businessId, tabAllowed ? 'bookings' : 'overview') : null;
  useEffect(() => {
    if (bookingsLink) router.replace(bookingsLink);
  }, [bookingsLink, router]);

  // On a phone the tab bar scrolls sideways: keep the open tab in view (an Invoices link opens with Invoices shown).
  const tabBarRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = tabBarRef.current;
    const active = bar?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!bar || !active) return;
    if (active.offsetLeft < bar.scrollLeft || active.offsetLeft + active.offsetWidth > bar.scrollLeft + bar.clientWidth) {
      bar.scrollLeft = active.offsetLeft - (bar.clientWidth - active.offsetWidth) / 2;
    }
  }, [tab, loading, tabs.length]);

  if (loading) {
    return (
      <div className="min-h-screen bg-app flex items-center justify-center">
        <div className="text-app-secondary">Loading business…</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-app flex items-center justify-center">
        <div className="text-center">
          <div className="text-red-600 mb-2">{error}</div>
          <button onClick={refresh} className="text-sm text-violet-600 hover:underline">Retry</button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-app">
      {/* Header banner */}
      <div className="bg-surface border-b border-app">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-1 items-center gap-3 min-w-0">
              <div className="w-12 h-12 rounded-xl bg-violet-100 flex items-center justify-center flex-shrink-0">
                <Building2 className="w-6 h-6 text-violet-600" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <h1 className="text-lg font-semibold text-app truncate">
                    {business?.name || 'Business'}
                  </h1>
                  {profile?.verification_status === 'self_attested' && (
                    <span className="inline-flex items-center rounded-full bg-surface-muted px-2 py-0.5 text-xs font-medium text-app-secondary border border-app">
                      Self-attested
                    </span>
                  )}
                  {profile?.verification_status === 'document_verified' && (
                    <span className="inline-flex items-center rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-700 border border-green-200">
                      Verified
                    </span>
                  )}
                  {profile?.verification_status === 'government_verified' && (
                    <span className="inline-flex items-center rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700 border border-blue-200">
                      Gov Verified
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-app-secondary">
                  <span className="max-w-full truncate">@{business?.username}</span>
                  {profile?.is_published ? (
                    <span className="inline-flex items-center rounded-full bg-green-50 px-2 py-0.5 text-[10px] font-semibold text-green-700 border border-green-200">
                      Published
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 border border-amber-200">
                      Draft
                    </span>
                  )}
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {canScanCoupons && (
                <button
                  type="button"
                  onClick={() => setScanOpen(true)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-lg border border-app-strong text-sm font-medium text-app-strong hover:bg-surface-raised transition"
                >
                  <ScanLine className="h-4 w-4" aria-hidden="true" />
                  Scan coupon
                </button>
              )}
              {profile?.is_published && (
                <Link
                  href={`/b/${business?.username}`}
                  target="_blank"
                  className="whitespace-nowrap px-3 py-1.5 rounded-lg border border-app-strong text-sm font-medium text-app-strong hover:bg-surface-raised transition"
                >
                  View public page
                </Link>
              )}
            </div>
          </div>

          {/* The open pillar's name and its sub-tabs (navigation simplification, spec 3.4): the sidebar, and the Business bar
              on a phone, hold the five pillars and Business setup, so the long tab bar that listed every section is gone.
              Every tab keeps its address, so an older link opens its pillar on its sub-tab. */}
          <div className="mt-4 flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-app" data-testid="business-section-title">{sectionTitle}</h2>
          </div>
          {sectionRow && sectionRow.subTabs.length > 1 && (
            <div ref={tabBarRef} className="relative mt-2 -mb-px flex gap-1 overflow-x-auto" role="tablist" aria-label={sectionTitle} data-testid="business-subtabs">
              {sectionRow.subTabs.map((sub) => {
                const Icon = BUSINESS_TABS.find((t) => t.key === sub.key)?.icon;
                const on = sub.keys.includes(tab);
                const count = sub.key === 'orders' ? waiting.orders : sub.key === 'bookings' ? waiting.bookings : sub.key === 'quotes' ? waiting.quotes : 0;
                return (
                  <button
                    key={sub.label}
                    role="tab"
                    onClick={() => router.push(businessTabHref(businessId, sub.key))}
                    aria-selected={on}
                    aria-current={on ? 'page' : undefined}
                    data-testid={`business-subtab-${sub.key}`}
                    className={`flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-t-lg border-b-2 transition whitespace-nowrap ${
                      on
                        ? 'border-violet-600 text-violet-700 bg-violet-50 dark:bg-violet-900/30 dark:text-violet-200'
                        : 'border-transparent text-app-secondary hover:text-app-strong hover:bg-surface-raised'
                    }`}
                  >
                    {Icon && <Icon className="w-4 h-4" />}
                    <span>{sub.label}</span>
                    {count > 0 && (
                      <span className="rounded-full bg-violet-600 px-1.5 text-xs font-bold leading-5 text-white" data-testid={`${sub.key}-tab-count`}>{count}<span className="sr-only"> {sub.key === 'orders' ? 'new' : 'waiting'}</span></span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Tab content */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
        {/* Loyalty & Offers: the punch card and Mail & Offers, one sub-tab, each still its own page. */}
        {tabAllowed && (tab === 'loyalty' || tab === 'mail') && tabs.some((t) => t.key === 'loyalty') && tabs.some((t) => t.key === 'mail') && (
          <div className="mb-4 inline-flex rounded-full border border-app bg-surface p-0.5 text-sm font-semibold" role="group" aria-label="Loyalty & Offers" data-testid="loyalty-offers-switch">
            {(['loyalty', 'mail'] as const).map((key) => (
              <button key={key} type="button" aria-pressed={tab === key} onClick={() => router.push(businessTabHref(businessId, key))}
                className={`rounded-full px-3.5 py-1.5 transition ${tab === key ? 'bg-violet-600 text-white' : 'text-app-secondary hover:text-app-strong'}`}>
                {BUSINESS_TABS.find((t) => t.key === key)?.label}
              </button>
            ))}
          </div>
        )}
        {/* Hours & booking: the hours (Locations & Hours), and one tap to the ordering settings and the booking setup. */}
        {tabAllowed && tab === 'locations' && ((commerceSettings && access.permissions.includes('orders.manage')) || bookingSetup || localRequestsOn) && (
          <div className="mb-4 grid gap-3 sm:grid-cols-2" data-testid="hours-booking-links">
            {commerceSettings && access.permissions.includes('orders.manage') && (
              <button type="button" onClick={() => setOrderingOpen(true)} data-testid="hours-ordering-settings"
                className="flex items-center gap-3 rounded-xl border border-app bg-surface px-4 py-3 text-left transition hover:bg-surface-raised">
                <SlidersHorizontal className="h-5 w-5 shrink-0 text-violet-600" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-app">Ordering settings</span>
                  <span className="block text-xs text-app-secondary">Prep time, pickup for later, tax and pausing orders</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-app-muted" aria-hidden />
              </button>
            )}
            {bookingSetup && (
              <Link href={schedulingHref('/app/scheduling', { ownerType: 'business', ownerId: businessId })} data-testid="hours-booking-setup"
                className="flex items-center gap-3 rounded-xl border border-app bg-surface px-4 py-3 transition hover:bg-surface-raised">
                <CalendarClock className="h-5 w-5 shrink-0 text-violet-600" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-app">Booking setup</span>
                  <span className="block text-xs text-app-secondary">What people can book, and when you and your team are free</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-app-muted" aria-hidden />
              </Link>
            )}
            {localRequestsOn && (
              <Link href={localRequestsPath(businessId)} data-testid="hours-local-requests"
                className="flex items-center gap-3 rounded-xl border border-app bg-surface px-4 py-3 transition hover:bg-surface-raised">
                <MapPin className="h-5 w-5 shrink-0 text-violet-600" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-app">Local requests</span>
                  <span className="block text-xs text-app-secondary">New local tasks you want to see, how far, and a pause</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-app-muted" aria-hidden />
              </Link>
            )}
          </div>
        )}
        {orderingOpen && commerceSettings && (
          <OrderingSettings businessId={businessId} settings={commerceSettings} payoutsHref={payoutsHref} onClose={() => setOrderingOpen(false)} onChanged={() => { void refresh(); }} />
        )}
        {tabAllowed && tab === 'registers' && (
          <section aria-labelledby="registers-title" className="space-y-3" data-testid="registers-section">
            <div>
              <h3 id="registers-title" className="text-lg font-semibold text-app">Registers</h3>
              <p className="text-sm text-app-secondary">Square, Shopify or Stripe Products: keep your items, prices and stock in step with your register.</p>
            </div>
            <PosPanel businessId={businessId} canManage={can('catalog.manage')} payoutsHref={payoutsHref} returned={null} onSynced={() => { void refresh(); }} />
          </section>
        )}
        {!tabAllowed && tab !== 'settings' && tab !== 'bookings' && (tab !== 'mail' || mailCampaigns) && (tab !== 'loyalty' || (!loyaltySetup.isLoading && !loyaltyOff)) && (
          <p className="text-sm text-app-secondary">Your role can&apos;t open {blockedTabLabel}. Ask the business owner for access.</p>
        )}
        {!tabAllowed && tab === 'payments' && can('finance.view') && <PayoutHelpForTeam />}
        {tabAllowed && tab === 'overview' && business && (
          <div className="mb-4"><AskBar href={businessAskPath(businessId)} words={`Ask about ${business.name || 'your business'}`} testId="business.askBar" /></div>
        )}
        {tabAllowed && tab === 'overview' && business && (
          <BusinessCommandCenter businessId={businessId} businessName={business.name || 'your business'} waiting={waiting} needs={needs} opens={opens} can={can} isOwner={access.isOwner}
            hub={moneyHub.data ?? null} moneyOn={money} moneyKnown={!moneyHub.isPending} />
        )}
        {tabAllowed && tab === 'overview' && business && profile && (
          <ClaimBanner
            businessId={businessId}
            businessName={business.name || 'your business'}
            verificationStatus={profile.verification_status}
            canEdit={can('profile.edit')}
          />
        )}
        {tabAllowed && tab === 'overview' && business && profile && (
          <OverviewTab
            business={business}
            profile={profile}
            locations={locations}
            team={team}
            catalog={catalog}
            catalogTotal={catalogTotal}
            pages={pages}
            businessId={businessId}
            onboarding={can('profile.edit') ? onboarding : null}
            foundingOffer={access.isOwner ? foundingOffer : null}
            onUpdate={refresh}
            can={can}
            liveHome={insightsV2.on}
            liveHomePending={insightsV2.pending}
            mailOffers={tabs.some((t) => t.key === 'mail')}
            canImport={commerceSettings !== null && can('catalog.edit')}
            orderingOn={commerceSettings?.ordering_enabled === true}
          />
        )}
        {tabAllowed && tab === 'file' && <BusinessFileTab businessId={businessId} />}
        {tabAllowed && tab === 'profile' && business && profile && (
          <ProfileTab
            business={business}
            profile={profile}
            businessId={businessId}
            canEdit={can('profile.edit')}
            onUpdate={refresh}
          />
        )}
        {tabAllowed && tab === 'locations' && (
          <LocationsTab
            locations={locations}
            businessId={businessId}
            canManage={can('locations.manage')}
            canEdit={can('locations.edit')}
            canEditHours={can('hours.edit')}
            onUpdate={refresh}
          />
        )}
        {tabAllowed && tab === 'catalog' && (
          <CatalogTab canEdit={can('catalog.edit')} canManage={can('catalog.manage')} catalog={catalog} businessId={businessId} onUpdate={refresh} firstKind={catalogTitle(profile).startsWith('Menu') ? 'menu_item' : 'service'}
            commerce={commerceSettings} onCommerce={takeSettings} canStock={can('orders.manage')} posConnections={posConnections} website={profile?.website}
            pageHref={profile?.is_published ? `/b/${business?.username}` : null} payoutsHref={payoutsHref}
            startImport={catalogLink.importLane} readNow={catalogLink.readNow} posReturn={catalogLink.pos} onLinkRead={forgetCatalogLink} />
        )}
        {tabAllowed && tab === 'pages' && (
          <PagesTab canEdit={can('pages.edit')} canManage={can('pages.manage')} pages={pages} businessId={businessId} onUpdate={refresh} />
        )}
        {tabAllowed && tab === 'team' && (
          <TeamTab team={team} businessId={businessId} access={access} onUpdate={refresh} />
        )}
        {tabAllowed && tab === 'reviews' && <ReviewsTab businessId={businessId} businessName={business?.name || 'Business'} canRespond={can('reviews.respond')} />}
        {tabAllowed && tab === 'payments' && <PaymentsTab businessId={businessId} />}
        {tabAllowed && tab === 'insights' && <InsightsTab businessId={businessId} businessName={business?.name} businessUsername={business?.username} can={can} />}
        {tabAllowed && tab === 'mail' && business && (
          <MailOffersTab businessId={businessId} business={business} profile={profile} locations={locations} canManage={can('ads.manage')}
            onScan={canScanCoupons ? () => setScanOpen(true) : null}
            onOrderingSettings={opens('orders') && commerceSettings ? () => router.push(`${businessTabHref(businessId, 'orders')}&panel=settings`) : null}
            onPunchCard={opens('loyalty') && can('catalog.manage') ? () => router.push(businessTabHref(businessId, 'loyalty')) : null} />
        )}
        {tabAllowed && tab === 'customers' && <CustomersTab businessId={businessId} access={customerAccess} />}
        {tabAllowed && tab === 'loyalty' && <LoyaltyTab businessId={businessId} canEdit={can('catalog.manage')} />}
        {tabAllowed && tab === 'invoices' && <InvoicesTab businessId={businessId} canManage={can('finance.manage')} chatInvoice={chatInvoice} />}
        {tabAllowed && tab === 'money' && moneyHub.data && (
          <MoneyTab businessId={businessId} businessName={business?.name || 'your business'} hub={moneyHub.data} isOwner={access.isOwner}
            chatInvoice={chatInvoice} customerAccess={customerAccess} />
        )}
        {tabAllowed && tab === 'legal' && <LegalTab businessId={businessId} businessType={profile?.business_type} />}
        {tabAllowed && tab === 'activity' && <ActivityTab businessId={businessId} />}
        {tabAllowed && tab === 'inbox' && <InboxTab businessId={businessId} />}
        {tabAllowed && tab === 'orders' && (
          <OrdersTab businessId={businessId} username={profile?.is_published ? business?.username : null} settings={commerceSettings} onSettings={takeSettings} live={orders} isOwner={access.isOwner} canEditItems={can('catalog.edit')} payoutsHref={payoutsHref}
            openOrderId={searchParams.get('order')} openView={searchParams.get('view')} openSettings={searchParams.get('panel') === 'settings'} onOrderClosed={() => router.replace(businessTabHref(businessId, 'orders'))} />
        )}
        {tabAllowed && tab === 'crew-days' && <CrewDaysTab businessId={businessId} />}
        {tabAllowed && tab === 'quotes' && <QuotesTab businessId={businessId} canReply={can('inbox.reply')} canQuote={can('quotes.manage')} />}
        {tab === 'settings' && !can('profile.edit') && <p className="text-sm text-app-secondary">Your role cannot edit business settings. Ask the business owner for access.</p>}
        {tab === 'settings' && can('profile.edit') && profile && (
          <SettingsTab
            businessId={businessId}
            profile={profile}
            onUpdate={refresh}
            canClose={access.isOwner}
            canSeeInsights={can('insights.view')}
          />
        )}
      </div>
      {canScanCoupons && <ScanCouponPanel open={scanOpen} onClose={() => setScanOpen(false)} businessId={businessId} businessName={business?.name || 'your business'} />}
    </div>
  );
}
