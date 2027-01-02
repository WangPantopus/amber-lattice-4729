'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { askToDiscard, POST_WORDS } from '@/lib/unsaved';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import Image from 'next/image';
import * as api from '@pantopus/api';
import type { Post, User } from '@pantopus/types';
import { getAuthToken } from '@pantopus/api';
import ProfileToggle from './ProfileToggle';
import NotificationBell from './NotificationBell';
import { BadgeProvider, useBadges } from '@/contexts/BadgeContext';
import { SocketProvider } from '@/contexts/SocketContext';
import { useDesktopNotifications } from '@/hooks/useDesktopNotifications';
import { NavIcons, HomeIcons, BusinessIcons } from '@/lib/icons';
import { useMomentBadge } from './moments/useMomentBadge';
import { useMomentsAccess } from './moments/useMomentsAccess';
import { useReinventedOn } from './reinvented/pulse/useReinventedOn';
import { opensBusinessMap, useBusinessMapOn } from './businessMap/useBusinessMapOn';
import MobileTabBar, { hidesMobileTabs, isConversation } from '@/components/MobileTabBar';
import HomePrompt from '@/components/reinvented/HomePrompt';
import { PantopusMark } from '@/components/brand/PantopusMark';
import UnifiedFAB, { routeHasFab } from '@/components/UnifiedFAB';
import dynamic from 'next/dynamic';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/lib/query-keys';
import { setMe, useMe } from '@/lib/me';
import { primaryHomeQuery } from '@/lib/primaryHome';
import { myHomesQuery } from '@/lib/myHomes';
import { showsMyHomesCopy, useAfterRecheck } from '@/lib/householdCopy';
import { HomePermissionsProvider, useHomePermissions } from '@/components/home/useHomePermissions';
import { businessSectionForPath, businessSectionHref, schedulingBusinessId } from '@/components/business/workspaceTabs';
import { useWorkspaceTabs } from '@/components/business/useWorkspaceTabs';
import BusinessTabBar from '@/components/business/BusinessTabBar';
import { businessAccessQuery } from '@/components/business/useBusinessData';
import { isRefusal } from '@/lib/optionalRead';
import { useConversationEvents } from '@/lib/conversationEvents';
import { useToPayCount } from '@/components/money/useToPay';
import { useMyOrdersRow } from '@/components/storefront/useOrders';
import { useRewardsRow } from '@/components/loyalty/useRewards';
import { ACTIVITY_PATH, activityHref } from '@/lib/activityHub';
import { dropOthersDrafts } from '@/components/deals/drafts';
import { TAKEN_CARE_OF_PATH, gigScopeOn, useDealAgent, useTakenCareOf } from '@/lib/takenCareOf';
import { useTakingCare } from '@/components/takenCareOf/useTakingCare';
import CreateSheetHost, { openCreateSheet } from '@/components/nav/CreateSheet';
import { ActiveNowPill, OwnerChip, SeasonalPromo } from '@/components/nav/MenuExtras';
import { TAX_APPEAL_PATH, TAX_APPEAL_TAGLINE, TAX_APPEAL_TITLE } from '@/components/taxAppeal/words';
import { rememberBusiness, useBusinessPendingOrders, useMyBusinessList } from '@/components/nav/ownerBusinesses';
import type { PostComposerSubmitData } from '@/components/feed/PostComposer';
import { countLeft, countRefused, countSent, switchMaking, type Making } from '@/lib/pulseCounts';
import { withFreshFix } from '@/lib/freshPostFix';
import { identityCopy } from '@/lib/identityLabels';
import PrerenderSuspense from '@/components/first-content/PrerenderSuspense';

// Dynamic imports for heavy modal composers (PostComposer is ~800 lines,
// MagicTaskComposerV2 is 12 files). Deferring these chunks until the user
// actually opens a composer keeps the initial AppShell bundle lean.
function ComposerSkeleton() {
  return (
    <div className="flex items-center justify-center py-12" aria-hidden="true">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-app border-t-primary-500" />
    </div>
  );
}
const PostComposer = dynamic(() => import('@/components/feed/PostComposer'), {
  ssr: false,
  loading: ComposerSkeleton,
});
// Voice calls ring on every page of the app; the code comes after the page itself.
const CallLayer = dynamic(() => import('@/components/calls/CallLayer'), { ssr: false });
const MagicTaskComposerV2 = dynamic(() => import('@/components/magic-task-v2').then((m) => m.MagicTaskComposerV2), { ssr: false, loading: ComposerSkeleton });
import FloatingChatWidget from '@/components/chat/FloatingChatWidget';
import NamePrompt from '@/components/profile/NamePrompt';
import BriefingNotice from '@/components/BriefingNotice';
import GuidanceHost from '@/components/guidance/GuidanceHost';
import { useCardNoticeHold } from '@/components/mailbox/cards/cardNoticeHold';
import { toast } from '@/components/ui/toast-store';
import useViewerHome from '@/hooks/useViewerHome';
import { useTabScroll } from '@/hooks/useTabScroll';
import { useSyncChanged } from '@/hooks/useSyncChanged';
import { prefetchHomeTiles } from '@/utils/tilePrefetch';
import {
  FEED_COMPOSER_OPEN_EVENT, MAGIC_TASK_OPEN_EVENT, notifyFeedPostCreated, pulseListOf, type FeedComposerOpenDetail,
  openPulseStudio,
  type FeedComposerDraft,
} from '@/lib/feedComposerEvents';
import { launchFeatures, webFeatureFlags } from '@/lib/featureFlags';
import { isSwitchedOff } from '@/components/reinvented/switchOff';
import { useFeatureFlagState } from '@/hooks/useFeatureFlag';
import { useShellReadsReleased } from '@/lib/shellReads';
import { hubTodayQuery } from '@/lib/hubToday';
import { doorwayHref } from '@/lib/doorway';
import { useChristmasMail, useMenuCardRow, useWaitingCardLanding } from '@/components/mailbox/cards/cardDoors';
import type { CSSProperties } from 'react';
import { BriefcaseBusiness, CalendarDays, Search, Menu, X, ChevronsLeft, ChevronsRight, WifiOff, Tags, Sparkles, UserRound, Store, PlusCircle, Plus, Wallet, Building2, House, Scale, HelpCircle, MoreHorizontal, ChevronDown, HandHeart, type LucideIcon } from 'lucide-react';
import MessagesGlyph from '@/components/MessagesGlyph';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { useOfflineSaid } from '@/components/takenCareOf/offlineSaid';
import { chosenUsername } from '@pantopus/utils';
import { chatShellNavigated, chatShellSignedIn } from '@/lib/chatShell';
import { chatFromHere } from '@/lib/chatReturn';
import { ASSISTANT_PATH } from '@/lib/appLinks';

// ── Constants ──────────────────────────────────────────────────
const SIDEBAR_EXPANDED = 240;
const SIDEBAR_COLLAPSED = 64;
const STORAGE_KEY = 'pantopus-sidebar-collapsed';
// In the server's HTML, before the fallback's top bar and page are parsed: a
// desktop sidebar this browser keeps collapsed narrows the width the fallback
// reserves for it (--desktop-sidebar, read by its lg: classes).
const COLLAPSED_SIDEBAR_SCRIPT = `try{if(localStorage.getItem('${STORAGE_KEY}')==='true')document.currentScript.parentNode.style.setProperty('--desktop-sidebar','${SIDEBAR_COLLAPSED}px')}catch(e){}`;

/** One page of GET /notifications — shared shape with /app/notifications infinite query */
type NotificationPageParam = { all: number; personal: number; platform: number; audience: number };
type NotificationsFeedPage = Awaited<ReturnType<typeof api.notifications.getNotifications>> & {
  nextPageParam?: NotificationPageParam;
};

function readSidebarCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function persistSidebarCollapsed(collapsed: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, String(collapsed));
  } catch {
    // Ignore storage failures so the app shell never crashes.
  }
}

// ── Breakpoint hook (single hook, single effect, two matchMedia listeners) ──
function useBreakpoints(): { isMdUp: boolean; isLgUp: boolean } {
  const [bp, setBp] = useState<{ isMdUp: boolean; isLgUp: boolean }>(() => ({
    isMdUp: typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches,
    isLgUp: typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches,
  }));
  useEffect(() => {
    const mdMql = window.matchMedia('(min-width: 768px)');
    const lgMql = window.matchMedia('(min-width: 1024px)');
    const update = () => setBp({ isMdUp: mdMql.matches, isLgUp: lgMql.matches });
    update();
    mdMql.addEventListener('change', update);
    lgMql.addEventListener('change', update);
    return () => {
      mdMql.removeEventListener('change', update);
      lgMql.removeEventListener('change', update);
    };
  }, []);
  return bp;
}

// ── Sidebar reducer ────────────────────────────────────────────
type SidebarState = { collapsed: boolean; mobileOpen: boolean; hoverExpanded: boolean };
type SidebarAction = { type: 'SET_COLLAPSED'; value: boolean } | { type: 'TOGGLE_COLLAPSED' } | { type: 'SET_MOBILE_OPEN'; value: boolean } | { type: 'SET_HOVER_EXPANDED'; value: boolean };

function sidebarReducer(s: SidebarState, a: SidebarAction): SidebarState {
  switch (a.type) {
    case 'SET_COLLAPSED':
      return { ...s, collapsed: a.value };
    case 'TOGGLE_COLLAPSED':
      return { ...s, collapsed: !s.collapsed };
    case 'SET_MOBILE_OPEN':
      return { ...s, mobileOpen: a.value };
    case 'SET_HOVER_EXPANDED':
      return { ...s, hoverExpanded: a.value };
    default:
      return s;
  }
}

// ── Client render flag ─────────────────────────────────────────
// False for the server's HTML and while hydrating it, true in any render that
// starts in the browser (a page the server leaves to the client, a navigation).
const subscribeNever = () => () => {};
function useClientRender(): boolean {
  return useSyncExternalStore(subscribeNever, () => true, () => false);
}

// ── App-shell reducer ──────────────────────────────────────────
type AppShellState = {
  discoverQuery: string;
  activeListings: number;
  composerOpen: boolean;
  feedComposerOpen: boolean;
  feedPosting: boolean;
};
type AppShellAction = { type: 'SET_DISCOVER_QUERY'; value: string } | { type: 'SET_ACTIVE_LISTINGS'; value: number } | { type: 'SET_COMPOSER_OPEN'; value: boolean } | { type: 'SET_FEED_COMPOSER_OPEN'; value: boolean } | { type: 'SET_FEED_POSTING'; value: boolean };

function appShellReducer(s: AppShellState, a: AppShellAction): AppShellState {
  switch (a.type) {
    case 'SET_DISCOVER_QUERY':
      return { ...s, discoverQuery: a.value };
    case 'SET_ACTIVE_LISTINGS':
      return { ...s, activeListings: a.value };
    case 'SET_COMPOSER_OPEN':
      return { ...s, composerOpen: a.value };
    case 'SET_FEED_COMPOSER_OPEN':
      return { ...s, feedComposerOpen: a.value };
    case 'SET_FEED_POSTING':
      return { ...s, feedPosting: a.value };
    default:
      return s;
  }
}

const INITIAL_APP_STATE: AppShellState = {
  discoverQuery: '',
  activeListings: 0,
  composerOpen: false,
  feedComposerOpen: false,
  feedPosting: false,
};

// ── First frame ────────────────────────────────────────────────
// The top bar and the sidebar's empty frame at the full shell's width (64 px on
// tablets, 240 px on desktops, 64 px if collapsed there), so nothing moves when
// the full shell replaces it. A plain function, not a component: AppShellInner
// returns it while hydrating and its own full shell afterwards, and both keep the
// page in the same keyed <main>, so the page mounts once.
function shellFrame(content: React.ReactNode) {
  return (
    // The script sets --desktop-sidebar on this element before React loads. Only the server's HTML runs it: one that
    // React draws in the browser never runs, so there it is plain text, which React doesn't warn about.
    <div className="min-h-screen bg-app text-app" suppressHydrationWarning>
      <script
        type={typeof window === 'undefined' ? undefined : 'text/plain'}
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: COLLAPSED_SIDEBAR_SCRIPT }}
      />
      <header className="fixed top-0 left-0 right-0 md:left-[64px] lg:left-[var(--desktop-sidebar,240px)] h-14 bg-surface border-b border-app z-50" />
      <aside className="hidden md:block fixed top-0 left-0 bottom-0 md:w-[64px] lg:w-[var(--desktop-sidebar,240px)] bg-surface border-r border-app z-40">
        <div className="h-14 border-b border-app" />
      </aside>
      <main key="content" className="pt-14 md:ml-[64px] lg:ml-[var(--desktop-sidebar,240px)]">
        {content}
      </main>
    </div>
  );
}

