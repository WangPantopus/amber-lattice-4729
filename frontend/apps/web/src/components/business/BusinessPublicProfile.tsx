// @ts-nocheck
'use client';

import Image from 'next/image';
import Link from 'next/link';
import MapsButton from '@/components/map/MapsMenu';
import { useFeatureFlag } from '@/hooks/useFeatureFlag';
import { detailPath, planTime } from '@/components/plans/PlansWorkspace';

/**
 * BusinessPublicProfile — full public-facing business profile page.
 * Rendered when /[username] resolves to a business account.
 *
 * Layout:
 *   - Header: logo, name, categories, rating, primary location, CTAs
 *   - Tabs: Overview, Locations & Hours, Menu/Catalog, Reviews (+ any custom pages)
 *   - Tab content with published blocks rendered
 */

import { useState, useEffect, useCallback, useMemo, useRef, useSyncExternalStore } from 'react';
import AskForTable from '@/components/tableRequests/AskForTable';
import { usePathname, useRouter } from 'next/navigation';
import { chatFromHere } from '@/lib/chatReturn';
import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { BusinessUser, BusinessProfile, BusinessLocation, BusinessHours, BusinessPage, CatalogItem, PageBlock } from '@pantopus/types';
import { compareHoursRows, formatHoursInterval, PublicBlock } from './PublicBlockRenderer';
import { EndorsementSummary, EndorsementButton } from '@/components/endorsement';
import { categoryLabel } from '@/components/discover/constants';
import { formatCents } from '@/components/money/money';
import { priceLine } from '@/components/businessMap/format';
import { toast } from '@/components/ui/toast-store';
import { authPageHref } from '@/lib/auth-utils';
import ErrorState from '@/components/ui/ErrorState';
import { streetLine } from './shared/streetLine';
import HolidayHours, { HolidayHoursList, type SpecialDay } from './public/HolidayHours';
import { safeHttpUrl } from '@/lib/safeHttpUrl';
import { BriefcaseBusiness, Package, ShieldCheck, Utensils } from 'lucide-react';
import TrustLinesList from './claim/TrustLines';
import BusinessCrewDays from '@/components/crew-day/BusinessCrewDays';
import { AskForQuoteButton, ServiceAction, businessBookPath } from './public/AskForQuote';
import BusinessReviews from './reviews/BusinessReviews';
import type { TrustLine } from './claim/claimApi';
import { ctaEventOf, takePageSource, tapSourceOf, trackBusinessTap } from './public/publicEvents';
import StorefrontProvider, { useStorefront } from '@/components/storefront/Storefront';
import { queryKeys } from '@/lib/query-keys';
import MenuFilters, { useMenu } from '@/components/storefront/MenuFilters';
import OrderButton from '@/components/storefront/OrderButton';
import ShopWays from '@/components/storefront/ShopWays';
import SaveProductButton, { SavedProductsProvider } from '@/components/saved/SaveProduct';
import OnlyAt from './shared/OnlyAt';
import { pausedNow, pausedText, storeLine } from '@/components/storefront/storeWords';
import { useHydrated } from '@/hooks/useHydrated';
import type { ShopItem, StorefrontCommerce } from '@pantopus/api/endpoints/storefrontOrders';
import StoreLoyalty from '@/components/loyalty/StoreLoyalty';
import StoreGiftCards from '@/components/giftCards/StoreGiftCards';
import type { LoyaltySummary } from '@pantopus/api/endpoints/loyalty';
import type { GiftCardOffer } from '@pantopus/api/endpoints/giftCards';
import ShareButton from '@/components/chat/send/ShareButton';

interface BusinessPublicProfileProps {
  username: string;
  currentUser?: { id?: string } | null;
  initialSlug?: string;
  /** Server-rendered initial public business payload for instant SSR & SEO crawlers. */
  initialData?: Record<string, any> | null;
}

const ITEM_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export default function BusinessPublicProfile({ username, currentUser, initialSlug, initialData = null }: BusinessPublicProfileProps) {
  const router = useRouter();
  // Signed-out visitors come back to this page after signing in.
  const pathname = usePathname();
  const seeded = Boolean(initialData?.business && initialData?.profile);
  const [loading, setLoading] = useState(!seeded);
  const [error, setError] = useState('');
  // A failed read that is not a 404 must not claim the business doesn't exist.
  const [loadFailed, setLoadFailed] = useState(false);
  const [openingChat, setOpeningChat] = useState(false);
  const [following, setFollowing] = useState(false);
  const [followLoading, setFollowLoading] = useState(false);

  const [business, setBusiness] = useState<BusinessUser | null>(() => (seeded ? initialData.business : null));
  const [profile, setProfile] = useState<BusinessProfile | null>(() => (seeded ? initialData.profile : null));
  const [locations, setLocations] = useState<BusinessLocation[]>(() => (seeded ? initialData.locations || [] : []));
  const [hours, setHours] = useState<BusinessHours[]>(() => (seeded ? initialData.hours || [] : []));
  // Holidays in the next 30 days, in the server's order.
  const [specialHours, setSpecialHours] = useState(() => (seeded ? initialData.special_hours || [] : []));
  const [pages, setPages] = useState<BusinessPage[]>(() => (seeded ? initialData.pages || [] : []));
  const [defaultPage, setDefaultPage] = useState<BusinessPage | null>(() => (seeded ? initialData.defaultPage || null : null));
  const [catalog, setCatalog] = useState<CatalogItem[]>(() => (seeded ? initialData.catalog || [] : []));
  // How many items there are: the page carries the first 300, and "Show more" reads on.
  const [catalogTotal, setCatalogTotal] = useState<number>(() => (seeded ? initialData.catalog_total || 0 : 0));
  const readMore = useCallback(async () => {
    const { items, total } = await api.businesses.getPublicCatalogItems(username, catalog.length);
    setCatalog((now) => [...now, ...items.filter((item) => !now.some((row) => row.id === item.id))]);
    // Nothing new came: there is no more to offer, whatever was counted.
    setCatalogTotal(items.length ? total : 0);
  }, [username, catalog.length]);
  // Ordering here (Wave D): nothing from an older server, and then the page is as it always was.
  const [commerce, setCommerce] = useState<StorefrontCommerce | null>(() => (seeded ? initialData.commerce || null : null));
  // Its loyalty card and its gift cards (Phase C1), where the server says it has them.
  const [loyaltySummary, setLoyaltySummary] = useState<LoyaltySummary | null>(() => (seeded ? initialData.loyalty_summary || null : null));
  const [giftCardOffer, setGiftCardOffer] = useState<GiftCardOffer | null>(() => (seeded ? initialData.gift_cards || null : null));
  // P1: licence, bond and insurance from records a proof linked (absent unless business_claim is on for the viewer).
  const [trustLines, setTrustLines] = useState<TrustLine[]>(() => (
    seeded && Array.isArray(initialData.trust_lines) ? (initialData.trust_lines as TrustLine[]) : []
  ));
  // The "Verified business" mark (board P1) shows only with business_claim on for the viewer. A signed-in viewer reads
  // the switch; for anyone, an answer that carries trust_lines means the server has it on for them.
  const [trustKeysSent, setTrustKeysSent] = useState<boolean>(() => seeded && Array.isArray(initialData.trust_lines));
  // A business that does work for people: the server says where "Ask for a quote" goes (an older one says nothing).
  const [canAskQuote, setCanAskQuote] = useState<boolean>(() => seeded && Boolean(initialData.can_ask_quote ?? initialData.business?.can_ask_quote));
  // The page the server drew was read signed out: its answer becomes this viewer's own only once a read made here, with
  // their sign-in, has landed.
  const askAnswered = useRef(!seeded);
  const [verifiedBadge, setVerifiedBadge] = useState<string | null>(() => (seeded ? initialData.trust?.verification_badge || null : null));
  const claimOn = useFeatureFlag('business_claim', { enabled: !!currentUser?.id });

  // Explicit tabs and incoming links always win. Only a shop taking orders starts on its catalog.
  const ordering = commerce?.ordering_enabled === true && catalog.some((item) => item.is_orderable);
  const [chosenTab, setActiveTab] = useState<string | null>(() => (
    seeded && initialSlug && Array.isArray(initialData.pages) && initialData.pages.some((p: { slug?: string }) => p.slug === initialSlug)
      ? `page:${initialSlug}`
      : null
  ));
  const activeTab = chosenTab ?? (ordering ? 'catalog' : 'overview');
  // "View item" on a business's reply or Moment, and a saved item, link here with ?item=: its tab opens at that item, once.
  const [linkedItemId, setLinkedItemId] = useState<string | null>(null);
  // One from further down a catalog too long for its page.
  const [linkedItem, setLinkedItem] = useState<CatalogItem | null>(null);
  const shownCatalog = useMemo(() => (linkedItem && !catalog.some((item) => item.id === linkedItem.id) ? [...catalog, linkedItem] : catalog), [catalog, linkedItem]);
  const itemLinkRead = useRef(false);
  useEffect(() => {
    if (itemLinkRead.current || catalog.length === 0) return;
    itemLinkRead.current = true;
    const itemId = new URLSearchParams(window.location.search).get('item');
    if (!itemId) return;
    const open = () => { setLinkedItemId(itemId); setActiveTab('catalog'); };
    if (catalog.some((item) => item.id === itemId)) { open(); return; }
    if (catalogTotal <= catalog.length) return;
    api.businesses.getPublicCatalogItems(username, 0, [itemId]).then(({ items }) => {
      if (!items[0]) return;
      setLinkedItem(items[0]);
      open();
    }).catch(() => { /* The page opens at its top; "Show more" has it. */ });
  }, [catalog, catalogTotal, username]);
  // "How was your visit?" notices link here with ?review=1: the Reviews tab opens, with the sheet when there's something to review.
  const [reviewAsked, setReviewAsked] = useState(false);
  // A link that asks to order (a Moment's chip, a mail coupon, a search) opens on the menu.
  const showMenu = useCallback(() => setActiveTab('catalog'), []);
  // Asked once: after the sheet has shown, coming back to the Reviews tab doesn't open it again.
  const reviewShown = useCallback(() => setReviewAsked(false), []);
  // "The business replied to your review" links here with ?reviews=1: the same tab, with nothing to write.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('review') !== '1' && params.get('reviews') !== '1') return;
    setReviewAsked(params.get('review') === '1');
    setActiveTab('reviews');
  }, []);
  const businessPlans = useFeatureFlag('plans_business', { enabled: !!currentUser?.id });
  const upcoming = useQuery({
    queryKey: ['plans', 'business', business?.id],
    queryFn: () => api.plans.forBusiness(business!.id),
    enabled: activeTab === 'overview' && !!business?.id && !!currentUser?.id && businessPlans,
    retry: false,
  });

  // Pay: the business takes payments at its counter now (the counter page's own answer), and this viewer isn't its team.
  const counter = useQuery({
    queryKey: ['business', 'counter-pay', username, currentUser?.id ?? null],
    queryFn: () => api.businessMoney.getCounterPage(username),
    enabled: !!business?.id,
    retry: false,
    staleTime: 60_000,
  });
  const canPayHere = counter.data?.open === true && !counter.data.checkout && currentUser?.id !== business?.id;

  // A storefront link can replace a bag. Leave it untouched until the viewer and
  // current team membership are known, even if the menu has an older cached list.
  const myTeams = useQuery({
    queryKey: [...queryKeys.myBusinesses(), 'storefront', currentUser?.id ?? null],
    queryFn: () => api.businesses.getMyBusinesses(),
    enabled: !!currentUser?.id && commerce?.ordering_enabled === true,
    staleTime: 0,
    refetchOnMount: 'always',
    retry: false,
  });
  const teamKnown = myTeams.isFetchedAfterMount && myTeams.isSuccess && Array.isArray(myTeams.data?.businesses);
  const isTeam = !!currentUser?.id && !!business?.id && (currentUser.id === business.id ||
    (teamKnown && myTeams.data.businesses.some((team) => team.business_user_id === business.id)));
  const guest = currentUser === null && !api.getAuthToken();
  const orderViewerReady = guest || (!!currentUser?.id && teamKnown);
  const orderCheckFailed = !orderViewerReady && !isTeam && (currentUser === null || (!!currentUser?.id && myTeams.isError));

  // Where this visit came from (?source=, Wave F; a direct link when the address doesn't say), sent with the one read
  // that counts the visit. Every later read of this page (a refresh, a retry) says it isn't a new visit.
  // The page's origin is read from the address once (and taken out of it); the visit's count and every conversation
  // started here use it.
  const origin = useRef<api.BusinessPageSource | null | undefined>(undefined);
  const pageOrigin = useCallback((): api.BusinessPageSource | null => {
    if (origin.current === undefined) origin.current = takePageSource();
    return origin.current;
  }, []);
  const sourceRead = useRef(false);
  const consumeSource = useCallback((): api.BusinessPageSource | null => {
    if (sourceRead.current) return null;
    sourceRead.current = true;
    return pageOrigin() || 'direct_link';
  }, [pageOrigin]);
  // Where a conversation started here came from (Wave F): what opened the page, else the page itself.
  const inquirySource = useCallback((): api.InquirySource => {
    const from = pageOrigin();
    return from && from !== 'direct_link' ? from : 'business_page';
  }, [pageOrigin]);

  const loadBusinessProfile = useCallback(async (background = false) => {
    if (!background) setLoading(true);
    setError('');
    setLoadFailed(false);
    try {
      const source = consumeSource();
      const res = await api.businesses.getPublicBusinessPage(username, source ? { source } : { countView: false });
      setBusiness(res.business);
      setProfile(res.profile);
      setLocations(res.locations || []);
      setHours(res.hours || []);
      setSpecialHours(res.special_hours || []);
      setPages(res.pages || []);
      setDefaultPage(res.defaultPage || null);
      setCatalog(res.catalog || []);
      setCatalogTotal(res.catalog_total || 0);
      setCommerce(res.commerce || null);
      setLoyaltySummary(res.loyalty_summary || null);
      setGiftCardOffer(res.gift_cards || null);
      const official = (res as { trust_lines?: unknown }).trust_lines;
      setTrustLines(Array.isArray(official) ? (official as TrustLine[]) : []);
      setTrustKeysSent(Array.isArray(official));
      setVerifiedBadge(res.trust?.verification_badge || null);
      setCanAskQuote(Boolean(res.can_ask_quote ?? res.business?.can_ask_quote));
      askAnswered.current = true;
      if (initialSlug) {
        const hasSlug = Array.isArray(res.pages) && res.pages.some((p: { slug?: string }) => p.slug === initialSlug);
        if (!hasSlug) {
          setError('This business page does not exist.');
          return;
        }
        // A background refresh keeps the tab the viewer has open.
        if (!background) setActiveTab(`page:${initialSlug}`);
      } else if (!background && !/[?&]reviews?=1(?:&|$)/.test(window.location.search)) {
        setActiveTab(null);
      }
    } catch (e: unknown) {
      if (!background) {
        setError(e instanceof Error ? e.message : 'Failed to load business');
        if ((e as { statusCode?: number } | null)?.statusCode !== 404) setLoadFailed(true);
      }
    } finally {
      setLoading(false);
    }
  }, [username, initialSlug, consumeSource]);

  // A tap on "Ask for a quote" before this viewer's own answer is in (the read above hasn't landed, or failed) waits
  // for that answer, so the business's own team, or someone blocked, never gets a conversation out of the first page.
  const confirmCanAsk = useCallback(async (): Promise<boolean> => {
    if (askAnswered.current || !api.getAuthToken()) return true;
    const res = await api.businesses.getPublicBusinessPage(username, { countView: false });
    const can = Boolean(res.can_ask_quote ?? res.business?.can_ask_quote);
    askAnswered.current = true;
    setCanAskQuote(can);
    return can;
  }, [username]);

  useEffect(() => {
    if (seeded) {
      // Refresh in the background once signed in so viewer-specific trust flags update without blanking SSR content.
      if (currentUser?.id) void loadBusinessProfile(true);
      return;
    }
    void loadBusinessProfile();
  }, [seeded, currentUser?.id, loadBusinessProfile]);

  // A server-rendered page is read by the web's server, which the API doesn't count as a view, and a signed-out
  // visitor's browser reads nothing more. So their visit is counted here, once. A signed-in visitor's is counted by
  // the refresh above.
  const lastLoggedBizId = useRef('');
  const seededBusinessId = seeded ? String(initialData?.business?.id || '') : '';
  useEffect(() => {
    if (!seededBusinessId || lastLoggedBizId.current === seededBusinessId || api.getAuthToken()) return;
    lastLoggedBizId.current = seededBusinessId;
    api.businesses.logProfileView(seededBusinessId, consumeSource() || 'direct_link').catch(() => {});
  }, [seededBusinessId, consumeSource]);

  useEffect(() => {
    let ignore = false;
    const loadFollowStatus = async () => {
      if (!currentUser?.id || !business?.id || currentUser.id === business.id) return;
      try {
        const status = await api.businesses.getFollowStatus(String(business.id));
        if (!ignore) setFollowing(!!status.following);
      } catch {
        if (!ignore) setFollowing(false);
      }
    };
    loadFollowStatus();
    return () => { ignore = true; };
  }, [currentUser?.id, business?.id]);

  // Signing in comes back to what they were looking at, and still says where they came from. The sign-in page is told only
  // the item, that the link asked for the menu or the reviews, and a source we know: nothing else the address may hold.
  const signIn = () => {
    const asked = new URLSearchParams(window.location.search);
    const back = new URLSearchParams();
    const itemId = asked.get('item');
    if (itemId && ITEM_ID.test(itemId)) back.set('item', itemId);
    for (const intent of ['order', 'review', 'reviews']) if (asked.get(intent) === '1') back.set(intent, '1');
    const from = pageOrigin();
    if (from && from !== 'direct_link') back.set('source', from);
    router.push(authPageHref('/login', back.size ? `${pathname}?${back}` : pathname));
  };

  const handleFollow = async () => {
    if (!currentUser) {
      signIn();
      return;
    }
    if (!business?.id || currentUser.id === business.id) return;
    setFollowLoading(true);
    try {
      if (following) {
        await api.businesses.unfollowBusiness(String(business.id));
        setFollowing(false);
      } else {
        await api.businesses.followBusiness(String(business.id));
        setFollowing(true);
      }
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to update follow status');
    } finally {
      setFollowLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-violet-600 mx-auto" />
          <p className="mt-4 text-app-text-secondary">Loading business…</p>
        </div>
      </div>
    );
  }

  if (loadFailed) {
    return (
      <ErrorState
        title="Couldn't load this business"
        message="Check your connection and try again."
        onRetry={() => void loadBusinessProfile()}
      />
    );
  }

  if (error || !business || !profile) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-center">
          <h2 className="text-2xl font-bold text-app-text mb-2">Business not found</h2>
          <p className="text-app-text-secondary mb-4">{error || 'This business does not exist or is not published.'}</p>
          <button
            onClick={() => router.push('/app')}
            className="bg-violet-600 text-white px-6 py-2 rounded-lg hover:bg-violet-700"
          >
            Back to Home
          </button>
        </div>
      </div>
    );
  }

  const primaryLocation = locations.find((l) => l.is_primary) || locations[0];
  const bookPage = businessBookPath(catalog);
  const shop = ordering && activeTab === 'catalog';
  const cover = shop && business.cover_photo_url;
  const logo = shop ? 'size-[76px] rounded-[20px] border-4 border-app-surface' : 'size-24 rounded-2xl border-2 border-app-border';
  const displayRating = business.average_rating || 0;
  const displayReviewCount = business.review_count || 0;
  const handleOpenInquiry = async () => {
    if (!currentUser) { signIn(); return; }
    if (!business?.id) return;
    setOpeningChat(true);
    try {
      const resp = await api.businesses.startBusinessInquiry(String(business.id), `Inquiry for @${username}`, inquirySource()) as Record<string, any>;
      if (!resp?.roomId) throw new Error('Chat room was not created');
      router.push(chatFromHere(`/app/chat/${resp.roomId}`));
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to open chat');
    } finally {
      setOpeningChat(false);
    }
  };
  // The page's contact form: the typed message is sent into the same inquiry chat, which then opens.
  const handleSendContactMessage = async (text: string): Promise<boolean> => {
    if (!currentUser) { signIn(); return false; }
    if (!business?.id) return false;
    try {
      const resp = await api.businesses.startBusinessInquiry(String(business.id), `Inquiry for @${username}`, inquirySource()) as Record<string, any>;
      if (!resp?.roomId) throw new Error('Chat room was not created');
      await api.chat.sendMessage({ roomId: resp.roomId, messageText: text, messageType: 'text' });
      router.push(chatFromHere(`/app/chat/${resp.roomId}`));
      return true;
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to send message');
      return false;
    }
  };

  // Build tabs
  const tabs: { key: string; label: string }[] = [
    { key: 'overview', label: 'Overview' },
  ];
  if (locations.length > 0) {
    tabs.push({ key: 'locations', label: 'Locations & Hours' });
  }
  if (catalog.length > 0) {
    tabs.push({ key: 'catalog', label: catalogLabel(catalog) });
  }
  const catalogTab = tabs.find((tab) => tab.key === 'catalog');
  // Add custom published pages (non-default)
  for (const page of pages) {
    if (!page.is_default && page.show_in_nav) {
      tabs.push({ key: `page:${page.slug}`, label: page.title });
    }
  }
  if (
    initialSlug &&
    activeTab === `page:${initialSlug}` &&
    !tabs.some((t) => t.key === `page:${initialSlug}`)
  ) {
    const currentPage = pages.find((p: { slug?: string }) => p.slug === initialSlug);
    if (currentPage) {
      tabs.push({ key: `page:${initialSlug}`, label: currentPage.title || initialSlug });
    }
  }
  tabs.push({ key: 'reviews', label: 'Reviews' });

  // Block rendering context
  const blockCtx = {
    locations,
    hours,
    specialHours,
    catalog,
    business,
    profile,
    onContact: handleOpenInquiry,
    onSendMessage: handleSendContactMessage,
    canContact: !!currentUser,
    signedIn: !!currentUser,
    canAskQuote,
    confirmCanAsk,
    getInquirySource: inquirySource,
  };
  const websiteHref = safeHttpUrl(profile.website);
  const socials = socialLinksOf(profile.social_links);

  return (
    <SavedProductsProvider businessId={String(business.id)} viewerId={currentUser?.id ? String(currentUser.id) : undefined}>
    <StorefrontProvider business={{ id: String(business.id), name: business.name }} username={username} commerce={orderViewerReady ? commerce : null} catalog={shownCatalog} catalogTotal={catalogTotal}
      locations={locations} signedIn={!!currentUser} isTeam={isTeam || !orderViewerReady} getSource={pageOrigin} onOrderLink={showMenu}>
    <div
      className="bg-app-surface-raised min-h-screen"
      // Wave F: a tap on Call, Directions, Website, Message, Ask for a quote or Book is counted for the business
      // (never who tapped), on its way to where the button goes. Its own team's taps aren't counted.
      onClickCapture={(e) => {
        const event = ctaEventOf(e.target);
        if (event && currentUser?.id !== business.id) trackBusinessTap(String(business.id), event, tapSourceOf(pageOrigin()));
      }}
    >
      {/* ===== Business Header ===== */}
      {cover && (
        <Image src={cover} alt="" width={1440} height={250} sizes="100vw" priority
          className="h-[140px] w-full object-cover sm:h-[250px]" />
      )}
      <div className={shop ? 'mx-auto grid max-w-6xl items-start gap-x-7 px-4 pb-6 sm:px-6 lg:px-8 lg:grid-cols-[minmax(0,1fr)_320px]' : ''}>
      <div className={shop ? 'contents' : 'bg-app-surface border-b border-app-border'}>
        <div className={shop ? 'contents' : 'max-w-4xl mx-auto px-4 sm:px-6 py-8'}>
          <div className={shop ? 'contents' : 'flex flex-col sm:flex-row gap-5'}>
            <div className={shop ? 'flex min-w-0 flex-col items-start gap-2 pt-4 lg:col-start-1' : 'contents'}>
            {/* Logo / Avatar */}
            <div className={cover ? 'relative -mt-12 shrink-0' : 'shrink-0'}>
              {business.profile_picture_url ? (
                <Image
                  src={business.profile_picture_url}
                  alt={business.name}
                  className={`${logo} bg-app-surface object-cover`}
                  width={96}
                  height={96}
                  sizes="96px"
                  quality={75}
                />
              ) : (
                <div className={`${logo} bg-gradient-to-br from-violet-500 via-purple-500 to-indigo-600 flex items-center justify-center text-white text-4xl font-bold`}>
                  {(business.name || 'B')[0].toUpperCase()}
                </div>
              )}
            </div>

            {/* Info */}
            <div className="flex-1 min-w-0">
              <h1 className={shop ? 'break-words text-[26px] leading-8 tracking-[-0.015em] font-bold text-app-text' : 'text-2xl sm:text-3xl font-bold text-app-text'}>{business.name}</h1>
              <div className={shop ? 'mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm' : 'contents'}>
              {(claimOn || trustKeysSent) && (verifiedBadge === 'verified' || verifiedBadge === 'gov_verified') && (
                <div className="mt-0.5 inline-flex items-center gap-1 text-sm font-medium text-violet-700 dark:text-violet-300" data-testid="business-verified-mark">
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  Verified business
                </div>
              )}

              {/* Categories */}
              {profile.categories && profile.categories.length > 0 && (
                <div className={shop ? 'hidden sm:order-last sm:flex sm:w-full sm:flex-wrap sm:gap-1.5' : 'mt-1 flex flex-wrap gap-1.5'}>
                  {profile.categories.map((cat: string, i: number) => (
                    <span
                      key={i}
                      className="inline-flex items-center rounded-full bg-violet-50 px-2.5 py-0.5 text-xs font-medium text-violet-700 border border-violet-200"
                    >
                      {categoryLabel(cat)}
                    </span>
                  ))}
                </div>
              )}

              {/* Rating */}
              {displayReviewCount > 0 && (
                <div className={shop ? 'flex items-center gap-1' : 'mt-2 flex items-center gap-2'}>
                  <span className="text-yellow-500" aria-hidden>
                    {shop ? '★' : '★'.repeat(Math.round(displayRating)) + '☆'.repeat(5 - Math.round(displayRating))}
                  </span>
                  <span className="text-sm text-app-text-secondary">
                    {displayRating.toFixed(1)} ({displayReviewCount} review{displayReviewCount !== 1 ? 's' : ''})
                  </span>
                </div>
              )}

              {/* Location */}
              {primaryLocation && (
                <div className={shop ? 'flex items-center gap-1 text-app-text-secondary' : 'mt-2 text-sm text-app-text-secondary flex items-center gap-1'}>
                  <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                  </svg>
                  <span>
                    {[primaryLocation.city, primaryLocation.state].filter(Boolean).join(', ')}
                    {locations.length > 1 && ` + ${locations.length - 1} more`}
                  </span>
                </div>
              )}

              </div>
              {ordering && <OrderingLine commerce={commerce} />}
              {ordering && orderCheckFailed && (
                <p role="status" className="mt-1 text-xs text-app-text-secondary">
                  We couldn’t check whether you can order here.{' '}
                  <button type="button" className="underline" onClick={() => currentUser?.id ? void myTeams.refetch() : window.location.reload()}>Try again</button>
                </p>
              )}
              {ordering && isTeam && <p className="mt-1 text-xs text-app-text-secondary" data-testid="ordering-team-note">Customers see an Order button here. You can’t order from your own business.</p>}

              {/* Tagline */}
              {business.tagline && (
                <p className={shop ? 'mt-2 hidden text-sm italic text-app-text-secondary sm:block' : 'mt-2 text-sm text-app-text-secondary italic'}>{business.tagline}</p>
              )}
              {!shop && <BusinessCrewDays businessId={String(business.id)} canAsk={canAskQuote && !isTeam} />}
            </div>
            </div>

            {/* Keep contact, booking and other business actions alongside the shop on wide screens. */}
            <div className={shop ? 'mt-2 flex min-w-0 items-center gap-2 overflow-x-auto py-1 max-lg:[&>*]:w-auto max-lg:[&>*]:shrink-0 max-lg:[&>*]:whitespace-nowrap lg:col-start-2 lg:row-start-1 lg:row-span-3 lg:flex-col lg:items-stretch lg:overflow-visible lg:rounded-2xl lg:border lg:border-app-border lg:bg-app-surface lg:p-4' : 'flex flex-wrap sm:flex-col sm:flex-nowrap gap-2 flex-shrink-0'}>
              {shop && <BusinessCrewDays businessId={String(business.id)} canAsk={canAskQuote && !isTeam} />}
              {/* The main button: the menu where people order, Book where a service books online, otherwise Ask for a quote (as on Android). */}
              {ordering && !shop && orderViewerReady && !isTeam && (
                <button type="button" onClick={showMenu} data-testid="business-order"
                  className="w-full px-4 py-2 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 transition text-center">
                  {commerce?.ways?.length ? 'Order' : 'Order for pickup'}
                </button>
              )}
              {bookPage ? (
                <Link href={bookPage} data-testid="business-book"
                  className={`w-full px-4 py-2 rounded-lg text-sm font-semibold transition text-center ${ordering ? SECOND_BUTTON : 'bg-violet-600 text-white hover:bg-violet-700'}`}>
                  Book
                </Link>
              ) : canAskQuote && (
                <AskForQuoteButton businessId={String(business.id)} signedIn={!!currentUser} confirm={confirmCanAsk} getSource={inquirySource}
                  className={`w-full px-4 py-2 rounded-lg text-sm font-semibold transition disabled:opacity-60 ${ordering ? SECOND_BUTTON : 'bg-violet-600 text-white hover:bg-violet-700'}`} />
              )}
              {canPayHere && (
                <Link href={`/pay/b/${encodeURIComponent(username)}`} data-testid="business-pay"
                  className="px-4 py-2 rounded-lg border border-app-border text-sm font-semibold text-app-text-strong hover:bg-app-hover transition text-center">
                  Pay
                </Link>
              )}
              {currentUser?.id !== business.id && (
                <button
                  onClick={handleFollow}
                  disabled={followLoading}
                  className={`px-4 py-2 rounded-lg text-sm font-semibold transition ${
                    following
                      ? 'border border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100'
                      : 'border border-app-border text-app-text-strong hover:bg-app-hover'
                  }`}
                >
                  {followLoading ? '...' : following ? 'Following' : 'Follow'}
                </button>
              )}
              <ShareButton kind="business" id={String(business.id)} title={business.name} url={`https://www.pantopus.com/b/${encodeURIComponent(username)}`} className="!rounded-lg !border-app-border" />
              {profile.public_phone && (
                <a
                  href={`tel:${profile.public_phone}`}
                  className="px-4 py-2 rounded-lg border border-app-border text-sm font-semibold text-app-text-strong hover:bg-app-hover transition text-center"
                >
                  Call
                </a>
              )}
              <button
                onClick={handleOpenInquiry}
                disabled={openingChat}
                data-cta="cta_message"
                // One filled button: Order, Book or Ask for a quote where there is one, otherwise Message.
                className={`px-4 py-2 rounded-lg text-sm font-semibold transition ${ordering || bookPage || canAskQuote ? 'border border-app-border text-app-text-strong hover:bg-app-hover' : 'bg-violet-600 text-white hover:bg-violet-700'}`}
              >
                {openingChat ? 'Opening…' : 'Message'}
              </button>
              {/* Endorse CTA */}
              {currentUser?.id !== business.id && profile.categories?.length > 0 && (
                <EndorsementButton
                  businessId={String(business.id)}
                  categories={profile.categories}
                  isOwner={currentUser?.id === business.id}
                />
              )}
              {/* A home-based crew's public point is approximate, so it gets no directions. */}
              {primaryLocation?.location && !primaryLocation.is_home_based && (
                <MapsButton
                  place={{ latitude: primaryLocation.location.latitude, longitude: primaryLocation.location.longitude, name: business.name }}
                  className="px-4 py-2 rounded-lg border border-app-border text-sm font-semibold text-app-text-strong hover:bg-app-hover transition text-center"
                >
                  Directions
                </MapsButton>
              )}
              {/* Asking for a table (contract 15): read for this person by itself, and nothing here while they can't. */}
              {currentUser && !isTeam && (
                <AskForTable businessId={String(business.id)} name={business.name} className="px-4 py-2 rounded-lg border border-app-border text-sm font-semibold text-app-text-strong hover:bg-app-hover transition text-center" />
              )}
            </div>
          </div>

          {/* Tab bar */}
          <div role="tablist" aria-label="Business page" className={shop ? 'mt-1 flex min-w-0 gap-1 overflow-x-auto lg:col-start-1 [&>button]:px-2 [&>button]:min-h-11' : 'mt-6 -mb-px flex gap-1 overflow-x-auto'}>
            {tabs.map((t) => (
              <button
                key={t.key}
                role="tab"
                aria-selected={activeTab === t.key}
                onClick={() => setActiveTab(t.key)}
                className={`px-4 py-2 text-sm font-medium rounded-t-lg border-b-2 transition whitespace-nowrap ${
                  activeTab === t.key
                    ? 'border-violet-600 text-violet-700'
                    : 'border-transparent text-app-text-secondary hover:text-app-text-strong'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ===== Tab Content ===== */}
      <div className={shop ? 'min-w-0 pt-3 lg:col-start-1' : 'max-w-4xl mx-auto px-4 sm:px-6 py-6'}>
        {activeTab === 'catalog' && loyaltySummary && (
          <div className="mb-4"><StoreLoyalty summary={loyaltySummary} username={username} signedIn={!!currentUser} brief /></div>
        )}
        {activeTab === 'overview' && (loyaltySummary || (giftCardOffer?.available && !isTeam)) && (
          <div className="mb-4 space-y-4">
            {loyaltySummary && <StoreLoyalty summary={loyaltySummary} username={username} signedIn={!!currentUser} />}
            {giftCardOffer?.available && !isTeam && <StoreGiftCards businessId={String(business.id)} businessName={business.name} username={username} offer={giftCardOffer} getSource={pageOrigin} />}
          </div>
        )}
        {/* Overview (published blocks) */}
        {activeTab === 'overview' && (
          <div className="space-y-4">
            {trustLines.length > 0 && (
              <section aria-labelledby="business-trust-heading" data-testid="business-trust-card">
                <h2 id="business-trust-heading" className="mb-2 text-xs font-semibold uppercase tracking-wide text-app-text-secondary">License, bond and insurance</h2>
                <TrustLinesList lines={trustLines} testId="business-trust-lines" />
              </section>
            )}
            {/* Description fallback if no blocks */}
            {(!defaultPage || !defaultPage.blocks || defaultPage.blocks.length === 0) && profile.description && (
              <div className="rounded-xl border border-app-border bg-app-surface p-6">
                <p className="text-app-text-secondary leading-relaxed whitespace-pre-wrap">{profile.description}</p>
              </div>
            )}

            {/* Render published blocks */}
            {defaultPage?.blocks?.map((block: PageBlock, i: number) => (
              <PublicBlock key={block.id || i} block={block} ctx={blockCtx} />
            ))}

            {/* If no blocks and no description, show a minimal info card */}
            {(!defaultPage?.blocks || defaultPage.blocks.length === 0) && !profile.description && (
              <div className="rounded-xl border border-app-border bg-app-surface p-8 text-center text-app-text-muted">
                <div className="text-3xl mb-2">🏢</div>
                {catalogTab ? (
                  <button type="button" onClick={() => setActiveTab('catalog')} className="text-sm font-semibold text-violet-700 hover:underline">See the {catalogTab.label.toLowerCase()}</button>
                ) : <p className="text-sm">This business hasn&apos;t added content yet.</p>}
              </div>
            )}

            {/* Quick info cards below blocks */}
            {businessPlans && !upcoming.isError && !!upcoming.data?.items.length && <section className="mt-4 rounded-xl border border-app-border bg-app-surface p-4">
              <h2 className="font-semibold">Upcoming plans</h2>
              {upcoming.data.items.map((plan) => <Link key={plan.id} href={detailPath(plan.id)} className="block border-t border-app-border py-3">
                <span className="block font-medium">{plan.title}</span><span className="text-sm text-app-text-secondary">{planTime(plan)} · {plan.price?.text || 'Free'}</span>
              </Link>)}
            </section>}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">
              {/* Endorsement Summary Card */}
              <div className="sm:col-span-2">
                <EndorsementSummary
                  businessId={String(business.id)}
                  categories={profile.categories || []}
                  currentUserId={currentUser?.id}
                  businessOwnerId={String(business.id)}
                />
              </div>
              {/* Where the page's own hours block doesn't already show them. */}
              {specialHours.length > 0 && !defaultPage?.blocks?.some((block: PageBlock) => block.block_type === 'hours') && (
                <InfoCard icon="🗓️" label="Holiday hours" wide>
                  <HolidayHoursList days={specialHours} places={new Map(locations.map((l) => [l.id, l.label]))} />
                </InfoCard>
              )}
              {profile.website && (
                <InfoCard icon="🌐" label="Website">
                  {websiteHref ? (
                    <a href={websiteHref} target="_blank" rel="noopener noreferrer" data-cta="cta_website" className="text-violet-600 hover:underline text-sm truncate">
                      {profile.website.replace(/^https?:\/\//, '')}
                    </a>
                  ) : (
                    <span className="text-sm truncate">{profile.website}</span>
                  )}
                </InfoCard>
              )}
              {socials.length > 0 && (
                <InfoCard icon="🔗" label="Social">
                  <ul className="space-y-1" data-testid="business-social-links">
                    {socials.map((link) => (
                      <li key={link.key} className="flex gap-2 text-sm">
                        <span className="flex-shrink-0 text-app-text-secondary">{link.label}</span>
                        <a href={link.href} target="_blank" rel="noopener noreferrer" className="min-w-0 truncate text-violet-600 hover:underline">{link.text}</a>
                      </li>
                    ))}
                  </ul>
                </InfoCard>
              )}
              {profile.public_email && (
                <InfoCard icon="✉️" label="Email">
                  <a href={`mailto:${profile.public_email}`} className="text-violet-600 hover:underline text-sm">
                    {profile.public_email}
                  </a>
                </InfoCard>
              )}
              {profile.public_phone && (
                <InfoCard icon="📞" label="Phone">
                  <a href={`tel:${profile.public_phone}`} className="text-violet-600 hover:underline text-sm">
                    {profile.public_phone}
                  </a>
                </InfoCard>
              )}
              {profile.founded_year && (
                <InfoCard icon="📅" label="Founded">
                  <span className="text-sm text-app-text-strong">{profile.founded_year}</span>
                </InfoCard>
              )}
            </div>
          </div>
        )}

        {/* Locations & Hours */}
        {activeTab === 'locations' && (
          <LocationsHoursTab businessName={business.name} locations={locations} hours={hours} specialHours={specialHours} />
        )}

        {/* Catalog */}
        {activeTab === 'catalog' && (
          <CatalogTab catalog={shownCatalog} locations={locations} left={Math.max(0, catalogTotal - catalog.length)} onMore={readMore} linkedItemId={linkedItemId} businessId={String(business.id)} signedIn={!!currentUser} canAskQuote={canAskQuote} confirmCanAsk={confirmCanAsk} getSource={inquirySource} />
        )}

        {/* Reviews */}
        {activeTab === 'reviews' && (
          <BusinessReviews business={business} viewerId={currentUser?.id} openWrite={reviewAsked} onWriteShown={reviewShown}
            onRated={({ average_rating, review_count }) => setBusiness((now) => (now ? { ...now, average_rating, review_count } : now))} />
        )}

        {/* Custom pages */}
        {activeTab.startsWith('page:') && (
          <CustomPageTab
            username={username}
            pageSlug={activeTab.replace('page:', '')}
            ctx={blockCtx}
            initialBlocks={
              initialSlug && activeTab === `page:${initialSlug}` && Array.isArray(initialData?.currentPage?.blocks)
                ? (initialData.currentPage.blocks as PageBlock[])
                : undefined
            }
          />
        )}
      </div>
      </div>
    </div>
    </StorefrontProvider>
    </SavedProductsProvider>
  );
}


// The header keeps one filled button: where people order, Book and Ask for a quote are drawn like the others.
const SECOND_BUTTON = 'border border-app-border text-app-text-strong hover:bg-app-hover';

/** "Open for orders · Ready in about 15 min", or why not. */
function OrderingLine({ commerce }: { commerce: StorefrontCommerce }) {
  const now = useStorefront()?.commerce ?? commerce;
  const line = storeLine(now);
  // "Back at 5:30 PM" is on this browser's clock, which the server that draws the page first doesn't have.
  const text = !useHydrated() && pausedNow(now) ? pausedText(null) : line.text;
  return <p className={`mt-2 text-sm font-medium ${line.open ? 'text-green-700' : 'text-app-text-secondary'}`} data-testid="ordering-line">{text}</p>;
}


/** What the tab of everything it sells is called: one service among a shop's products doesn't make them "Services". */
function catalogLabel(catalog: CatalogItem[]): string {
  const kinds = new Set<string>(catalog.map((item) => item.kind));
  if (kinds.has('menu_item')) return 'Menu';
  if (!kinds.has('product')) return kinds.has('service') ? 'Services' : 'Catalog';
  return kinds.size === 1 ? 'Products' : 'Products & services';
}


/* ─── Social links ─────────────────────────── */

// The four an owner can add on the Profile tab (tabs/profileForm.ts). Other keys here are the apps' own.
const SOCIAL_KEYS = [['instagram', 'Instagram'], ['facebook', 'Facebook'], ['twitter', 'X'], ['linkedin', 'LinkedIn']] as const;

/** Each one's web address, and that address as its text: an owner can type any, so the page shows where it goes. */
function socialLinksOf(links: Record<string, unknown> | null | undefined) {
  return SOCIAL_KEYS.flatMap(([key, label]) => {
    const href = safeHttpUrl(links?.[key]);
    if (!href) return [];
    const url = new URL(href);
    return [{ key, label, href, text: `${url.hostname.replace(/^www\./, '')}${url.pathname.replace(/\/$/, '')}` }];
  });
}


/* ─── Info Card ────────────────────────────── */

function InfoCard({ icon, label, wide = false, children }: { icon: string; label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={`rounded-xl border border-app-border bg-app-surface p-4 flex items-start gap-3 ${wide ? 'sm:col-span-2' : ''}`}>
      <span className="text-lg">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="text-xs text-app-text-muted font-medium uppercase tracking-wider">{label}</div>
        <div className="mt-0.5">{children}</div>
      </div>
    </div>
  );
}


/* ─── Locations & Hours Tab ────────────────── */

function LocationsHoursTab({ businessName, locations, hours, specialHours }: { businessName: string; locations: BusinessLocation[]; hours: BusinessHours[]; specialHours: SpecialDay[] }) {
  const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  const hoursByLocation: Record<string, BusinessHours[]> = {};
  for (const h of hours) {
    if (!hoursByLocation[h.location_id]) hoursByLocation[h.location_id] = [];
    hoursByLocation[h.location_id].push(h);
  }

  return (
    <div className="space-y-4">
      {locations.map((loc) => {
        const locHours = (hoursByLocation[loc.id] || []).sort(compareHoursRows);
        return (
          <div key={loc.id} className="rounded-xl border border-app-border bg-app-surface p-6">
            <div className="flex items-start justify-between gap-4 mb-4">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-lg font-semibold text-app-text">{loc.label}</h3>
                  {loc.is_primary && (
                    <span className="text-[10px] font-semibold text-violet-700 bg-violet-50 border border-violet-200 rounded-full px-2 py-0.5">
                      Primary
                    </span>
                  )}
                </div>
                <div className="text-sm text-app-text-secondary mt-0.5">{streetLine(loc)}</div>
                <div className="text-sm text-app-text-secondary">
                  {[loc.city, loc.state, loc.zipcode].filter(Boolean).join(', ')}
                </div>
                {loc.phone && (
                  <a href={`tel:${loc.phone}`} className="text-sm text-violet-600 hover:underline mt-1 inline-block">{loc.phone}</a>
                )}
              </div>
              {loc.location && !loc.is_home_based && (
                <MapsButton
                  place={{ latitude: loc.location.latitude, longitude: loc.location.longitude, name: businessName }}
                  className="px-3 py-1.5 rounded-lg border border-app-border text-xs font-medium text-app-text-secondary hover:bg-app-hover transition flex-shrink-0"
                >
                  Directions
                </MapsButton>
              )}
            </div>

            {locHours.length > 0 && (
              <div className="border-t border-app-border-subtle pt-4">
                <h4 className="text-xs font-semibold text-app-text-secondary uppercase tracking-wider mb-2">Hours</h4>
                <div className="space-y-1.5">
                  {locHours.map((h: BusinessHours) => (
                    <div key={h.id} className="flex justify-between text-sm">
                      <span className="text-app-text-strong font-medium">{DAY_NAMES[h.day_of_week]}</span>
                      <span className={h.is_closed ? 'text-red-500' : 'text-app-text-secondary'}>
                        {h.is_closed ? 'Closed' : formatHoursInterval(h.open_time, h.close_time)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <HolidayHours days={specialHours.filter((day) => day.location_id === loc.id)} />
          </div>
        );
      })}
    </div>
  );
}


/* ─── Catalog Tab ──────────────────────────── */

// The phone drawing puts the first item above the filters. Move the actual
// card so touch, Tab and screen readers all encounter a single Add control.
const PHONE_MENU = '(width < 40rem)';
function watchPhoneMenu(change: () => void) {
  const query = window.matchMedia(PHONE_MENU);
  query.addEventListener('change', change);
  return () => query.removeEventListener('change', change);
}

function CatalogTab({ catalog, locations, left = 0, onMore, linkedItemId = null, businessId, signedIn, canAskQuote, confirmCanAsk, getSource }: { catalog: PublicCatalogItem[]; locations: BusinessLocation[]; left?: number; onMore?: () => Promise<void>; linkedItemId?: string | null; businessId: string; signedIn: boolean; canAskQuote: boolean; confirmCanAsk: () => Promise<boolean>; getSource?: () => api.InquirySource }) {
  const linkedItem = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    linkedItem.current?.scrollIntoView({ block: 'center' });
  }, [linkedItemId]);
  // What is sold out is read again while the page is open; until then, and where nobody orders, it is the page's own.
  const store = useStorefront();
  const menu = useMenu(store?.catalog ?? catalog);
  const [reading, setReading] = useState(false);
  const more = async () => {
    if (!onMore) return;
    setReading(true);
    try {
      await onMore();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'We couldn’t load more items. Please try again.');
    } finally {
      setReading(false);
    }
  };
  // By the business's own groups (Breads, Coffee…) when it has them, otherwise by kind.
  const byCategory = menu.categories.length > 0;
  const shop = !!store && store.catalog.some((item) => item.is_orderable);
  const phone = useSyncExternalStore(watchPhoneMenu, () => window.matchMedia(PHONE_MENU).matches, () => false);
  const available = menu.shown.filter((item) => item.is_orderable && item.in_stock !== false);
  const lead = available.find((item) => item.is_featured) ?? available[0];
  const first = phone && shop && !menu.words && !menu.category ? lead : null;
  const grouped: Record<string, CatalogItem[]> = Object.create(null);
  // Keep keyboard and screen-reader order aligned with the first visible product.
  const shown = shop && lead ? [lead, ...menu.shown.filter((item) => item !== lead)] : menu.shown;
  const groupOf = (item: CatalogItem) => byCategory ? item.category_name?.trim() || '' : item.kind || 'other';
  for (const item of shown) {
    if (item === first) continue;
    const k = groupOf(item);
    if (!grouped[k]) grouped[k] = [];
    grouped[k].push(item);
  }

  const leadGroup = lead && groupOf(lead);
  const showGroups = !shop || Object.keys(grouped).length > 1;
  const kindLabels: Record<string, string> = {
    service: 'Services',
    product: 'Products',
    menu_item: 'Menu',
    class: 'Classes',
    rental: 'Rentals',
    membership: 'Memberships',
    event: 'Events',
    donation: 'Donations',
    other: 'Other',
  };

  const renderItem = (item: CatalogItem) => {
    const featured = shop && item === lead;
    const photo = shop ? `${featured ? 'h-[210px]' : 'h-32'} sm:h-[150px]` : 'h-36';
    const Art = item.kind === 'menu_item' ? Utensils : item.kind === 'service' ? BriefcaseBusiness : Package;
    // Sold out opens too: its sheet says so and is where watching it starts. Nothing sold out can go into the bag from there.
    const openItem = store && item.is_orderable;
    const picture = item.image_url ? (
      <Image src={item.image_url} alt="" className={`w-full object-cover ${photo}`} width={480} height={240}
        sizes={featured ? '(max-width: 639px) 100vw, 280px' : '(max-width: 639px) 50vw, 300px'} quality={80} />
    ) : shop ? (
      <div aria-hidden className={`${photo} flex items-center justify-center bg-gradient-to-br from-violet-100 to-orange-100 text-violet-700 dark:from-violet-950 dark:to-app-surface-sunken dark:text-violet-300`}>
        <Art className="size-16 -rotate-6" strokeWidth={1.4} />
      </div>
    ) : (
      <div className="w-full h-20 bg-app-surface-sunken flex items-center justify-center">
        <span className="text-2xl">{item.kind === 'menu_item' ? '🍽️' : item.kind === 'product' ? '📦' : item.kind === 'service' ? '⚡' : '📋'}</span>
      </div>
    );
    return (
      <div
        key={item.id}
        ref={item.id === linkedItemId ? linkedItem : undefined}
        className={`${featured ? 'col-span-2 sm:col-span-1' : ''} relative flex min-w-0 flex-col rounded-xl border bg-app-surface overflow-hidden hover:shadow-md transition ${item.id === linkedItemId ? 'border-violet-500 ring-2 ring-violet-500/40' : 'border-app-border'}`}
      >
        <SaveProductButton item={item} />
        {openItem ? (
          <button type="button" onClick={() => store.openItem(item)} aria-label={`View ${item.name}`}
            className="block w-full focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-600">
            {picture}
          </button>
        ) : picture}
        <div className={shop ? 'flex flex-1 flex-col break-words p-3' : 'p-4'}>
          <div className={shop ? 'flex flex-wrap items-start justify-between gap-x-2 gap-y-1' : 'flex items-start justify-between gap-2'}>
            <h4 className={featured ? 'text-base font-bold text-app-text' : 'text-sm font-semibold text-app-text'}>{item.name}</h4>
            {item.price_cents != null && (
              <span className="text-sm font-bold text-app-text whitespace-nowrap">
                {shop && item.is_orderable && item.currency === 'USD' && !item.price_max_cents && (!item.price_unit || ['fixed', 'each', 'flat'].includes(item.price_unit))
                  ? formatCents(item.price_cents)
                  : priceLine(item.price_cents, item.price_max_cents, item.price_unit, item.currency)}
              </span>
            )}
          </div>
          {item.description && (
            <p className="text-xs text-app-text-secondary mt-1 line-clamp-2">{item.description}</p>
          )}
          {item.duration_minutes && (
            <span className="text-[10px] text-app-text-muted mt-1 inline-block">{item.duration_minutes} min</span>
          )}
          {(item as ShopItem).ways_text && <p className="mt-1 text-xs text-app-text-secondary" data-testid="item-ways">{(item as ShopItem).ways_text}</p>}
          <OnlyAt ids={item.sold_at_location_ids} locations={locations} />
          <div className={shop ? 'mt-auto [&>div]:flex-wrap [&>button]:min-h-11' : 'contents'}>
            <OrderButton item={item} />
          </div>
          <ServiceAction item={item} businessId={businessId} signedIn={signedIn} canAskQuote={canAskQuote} confirm={confirmCanAsk} getSource={getSource} />
        </div>
      </div>
    );
  };

  return (
    <div className={shop ? 'space-y-4' : 'space-y-6'}>
      {first && renderItem(first)}
      <ShopWays ways={store?.commerce.ways} returns={store?.commerce.returns_text} />
      <MenuFilters menu={menu} />
      {menu.shown.length === 0 && <p role="status" className="py-8 text-center text-sm text-app-text-secondary">{menu.words.trim() ? `Nothing here matches “${menu.words.trim()}”.` : 'Nothing is for sale here right now.'}</p>}
      {/* What has no group of its own comes after those that have one. */}
      {Object.entries(grouped).sort(([a], [b]) => {
        if (shop && lead && (a === leadGroup || b === leadGroup)) return Number(b === leadGroup) - Number(a === leadGroup);
        return byCategory ? Number(!a) - Number(!b) : 0;
      }).map(([group, items]) => (
        <div key={group}>
          {showGroups && <h3 className="text-lg font-semibold text-app-text mb-3">{byCategory ? group || 'Other' : kindLabels[group] || group}</h3>}
          <div className={shop ? 'grid grid-cols-2 gap-3 sm:grid-cols-3' : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4'}>
            {items.map(renderItem)}
          </div>
        </div>
      ))}
      {left > 0 && (
        <button type="button" onClick={() => void more()} disabled={reading} data-testid="catalog-more"
          className="w-full rounded-xl border border-app-border bg-app-surface py-3 text-sm font-semibold text-violet-600 hover:bg-app-hover disabled:opacity-60">
          {reading ? 'Loading…' : `Show more (${left} left)`}
        </button>
      )}
    </div>
  );
}


/* ─── Custom Page Tab ──────────────────────── */

function CustomPageTab({
  username,
  pageSlug,
  ctx,
  initialBlocks,
}: {
  username: string;
  pageSlug: string;
  ctx: Record<string, any>;
  initialBlocks?: PageBlock[];
}) {
  const hasSeededBlocks = Array.isArray(initialBlocks);
  const [blocks, setBlocks] = useState<PageBlock[]>(() => (hasSeededBlocks ? initialBlocks : []));
  const [loading, setLoading] = useState(!hasSeededBlocks);

  useEffect(() => {
    if (hasSeededBlocks) {
      setBlocks(initialBlocks);
      setLoading(false);
      return;
    }
    (async () => {
      setLoading(true);
      try {
        // Another tab of the page already open: not a new visit.
        const res = await api.businesses.getPublicBusinessPageBySlug(username, pageSlug, { countView: false });
        setBlocks(res.currentPage?.blocks || []);
      } catch {
        setBlocks([]);
      }
      setLoading(false);
    })();
  }, [pageSlug, username, hasSeededBlocks, initialBlocks]);

  if (loading) {
    return <div className="text-center py-8 text-app-text-muted text-sm">Loading…</div>;
  }

  if (blocks.length === 0) {
    return <div className="text-center py-8 text-app-text-muted text-sm">This page has no published content yet.</div>;
  }

  return (
    <div className="space-y-4">
      {blocks.map((block: PageBlock, i: number) => (
        <PublicBlock key={block.id || i} block={block} ctx={ctx as Record<string, any>} />
      ))}
    </div>
  );
}