// The app's pages are prerendered once for everyone, and AppShellInner reads the
// address's query, which a prerender cannot know, so the prerendered HTML holds
// this boundary's fallback and the browser renders the shell and page itself
// once the scripts arrive. Drawing the frame (with the app's usual loading
// spinner where the page goes) as that fallback gives the first paint the app's
// own frame instead of a blank screen while the scripts download. A tab document
// with its first content renders per request and has no boundary here, so its
// screen goes out with the frame (components/first-content/PrerenderSuspense.tsx).
const SHELL_FALLBACK = shellFrame(
  <div className="flex min-h-[calc(100vh-3.5rem)] items-center justify-center" aria-hidden="true">
    <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary-600" />
  </div>,
);

// ────────────────────────────────────────────────────────────────
// AppShellInner
// ────────────────────────────────────────────────────────────────
function AppShellInner({ children, publicPage = false }: { children: React.ReactNode; publicPage?: boolean }) {
  // Queries pause while offline; say so instead of leaving skeletons or stale
  // content unexplained. They refetch on reconnect.
  const { isOnline } = useOnlineStatus();
  const offlineSaid = useOfflineSaid();
  useDesktopNotifications();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // "Keep this address handy · Save privately" after sign-up: the briefings notice waits until it's answered.
  const placePreviewOpen = pathname === '/app/place' && Boolean(searchParams.get('preview'));
  // A Christmas card someone just came to (Wave 4.1): the briefings notice and guidance cards wait.
  const cardHold = useCardNoticeHold(pathname ?? '');
  const queryClient = useQueryClient();
  // Each tab's page opens again where you left it.
  useTabScroll(pathname);
  // Live change signals mark what this session keeps out of date (contract §8).
  useSyncChanged();

  // ── Responsive ────────────────────────────────────────────
  const { isMdUp, isLgUp } = useBreakpoints();
  const isMobile = !isMdUp;
  const isTablet = isMdUp && !isLgUp;
  const isDesktop = isLgUp;

  // ── Sidebar state (useReducer: collapsed, mobileOpen, hoverExpanded) ──
  const [sidebarState, sidebarDispatch] = useReducer(sidebarReducer, undefined, () => ({
    collapsed: readSidebarCollapsed(),
    mobileOpen: false,
    hoverExpanded: false,
  }));
  const { collapsed, mobileOpen, hoverExpanded } = sidebarState;

  // ── App state (useReducer: discoverQuery, activeListings,
  //    composerOpen, feedComposerOpen, feedPosting) ──
  const [appState, appDispatch] = useReducer(appShellReducer, INITIAL_APP_STATE);
  const { discoverQuery, composerOpen, feedComposerOpen, feedPosting } = appState;
  const mounted = useClientRender();
  // The full shell replaces the server's fallback in place, so the top bar and
  // the page would slide in from the left edge to the sidebar's width. They take
  // it at once; from the next frame on, sidebar changes slide.
  const [offsetSlides, setOffsetSlides] = useState(false);
  useEffect(() => {
    if (!mounted) return;
    const frame = requestAnimationFrame(() => setOffsetSlides(true));
    return () => cancelAnimationFrame(frame);
  }, [mounted]);

  const { unreadMessages: chatUnread, unreadMail: mailUnread } = useBadges();
  // Audience-zone gating for the top-bar split (P2.3 / unified-IA §6.1). Asked only while Beacon is on.
  const audienceFlagState = useFeatureFlagState('audience_profile', { enabled: launchFeatures.beacon });
  // Launch cut #1 (Beacon): the Audience bell is hidden; one bell remains.
  const audienceProfileFlag = audienceFlagState.enabled && launchFeatures.beacon;

  // ── Context detection ─────────────────────────────────────
  // Collection routes such as new, find, invite and member-removals do not
  // identify a home. Offering home tools there produces links with those
  // words as the home ID and sends people to unavailable records.
  const homeMatch = pathname.match(/^\/app\/homes\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i);
  const homeId = homeMatch?.[1] || null;
  const isHomeContext = !!homeId;

  const bizMatch = pathname.match(/^\/app\/business(?:es)?\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i);
  const addressedBusinessId = bizMatch?.[1] || schedulingBusinessId(pathname, searchParams);
  // The address of a business this person isn't on: the page says so, inside their own menu and bar. The menu's own read.
  const seat = useQuery({ ...businessAccessQuery(addressedBusinessId ?? ''), enabled: !!addressedBusinessId });
  const businessId = seat.isError && isRefusal(seat.error) ? null : addressedBusinessId;
  const isBusinessContext = !!businessId;
  const showMobileTabs = isMobile && !isBusinessContext && !hidesMobileTabs(pathname);
  // Inside a business on a phone, its own bar: the five pillars (navigation simplification, spec 3.4).
  const showBusinessTabs = isMobile && isBusinessContext && !hidesMobileTabs(pathname);
  // A conversation on a phone is exactly the window the browser shows: only its
  // thread scrolls, so the page can't slide its header under the top bar.
  const phoneConversation = isMobile && isConversation(pathname);
  const isMomentsPage = pathname === '/app/moments' || pathname.startsWith('/app/moments/');
  // Pulse, reinvented (phase 1): while its switch is on for the person, /app/feed is the one Pulse tab, a list over a
  // map that fills the window like the Moments map. The feed page reads the switch itself; this shares its answer.
  const reinventedKnown = useReinventedOn(pathname === '/app/feed');
  const reinventedPulse = reinventedKnown && pathname === '/app/feed';
  // The business map (founder, December 9): while `business_map` is on for the person, /app/discover is a map that fills
  // the window as the new Pulse's does, with its own top line on a phone. With the switch off, today's Discover.
  const businessMapOn = useBusinessMapOn();
  const businessMap = businessMapOn && opensBusinessMap(pathname, searchParams);
  const mapScreen = reinventedPulse || businessMap;
  const isMapWorkspace = isMomentsPage || pathname === '/app/plans' || mapScreen;
  const pulseOwnsTop = mapScreen && isMobile;
  const fillsWindow = isMapWorkspace || phoneConversation;
  // Today and Pulse (today's; the new Pulse draws its own top, with the + the founder chose): "+" (Create or ask) beside
  // Messages, next to the search that is already in the bar (navigation simplification, spec 2.1).
  const createInBar = (pathname === '/app/today' || pathname === '/app/hub/today' || pathname === '/app/feed') && !mapScreen;
  // On a phone the quick-actions button lay on the numbers and buttons of a business's Money and Team pages.
  const roundPlusHere = routeHasFab(pathname) && !(isMobile && isBusinessContext
    && (['money', 'invoices', 'payments', 'team'].includes(searchParams.get('tab') || '') || /\/team(?:\/|$)/.test(pathname)));
  // The map workspaces use the space left by the actual tab bar, including its safe area.
  const mobileTabPadding =
    !(showMobileTabs || showBusinessTabs) || isMapWorkspace ? '' : roundPlusHere ? ' pb-40' : ' pb-20';

  const currentTab = searchParams.get('tab') || 'overview';

  // ── Persist collapsed ─────────────────────────────────────
  useEffect(() => {
    persistSidebarCollapsed(collapsed);
  }, [collapsed]);
  useEffect(() => { if (!pulseOwnsTop) return undefined; const open = () => sidebarDispatch({ type: 'SET_MOBILE_OPEN', value: true }); window.addEventListener('pantopus:open-menu', open); return () => window.removeEventListener('pantopus:open-menu', open); }, [pulseOwnsTop]);
  const wasPulse = useRef(false);
  useEffect(() => {
    if (wasPulse.current && !mapScreen) sidebarDispatch({ type: 'SET_HOVER_EXPANDED', value: Boolean(document.querySelector('aside:hover')) && (isTablet || (isDesktop && collapsed)) });
    wasPulse.current = mapScreen;
  }, [mapScreen, isTablet, isDesktop, collapsed]);

  // ── Close mobile drawer on route change ───────────────────
  useEffect(() => {
    sidebarDispatch({ type: 'SET_MOBILE_OPEN', value: false });
  }, [pathname]);
  const closeMobileMenu = useCallback(() => sidebarDispatch({ type: 'SET_MOBILE_OPEN', value: false }), []);

  // ── You: the shared profile entry (lib/me.ts) ─────────────
  const { data: me } = useMe({ enabled: mounted && !!getAuthToken() });
  const user: User | null = me ?? null;
  useConversationEvents(user?.id);
  // Chat on this device follows the signed-in account, and the outbox starts after
  // first paint (lib/query-provider.tsx, through lib/chatShell.ts).
  useEffect(() => (user?.id ? chatShellSignedIn(user.id) : undefined), [user?.id]);
  useEffect(() => { chatShellNavigated(); }, [pathname]);
  // Joined for a Christmas card: the first load for an account in this browser opens the card waiting for it.
  useWaitingCardLanding(user?.id);

  // ── Tile prefetch for home area ──────────────────────────────
  // A cold Messages inbox paints its rows first (lib/shellReads.ts).
  const shellReadsReleased = useShellReadsReleased();
  const { viewerHome } = useViewerHome({ enabled: shellReadsReleased });
  // The briefings notice and the guidance cards wait while the one-time name prompt is open.
  const [namePromptOpen, setNamePromptOpen] = useState(false);
  useEffect(() => {
    if (viewerHome) {
      prefetchHomeTiles(viewerHome.lat, viewerHome.lng);
    }
  }, [viewerHome]);

  const searchedWords = (pathname === '/app/discover' && searchParams.get('q')) || '';
  useEffect(() => {
    // The words searched stand in the bar on the search's own page, and leave with it.
    appDispatch({ type: 'SET_DISCOVER_QUERY', value: searchedWords });
  }, [pathname, searchedWords]);

  // "Repost with your words": the composer opens with the post it quotes under the text box.
  const [quotedPost, setQuotedPost] = useState<Post | null>(null);
  // The new Pulse's "+" (Moment | Post): the composer opened as its Post side, with what the Studio was making (if
  // anything), and "Moment · 24h" beside its title to go (back) to the Studio. `opened` counts the openings, so each
  // one starts its own composer.
  const [pulsePost, setPulsePost] = useState<{ draft: FeedComposerDraft | null; momentSwitch: boolean; short: boolean; making: Making | null; opened: number }>({
    draft: null,
    momentSwitch: false,
    short: false,
    making: null,
    opened: 0,
  });
  // What the open composer holds now, for "Moment · 24h" to take to the Studio.
  const pulsePostDraft = useRef<FeedComposerDraft | null>(null);
  // Words in the Post window that aren't sent: closing it asks first.
  const postUnsent = useRef(false);
  const closeFeedComposer = async () => {
    if (postUnsent.current && !(await askToDiscard(POST_WORDS))) return;
    appDispatch({ type: 'SET_FEED_COMPOSER_OPEN', value: false });
  };
  // With the new Pulse on, a Post opens short wherever it is begun (Today's "Post", the menu, search), as on Pulse itself.
  const shortPosts = useRef(false);
  useEffect(() => { shortPosts.current = reinventedKnown; }, [reinventedKnown]);
  useEffect(() => {
    const openComposer = (event: Event) => {
      const detail = (event as CustomEvent<FeedComposerOpenDetail | undefined>).detail;
      setQuotedPost(detail?.quotedPost ?? null);
      setPulsePost((was) => ({ draft: detail?.draft ?? null, momentSwitch: detail?.momentSwitch === true, short: detail?.momentSwitch === true || shortPosts.current, making: detail?.making ?? null, opened: was.opened + 1 }));
      pulsePostDraft.current = null;
      appDispatch({ type: 'SET_FEED_COMPOSER_OPEN', value: true });
    };
    // Launch cut #4 (Open Gigs): the open-post task composer is hidden.
    // With `gig_scope` on, the quick composer's own page: it has what the job includes, the instructions and the review.
    const openMagicTask = () => { if (gigScopeOn()) router.push('/app/gigs-v2/new'); else if (launchFeatures.openGigs) appDispatch({ type: 'SET_COMPOSER_OPEN', value: true }); };
    window.addEventListener(FEED_COMPOSER_OPEN_EVENT, openComposer);
    window.addEventListener(MAGIC_TASK_OPEN_EVENT, openMagicTask);
    return () => {
      window.removeEventListener(FEED_COMPOSER_OPEN_EVENT, openComposer);
      window.removeEventListener(MAGIC_TASK_OPEN_EVENT, openMagicTask);
    };
  }, []);

  // Closed without a post, whichever way (lib/pulseCounts.ts; nothing for a composer that isn't counted).
  const making = pulsePost.making;
  useEffect(() => (feedComposerOpen ? () => countLeft(making) : undefined), [feedComposerOpen, making]);

  // ── Derived ───────────────────────────────────────────────
  // A made-up username (user_…) is never shown as the person's name.
  // No name and no chosen username: a plain avatar, not a stand-in letter.
  const userInitial = user?.firstName?.[0]?.toUpperCase() || user?.name?.[0]?.toUpperCase()
    || (user?.usernameIsGenerated ? null : chosenUsername(user?.username))?.[0]?.toUpperCase()
    || <UserRound aria-hidden className="w-4 h-4" />;
  const userName = user?.firstName || user?.name || chosenUsername(user?.username) || '';
  const profile = user as (User & { avatar_url?: string; profilePicture?: string }) | null;
  const avatarUrl = profile?.avatar_url ?? profile?.profilePicture ?? profile?.profile_picture_url ?? null;

  // Sidebar is "narrow" on tablet OR desktop-collapsed
  const showCollapsed = isTablet || (isDesktop && (collapsed || mapScreen));
  // Sidebar structural width (affects content margin)
  const sidebarWidth = isMobile ? 0 : showCollapsed ? SIDEBAR_COLLAPSED : SIDEBAR_EXPANDED;
  // Visual width (may be wider on hover-expand overlay)
  const visualWidth = hoverExpanded && showCollapsed ? SIDEBAR_EXPANDED : sidebarWidth;
  // Whether to show labels (full text) in sidebar items
  const showLabels = !showCollapsed || hoverExpanded;
  // The narrow sidebar, open over the page under the pointer: every part keeps the height it has closed, so the row the
  // pointer is on stays under it (RailOpen).
  const railOpen = showCollapsed && hoverExpanded;
  // Launch cut #2 (Personas): the Identity Center is hidden; privacy and
  // blocking stay in Settings.
  const showIdentityNavigation = webFeatureFlags.identityFirewall && launchFeatures.personas;
  const isIdentityRoute = showIdentityNavigation && (pathname.startsWith('/app/identity') || pathname.startsWith('/app/persona'));
  const isSettingsRoute = pathname.startsWith('/app/profile/settings') || pathname.startsWith('/app/settings');
  const isMyPostsRoute = pathname.startsWith('/app/my-pulse');
  const isConnectionsRoute = pathname.startsWith('/app/connections');
  // "Orders, bookings & rewards" (navigation simplification, 2026-12-20): one row for everything the person has with
  // businesses (it took over "Orders & payments", "My orders" and "Rewards", whose old addresses open its segments), lit
  // on an invoice's or an order's own page too, with the orders on their way and the rewards ready as its count. The
  // bills to pay (money loop, founder 2026-12-03) count on "Pay & Wallet".
  const isActivityRoute = pathname === ACTIVITY_PATH || pathname === '/app/invoices' || pathname.startsWith('/app/invoice/')
    || pathname === '/app/orders' || pathname.startsWith('/app/orders/') || pathname === '/app/rewards';
  const toPayCount = useToPayCount(Boolean(user?.id));
  // "My orders" (Wave D): how many are on their way. "Rewards" (Phase C1): how many are ready.
  const myOrders = useMyOrdersRow(Boolean(user?.id));
  const rewards = useRewardsRow(Boolean(user?.id));
  const activityCount = myOrders.active + rewards.ready;
  // "Taken care of" (founder, 2026-12-24): first in Activity, while `taken_care_of` is on for the person.
  const { on: takenCareOf } = useTakenCareOf(Boolean(user?.id));
  // The deal agent's switches are read here too, so a link or a button knows them wherever the person starts (only while Gigs is open).
  useDealAgent(Boolean(user?.id));
  const signedInAs = user?.id ?? null;
  useEffect(() => { if (signedInAs) dropOthersDrafts(String(signedInAs)); }, [signedInAs]);
  const takingCare = useTakingCare(takenCareOf && shellReadsReleased, 5 * 60_000).data;
  const takingCareCount = takingCare && !takingCare.paused ? takingCare.count : 0;
  const isPersonalContext = !isBusinessContext && !isHomeContext;
  // The business whose workspace was opened last: the menu's "Open <Business>" chip opens it.
  useEffect(() => { if (businessId) rememberBusiness(businessId); }, [businessId]);
  const menuRows: PersonalMenuRows = {
    currentPath: pathname, toPayCount, activityCount, takenCareOf, takingCareCount, isActivityRoute, showIdentityNavigation, isIdentityRoute,
    isConnectionsRoute, isMyPostsRoute, readsReleased: shellReadsReleased, chatUnread, mailUnread,
  };

  // ── Memoized inline style objects (avoid new identity per render) ──
  const topBarStyle = useMemo(() => ({ left: sidebarWidth }), [sidebarWidth]);
  const contentStyle = useMemo(() => ({ marginLeft: sidebarWidth }), [sidebarWidth]);
  const sidebarVisualStyle = useMemo(() => ({ width: visualWidth }), [visualWidth]);
  const sidebarHeaderPadStyle = useMemo(() => ({ paddingLeft: showLabels ? 16 : 0 }), [showLabels]);
  const sidebarSectionPadStyle = useMemo(() => ({ padding: showLabels ? '8px 12px' : '8px 0' }), [showLabels]);
  const sidebarNavPadStyle = useMemo(() => ({ padding: showLabels ? '8px 8px' : '8px 0' }), [showLabels]);

  // Prefetch notifications when user hovers/focuses the bell in the top bar.
  const prefetchNotifications = useCallback(() => {
    router.prefetch('/app/notifications', { kind: 'full' });
    // Must match useInfiniteQuery on /app/notifications: same key + InfiniteData shape.
    // Older prefetchQuery used this key family with a flat API payload and crashed hasNextPage (pages.length).
    queryClient.prefetchInfiniteQuery({
      queryKey: [...queryKeys.notifications(), 'infinite', 'all', 'all'],
      initialPageParam: { all: 0, personal: 0, platform: 0, audience: 0 },
      queryFn: async ({ pageParam }) => {
        const res = await api.notifications.getNotifications({ limit: 30, offset: pageParam.all });
        return {
          ...res,
          nextPageParam: {
            all: pageParam.all + (res.notifications?.length || 0),
            personal: pageParam.personal,
            platform: pageParam.platform,
            audience: pageParam.audience,
          },
        };
      },
      getNextPageParam: (lastPage: NotificationsFeedPage) => {
        if (!lastPage?.hasMore) return undefined;
        return lastPage.nextPageParam;
      },
      staleTime: 5_000,
    });
  }, [router, queryClient]);

  const openDiscover = () => router.push(doorwayHref(discoverQuery));

  const creatingFeedPost = useRef(false);
  const handleCreateFeedPost = async (data: PostComposerSubmitData) => {
    if (creatingFeedPost.current) return false;
    creatingFeedPost.current = true;
    appDispatch({ type: 'SET_FEED_POSTING', value: true });
    try {
      const { mediaFiles, ...composerData } = data;
      const postData = { ...composerData } as Parameters<typeof api.posts.createPost>[0] & { studio?: unknown };
      let res: Awaited<ReturnType<typeof api.posts.createPost>>;
      let withoutLayers = false;
      try {
        res = await api.posts.createPost(await withFreshFix(postData));
      } catch (refused) {
        // Pulse, reinvented: the switch went off while the composer was open. The post goes out once more without what
        // the Stamp, Play and Illuminate bar placed; every photo and the words go as they are.
        if (postData.studio === undefined || !isSwitchedOff(refused)) throw refused;
        const { studio: _studio, ...plain } = postData;
        void queryClient.invalidateQueries({ queryKey: ['featureFlag', 'pulse_reinvented'] });
        res = await api.posts.createPost(await withFreshFix(plain));
        withoutLayers = true;
      }
      const newPost = res.post;
      if (typeof newPost?.id !== 'string' || !newPost.id.trim()) {
        throw new Error('Post could not be confirmed. Try again.');
      }
      countSent(making);
      void queryClient.invalidateQueries({ queryKey: ['posts', 'mine'], refetchType: 'none' });
      // Every cached feed list reads again when it's next shown (the feed on screen reads at once: notifyFeedPostCreated).
      void queryClient.invalidateQueries({ queryKey: ['feed'], refetchType: 'none' });
      const files = Array.isArray(mediaFiles) ? mediaFiles : [];

      if (files.length > 0) {
        try {
          const upload = await api.upload.uploadPostMedia(newPost.id, files);
          if (!Array.isArray(upload?.media_urls) || upload.media_urls.length === 0 ||
              !upload.media_urls.every((url) => typeof url === 'string' && url.length > 0) ||
              !Array.isArray(upload.media_types) || upload.media_types.length !== upload.media_urls.length) {
            throw new Error('Attachments could not be confirmed.');
          }
        } catch {
          notifyFeedPostCreated();
          toast.warning('Post saved. Attachments could not be confirmed. Keep this draft open and try again.');
          return false;
        }
      }

      appDispatch({ type: 'SET_FEED_COMPOSER_OPEN', value: false });
      // The new Pulse opens the list the post is in, brings its pin into view and says where it went.
      const createdWithCoords = newPost as typeof newPost & { effective_latitude?: number | null; effective_longitude?: number | null };
      const postLat =
        typeof createdWithCoords.effective_latitude === 'number'
          ? createdWithCoords.effective_latitude
          : typeof newPost.latitude === 'number'
            ? newPost.latitude
            : null;
      const postLng =
        typeof createdWithCoords.effective_longitude === 'number'
          ? createdWithCoords.effective_longitude
          : typeof newPost.longitude === 'number'
            ? newPost.longitude
            : null;
      const said = notifyFeedPostCreated({ lists: pulseListOf(newPost), postId: newPost.id, latitude: postLat, longitude: postLng, own: !quotedPost && !withoutLayers });
      if (withoutLayers) toast.success('Posted. The stamp, poll and dots were left off: the new Pulse isn’t on for you right now.');
      else if (!said) toast.success('Posted!');
      return true;
    } catch (err) {
      countRefused(making, 'server');
      toast.error(err instanceof Error ? err.message : 'Failed to post.');
      return false;
    } finally {
      creatingFeedPost.current = false;
      appDispatch({ type: 'SET_FEED_POSTING', value: false });
    }
  };

  // Server HTML and its hydration render a simple fallback to avoid a hydration
  // mismatch (the full shell depends on this browser's width and storage). A
  // render that starts in the browser draws the full shell at once. The page sits
  // in the same keyed <main>, with the same children, in both, so it mounts once:
  // a second mount inside the full shell started its loading over. The fallback
  // draws the sidebar's empty frame at the full shell's width (64 px on tablets,
  // 240 px on desktops, 64 px if collapsed there), so nothing moves at the switch.
  // The simpler Today and Taken care of say it themselves, with how old the page is.
  const saysItself = takenCareOf && (pathname.startsWith('/app/today') || pathname === '/app/hub/today' || pathname.startsWith(TAKEN_CARE_OF_PATH));
  const offlineNotice = !isOnline && !saysItself && !offlineSaid && (
    // It sticks to the window, below the top bar. On a page that fills the window (a conversation on a phone, the map
    // pages) it sticks to <main> instead, whose padding already clears the top bar: top-14 there put it over the
    // page's own controls.
    <div role="status" className={`sticky ${fillsWindow ? 'top-0' : 'top-14'} z-40 flex items-center justify-center gap-2 bg-amber-500/95 px-3 py-1.5 text-xs font-semibold text-white`}>
      <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>You&apos;re offline. Pantopus will refresh when you reconnect.</span>
    </div>
  );
  if (!mounted) return shellFrame(<>{offlineNotice}{children}</>);

  return (
    // `--fab-lift` raises every fixed bottom-anchored control (FABs, the
    // chat launcher) clear of the mobile tab bar; 0 wherever the bar is absent.
    <div
      data-map-shell={isMapWorkspace ? '' : undefined}
      className={`${fillsWindow ? 'min-h-dvh' : 'min-h-screen'} bg-app text-app`}
      style={{ '--fab-lift': showMobileTabs || showBusinessTabs ? '64px' : '0px' } as CSSProperties}
    >
      {/* ═══════════════════════════════════════════════════════
       *  HEADER
       * ═══════════════════════════════════════════════════════ */}
      {/* Below the desktop layout the bar has no room to grow with the text size: at 200% its row
       *  pushed the bell, messages and avatar off a phone's screen. There its buttons, spacing and
       *  wordmark keep their normal size (px, and max-lg: on the parts desktop shares).
       *  While a bell's panel is open the bar stacks above the + button (z-50), which covered it. */}
      <header className={`fixed top-0 right-0 h-14 bg-surface border-b border-app z-50 has-[[data-notification-panel]]:z-[60] flex items-center px-4${offsetSlides ? ' transition-[left] duration-200 ease-in-out' : ''}${pulseOwnsTop ? ' hidden' : ''}`} style={topBarStyle}>
        {/* Mobile: hamburger + brand */}
        {isMobile && (
          <>
            <button onClick={() => sidebarDispatch({ type: 'SET_MOBILE_OPEN', value: !mobileOpen })} className="shrink-0 p-[8px] hover-bg-app rounded-lg transition mr-[8px]" aria-label="Toggle menu" aria-expanded={mobileOpen} aria-controls="mobile-navigation" data-testid="shell.menu">
              {mobileOpen ? <X className="w-[20px] h-[20px] text-app-muted" /> : <Menu className="w-[20px] h-[20px] text-app-muted" />}
            </button>
            {/* min-w-0 lets the wordmark give way before the buttons move; mr-auto, not flex-1, keeps its tap
             *  target to the logo and name, so a tap on the empty bar does not open Place. */}
            <button data-leaves onClick={() => router.push('/app/place')} className="mr-auto flex min-w-0 items-center gap-[8px]" aria-label="Pantopus, go to Place">
              <PantopusMark size={24} className="shrink-0" />
              {/* The whole word or none of it: without room for it (a phone's Today and Pulse, with Create or ask beside
               *  Messages) it wraps under the empty first item, where it is cut away. */}
              <span className="flex h-[28px] min-w-0 flex-wrap overflow-hidden" aria-hidden>
                <span className="h-full" />
                <span className="whitespace-nowrap text-[18px] leading-[28px] font-semibold text-app">Pantopus</span>
              </span>
            </button>
          </>
        )}

        {/* Desktop/tablet: spacer pushes right section to the end */}
        {!isMobile && <div className="flex-1" />}

        {/* Search bar (desktop) */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            openDiscover();
          }}
          className="hidden md:flex items-center gap-2 rounded-lg border border-app bg-surface-muted px-3 py-1.5 mr-3"
        >
          <Search className="w-4 h-4 text-app-muted flex-shrink-0" />
          <input autoCorrect="off" value={discoverQuery} onChange={(e) => appDispatch({ type: 'SET_DISCOVER_QUERY', value: e.target.value })} placeholder="Search Pantopus" aria-label="Search Pantopus" className="w-48 bg-transparent text-sm text-app placeholder:text-app-muted focus:outline-none" />
        </form>

        {/* Search icon (mobile) */}
        {/* Order, book & shop: the list, with the business map one tap from it while it is on (lib/doorway.ts). */}
        <button data-leaves onClick={() => router.push(doorwayHref())} className="md:hidden shrink-0 p-[8px] hover-bg-app rounded-lg" aria-label="Search">
          <Search className="w-[20px] h-[20px] text-app-muted" />
        </button>

        {/* Right actions */}
        <div className="flex shrink-0 items-center gap-1 max-lg:gap-[4px]">
          <div onMouseEnter={prefetchNotifications} onFocus={prefetchNotifications} className="contents">
            {audienceProfileFlag ? (
              // Two streams (unified-IA §6.1): Personal bell scoped to
              // personal+platform; Audience megaphone scoped to audience.
              // They never share a count or a feed.
              <>
                <NotificationBell mode="personal" />
                <NotificationBell mode="audience" />
              </>
            ) : (
              <NotificationBell mode="all" />
            )}
          </div>
          {createInBar && user?.id && (
            <button type="button" onClick={openCreateSheet} className="mx-0.5 flex h-8 w-8 max-lg:h-[32px] max-lg:w-[32px] shrink-0 items-center justify-center rounded-full bg-primary-600 text-white shadow-sm transition hover:bg-primary-700" aria-label="Create or ask" title="Create or ask" data-testid="shell.create">
              <Plus className="h-[18px] w-[18px]" strokeWidth={2.5} aria-hidden />
            </button>
          )}
          <button data-leaves onClick={() => router.push('/app/chat')} className="p-2 max-lg:p-[8px] hover-bg-app rounded-lg relative" aria-label="Messages" data-testid="shell.messages">
            <MessagesGlyph unread={chatUnread > 0} className="w-[1.375rem] h-[1.375rem] max-lg:w-[22px] max-lg:h-[22px]" />
            {chatUnread > 0 && <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[11px] leading-[18px] text-center font-bold">{chatUnread > 99 ? '99+' : chatUnread}</span>}
          </button>
          <button data-leaves onClick={() => router.push('/app/profile')} className="w-8 h-8 max-lg:w-[32px] max-lg:h-[32px] rounded-full overflow-hidden bg-primary-600 text-white flex items-center justify-center font-semibold hover:bg-primary-700 text-sm max-lg:text-[14px] shrink-0" aria-label="Profile">
            {avatarUrl ? <Image src={avatarUrl} alt="" width={32} height={32} sizes="32px" quality={75} className="w-full h-full object-cover" /> : userInitial}
          </button>
        </div>
      </header>

      {/* ═══════════════════════════════════════════════════════
       *  PERSISTENT SIDEBAR (tablet + desktop)
       * ═══════════════════════════════════════════════════════ */}
      {!isMobile && (
        <aside
          className={`fixed top-0 left-0 bottom-0 bg-surface border-r border-app flex flex-col overflow-hidden transition-[width] duration-200 ease-in-out ${hoverExpanded && showCollapsed ? 'shadow-2xl z-[60]' : 'z-40'}`}
          style={sidebarVisualStyle}
          onMouseEnter={() => {
            if (showCollapsed) sidebarDispatch({ type: 'SET_HOVER_EXPANDED', value: true });
          }}
          onMouseLeave={() => sidebarDispatch({ type: 'SET_HOVER_EXPANDED', value: false })}
          onFocus={() => { if (mapScreen && showCollapsed) sidebarDispatch({ type: 'SET_HOVER_EXPANDED', value: true }); }}
          onBlur={(e) => { if (hoverExpanded && !e.currentTarget.contains(e.relatedTarget as Node | null) && !e.currentTarget.matches(':hover')) sidebarDispatch({ type: 'SET_HOVER_EXPANDED', value: false }); }}
        >
          <MenuPlace.Provider value={railOpen ? 'over' : 'docked'}>
          {/* ── Brand ── */}
          <div className="h-14 flex items-center gap-3 flex-shrink-0 border-b border-app overflow-hidden" style={sidebarHeaderPadStyle}>
            {showLabels ? (
              <button data-leaves onClick={() => router.push('/app/place')} className="flex items-center gap-3 hover-bg-app rounded-lg px-1 py-1 transition">
                <PantopusMark size={28} className="flex-shrink-0" />
                <span className="text-lg font-bold text-app whitespace-nowrap">Pantopus</span>
              </button>
            ) : (
              <button data-leaves onClick={() => router.push('/app/place')} className="w-full h-full flex items-center justify-center hover-bg-app transition" title="Pantopus" aria-label="Pantopus, go to Place">
                <PantopusMark size={28} />
              </button>
            )}
          </div>

          {/* ── Context Switcher ── */}
          <div className="border-b border-app flex-shrink-0 overflow-hidden" style={sidebarSectionPadStyle}>
            {showLabels ? <ProfileToggle activeHomeId={homeId} activeBusinessId={businessId} low={railOpen} /> : <ProfileToggle activeHomeId={homeId} activeBusinessId={businessId} compact />}
            {/* Personal: 1-tap into your business (NAV-4), and "Active now" only while something is active (spec 2.2). */}
            {isPersonalContext && <OwnerChip collapsed={!showLabels} low={railOpen} />}
            {isPersonalContext && <ActiveNowPill collapsed={!showLabels} low={railOpen} enabled={shellReadsReleased} />}
          </div>

          {/* ── Navigation ── */}
          <MenuScroll style={sidebarNavPadStyle}>
            {isBusinessContext ? <BusinessSidebarContent businessId={businessId!} currentTab={currentTab} showLabels={showLabels} onNavigate={() => {}} /> : isHomeContext ? (
              <>
                {/* The person's own tabs stay where they are; the home's rows follow (founder, 2026-12-26). */}
                <PersonalSidebarContent part="top" currentPath={pathname} showLabels={showLabels} chatUnread={chatUnread} mailUnread={mailUnread} onNavigate={() => {}} />
                <SidebarDivider showLabel={showLabels} />
                <HomeSidebarContent homeId={homeId!} currentTab={currentTab} showLabels={showLabels} onNavigate={() => {}} />
              </>
            ) : (
              <>
                {/* The tabs keep their place and order on desktop; DO · ACTIVITY · MY PLACES · More follow (spec 2.2). */}
                <PersonalSidebarContent part="top" currentPath={pathname} showLabels={showLabels} chatUnread={chatUnread} mailUnread={mailUnread} onNavigate={() => {}} />
                <PersonalMenuSections rows={menuRows} showLabels={showLabels} phone={false} onNavigate={() => {}} />
              </>
            )}
          </MenuScroll>

          {/* ── Bottom Section ── */}
          <div className="border-t border-app flex-shrink-0">
            {/* A Home's or a business's menu keeps the person's own shortcuts here (their Personal menu has them above). */}
            {!isPersonalContext && <ContextShortcuts rows={menuRows} showLabels={showLabels} fold={isBusinessContext} onNavigate={() => {}} />}

            {/* Settings | Help (spec 2.2 footer, R7): Help stays one tap from the menu. */}
            <MenuFooter showLabels={showLabels} settingsActive={isSettingsRoute} onNavigate={() => {}} />

            {/* User row */}
            <button data-leaves onClick={() => router.push('/app/profile')} className={`w-full flex items-center hover-bg-app transition ${showLabels ? `gap-3 px-4 ${railOpen ? 'py-2' : 'py-2.5'}` : 'justify-center py-2.5'}`} title={!showLabels ? userName || 'Profile' : undefined}>
              <div className="w-8 h-8 rounded-full overflow-hidden bg-primary-600 text-white flex items-center justify-center font-semibold text-sm flex-shrink-0">{avatarUrl ? <Image src={avatarUrl} alt="" width={32} height={32} sizes="32px" quality={75} className="w-full h-full object-cover" /> : userInitial}</div>
              {showLabels && (
                <div className="flex-1 min-w-0 text-left">
                  <div className="text-sm font-medium text-app truncate">{userName}</div>
                  <div className="text-xs text-app-muted truncate">{user?.email || ''}</div>
                </div>
              )}
            </button>

            {/* Collapse toggle (desktop only). Drawn while the narrow sidebar is open under the pointer too: a mouse never
                found it there before, and it keeps the rows above it where they are. */}
            {isDesktop && !mapScreen && (
              <button onClick={() => sidebarDispatch({ type: 'TOGGLE_COLLAPSED' })} className={`w-full flex items-center text-app-muted hover-bg-app transition text-xs border-t border-app ${showLabels ? 'gap-2 px-4 py-2.5' : 'justify-center py-2.5'}`} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
                {collapsed ? <ChevronsRight className="w-4 h-4" /> : <ChevronsLeft className="w-4 h-4" />}
                {showLabels && <span className="whitespace-nowrap">{collapsed ? 'Keep open' : 'Collapse'}</span>}
              </button>
            )}
          </div>
          </MenuPlace.Provider>
        </aside>
      )}

      {/* ═══════════════════════════════════════════════════════
       *  MOBILE DRAWER
       * ═══════════════════════════════════════════════════════ */}
      {isMobile && mobileOpen && (
        <>
          <button type="button" aria-label="Close menu" className="fixed inset-0 z-[998] bg-black/30 animate-fade-in" onClick={() => sidebarDispatch({ type: 'SET_MOBILE_OPEN', value: false })} />
          <aside id="mobile-navigation" aria-label="Navigation" className="fixed top-14 left-0 bottom-0 w-72 max-w-[calc(100vw-16px)] bg-surface border-r border-app z-[999] flex flex-col overflow-hidden shadow-xl animate-slide-in-left">
            {/* Context switcher, then (Personal) the business chip, the seasonal card and "Active now" (spec 2.2) */}
            <div className="px-3 py-3 border-b border-app">
              <ProfileToggle activeHomeId={homeId} activeBusinessId={businessId} />
              {isPersonalContext && <OwnerChip onNavigate={closeMobileMenu} />}
              {isPersonalContext && <SeasonalPromo onNavigate={closeMobileMenu} />}
              {isPersonalContext && <ActiveNowPill onNavigate={closeMobileMenu} />}
            </div>

            {/* Nav. Personal: the bottom bar's tabs are not repeated here (NAV-3); they show only on a page that hides the bar. */}
            <MenuScroll style={MOBILE_NAV_PAD}>{isBusinessContext ? <BusinessSidebarContent businessId={businessId!} currentTab={currentTab} showLabels onNavigate={closeMobileMenu} showPillars={!showBusinessTabs} setupAlwaysOpen /> : isHomeContext ? (
              <>
                {!showMobileTabs && <PersonalSidebarContent part="tabs" currentPath={pathname} showLabels chatUnread={chatUnread} mailUnread={mailUnread} onNavigate={closeMobileMenu} />}
                <HomeSidebarContent homeId={homeId!} currentTab={currentTab} showLabels onNavigate={closeMobileMenu} />
              </>
            ) : (
              <>
                {!showMobileTabs && <PersonalSidebarContent part="tabs" currentPath={pathname} showLabels chatUnread={chatUnread} mailUnread={mailUnread} onNavigate={closeMobileMenu} />}
                <PersonalMenuSections rows={menuRows} showLabels phone onNavigate={closeMobileMenu} />
              </>
            )}</MenuScroll>

            {/* Bottom */}
            <div className="border-t border-app px-2 py-1">
              {!isPersonalContext && <ContextShortcuts rows={menuRows} showLabels fold={isBusinessContext} onNavigate={closeMobileMenu} />}
              <MenuFooter showLabels settingsActive={isSettingsRoute} onNavigate={closeMobileMenu} />
              <button
                onClick={() => {
                  router.push('/app/profile');
                  sidebarDispatch({ type: 'SET_MOBILE_OPEN', value: false });
                }}
                className="w-full flex items-center gap-3 px-4 py-2.5 hover-bg-app transition"
              >
                <div className="w-8 h-8 rounded-full overflow-hidden bg-primary-600 text-white flex items-center justify-center font-semibold text-sm flex-shrink-0">{avatarUrl ? <Image src={avatarUrl} alt="" width={32} height={32} sizes="32px" quality={75} className="w-full h-full object-cover" /> : userInitial}</div>
                <div className="flex-1 min-w-0 text-left">
                  <div className="text-sm font-medium text-app truncate">{userName}</div>
                </div>
              </button>
            </div>
          </aside>
        </>
      )}

      {/* ═══════════════════════════════════════════════════════
       *  MAIN CONTENT
       * ═══════════════════════════════════════════════════════ */}
      {/* Phones: pb-20 clears the tab bar; where the quick-actions button floats
          above it (its top edge 144 px up), pb-40 lets the last row scroll clear.
          z-0 makes this a stacking context, so nothing inside rises above the header, tab bar or floating
          buttons. A dialog that stays in here sets data-covers-shell, which suspends that while it's open. */}
      <main key="content" className={`${pulseOwnsTop ? '' : 'pt-14 '}${fillsWindow ? 'flex h-dvh flex-col overflow-hidden' : 'min-h-screen'}${offsetSlides ? ' transition-[margin-left] duration-200 ease-in-out' : ''} relative z-0 has-[[data-covers-shell]]:z-auto${mobileTabPadding}`} style={contentStyle}>
        {offlineNotice}
        {children}
      </main>

      {/* The tabs on phone-width web: Place · Today · (Mail ·) Pulse · (Moments ·) (Plans) as a
          bottom bar, Today before Place for a person with a home (founder decision
          2026-11-21) (Mail third, founder decision 2026-11-13; the sidebar
          carries them at md+ in its own order, with Messages). Business context
          keeps its own navigation, and a conversation has the whole window. */}
      {showMobileTabs && <MobileTabBar unreadMail={mailUnread} accountId={user?.id} />}
      {showBusinessTabs && businessId && <BusinessTabBar businessId={businessId} />}
      {/* "Set your Home once" (2026-11-30): offered once, after a post near where the person posted before. */}
      <HomePrompt accountId={user?.id} />
      {/* "Create or ask" (navigation simplification): the menu's "Post or ask", and Today's and Pulse's +. */}
      {user?.id && <CreateSheetHost />}

      {/* ═══════════════════════════════════════════════════════
       *  UNIFIED FAB + COMPOSER
       * ═══════════════════════════════════════════════════════ */}
      {/* Launch cut #4 (Open Gigs): no "Hire Help" (open-post composer). */}
      {/* A page anyone can open (a person's profile) has nothing to create for someone signed out. */}
      {/* The new Pulse has its own + (Pulse, reinvented: it opens the Studio); today's Pulse keeps this one. */}
      {/* The simpler Today keeps only the top bar's +: this one lay over the buttons of what needs the person. */}
      {(publicPage && !user) || mapScreen || !roundPlusHere || (takenCareOf && createInBar && pathname !== '/app/feed') ? null : (
        <UnifiedFAB showHireHelp={launchFeatures.openGigs} onHireHelp={() => (gigScopeOn() ? router.push('/app/gigs-v2/new') : appDispatch({ type: 'SET_COMPOSER_OPEN', value: true }))} hideOnPageFABRoutes />
      )}
      {!isMapWorkspace && <FloatingChatWidget />}
      {/* Guidance cards for new accounts (founder 2026-11-16; they replaced the older promo pop-ups). */}
      {/* Neither covers a Christmas card someone just came to (Wave 4.1, cardNoticeHold): they wait for the next visit. */}
      <GuidanceHost user={me ?? null} computer={!isMobile} blocked={namePromptOpen || feedComposerOpen || composerOpen || placePreviewOpen || mobileOpen || cardHold} />
      {/* Asked once of an account with no name (sign-up didn't ask before October 2026). */}
      {user?.id && !namePromptOpen && !feedComposerOpen && !composerOpen && !placePreviewOpen && !cardHold && <BriefingNotice key={user.id} accountId={user.id} />}
      <NamePrompt
        user={user}
        onOpenChange={setNamePromptOpen}
        onSaved={(saved) => {
          setMe(saved);
          // Place's hub payload and public profile pages read the name from their own queries.
          queryClient.invalidateQueries({ queryKey: queryKeys.hub() });
          queryClient.invalidateQueries({ queryKey: ['profile'] });
        }}
      />
      {feedComposerOpen && (
        <>
          <div className="fixed inset-0 z-[70] bg-black/35 backdrop-blur-[2px]" onClick={() => void closeFeedComposer()} />
          <div data-feed-composer className="fixed left-1/2 top-1/2 z-[71] w-[min(100vw-2rem,44rem)] max-h-[88vh] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[28px] border border-app bg-surface shadow-2xl">
            {/* The new Pulse's composer (Moment | Post) lays its header out for the switch; every other composer keeps
                today's header exactly. */}
            <div
              className={
                pulsePost.momentSwitch && !quotedPost
                  ? 'flex flex-wrap items-center justify-between gap-y-2 border-b border-app px-5 py-4'
                  : 'flex items-center justify-between border-b border-app px-5 py-4'
              }
            >
              <div className={pulsePost.momentSwitch && !quotedPost ? 'min-w-0 flex-1' : undefined}>
                <h3 className="text-sm font-semibold text-app">{quotedPost ? 'Repost with your words' : 'Post to Pulse'}</h3>
                <p className={`text-xs text-app-muted${pulsePost.short && !quotedPost ? ' hidden sm:block' : ''}`}>
                  {pulsePost.short && !quotedPost
                    ? 'A Post stays on Pulse: up to 9 photos and videos, a title and as many words as it needs.'
                    : 'Choose where this post should go without leaving the page.'}
                </p>
              </div>
              {/* The new Pulse's "+": Post (it stays) or Moment (it fades in 24 h). One click goes to the Studio, with
                  the pictures and words written here. */}
              {pulsePost.momentSwitch && !quotedPost && (
                <div
                  className="order-last flex basis-full rounded-full border border-app bg-surface-muted p-0.5 text-xs font-semibold sm:order-none sm:ml-3 sm:mr-2 sm:inline-flex sm:shrink-0 sm:basis-auto"
                  role="group"
                  aria-label="What to make"
                >
                  <span className="flex-1 rounded-full bg-primary-600 px-3 py-1.5 text-center text-white shadow-sm sm:flex-none" aria-current="true">
                    Post <span className="font-medium text-white/75">· stays</span>
                  </span>
                  {/* 44 px tall to the finger: the drawn pill is smaller. */}
                  <button
                    type="button"
                    className="relative flex-1 rounded-full px-3 py-1.5 text-center text-app-muted transition before:absolute before:inset-x-0 before:-inset-y-2 before:content-[''] hover:text-app sm:flex-none"
                    disabled={feedPosting}
                    onClick={() => {
                      const draft = pulsePostDraft.current;
                      const next = switchMaking(making, 'moment');
                      appDispatch({ type: 'SET_FEED_COMPOSER_OPEN', value: false });
                      openPulseStudio(draft, next);
                    }}
                  >
                    Moment <span className="font-medium opacity-70">· 24h</span>
                  </button>
                </div>
              )}
              <button onClick={() => void closeFeedComposer()} className="rounded-lg p-1.5 text-app-muted transition hover:text-app hover-bg-app" aria-label="Close Pulse composer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-4">
              <PostComposer
                // A quote opens fresh for its post: Connections and a plain post, the original under the text box.
                key={quotedPost?.id ?? (pulsePost.short ? `new-post-${pulsePost.opened}` : 'new-post')}
                quotedPost={quotedPost}
                handoff={quotedPost ? null : pulsePost.draft}
                draftRef={pulsePost.momentSwitch && !quotedPost ? pulsePostDraft : undefined}
                unsentRef={postUnsent}
                studioBar={pulsePost.short && !quotedPost}
                making={making}
                // The audience choice (Neighborhood | Connections) and the post types of the Pulse composer.
                activeSurface={quotedPost ? 'place' : undefined}
                onCancel={quotedPost ? () => void closeFeedComposer() : undefined}
                onPost={handleCreateFeedPost}
                isPosting={feedPosting}
                user={
                  user
                    ? {
                        name: user.name,
                        first_name: user.firstName,
                        username: user.username,
                        profile_picture_url: user.profile_picture_url,
                      }
                    : null
                }
              />
            </div>
          </div>
        </>
      )}
      {composerOpen && <MagicTaskComposerV2 isOpen={composerOpen} onClose={() => appDispatch({ type: 'SET_COMPOSER_OPEN', value: false })} />}
    </div>
  );
}

export default function AppShell({ children, publicPage = false }: {
  children: React.ReactNode;
  /** A page anyone can open (a person's profile): no create button while nobody is signed in. */
  publicPage?: boolean;
}) {
  return (
    <SocketProvider>
      <BadgeProvider>
        <PrerenderSuspense fallback={SHELL_FALLBACK}>
          <AppShellInner publicPage={publicPage}>{children}</AppShellInner>
        </PrerenderSuspense>
        <CallLayer />
      </BadgeProvider>
    </SocketProvider>
  );
}

const MOBILE_NAV_PAD = { padding: '8px' };

/** The menu's rows, fading out at the bottom while there are more below (navigation simplification). */
function MenuScroll({ style, children }: { style: React.CSSProperties; children: React.ReactNode }) {
  const box = useRef<HTMLElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    if (!box.current || !end.current || typeof IntersectionObserver === 'undefined') return;
    const watch = new IntersectionObserver((seen) => setMore(!seen[seen.length - 1].isIntersecting), { root: box.current });
    watch.observe(end.current);
    return () => watch.disconnect();
  }, []);
  return (
    <div className="relative min-h-0 flex-1">
      <nav ref={box} className="absolute inset-0 overflow-y-auto overflow-x-hidden" style={style}>
        {children}
        <div ref={end} className="h-px" aria-hidden />
      </nav>
      {more && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-app-surface to-transparent" aria-hidden data-testid="menu-more-below" />}
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────
 * Personal Sidebar Content
 * ───────────────────────────────────────────────────────────── */
export function PersonalSidebarContent({ currentPath, showLabels, chatUnread, mailUnread = 0, onNavigate, part = 'all' }: {
  currentPath: string; showLabels: boolean; chatUnread: number; mailUnread?: number; onNavigate: () => void;
  /** `top`: the tabs in their order, the seasonal card and Messages (the desktop sidebar). `tabs`: the bottom bar's tabs
   *  (Place … Mail), for a phone page that hides the bar. `extras`: Scheduling, Audience and My Beacon, for the More group;
   *  `phoneExtras`: Messages before them, for the phone menu's. `all`: every entry. */
  part?: 'all' | 'top' | 'tabs' | 'extras' | 'phoneExtras';
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const go = (path: string) => {
    router.push(path);
    onNavigate();
  };
  const isActive = (path: string) => currentPath === path;
  const startsWith = (prefix: string) => currentPath.startsWith(prefix);
  // Christmas cards (TABCARD): the red envelope on Mail and "Send a Christmas card" under it, while cards are open.
  const christmasMail = useChristmasMail();
  const cardRow = useMenuCardRow();
  const plansOn = useFeatureFlagState('plans').enabled;
  const momentsOn = useMomentsAccess().data?.enabled;
  const newMoments = useMomentBadge(!!momentsOn);
  // Pulse, reinvented (phase 1): every Moment is in Pulse while its switch is on, so the sidebar drops only Moments.
  const reinventedOn = useReinventedOn(!!momentsOn);
  const onCards = currentPath === '/app/mailbox/cards';

  // ── Prefetch on hover/focus of primary nav items ──────────
  // Each prefetcher:
  //  1. router.prefetch() → warms the Next.js route bundle + RSC payload. `kind: 'full'`
  //     asks for the whole page, so opening it waits for nothing; on its own the call
  //     loads only a page's frame, up to its first loading screen.
  //  2. queryClient.prefetchQuery() → warms the React Query cache (where
  //     the destination page's query key is known ahead of time)
  // Place, Today and Messages warm their screen's own query definition, so
  // revisiting a navigation item cannot re-fetch data that the destination
  // still considers fresh. PREFETCH_STALE covers queries defined only here
  // (rapid re-hovers within 5s are no-ops).
  const PREFETCH_STALE = 5_000;

  // Place — warm the route bundle + the primary-home query (the
  // intelligence query key needs the home id, not known on hover).
  const prefetchPlace = useCallback(() => {
    router.prefetch('/app/place', { kind: 'full' });
    queryClient.prefetchQuery(primaryHomeQuery());
  }, [router, queryClient]);

  // Today — the briefing tab; the query key is known ahead of time.
  const prefetchToday = useCallback(() => {
    router.prefetch('/app/today', { kind: 'full' });
    queryClient.prefetchQuery(hubTodayQuery());
  }, [router, queryClient]);

  const prefetchNearby = useCallback(() => {
    router.prefetch('/app/feed', { kind: 'full' });
  }, [router]);

  // Mail — the Mailbox's Me drawer (launch cut #10: only while Mailbox is on).
  const prefetchMail = useCallback(() => {
    router.prefetch('/app/mailbox/personal', { kind: 'full' });
  }, [router]);

  // Messages — the conversation list.
  const prefetchMessages = useCallback(() => {
    router.prefetch('/app/chat', { kind: 'full' });
    // The list's reads and its encrypted copy load with Messages, so a first hover waits for them.
    void import('@/lib/conversations')
      .then(({ conversationsQuery }) => queryClient.prefetchQuery(conversationsQuery())).catch(() => {});
  }, [router, queryClient]);

  // Scheduling hub — the hub query key needs the active owner (resolved client-side
  // via the in-hub pillar switcher), so warm just the route bundle on hover.
  const prefetchScheduling = useCallback(() => {
    router.prefetch('/app/scheduling', { kind: 'full' });
  }, [router]);

  // Audience destination — unified-IA §3.1 + §3.6. Gated per-user behind
  // audience_profile (P0.8) so users without access don't see a 6th tab. Asked only while Beacon is on.
  const audienceFlag = useFeatureFlagState('audience_profile', { enabled: launchFeatures.beacon });
  const prefetchAudience = useCallback(() => {
    router.prefetch('/app/audience', { kind: 'full' });
    queryClient.prefetchQuery({
      queryKey: queryKeys.audienceMe(),
      queryFn: () => api.personas.getMyPersona().catch(() => null),
      staleTime: PREFETCH_STALE,
    });
  }, [router, queryClient]);

  const desktop = part === 'all' || part === 'top';
  const tabs = desktop || part === 'tabs';
  const extras = part !== 'top' && part !== 'tabs';
  return (
    <div className="space-y-0.5">
      {/* The tabs (wedge Phase 1.5): Place · Today · Pulse · Messages —
          every tab alive at zero density. Today is the briefing; Pulse (named
          Nearby until the founder's November 7 decision) is the feed at
          /app/feed, and "Verified homes nearby" (/app/nearby) opens from
          Place; Messages is the conversation list at /app/chat. Launch cut #10: while Mailbox is on, Mail is its own entry
          before Messages (founder, 2026-10-26). The my-x screens keep their
          routes (deep links resolve) but leave the nav; /app/hub opens Place. */}
      {tabs && <>
      <SidebarItem icon={NavIcons.place} label="Place" active={startsWith('/app/place') || startsWith('/app/nearby') || startsWith('/app/neighborhood')} onClick={() => go('/app/place')} onPrefetch={prefetchPlace} showLabel={showLabels} accent="home" testId="sidebar-place" />
      <SidebarItem icon={NavIcons.today} label="Today" active={startsWith('/app/today') || startsWith('/app/hub/today')} onClick={() => go('/app/today')} onPrefetch={prefetchToday} showLabel={showLabels} testId="sidebar-today" />
      {/* The Pulse tab, named Nearby until the founder's November 7 decision (its test id stays). */}
      <SidebarItem icon={NavIcons.pulse} label="Pulse" active={startsWith('/app/feed') || startsWith('/app/beacons')} onClick={() => go('/app/feed')} onPrefetch={prefetchNearby} showLabel={showLabels} testId="sidebar-nearby" />
      {momentsOn && !reinventedOn && <SidebarItem icon={NavIcons.moments} label="Moments" active={startsWith('/app/moments')} onClick={() => go('/app/moments')} onPrefetch={() => router.prefetch('/app/moments', { kind: 'full' })} showLabel={showLabels} accent="teal" accessory={newMoments ? <span aria-label="New Moments" className="h-2 w-2 rounded-full bg-teal-500"/> : undefined} testId="sidebar-moments" />}
      {plansOn && <SidebarItem icon={NavIcons.plans} label="Plans" active={startsWith('/app/plans')} onClick={() => go('/app/plans')} onPrefetch={() => router.prefetch('/app/plans', { kind: 'full' })} showLabel={showLabels} testId="sidebar-plans" />}
      {launchFeatures.mailbox ? <SidebarItem icon={christmasMail ? NavIcons.christmasMail : NavIcons.mail} label="Mail" active={startsWith('/app/mailbox') && !(desktop && cardRow && onCards)} onClick={() => go('/app/mailbox/personal')} onPrefetch={prefetchMail} showLabel={showLabels} count={mailUnread} countLabel="unopened" testId="sidebar-mail" /> : null}
      {/* While Christmas cards are open (Mail's "Send a Christmas card" row shows), the send flow is one step away,
          right under Mail (TABCARD 2d, founder 2026-11-13). */}
      </>}
      {/* The phone menu shows the card under the switcher instead (components/nav/MenuExtras SeasonalPromo). */}
      {desktop && cardRow ? (
        <div className="relative">
          <SidebarItem icon={NavIcons.christmasMail} label={cardRow.label} active={onCards} onClick={() => go('/app/mailbox/cards')} showLabel={showLabels} testId="navDrawer.item.send-a-christmas-card" />
          {showLabels && (
            <button type="button" onClick={cardRow.hide} aria-label="Hide until next season" title="Hide until next season"
              className="absolute right-0.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-app-muted transition hover-bg-app hover:text-app">
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          )}
        </div>
      ) : null}
      {(desktop || part === 'phoneExtras') && <SidebarItem icon={NavIcons.messages} label="Messages" active={startsWith('/app/chat') && currentPath !== ASSISTANT_PATH} onClick={() => go('/app/chat')} onPrefetch={prefetchMessages} showLabel={showLabels} count={chatUnread} testId="sidebar-messages" />}
      {extras && <>
      {/* Discover (the business map while `business_map` is on) is DO → "Order, book & shop" now (spec 2.2). */}
      {/* Launch cut #5 (Public scheduling): the Scheduling entry is hidden. */}
      {webFeatureFlags.scheduling && launchFeatures.publicScheduling ? <SidebarItem icon={NavIcons.scheduling} label="Scheduling" active={startsWith('/app/scheduling')} onClick={() => go('/app/scheduling')} onPrefetch={prefetchScheduling} showLabel={showLabels} testId="sidebar-scheduling" /> : null}
      {/* Launch cut #1 (Beacon): Audience and My Beacon are hidden (My Beacon is also #2). */}
      {audienceFlag.enabled && launchFeatures.beacon ? <SidebarItem icon={NavIcons.audience} label="Audience" active={startsWith('/app/audience')} onClick={() => go('/app/audience')} onPrefetch={prefetchAudience} showLabel={showLabels} accent="teal" testId="sidebar-audience" /> : null}
      {webFeatureFlags.persona && launchFeatures.beacon && launchFeatures.personas ? <SidebarItem icon={NavIcons.beacon} label="My Beacon" active={isActive('/app/persona') || startsWith('/app/persona/')} onClick={() => go('/app/persona')} showLabel={showLabels} /> : null}
      </>}
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────
 * Personal menu sections (navigation simplification, spec 2.2):
 * DO · ACTIVITY · MY PLACES · More, then the Settings | Help footer
 * ───────────────────────────────────────────────────────────── */
type PersonalMenuRows = {
  currentPath: string;
  toPayCount: number;
  activityCount: number;
  /** Whether "Taken care of" is on for the person. */
  takenCareOf: boolean;
  /** How many things it is doing; none while everything is paused. */
  takingCareCount: number;
  isActivityRoute: boolean;
  showIdentityNavigation: boolean;
  isIdentityRoute: boolean;
  isConnectionsRoute: boolean;
  isMyPostsRoute: boolean;
  /** A cold Messages inbox paints its rows first (lib/shellReads.ts): the menu's own reads wait for it. */
  readsReleased: boolean;
  chatUnread: number;
  mailUnread: number;
};

/**
 * Where the menu's rows are drawn. `docked`: the wide sidebar beside the page, a little tighter so a 1080 px high window
 * holds most of it. `over`: the narrow sidebar while it is open over the page, its rows where they were closed, not a pixel lower.
 */
const MenuPlace = createContext<'phone' | 'docked' | 'over'>('phone');

function SidebarSectionLabel({ label, showLabel }: { label: string; showLabel: boolean }) {
  const place = useContext(MenuPlace);
  if (showLabel && place !== 'over') return <div className={`px-4 text-[11px] font-semibold uppercase tracking-wider text-app-muted ${place === 'docked' ? 'pb-0.5 pt-2.5' : 'pb-1 pt-4'}`} role="presentation">{label}</div>;
  // The narrow sidebar: a line while it is closed, the name in the same room while it is open.
  return (
    <div className="mx-2 flex h-[17px] items-center">
      {showLabel
        ? <span className="px-2 text-[11px] font-semibold uppercase leading-none tracking-wider text-app-muted" role="presentation">{label}</span>
        : <span className="h-px flex-1 bg-app-border" />}
    </div>
  );
}

function PersonalMenuSections({ rows, showLabels, phone, onNavigate }: { rows: PersonalMenuRows; showLabels: boolean; phone: boolean; onNavigate: () => void }) {
  const router = useRouter();
  const go = (path: string) => {
    router.push(path);
    onNavigate();
  };
  const { currentPath } = rows;
  // My Homes / My Businesses read "Add your home" / "List your business" while there is none (R7).
  const homes = useQuery({ ...myHomesQuery(), enabled: rows.readsReleased }).data?.homes;
  const noHome = Array.isArray(homes) && homes.length === 0;
  const businesses = useMyBusinessList(rows.readsReleased);
  const noBusiness = businesses.known && businesses.list.length === 0;
  const onDoorway = currentPath === '/app/discover' || currentPath.startsWith('/app/discover/');
  const onWallet = currentPath === '/app/wallet';
  const onHomes = currentPath === '/app/homes' || currentPath === '/app/homes/new';
  const onBusinesses = currentPath === '/app/businesses' || currentPath === '/app/businesses/new' || currentPath === '/app/business/new';
  // More (R3): what the spec doesn't name keeps its gate, collapsed until opened or until one of its pages is open.
  const extrasOpen = (phone && currentPath.startsWith('/app/chat') && currentPath !== ASSISTANT_PATH) || currentPath.startsWith('/app/scheduling') || currentPath.startsWith('/app/audience') || currentPath.startsWith('/app/persona');
  const inMore = rows.isMyPostsRoute || rows.isIdentityRoute || extrasOpen;
  const [moreOpen, setMoreOpen] = useState(inMore);
  useEffect(() => { if (inMore) setMoreOpen(true); }, [inMore]);

  return (
    <div className="space-y-0.5" data-testid="personal-menu-sections">
      <SidebarSectionLabel label="Do" showLabel={showLabels} />
      <SidebarItem icon={Store} label="Order, book & shop" active={onDoorway} onClick={() => go(doorwayHref())} onPrefetch={() => router.prefetch(doorwayHref(), { kind: 'full' })} showLabel={showLabels} testId="menu-order-book-shop" />
      {/* The Marketplace and the open tasks (founder, 2026-12-27), each while its launch key is on. */}
      {launchFeatures.marketplace && <SidebarItem icon={Tags} label="Marketplace" active={currentPath === '/app/marketplace' || currentPath.startsWith('/app/marketplace/')} onClick={() => go('/app/marketplace')} onPrefetch={() => router.prefetch('/app/marketplace', { kind: 'full' })} showLabel={showLabels} testId="menu-marketplace" />}
      {launchFeatures.openGigs && <SidebarItem icon={BriefcaseBusiness} label="Tasks" active={currentPath.startsWith('/app/gigs')} onClick={() => go('/app/gigs')} onPrefetch={() => router.prefetch('/app/gigs', { kind: 'full' })} showLabel={showLabels} testId="menu-tasks" />}
      <SidebarItem icon={PlusCircle} label="Post or ask" onClick={() => { onNavigate(); openCreateSheet(); }} showLabel={showLabels} testId="menu-post-or-ask" />
      {/* The assistant's own thread, as the list of chats opens it (founder, 2027-01-01); Back returns to this page. */}
      <SidebarItem icon={Sparkles} label="Ask Pantopus" active={currentPath === ASSISTANT_PATH} onClick={() => go(chatFromHere(ASSISTANT_PATH))} onPrefetch={() => router.prefetch(ASSISTANT_PATH, { kind: 'full' })} showLabel={showLabels} testId="menu-ask-pantopus" />
      <SidebarItem icon={Wallet} label="Pay & Wallet" active={onWallet} onClick={() => go('/app/wallet')} onPrefetch={() => router.prefetch('/app/wallet', { kind: 'full' })} showLabel={showLabels} count={rows.toPayCount} countLabel="to pay" testId="menu-pay-wallet" />

      <SidebarItem icon={Scale} label={TAX_APPEAL_TITLE} hint={TAX_APPEAL_TAGLINE} active={currentPath === TAX_APPEAL_PATH} onClick={() => go(TAX_APPEAL_PATH)} onPrefetch={() => router.prefetch(TAX_APPEAL_PATH, { kind: 'full' })} showLabel={showLabels} testId="menu-tax-appeal" />

      <SidebarSectionLabel label="Activity" showLabel={showLabels} />
      {rows.takenCareOf && <SidebarItem icon={Sparkles} label="Taken care of" active={currentPath === TAKEN_CARE_OF_PATH || currentPath.startsWith(`${TAKEN_CARE_OF_PATH}/`)} onClick={() => go(TAKEN_CARE_OF_PATH)} onPrefetch={() => router.prefetch(TAKEN_CARE_OF_PATH, { kind: 'full' })} showLabel={showLabels} count={rows.takingCareCount} countLabel="things" quietCount testId="menu-taken-care-of" />}
      <SidebarItem icon={NavIcons.myOrders} label="Orders, bookings & rewards" wrap active={rows.isActivityRoute} onClick={() => go(activityHref())} onPrefetch={() => router.prefetch(activityHref(), { kind: 'full' })} showLabel={showLabels} count={rows.activityCount} countLabel="active" testId="menu-activity" />
      <SidebarItem icon={CalendarDays} label="Crew Days" active={currentPath === '/app/crew-days' || currentPath.startsWith('/app/crew-days/')} onClick={() => go('/app/crew-days')} onPrefetch={() => router.prefetch('/app/crew-days', { kind: 'full' })} showLabel={showLabels} testId="menu-crew-days" />

      <SidebarSectionLabel label="My places" showLabel={showLabels} />
      <SidebarItem icon={House} label={noHome ? 'Add your home' : 'My Homes'} active={onHomes} onClick={() => go(noHome ? '/app/homes/new' : '/app/homes')} showLabel={showLabels} testId="menu-my-homes" />
      <SidebarItem icon={Building2} label={noBusiness ? 'List your business' : 'My Businesses'} active={onBusinesses} onClick={() => go(noBusiness ? '/app/businesses/new' : '/app/businesses')} showLabel={showLabels} testId="menu-my-businesses" />
      {/* Connections: in the menu, as in the apps' side menu (it left the Nearby page, founder decision 2026-10-20) */}
      <SidebarItem icon={NavIcons.connections} label="Connections" active={rows.isConnectionsRoute} onClick={() => go('/app/connections')} showLabel={showLabels} testId="sidebar-connections" />

      <SidebarDivider showLabel={showLabels} />
      <SidebarItem icon={MoreHorizontal} label="More" onClick={() => setMoreOpen((open) => !open)} showLabel={showLabels} expanded={moreOpen}
        accessory={showLabels ? <ChevronDown className={`h-4 w-4 shrink-0 transition ${moreOpen ? 'rotate-180' : ''}`} aria-hidden /> : undefined} testId="menu-more" />
      {moreOpen && (
        <div className="space-y-0.5" data-testid="menu-more-group">
          {/* The entries of features behind launch cuts, each under its own gate; on a phone, Messages first (also the top
              bar's 💬), which the desktop sidebar lists with the tabs. */}
          <PersonalSidebarContent part={phone ? 'phoneExtras' : 'extras'} currentPath={currentPath} showLabels={showLabels} chatUnread={rows.chatUnread} mailUnread={rows.mailUnread} onNavigate={onNavigate} />
          {/* Your posts and the ones you saved (the my-x screens left the main nav; native: drawer "My Pulse", You → "My posts") */}
          <SidebarItem icon={HandHeart} label="Support Trains" active={currentPath.startsWith('/app/support-trains')} onClick={() => go('/app/support-trains')} showLabel={showLabels} testId="menu-support-trains" />
          <SidebarItem icon={NavIcons.myPulse} label="My posts" active={rows.isMyPostsRoute} onClick={() => go('/app/my-pulse')} showLabel={showLabels} testId="sidebar-my-posts" />
          {rows.showIdentityNavigation && <SidebarItem icon={NavIcons.identity} label={identityCopy.profilesPrivacyTitle} active={rows.isIdentityRoute} onClick={() => { router.push('/app/identity'); onNavigate(); }} showLabel={showLabels} />}
        </div>
      )}
    </div>
  );
}

/**
 * A Home's or a business's menu: the person's own entries, below its rows (the Personal menu has them in its sections).
 * In a business they are one row, `Personal`, until it is opened, so the whole of Business setup shows above them.
 */
function ContextShortcuts({ rows, showLabels, fold, onNavigate }: { rows: PersonalMenuRows; showLabels: boolean; fold: boolean; onNavigate: () => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const go = (path: string) => {
    router.push(path);
    onNavigate();
  };
  const waiting = rows.activityCount + rows.toPayCount;
  return (
    <>
      {fold && (
        <SidebarItem icon={UserRound} label="Personal" onClick={() => setOpen((was) => !was)} showLabel={showLabels} expanded={open} count={open ? undefined : waiting} countLabel="active or to pay"
          accessory={showLabels ? <ChevronDown className={`h-4 w-4 shrink-0 transition ${open ? 'rotate-180' : ''}`} aria-hidden /> : undefined} testId="menu-personal-group" />
      )}
      {(!fold || open) && <>
      <SidebarItem icon={NavIcons.myOrders} label="Orders, bookings & rewards" wrap active={rows.isActivityRoute} onClick={() => go(activityHref())} showLabel={showLabels} count={rows.activityCount} countLabel="active" testId="sidebar-activity" />
      <SidebarItem icon={Wallet} label="Pay & Wallet" active={rows.currentPath === '/app/wallet'} onClick={() => go('/app/wallet')} showLabel={showLabels} count={rows.toPayCount} countLabel="to pay" testId="sidebar-pay-wallet" />
      {rows.showIdentityNavigation && <SidebarItem icon={NavIcons.identity} label={identityCopy.profilesPrivacyTitle} active={rows.isIdentityRoute} onClick={() => go('/app/identity')} showLabel={showLabels} />}
      <SidebarItem icon={NavIcons.connections} label="Connections" active={rows.isConnectionsRoute} onClick={() => go('/app/connections')} showLabel={showLabels} />
      <SidebarItem icon={NavIcons.myPulse} label="My posts" active={rows.isMyPostsRoute} onClick={() => go('/app/my-pulse')} showLabel={showLabels} />
      </>}
    </>
  );
}

/** "[⚙ Settings] [? Help]" on one line (spec 2.2's recommended footer, R7); stacked icons in the narrow sidebar. */
function MenuFooter({ showLabels, settingsActive, onNavigate }: { showLabels: boolean; settingsActive: boolean; onNavigate: () => void }) {
  const router = useRouter();
  const go = (path: string) => {
    router.push(path);
    onNavigate();
  };
  const place = useContext(MenuPlace);
  const railOpen = place === 'over';
  if (!showLabels || railOpen) {
    return (
      <>
        <SidebarItem icon={NavIcons.settings} label="Settings" active={settingsActive} onClick={() => go('/app/profile/settings')} showLabel={showLabels} testId="menu-settings" />
        <SidebarItem icon={HelpCircle} label="Help" onClick={() => go('/help')} showLabel={showLabels} testId="menu-help" />
      </>
    );
  }
  const half = `flex flex-1 items-center justify-center gap-2 rounded-lg px-3 ${place === 'docked' ? 'py-2' : 'py-2.5'} text-sm font-medium transition`;
  return (
    <div className="flex items-stretch gap-1 px-2 py-1" data-testid="menu-footer">
      <button type="button" onClick={() => go('/app/profile/settings')} aria-current={settingsActive ? 'page' : undefined} data-testid="menu-settings"
        className={`${half} ${settingsActive ? 'bg-blue-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-200' : 'text-app-muted hover-bg-app'}`}>
        <NavIcons.settings className="h-5 w-5 flex-shrink-0" aria-hidden /> Settings
      </button>
      <span className="my-2 w-px bg-app-border" aria-hidden />
      <button type="button" onClick={() => go('/help')} data-testid="menu-help" className={`${half} text-app-muted hover-bg-app`}>
        <HelpCircle className="h-5 w-5 flex-shrink-0" aria-hidden /> Help
      </button>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────
 * Home Sidebar Content
 * ───────────────────────────────────────────────────────────── */
type HomeSidebarProps = { homeId: string; currentTab: string; showLabels: boolean; onNavigate: () => void };

function HomeSidebarContent(props: HomeSidebarProps) {
  return <HomePermissionsProvider key={props.homeId} homeId={props.homeId}><HomeSidebarNavigation {...props} /></HomePermissionsProvider>;
}

function HomeSidebarNavigation({ homeId, currentTab, showLabels, onNavigate }: HomeSidebarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { access, can, needsVerification, loading, error } = useHomePermissions();
  const homesQuery = useQuery(myHomesQuery());
  const { data: homes } = useAfterRecheck(homesQuery, showsMyHomesCopy);
  const privateSetup = !loading && !homesQuery.isError && homes?.homes.some(home =>
    home.id === homeId && home.access_kind === 'private_setup' && home.has_home_access === false);
  const shared = !loading && !error && !needsVerification && can('home.view');
  const verification = !loading && !error && access?.verification_required === true;

  const dashPath = `/app/homes/${homeId}/dashboard`;
  const propertyDetailsPath = `/app/homes/${homeId}/property-details`;
  const onDash = pathname.startsWith(dashPath);
  const onPropertyDetails = pathname.startsWith(propertyDetailsPath);

  const goTab = (tab: string) => {
    router.push(tab === 'overview' ? dashPath : `${dashPath}?tab=${tab}`);
    onNavigate();
  };
  // The Home's own pages (record, owners, access codes, pets, calendar, polls): one row each, lit while open.
  const pagePath = (page: string) => `/app/homes/${homeId}/${page}`;
  const goPage = (page: string) => {
    router.push(pagePath(page));
    onNavigate();
  };
  const onPage = (page: string) => pathname === pagePath(page) || pathname.startsWith(`${pagePath(page)}/`);

  const isTabActive = (tab: string) => onDash && currentTab === tab;

  return (
    <div className="space-y-0.5">
      {/* First, as in a business's menu: one tap out of the home. */}
      <SidebarItem
        icon={HomeIcons.back}
        label="Back to Personal"
        onClick={() => {
          router.push('/app/place');
          onNavigate();
        }}
        showLabel={showLabels}
        testId="menu-back-to-personal"
      />
      {(shared || verification || privateSetup) && <SidebarItem icon={HomeIcons.overview} label="Overview" active={isTabActive('overview')} onClick={() => goTab('overview')} accent="emerald" showLabel={showLabels} />}
      {shared && <SidebarItem
        icon={HomeIcons.propertyDetails}
        label="Property Details"
        active={onPropertyDetails}
        onClick={() => {
          router.push(propertyDetailsPath);
          onNavigate();
        }}
        accent="emerald"
        showLabel={showLabels}
      />}
      {/* "Your home's record": anyone who can open the Home's dashboard or its verification screen (HomeRecordEntry). */}
      {(shared || verification) && <SidebarItem icon={HomeIcons.record} label="Home Record" active={onPage('record')} onClick={() => goPage('record')} accent="emerald" showLabel={showLabels} />}
      {((shared && can('tasks.view')) || privateSetup) && <SidebarItem icon={HomeIcons.tasks} label="Tasks" active={isTabActive('tasks') || pathname === `/app/homes/${homeId}/tasks`} onClick={() => {
        if (privateSetup) { router.push(`/app/homes/${homeId}/tasks`); onNavigate(); }
        else goTab('tasks');
      }} accent="emerald" showLabel={showLabels} />}
      {shared && can('maintenance.view') && <SidebarItem icon={HomeIcons.issues} label="Issues" active={isTabActive('issues')} onClick={() => goTab('issues')} accent="emerald" showLabel={showLabels} />}
      {/* Launch cut #7 (Household extras): Bills and Packages are hidden. */}
      {shared && can('finance.view') && launchFeatures.householdExtras ? <SidebarItem icon={HomeIcons.bills} label="Bills" active={isTabActive('bills')} onClick={() => goTab('bills')} accent="emerald" showLabel={showLabels} /> : null}
      {shared && can('members.view') && <SidebarItem icon={HomeIcons.members} label="Members" active={isTabActive('members')} onClick={() => goTab('members')} accent="emerald" showLabel={showLabels} />}
      {shared && can('ownership.view') && <SidebarItem icon={HomeIcons.owners} label="Owners" active={onPage('owners')} onClick={() => goPage('owners')} accent="emerald" showLabel={showLabels} />}
      {/* Launch cut #10 (Mailbox): the home's mailbox is hidden. */}
      {shared && can('mailbox.view') && launchFeatures.mailbox ? (
        <SidebarItem
          icon={HomeIcons.mailbox}
          label="Mailbox"
          onClick={() => {
            router.push(`/app/mailbox?scope=home&homeId=${homeId}`);
            onNavigate();
          }}
          accent="emerald"
          showLabel={showLabels}
        />
      ) : null}
      {/* Launch cuts #5 + #7: the Home scheduling hub is hidden. */}
      {shared && can('calendar.view') && webFeatureFlags.scheduling && launchFeatures.publicScheduling && launchFeatures.householdExtras ? (
        <SidebarItem
          icon={HomeIcons.scheduling}
          label="Scheduling"
          active={pathname?.startsWith(`/app/homes/${homeId}/scheduling`)}
          onClick={() => {
            router.push(`/app/homes/${homeId}/scheduling`);
            onNavigate();
          }}
          accent="emerald"
          showLabel={showLabels}
        />
      ) : null}

      {shared && <SidebarDivider showLabel={showLabels} />}

      {shared && can('packages.view') && launchFeatures.householdExtras ? <SidebarItem icon={HomeIcons.packages} label="Packages" active={isTabActive('packages')} onClick={() => goTab('packages')} showLabel={showLabels} /> : null}
      {shared && can('docs.view') && <SidebarItem icon={HomeIcons.documents} label="Documents" active={isTabActive('documents')} onClick={() => goTab('documents')} showLabel={showLabels} />}
      {shared && can('vendors.view') && <SidebarItem icon={HomeIcons.vendors} label="Vendors" active={isTabActive('vendors')} onClick={() => goTab('vendors')} showLabel={showLabels} />}
      {shared && can('emergency.view') && <SidebarItem icon={HomeIcons.emergency} label="Emergency" active={isTabActive('emergency')} onClick={() => goTab('emergency')} showLabel={showLabels} />}
      {shared && (can('access.view_wifi') || can('access.view_codes')) && <SidebarItem icon={HomeIcons.accessCodes} label="Access Codes" active={onPage('access')} onClick={() => goPage('access')} showLabel={showLabels} />}
      {/* The dashboard's Share tab: the Home's guest passes. */}
      {shared && can('members.manage') && <SidebarItem icon={HomeIcons.guestPasses} label="Guest Passes" active={isTabActive('share') || onPage('share')} onClick={() => goTab('share')} showLabel={showLabels} />}
      {/* Launch cut #7 (Household extras): pets, the home calendar and polls are hidden; the calendar carries the
          scheduling tools ("Who's free"), so it waits for #5 (Public scheduling) too. */}
      {shared && can('home.view') && launchFeatures.householdExtras ? <SidebarItem icon={HomeIcons.pets} label="Pets" active={onPage('pets')} onClick={() => goPage('pets')} showLabel={showLabels} /> : null}
      {shared && can('calendar.view') && launchFeatures.householdExtras && launchFeatures.publicScheduling ? <SidebarItem icon={HomeIcons.calendar} label="Calendar" active={onPage('calendar')} onClick={() => goPage('calendar')} showLabel={showLabels} /> : null}
      {shared && can('home.view') && launchFeatures.householdExtras ? <SidebarItem icon={HomeIcons.polls} label="Polls" active={onPage('polls')} onClick={() => goPage('polls')} showLabel={showLabels} /> : null}

      {shared && <SidebarDivider showLabel={showLabels} />}

      {shared && can('home.edit') && <SidebarItem
        icon={HomeIcons.settings}
        label="Home Settings"
        active={isTabActive('settings') || onPage('edit')}
        onClick={() => goTab('settings')}
        showLabel={showLabels}
      />}
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────
 * Business Sidebar Content
 * ───────────────────────────────────────────────────────────── */
function BusinessSidebarContent({ businessId, currentTab, showLabels, onNavigate, showPillars = true, setupAlwaysOpen = false }: {
  businessId: string; currentTab: string; showLabels: boolean; onNavigate: () => void;
  /** The phone menu leaves the pillars to the Business bar (NAV-3), except on a page that hides the bar. */
  showPillars?: boolean;
  /** The phone menu lists Business setup open, as spec 3.3 draws it. */
  setupAlwaysOpen?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  // The five pillars and Business setup (navigation simplification, spec 3.4): the same tab rules as the dashboard
  // (components/business/workspaceTabs), grouped; each pillar opens its first sub-tab the person may open.
  const { access, can, sections } = useWorkspaceTabs(businessId);
  const pillars = sections.filter((row) => row.section.kind === 'pillar');
  const setup = sections.filter((row) => row.section.kind === 'setup');
  const pending = useBusinessPendingOrders(businessId, access?.hasAccess === true && access.permissions.includes('orders.manage'));
  const active = businessSectionForPath(pathname, businessId, currentTab);
  const activeIsSetup = setup.some((row) => row.section.key === active && !row.section.shortcut);
  // Business setup: open while one of its pages is, else as last left on this browser, else open while the business's
  // setup checklist is unfinished (the dashboard says so: business-setup-done) and closed once it is done.
  const setupDone = useQuery<boolean | null>({ queryKey: ['business-setup-done', businessId], queryFn: () => null, enabled: false, staleTime: Infinity }).data;
  const storageKey = `pantopus-business-setup-open:${businessId}`;
  const [setupChoice, setSetupChoice] = useState<boolean | null>(null);
  useEffect(() => {
    try {
      const kept = localStorage.getItem(storageKey);
      setSetupChoice(kept === null ? null : kept === '1');
    } catch {
      setSetupChoice(null);
    }
  }, [storageKey]);
  const place = useContext(MenuPlace);
  const railOpen = place === 'over';
  // Folded while one of its pages is open: until another of them is.
  const [foldedOn, setFoldedOn] = useState<string | null>(null);
  const setupOpen = setupAlwaysOpen || !showLabels || railOpen || (activeIsSetup ? foldedOn !== active : setupChoice ?? setupDone === false);
  const toggleSetup = () => {
    const next = !setupOpen;
    setFoldedOn(next ? null : active);
    setSetupChoice(next);
    try { localStorage.setItem(storageKey, next ? '1' : '0'); } catch { /* the choice lasts for this page */ }
  };

  const goPath = (path: string) => {
    router.push(path);
    onNavigate();
  };
  const row = (visible: (typeof sections)[number], accent: 'violet' | undefined) => (
    <SidebarItem key={visible.section.key} icon={visible.section.icon} label={visible.section.label}
      active={!visible.section.shortcut && active === visible.section.key}
      onClick={() => goPath(businessSectionHref(businessId, visible))} accent={accent} showLabel={showLabels}
      count={visible.section.key === 'work' && pending ? pending : undefined} countLabel="new orders" testId={`business-section-${visible.section.key}`} />
  );

  return (
    <div className="space-y-0.5">
      {/* ← Back to Personal, first (R6/R7; it was "Back to Pantopus" at the end). */}
      <SidebarItem icon={BusinessIcons.back} label="Back to Personal" onClick={() => goPath('/app/place')} showLabel={showLabels} testId="business-back-to-personal" />
      {showPillars && <SidebarDivider showLabel={showLabels} />}
      {showPillars && pillars.map((visible) => row(visible, 'violet'))}

      {!showLabels || railOpen ? <SidebarSectionLabel label="Business setup" showLabel={showLabels} /> : <SidebarDivider showLabel />}
      {railOpen ? null : showLabels && !setupAlwaysOpen ? (
        <button type="button" onClick={toggleSetup} aria-expanded={setupOpen} data-testid="business-setup-toggle"
          className="flex w-full items-center justify-between rounded-lg px-4 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-app-muted hover-bg-app">
          Business setup
          <ChevronDown className={`h-4 w-4 transition ${setupOpen ? 'rotate-180' : ''}`} aria-hidden />
        </button>
      ) : showLabels ? (
        <div className="px-4 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-app-muted">Business setup</div>
      ) : null}
      {setupOpen && setup.map((visible) => row(visible, visible.section.key === 'settings' ? undefined : 'violet'))}
      {/* Launch cut #4 (Open Gigs): business "Post Task" is hidden. A 7th row under Business setup (lead's ruling). */}
      {setupOpen && launchFeatures.openGigs && can('gigs.post') ? <SidebarItem icon={BusinessIcons.postTask} label="Post Task" active={pathname.startsWith('/app/gigs/new') || pathname.startsWith('/app/gigs-v2/new')} onClick={() => goPath(`/app/gigs/new?beneficiary=${businessId}`)} accent="violet" showLabel={showLabels} /> : null}
    </div>
  );
}


/* ─────────────────────────────────────────────────────────────
 * SidebarItem — individual nav row
 * ───────────────────────────────────────────────────────────── */
function SidebarItem({
  icon: Icon,
  label,
  active,
  onClick,
  onPrefetch,
  count,
  countLabel = 'unread',
  accent = 'blue',
  showLabel = true,
  accessory,
  testId,
  wrap = false,
  expanded,
  quietCount = false,
  hint,
}: {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  onClick: () => void;
  onPrefetch?: () => void;
  count?: number;
  /** What the count counts, for screen readers ("Mail, 3 unopened"). */
  countLabel?: string;
  accent?: 'blue' | 'emerald' | 'violet' | 'teal' | 'home';
  showLabel?: boolean;
  /** Optional trailing element (e.g. <ProBadge />) rendered before the count pill. */
  accessory?: React.ReactNode;
  /** Optional data-testid for targeted assertions in component tests. */
  testId?: string;
  /** A long label wraps to a second line instead of being cut ("Orders, bookings & rewards" in the 240 px sidebar). */
  wrap?: boolean;
  /** What the row is for, on a line under its name. */
  hint?: string;
  /** For a row that opens a group (More): whether it is open. */
  expanded?: boolean;
  /** A count of what is going well, not of what waits: a plain number instead of the red badge. */
  quietCount?: boolean;
}) {
  const activeClasses =
    accent === 'home'
      ? // Place pillar accent = colors.identity.home (green-600 == #16A34A).
        'bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-200 border-l-[3px] border-green-600 dark:border-green-400'
      : accent === 'violet'
        ? 'bg-violet-50 dark:bg-violet-900/30 text-violet-700 dark:text-violet-200 border-l-[3px] border-violet-600 dark:border-violet-400'
        : accent === 'emerald'
        ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-200 border-l-[3px] border-emerald-600 dark:border-emerald-400'
        : accent === 'teal'
          ? // Audience zone (unified-IA §3.2) — teal accent never appears on
            // Personal-zone items so the visual cue stays unmissable.
            'bg-teal-50 dark:bg-teal-900/30 text-teal-700 dark:text-teal-200 border-l-[3px] border-teal-600 dark:border-teal-400'
          : 'bg-blue-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-200 border-l-[3px] border-primary-600 dark:border-primary-400';

  const inactiveClasses = 'text-app-muted hover-bg-app border-l-[3px] border-transparent';
  const place = useContext(MenuPlace);
  const railOpen = place === 'over';
  const ariaLabel = count != null && count > 0 ? `${label}, ${count} ${countLabel}` : undefined;

  if (!showLabel) {
    // Icon-only mode
    return (
      <button data-leaves={expanded === undefined || undefined} onClick={onClick} onMouseEnter={onPrefetch} onFocus={onPrefetch} className={`w-full flex items-center justify-center py-2.5 rounded-lg transition relative group ${active ? activeClasses : inactiveClasses}`} title={label} aria-label={ariaLabel ?? label} aria-expanded={expanded} aria-current={active ? 'page' : undefined} data-testid={testId} data-accent={accent} data-active={active ? 'true' : 'false'}>
        <Icon className="w-5 h-5 flex-shrink-0" />
        {accessory ? <span className="absolute bottom-0.5 right-0.5">{accessory}</span> : null}
        {count != null && count > 0 && <span className={`absolute top-1 right-1 min-w-[16px] h-4 px-1 text-[9px] font-bold rounded-full flex items-center justify-center ${quietCount ? 'bg-violet-100 text-violet-700 dark:bg-violet-900/60 dark:text-violet-200' : 'bg-red-600 text-white'}`}>{count > 99 ? '99+' : count}</span>}
        {/* Tooltip */}
        <span className="absolute left-full ml-2 px-2 py-1 bg-gray-900 dark:bg-app-surface-sunken text-white dark:text-app-text text-xs rounded-md whitespace-nowrap opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity z-50">{label}</span>
      </button>
    );
  }

  // Full mode with label
  return (
    <button data-leaves={expanded === undefined || undefined} onClick={onClick} onMouseEnter={onPrefetch} onFocus={onPrefetch} className={`w-full flex items-center gap-3 px-4 ${railOpen ? 'h-10' : place === 'docked' ? 'py-2' : 'py-2.5'} rounded-lg text-sm font-medium transition ${wrap ? '' : 'whitespace-nowrap '}${active ? activeClasses : inactiveClasses}`} aria-label={ariaLabel} aria-expanded={expanded} aria-current={active ? 'page' : undefined} data-testid={testId} data-accent={accent} data-active={active ? 'true' : 'false'}>
      <Icon className="w-5 h-5 flex-shrink-0" />
      {hint ? (
        <span className="min-w-0 flex-1 text-left">
          <span className={`block truncate ${railOpen ? 'text-[13px] leading-[16px]' : ''}`}>{label}</span>
          <span className={`block font-medium text-green-700 dark:text-green-300 ${railOpen ? 'truncate text-[11px] leading-[14px]' : 'whitespace-normal text-[12px] leading-[15px]'}`}>{hint}</span>
        </span>
      ) : <span className={`flex-1 text-left ${wrap ? `break-words ${railOpen ? 'text-[13px] leading-[15px]' : 'leading-snug'}` : 'truncate'}`}>{label}</span>}
      {accessory}
      {count != null && count > 0 && <span className={`min-w-[20px] h-5 px-1.5 font-bold rounded-full flex items-center justify-center ${quietCount ? 'text-[13px] text-violet-700 dark:text-violet-300' : 'text-[10px] bg-red-600 text-white'}`}>{count > 99 ? '99+' : count}</span>}
    </button>
  );
}

/* ─────────────────────────────────────────────────────────────
 * SidebarDivider
 * ───────────────────────────────────────────────────────────── */
function SidebarDivider({ showLabel }: { showLabel: boolean }) {
  return <div className={`h-px bg-app-border my-2 ${showLabel ? 'mx-3' : 'mx-2'}`} />;
}
