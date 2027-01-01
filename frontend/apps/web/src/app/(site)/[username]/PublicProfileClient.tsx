// @ts-nocheck
'use client';

import { useState, useEffect, useCallback, useId, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { chatFromHere } from '@/lib/chatReturn';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, ChevronDown, ChevronLeft, Ellipsis, Eye, HandHeart, Lock, MessageSquareQuote, Pencil, PenLine, Pin, Share, UserPlus } from 'lucide-react';
import * as api from '@pantopus/api';
import { APP_WEB_URL, buildUserProfileShareUrl, chosenUsername } from '@pantopus/utils';
import type { UserProfile, User, GigListItem, Review, Post } from '@pantopus/types';
import type { ProfilePage, ProfilePreviewView } from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import BusinessPublicProfile from '@/components/business/BusinessPublicProfile';
import { toast } from '@/components/ui/toast-store';
import ReportModal from '@/components/ui/ReportModal';
import ErrorState from '@/components/ui/ErrorState';
import { confirmStore } from '@/components/ui/confirm-store';
import { offerTaskAfterBlock } from '@/lib/offerTaskAfterBlock';
import { ConnectSheet, ProfileHeader, ProfileMenu, RelationshipActions, TabButton } from '@/components/profile/public';
import { firstWord, joinedRecently } from '@/components/profile/public/ProfileHeader';
import { AccountSection, MonthLine, OwnerTips } from '@/components/profile/public/OwnerSections';
import PreviewAsSheet, { ALL_PREVIEW_AUDIENCES, oldAudience, type PreviewAudience } from '@/components/profile/public/PreviewAsSheet';
import { buttonRow, primaryButton, secondaryButton } from '@/components/profile/public/profileButtons';
import { ReliabilityPanel } from '@/components/profile/public/cards';
import { AboutTab, AroundTheNeighborhood, MissionsTab, PostsTab, WorkTab, hasContributions } from '@/components/profile/public/tabs';
import YouAndSection from '@/components/profile/public/YouAndSection';
import GetToKnowSection from '@/components/profile/public/GetToKnowSection';
import PinnedPostsRow from '@/components/profile/public/PinnedPostsRow';
import type { PortfolioEntry } from '@/components/profile/public/tabs/PortfolioTab';
import { launchFeatures } from '@/lib/featureFlags';
import { useCardArrivals } from '@/lib/mailbox-queries';
import { useOpenCards } from '@/components/mailbox/cards/cardDoors';
import { sendOneBackPath } from '@/components/mailbox/cards/sendOneBack';
import { authPageHref } from '@/lib/auth-utils';
import UsernamePrompt, { markAskedForUsername, shouldAskForUsername } from '@/components/profile/UsernamePrompt';
import { fetchMe, useOwnLocalProfile } from '@/lib/me';
import { queryKeys } from '@/lib/query-keys';
import { removeUserFromFeedCaches } from '@/hooks/useFeedData';
import SourcesProfile from '@/components/profile/sources/SourcesProfile';
import { isProfilePage } from '@/components/profile/sources/contract';
import ShareSheet from '@/components/profile/sources/ShareSheet';
import ProfileCardPage from '@/components/profile/sources/ProfileCard';
import Cabinet from '@/components/reinvented/cabinet/Cabinet';
import { shareStore } from '@/components/chat/send/share-store';

type RelationshipState = 'none' | 'pending_sent' | 'pending_received' | 'connected' | 'blocked';
type ProfileTab = 'posts' | 'about' | 'work' | 'missions';

/** Extended profile shape returned by the public profile API. */
type PublicProfileData = UserProfile & {
  residency?: {
    hasHome?: boolean;
    city?: string | null;
    state?: string | null;
    verified?: boolean;
  };
  account_type?: string;
  accountType?: string;
  verified?: boolean;
  typical_response_time?: string;
  response_time_label?: string;
  response_time_minutes?: number;
  dispute_count?: number;
  followers_count?: number;
};

/**
 * The public portfolio (GET /api/files/portfolio/:userId, the list the iOS and Android profiles show) as the tabs
 * show it: a photo (its medium thumbnail when there is one), a title and a description.
 */
function toPortfolioEntries(files: Array<Record<string, any>> | undefined): PortfolioEntry[] {
  return (files || []).map((file) => ({
    id: String(file.id),
    image_url: String(file.mime_type || '').startsWith('image/')
      ? file.metadata?.thumbnails?.medium || file.file_url || undefined
      : undefined,
    title: file.metadata?.title || undefined,
    description: file.metadata?.description || undefined,
  }));
}

// Other people's profiles (Instant Screens contract §4): what a person shares (portfolio, posts, reviews) and
// your pending review of them stay fresh in this session's memory for 5 minutes, so coming back shows them at
// once and asks again only after that, or after your own follow, connection, block or review. Your relationship
// and block list are read on every visit, as in the apps: they decide which actions show.
const PEOPLE_FRESH_MS = 5 * 60 * 1000;
const POSTS_PAGE = 20;

/** What this session read of someone in the last five minutes, or null (the store apps keep a page as long). */
function seenLately(client, identifier: string, what: 'profile' | 'page') {
  const state = client.getQueryState(queryKeys.personSeen(identifier, what));
  return state?.data && Date.now() - state.dataUpdatedAt < PEOPLE_FRESH_MS ? state.data : null;
}

/** No answer, or the server's own trouble: worth asking again. Any other status is the answer. */
function mayPass(err: unknown): boolean {
  const status = (err as { statusCode?: number } | null)?.statusCode;
  return !status || status >= 500;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Preview as on the profile with sources: today's audiences as the page's views (contract 1). */
const PREVIEW_VIEW: Record<PreviewAudience, ProfilePreviewView> = {
  anyone: 'link', neighbors: 'member', connections: 'connection',
  // Phase 5: a signed-in person at that distance from your home (board 15's "See your profile as").
  world: 'world', country: 'country', region: 'region', city: 'city', town: 'town', nearby: 'nearby',
};

function normalizeProfileIdentifier(value: unknown): string {
  return String(value || '').trim().replace(/^@+/, '');
}

/** Pending review stub returned by the API (not a full Review). */
interface PendingReviewStub {
  gig_id: string;
  gig_title: string;
  reviewee_id: string;
  reviewee_name: string;
  reviewee_avatar: string | null;
  role: 'owner' | 'worker';
}

interface PublicProfileClientProps {
  username: string;
  initialProfile: PublicProfileData | null;
  /**
   * The profile with sources as a signed-out visitor gets it (the server's page, read while rendering), or null: the
   * key is off, or the server answered anything but a page. Signed in, the page is read again for this viewer.
   */
  initialPage?: ProfilePage | null;
  /** /app/profile: your own profile as a place of its own in the app (no Back). */
  ownerHome?: boolean;
  /** `?card=1`: the person's card (board 17) in place of the page. */
  cardView?: boolean;
}

export default function PublicProfileClient({ username, initialProfile, initialPage = null, ownerHome = false, cardView = false }: PublicProfileClientProps) {
  // Next reuses this route's component. A different person must get fresh tab,
  // review, portfolio and dialog state, including while their requests are pending.
  return <ProfileContent key={normalizeProfileIdentifier(username)} username={username} initialProfile={initialProfile} initialPage={initialPage} ownerHome={ownerHome} cardView={cardView} />;
}

/** The name a profile read gives, as the header shows it. */
function readName(person: PublicProfileData | null | undefined): string | null {
  if (!person) return null;
  const handle = person.usernameIsGenerated ? null : chosenUsername(person.username);
  return person.firstName && person.lastName ? `${person.firstName} ${person.lastName}` : person.name || handle || null;
}

function ProfileContent({ username, initialProfile, initialPage = null, ownerHome = false, cardView = false }: PublicProfileClientProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const tabsId = useId();
  const profileIdentifier = normalizeProfileIdentifier(username);
  // What you saw of this person last time, for the first frame.
  const [kept] = useState(() => {
    const id = initialProfile?.id;
    return {
      ...(id ? {
        portfolio: queryClient.getQueryData(queryKeys.personPortfolio(id)),
        posts: queryClient.getQueryData(queryKeys.personPosts(id)),
        reviews: queryClient.getQueryData(queryKeys.personReviews(id)),
      } : {}),
      profile: seenLately(queryClient, profileIdentifier, 'profile'),
      page: seenLately(queryClient, profileIdentifier, 'page'),
    };
  });
  const read = useCallback((queryKey, queryFn) =>
    queryClient.fetchQuery({ queryKey, queryFn, staleTime: PEOPLE_FRESH_MS }), [queryClient]);
  const forgetPerson = useCallback((id) => {
    if (id) void queryClient.invalidateQueries({ queryKey: queryKeys.person(id) });
    // Where the two of you stand changed: the page kept from before may show too much, or too little.
    queryClient.removeQueries({ queryKey: queryKeys.personSeen(profileIdentifier, 'page') });
    queryClient.removeQueries({ queryKey: queryKeys.personSeen(profileIdentifier, 'profile') });
  }, [queryClient, profileIdentifier]);

  const [profile, setProfile] = useState<PublicProfileData | null>(initialProfile ?? kept.profile);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(!(initialProfile ?? kept.profile));
  // A failed read that is not a 404 must not claim the profile doesn't exist.
  const [loadFailed, setLoadFailed] = useState(false);
  const [profileRestricted, setProfileRestricted] = useState(false);
  const [activeTab, setActiveTab] = useState<ProfileTab>('posts');
  const [userGigs, setUserGigs] = useState<GigListItem[]>([]);
  const [gigsLoading, setGigsLoading] = useState(false);
  // null until the portfolio has loaded.
  const [portfolio, setPortfolio] = useState<PortfolioEntry[] | null>(() => kept.portfolio ? toPortfolioEntries(kept.portfolio.files) : null);
  const portfolioRequested = useRef<string | null>(null);
  const [userPosts, setUserPosts] = useState<Post[]>(() => kept.posts?.posts || []);
  // More posts than the first page: the tab offers the rest and leaves the count off.
  const [postsHasMore, setPostsHasMore] = useState<boolean>(() => Boolean(kept.posts?.pagination?.hasMore));
  // Where the next page starts, as the server said (opaque: with reposts listed, a row's own time isn't its place).
  const [postsNextCursor, setPostsNextCursor] = useState<{ createdAt: string; id: string } | null>(() => kept.posts?.pagination?.nextCursor ?? null);
  const [postsMoreLoading, setPostsMoreLoading] = useState(false);
  // Posts are requested once per profile, reviews once per profile and viewer (the pending-review
  // check needs the viewer); the load effect re-runs on every profile or portfolio update.
  const postsRequested = useRef<string | null>(null);
  const postsReadGeneration = useRef(0);
  const reviewsRequested = useRef<string | null>(null);
  const [postsLoading, setPostsLoading] = useState(false);
  const [postsFailed, setPostsFailed] = useState(false);
  // Your own profile previewed as one audience (Preview as). The server answers exactly as that audience (`?as=`).
  const [previewAudience, setPreviewAudience] = useState<PreviewAudience | null>(null);
  const [preview, setPreview] = useState<{
    audience: PreviewAudience;
    profile: PublicProfileData | null;
    posts: Post[];
    postsFailed: boolean;
    /** That audience can't open your profile at all (private, or "Who can find you"). */
    refused: boolean;
    /** With the profile with sources: that audience's page (null when the server sent none). */
    page?: ProfilePage | null;
  } | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [previewSheetOpen, setPreviewSheetOpen] = useState(false);
  // ?preview=anyone|neighbors|connections reopens a preview after a reload (?preview=public is the older name for
  // anyone, which Settings → How neighbors see you used).
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get('preview');
    const audience = value === 'public' ? 'anyone' : value;
    if (audience && audience in PREVIEW_VIEW) setPreviewAudience(audience as PreviewAudience);
  }, []);
  const setPreviewParam = (audience: PreviewAudience | null) => {
    const params = new URLSearchParams(window.location.search);
    if (audience) params.set('preview', audience);
    else params.delete('preview');
    const query = params.toString();
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  };
  const startPreview = (audience: PreviewAudience) => {
    setPreviewSheetOpen(false);
    setPreview(null);
    setPreviewAudience(audience);
    setActiveTab('posts');
    setPreviewParam(audience);
  };
  // Back to your own view, and off the preview link so a reload stays there.
  const leaveOwnerPreview = () => {
    setPreviewAudience(null);
    setPreview(null);
    setPreviewFailed(false);
    setPreviewParam(null);
  };
  const [shareCopied, setShareCopied] = useState(false);
  // Sharing your own profile while its link still has the made-up username asks once for a real one.
  const [usernamePromptOpen, setUsernamePromptOpen] = useState(false);
  // The profile with sources: the owner's share sheet (board 21), and "Save as PDF" printing the visitor's page.
  const [shareSheetOpen, setShareSheetOpen] = useState(false);
  // `?share=1` (a search for "share my profile"): Share your profile opens with their own page, once.
  useEffect(() => {
    if (!ownerHome || new URLSearchParams(window.location.search).get('share') !== '1') return;
    setShareSheetOpen(true);
    window.history.replaceState(window.history.state, '', window.location.pathname);
  }, [ownerHome]);
  const [printWhenReady, setPrintWhenReady] = useState(false);
  // The session is readable only in the browser, so the server and the first frame draw the header alone; the
  // actions and posts follow once it is known (signed out never flashes for someone signed in, or the reverse).
  const [mounted, setMounted] = useState(false);
  // A signed-in viewer is read before any action shows: until then nobody knows whether this is their own profile
  // (yours never offers Message or Connect).
  const [viewerChecked, setViewerChecked] = useState(false);
  // Back appears only when there is somewhere in this tab to go back to (not on a shared link opened fresh).
  const [canGoBack, setCanGoBack] = useState(false);
  useEffect(() => {
    setMounted(true);
    setCanGoBack(window.history.length > 1);
  }, []);
  // The profile with sources (on everywhere since November 25): the server's page for this viewer. `viewer` says whose read
  // it is ('anon' signed out); a null page means the server answered anything but a page, and today's profile shows.
  const [sources, setSources] = useState<{ viewer: string; page: ProfilePage | null } | null>(
    () => (launchFeatures.profileSources ? { viewer: 'anon', page: isProfilePage(initialPage) ? initialPage : null } : null));
  // Bumped when the viewer's standing changes (connected, disconnected, blocked): the page is read again.
  const [sourcesRound, setSourcesRound] = useState(0);
  // The viewer's own read of the page didn't come back (asked twice): the page on screen stays, with a way to try again.
  const [sourcesFailed, setSourcesFailed] = useState(false);

  // Reviews state
  const [reviews, setReviews] = useState<Review[]>(() => kept.reviews?.reviews || []);
  const [reviewsLoading, setReviewsLoading] = useState(false);
  const [reviewStats, setReviewStats] = useState<{ average: number; total: number }>(() => ({
    average: kept.reviews?.average_rating || 0, total: kept.reviews?.total || 0,
  }));
  const [pendingReview, setPendingReview] = useState<PendingReviewStub | null>(null);

  // Relationship state
  const [followState, setFollowState] = useState(false);
  const [connectionState, setConnectionState] = useState<RelationshipState>('none');
  // The viewer's own block (UserBlock) of this person: the menu offers Unblock instead of Block.
  const [blockedByMe, setBlockedByMe] = useState(false);
  // Connect shows only once the relationship is read, as in the apps: a failed read never offers it.
  const [connectionKnown, setConnectionKnown] = useState(false);
  const [connectionFailed, setConnectionFailed] = useState(false);
  // True when the viewer's personal block list could not be read: Follow
  // fails closed rather than offering an affordance the server may refuse.
  const [followUnavailable, setFollowUnavailable] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);

  const [reportTarget, setReportTarget] = useState<{ id: string; current: () => boolean } | null>(null);
  const actionGeneration = useRef(0);
  const pendingBlock = useRef(false);
  const pendingMessage = useRef(false);
  const target = useRef(profileIdentifier);
  target.current = profileIdentifier;
  const captureAction = useCallback(() => {
    const generation = actionGeneration.current;
    const identifier = profileIdentifier;
    const token = getAuthToken();
    const marker = localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY);
    return () => generation === actionGeneration.current && identifier === target.current
      && token === getAuthToken() && marker === localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY);
  }, [profileIdentifier]);

  const loadCurrentUser = useCallback(async () => {
    const current = captureAction();
    try {
      const token = getAuthToken();
      if (token) {
        const userData = await fetchMe();
        if (!current()) return null;
        setCurrentUser(userData);
        return userData;
      }
    } catch (err) {
      console.error('Failed to load current user:', err);
    } finally {
      if (current()) setViewerChecked(true);
    }
    return null;
  }, [captureAction]);

  useEffect(() => {
    // A route change reuses this component, so retire controls as well as callbacks.
    pendingBlock.current = false;
    setActionLoading(false);
    setReportTarget(null);
    setConnectOpen(false);
    setCurrentUser(null);
    setConnectionState('none');
    setFollowState(false);
    setFollowUnavailable(false);
    const invalidate = () => { actionGeneration.current++; };
    const retire = () => {
      invalidate(); pendingBlock.current = false;
      setReportTarget(null); setConnectOpen(false); setActionLoading(false); setCurrentUser(null); setViewerChecked(false);
      postsRequested.current = null; // the new session sees the posts it may see
      void loadCurrentUser();
    };
    const storage = (event: StorageEvent) => {
      if (event.key === null || event.key === api.AUTH_SESSION_CHANGE_KEY) retire();
    };
    const unsubscribe = api.onTokenChange(retire);
    window.addEventListener('storage', storage);
    return () => { invalidate(); unsubscribe(); window.removeEventListener('storage', storage); };
  }, [loadCurrentUser]);

  const loadProfile = useCallback(async () => {
    const current = captureAction();
    setLoadFailed(false);
    setProfileRestricted(false);
    try {
      const profileData = UUID_REGEX.test(profileIdentifier)
        ? await api.users.getProfileById(profileIdentifier)
        : await api.users.getProfileByUsername(profileIdentifier);
      if (!current()) return;
      setProfile(profileData as PublicProfileData);
      queryClient.setQueryData(queryKeys.personSeen(profileIdentifier, 'profile'), profileData);

      if (profileData.reviews && profileData.reviews.length > 0) {
        setReviews(profileData.reviews as unknown as Review[]);
        setReviewStats({
          average: profileData.average_rating || 0,
          total: profileData.review_count || profileData.reviews.length,
        });
      }
    } catch (err) {
      if (!current()) return;
      const ownProfile = await loadCurrentUser();
      if (!current()) return;
      const currentUsername = normalizeProfileIdentifier(ownProfile?.username);
      const isOwnProfileRoute = Boolean(
        ownProfile &&
        ((ownProfile.id && ownProfile.id === profileIdentifier) ||
          (currentUsername && currentUsername === profileIdentifier))
      );

      if (isOwnProfileRoute) {
        setProfile(ownProfile as PublicProfileData);
        return;
      }

      console.error('Failed to load profile:', err);
      const status = (err as { statusCode?: number } | null)?.statusCode;
      if (status === 403 || status === 404) {
        // A previously rendered profile must disappear when access is refused.
        setProfile(null);
        setProfileRestricted(status === 403);
      } else {
        setLoadFailed(true);
      }
    } finally {
      if (current()) setLoading(false);
    }
  }, [loadCurrentUser, profileIdentifier, captureAction, queryClient]);

  const loadRelationshipStatus = useCallback(async () => {
    if (!profile?.id) return;
    const current = captureAction();
    // N04 — personal UserBlock rows are separate from the Relationship graph
    // (GET /:id/relationship reports only the latter). Read the viewer's own
    // block list first, like the native clients, so a fresh profile load
    // never offers Follow for someone this account blocked; a failed read
    // fails closed.
    setConnectionKnown(false);
    setConnectionFailed(false);
    try {
      const { blocked } = await api.blocks.getBlockedUsers();
      if (!current()) return;
      setFollowUnavailable(false);
      const blockedHere = (blocked || []).some((entry) => entry.user_id === profile.id);
      setBlockedByMe(blockedHere);
      if (blockedHere) {
        setConnectionState('blocked');
        setFollowState(false);
        return;
      }
    } catch (err) {
      if (!current()) return;
      console.error('Failed to load blocked users:', err);
      setFollowUnavailable(true);
      setConnectionFailed(true);
      toast.error('Couldn\'t verify block status. Actions are unavailable.');
      return;
    }
    try {
      const status = await api.users.getRelationshipStatus(profile.id);
      if (!current()) return;
      setFollowState(status.following);
      setConnectionState(status.relationship);
      setConnectionKnown(true);
    } catch (err) {
      console.error('Failed to load relationship status:', err);
      if (current()) setConnectionFailed(true);
    }
  }, [profile?.id, captureAction]);

  const loadUserGigs = useCallback(async () => {
    if (!profile?.id) return;
    setGigsLoading(true);
    try {
      const response = await api.gigs.getGigs({ user_id: profile.id, limit: 20 });
      setUserGigs((response.gigs || []) as unknown as GigListItem[]);
    } catch (err) {
      console.error('Failed to load user gigs:', err);
      setUserGigs([]);
    } finally {
      setGigsLoading(false);
    }
  }, [profile?.id]);

  const loadPortfolio = useCallback(async () => {
    if (!profile?.id || portfolioRequested.current === profile.id) return;
    const id = profile.id;
    portfolioRequested.current = id;
    try {
      const res = await read(queryKeys.personPortfolio(id), () => api.files.getPortfolio(id));
      setPortfolio(toPortfolioEntries(res.files as unknown as Array<Record<string, any>>));
    } catch (err) {
      console.error('Failed to load portfolio:', err);
      // A failed read keeps what's shown; with nothing kept the Work tab simply leaves the portfolio out.
      if (queryClient.getQueryData(queryKeys.personPortfolio(id)) === undefined) setPortfolio(null);
      portfolioRequested.current = null; // the next visit tries again
    }
  }, [profile?.id, read, queryClient]);

  const loadUserPosts = useCallback(async () => {
    if (!profile?.id) return;
    const actionCurrent = captureAction();
    const generation = ++postsReadGeneration.current;
    const current = () => actionCurrent() && generation === postsReadGeneration.current;
    if (!getAuthToken()) {
      setUserPosts([]);
      setPostsHasMore(false);
      setPostsNextCursor(null);
      return;
    }
    const id = profile.id;
    const key = queryKeys.personPosts(id);
    setPostsFailed(false);
    if (queryClient.getQueryData(key) === undefined) setPostsLoading(true);
    try {
      // A profile's Posts also lists the posts the person reposted (the owner and their connections get them).
      const res = await read(key, () => api.posts.getUserPosts(id, { limit: POSTS_PAGE, include_reposts: true }));
      if (!current()) return;
      setUserPosts(res.posts || []);
      setPostsHasMore(Boolean(res.pagination?.hasMore));
      setPostsNextCursor(res.pagination?.nextCursor ?? null);
    } catch (err) {
      if (!current()) return;
      console.error('Failed to load user posts:', err);
      if (queryClient.getQueryData(key) === undefined) { setUserPosts([]); setPostsHasMore(false); setPostsNextCursor(null); setPostsFailed(true); }
      postsRequested.current = null; // the next visit to the tab tries again
    } finally {
      if (current()) setPostsLoading(false);
    }
  }, [profile?.id, read, queryClient, captureAction]);

  /** The next page of posts, after the last one shown. */
  const loadMorePosts = async () => {
    const last = userPosts[userPosts.length - 1];
    if (!profile?.id || !last || postsMoreLoading) return;
    const actionCurrent = captureAction();
    const generation = postsReadGeneration.current;
    const current = () => actionCurrent() && generation === postsReadGeneration.current;
    setPostsMoreLoading(true);
    try {
      // The server's cursor, sent back unchanged; the last row's own time only when an older answer gave none.
      const cursor = postsNextCursor ?? { createdAt: last.created_at, id: last.id };
      const res = await api.posts.getUserPosts(profile.id, {
        limit: POSTS_PAGE, cursorCreatedAt: cursor.createdAt, cursorId: cursor.id, include_reposts: true,
      });
      if (!current()) return;
      setUserPosts((prev) => [...prev, ...(res.posts || []).filter((post) => !prev.some((p) => p.id === post.id && p.reposted_at === post.reposted_at))]);
      setPostsHasMore(Boolean(res.pagination?.hasMore));
      setPostsNextCursor(res.pagination?.nextCursor ?? null);
    } catch {
      if (current()) toast.error('Couldn’t load more posts. Try again.');
    } finally {
      if (current()) setPostsMoreLoading(false);
    }
  };

  const loadReviews = useCallback(async () => {
    if (!profile?.id) return;
    const id = profile.id;
    if (queryClient.getQueryData(queryKeys.personReviews(id)) === undefined) setReviewsLoading(true);
    try {
      const res = await read(queryKeys.personReviews(id), () => api.reviews.getUserReviews(id, { limit: 50 }));
      setReviews((res.reviews || []) as unknown as Review[]);
      setReviewStats({
        average: res.average_rating || 0,
        total: res.total || 0,
      });
    } catch (err) {
      console.error('Failed to load reviews:', err);
      reviewsRequested.current = null; // the next visit tries again
    } finally {
      setReviewsLoading(false);
    }

    if (currentUser && currentUser.id !== profile?.id) {
      try {
        const pendingRes = await read(queryKeys.myPendingReviews(), () => api.reviews.getPendingReviews());
        const match = (pendingRes.pending || []).find(
          (p: PendingReviewStub) => p.reviewee_id === profile.id
        );
        setPendingReview(match || null);
      } catch {
        // ignore
      }
    }
  }, [profile?.id, currentUser, read, queryClient]);

  useEffect(() => {
    // The server preview is anonymous. A signed-in viewer needs their own
    // access check (including blocks), even when that preview succeeded.
    const start = initialProfile ?? kept.profile;
    setProfile(start);
    setLoading(!start);
    const current = captureAction();
    void loadCurrentUser().then((viewer) => {
      if (!current()) return;
      // Signed out: the server's copy is the page.
      if (initialProfile && !getAuthToken()) return;
      // The page every visitor gets (or your last one of this person) stays on screen until your own answer comes, and
      // a refusal takes it down: it used to give way to a spinner in between. Without one there is nothing to keep.
      const standsIn = launchFeatures.profileSources && Boolean(start) && (isProfilePage(initialPage) || isProfilePage(kept.page));
      if (!standsIn && !(viewer?.id && viewer.id === start?.id)) {
        setProfile(null);
        setLoading(true);
      }
      void loadProfile();
    });
  }, [profileIdentifier, loadProfile, loadCurrentUser, initialProfile, initialPage, kept, captureAction]);


  // Once a person and viewer: the profile read again in place asks nothing new of where the two of you stand.
  const relationshipWith = profile?.id && currentUser?.id && currentUser.id !== profile.id ? `${currentUser.id}:${profile.id}` : null;
  useEffect(() => {
    if (relationshipWith) loadRelationshipStatus();
  }, [relationshipWith, loadRelationshipStatus]);

  // Whose profile-with-sources page should show: 'anon' signed out (the page read while rendering), the signed-in
  // account once it is read (with the round, so a change of standing reads again), null while that isn't known yet.
  const sessionPresent = mounted && (Boolean(currentUser) || Boolean(getAuthToken()));
  const sourcesViewer = !launchFeatures.profileSources ? null
    : !mounted || !sessionPresent ? 'anon'
      : viewerChecked ? `${currentUser?.id ?? 'session'}:${sourcesRound}` : null;
  useEffect(() => {
    if (!sourcesViewer) return;
    if (sourcesViewer === 'anon') {
      // Signed out (again): the page every visitor gets.
      setSources((prev) => (prev?.viewer === 'anon' ? prev : { viewer: 'anon', page: isProfilePage(initialPage) ? initialPage : null }));
      return;
    }
    const current = captureAction();
    let live = true;
    setSourcesFailed(false);
    // Started inside a promise so any failure, even a missing read, falls back to today's profile.
    const read = () => Promise.resolve().then(() => api.profilePage.getPage(profileIdentifier));
    read()
      .catch((err) => (mayPass(err) ? new Promise((resolve) => { window.setTimeout(resolve, 700); }).then(read) : Promise.reject(err)))
      .then(
        (page) => {
          if (!live || !current()) return;
          setSources({ viewer: sourcesViewer, page: isProfilePage(page) ? page : null });
          if (isProfilePage(page)) queryClient.setQueryData(queryKeys.personSeen(profileIdentifier, 'page'), page);
        },
        (err) => {
          if (!live || !current()) return;
          // The connection, not the page: what is on screen stays (or, with nothing to keep, today's profile shows).
          if (mayPass(err) && standInRef.current) setSourcesFailed(true);
          // Switched off or an older server: today's profile.
          else setSources({ viewer: sourcesViewer, page: null });
        },
      );
    return () => { live = false; };
  }, [sourcesViewer, profileIdentifier, initialPage, captureAction, queryClient]);
  // After the owner changes their Work: read the page again in place (no spinner), keeping it if the read fails.
  const refreshSources = useCallback(() => {
    const viewer = sourcesViewer;
    if (!viewer || viewer === 'anon') return;
    Promise.resolve().then(() => api.profilePage.getPage(profileIdentifier)).then(
      (page) => { if (isProfilePage(page)) setSources((prev) => (prev?.viewer === viewer ? { viewer, page } : prev)); },
      () => {},
    );
  }, [sourcesViewer, profileIdentifier]);
  const sourcesPending = launchFeatures.profileSources && (sourcesViewer === null || sources?.viewer !== sourcesViewer);
  // What is on screen while this viewer's page is read: their own from before (their standing just changed, or they were
  // here in the last few minutes), else the page every visitor gets. Nothing of someone they blocked.
  const pageBefore = sources?.page && sources.viewer !== 'anon' && sources.viewer.split(':')[0] === String(currentUser?.id) ? sources.page : null;
  const standIn = sourcesPending && connectionState !== 'blocked'
    ? pageBefore ?? (isProfilePage(kept.page) ? kept.page : null) ?? (isProfilePage(initialPage) ? initialPage : null) : null;
  const standInRef = useRef(standIn);
  standInRef.current = standIn;
  const shownSources = launchFeatures.profileSources && !sourcesPending ? sources?.page ?? null : null;
  // Whether today's profile is the page drawn: false while the profile with sources is (or is still being read).
  const todaysPage = !(launchFeatures.profileSources && (sourcesPending || Boolean(shownSources)));
  // A piece's address (`?piece=<id>`) on a page that fell back to today's profile opens nothing: drop it from the
  // address, so it never stays on a page that doesn't show the piece.
  useEffect(() => {
    if (!mounted || !launchFeatures.profileSources || !todaysPage) return;
    const params = new URLSearchParams(window.location.search);
    if (!params.has('piece')) return;
    params.delete('piece');
    const query = params.toString();
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
  }, [mounted, todaysPage]);

  useEffect(() => {
    // Posts open first; the portfolio and reviews decide whether there is a Work tab, so they load with the page.
    // Today's profile only: while the profile with sources is drawn they aren't shown, so they aren't read (they are
    // if the page falls back to today's profile).
    if (todaysPage === false) return;
    if (profile && postsRequested.current !== profile.id) {
      postsRequested.current = profile.id;
      loadUserPosts();
    }
    if (profile && portfolioRequested.current !== profile.id) {
      loadPortfolio();
    }
    const reviewsKey = profile ? `${profile.id}:${currentUser?.id ?? ''}` : null;
    if (profile && reviewsRequested.current !== reviewsKey) {
      reviewsRequested.current = reviewsKey;
      loadReviews();
    }
    // Launch cut #4 (Open Gigs): a person's open tasks are not shown, so not loaded.
    if (launchFeatures.openGigs && profile && activeTab === 'missions' && userGigs.length === 0) {
      loadUserGigs();
    }
  }, [activeTab, profile, currentUser?.id, userGigs.length, portfolio, loadUserGigs, loadPortfolio, loadUserPosts, loadReviews, todaysPage]);

  // Your own profile: the name and photo neighbors see (your Local Profile) and, in Preview as, the audience's read.
  const ownerCandidate = Boolean(currentUser?.id && profile?.id && currentUser.id === profile.id);
  const ownLocalProfile = useOwnLocalProfile({ enabled: ownerCandidate });
  // Your own pinned posts (the same read as your Pinned row): with none, a tip suggests pinning one.
  const ownPinned = useQuery({
    queryKey: queryKeys.personPinned(String(profile?.id ?? '')),
    queryFn: () => api.posts.getUserPinnedPosts(String(profile?.id)),
    enabled: ownerCandidate,
    staleTime: 60 * 1000,
  });
  const previewGeneration = useRef(0);
  const ownerId = ownerCandidate ? profile?.id : null;
  // The owner's own page is the profile with sources: previews draw that audience's page.
  const withSources = Boolean(shownSources);
  useEffect(() => {
    if (!previewAudience || !ownerId) return;
    const audience = previewAudience;
    const generation = ++previewGeneration.current;
    const current = captureAction();
    setPreview(null);
    setPreviewFailed(false);
    void (async () => {
      const [read, posts, page] = await Promise.allSettled([
        api.users.getProfileById(ownerId, { as: oldAudience(audience) }),
        api.posts.getUserPosts(ownerId, { limit: POSTS_PAGE, as: oldAudience(audience), include_reposts: true }),
        // Your own page is the profile with sources: that audience's page, exactly as the server composes it.
        withSources ? api.profilePage.getPage(ownerId, { as: PREVIEW_VIEW[audience] }) : Promise.resolve(null),
      ]);
      if (!current() || generation !== previewGeneration.current) return;
      const audiencePage = page.status === 'fulfilled' && isProfilePage(page.value) ? page.value : null;
      // Never today's page in place of the one visitors get.
      if (withSources && !audiencePage && read.status === 'fulfilled') {
        setPreviewFailed(true);
        return;
      }
      if (read.status === 'rejected') {
        const status = (read.reason as { statusCode?: number } | null)?.statusCode;
        if (status === 403) setPreview({ audience, profile: null, posts: [], postsFailed: false, refused: true });
        else setPreviewFailed(true);
        return;
      }
      setPreview({
        audience,
        profile: read.value as PublicProfileData,
        posts: posts.status === 'fulfilled' && !posts.value.sign_in_required ? posts.value.posts || [] : [],
        postsFailed: posts.status === 'rejected',
        refused: false,
        page: audiencePage,
      });
    })();
  }, [previewAudience, ownerId, previewAttempt, captureAction, withSources]);

  // "Save as PDF": once the visitor's page is drawn, print it (the print style keeps only the page).
  const visitorPageShown = Boolean(previewAudience === 'anyone' && preview?.audience === 'anyone' && preview.page);
  useEffect(() => {
    if (!printWhenReady || !visitorPageShown) return;
    setPrintWhenReady(false);
    // Not cleared on the re-render this flag change causes: the page has a moment to finish drawing, then prints.
    window.setTimeout(() => window.print(), 300);
  }, [printWhenReady, visitorPageShown]);

  // The owner's card (`?card=1`, board 17) is made to be handed out, and its code opens the main link: it shows what
  // anyone with the link sees (`as=link`), as "Save as PDF" does. A profile kept to people on Pantopus shows what someone
  // signed in sees instead (`as=member`); a private one has no card to give (`page: null`). Read again after a save.
  // `page: null`: no card to give (a private profile), or, with `failed`, the read didn't come back.
  const [ownerCard, setOwnerCard] = useState<{ round: number; page: ProfilePage | null; failed: boolean } | null>(null);
  const [ownerCardRound, setOwnerCardRound] = useState(0);
  useEffect(() => {
    if (!cardView || !ownerId || !withSources) return;
    const current = captureAction();
    const round = ownerCardRound;
    let live = true;
    const read = (as: ProfilePreviewView) => Promise.resolve().then(() => api.profilePage.getPage(ownerId, { as }))
      .then((page) => (isProfilePage(page) ? page : null));
    read('link')
      .catch((err: { statusCode?: number } | null) => (err?.statusCode === 403 ? read('member') : Promise.reject(err)))
      .then(
        (page) => { if (live && current()) setOwnerCard({ round, page, failed: !page }); },
        (err: { statusCode?: number } | null) => { if (live && current()) setOwnerCard({ round, page: null, failed: err?.statusCode !== 403 }); },
      );
    return () => { live = false; };
  }, [cardView, ownerId, withSources, ownerCardRound, captureAction]);


  // ── Action handlers ──

  const handleFollow = async () => {
    if (!currentUser) { router.push('/login'); return; }
    const current = captureAction();
    const targetId = profile!.id;
    // A stray click on Unfollow never unfollows: it asks first, as Disconnect does.
    if (followState) {
      const yes = await confirmStore.open({
        title: `Unfollow ${fullName}?`,
        description: 'They won\'t be notified.',
        confirmLabel: 'Unfollow',
        variant: 'destructive',
      });
      if (!yes || !current()) return;
    }
    setActionLoading(true);
    try {
      if (followState) {
        await api.users.unfollowUser(targetId);
        if (!current()) return;
        setFollowState(false);
      } else {
        await api.users.followUser(targetId);
        if (!current()) return;
        setFollowState(true);
        toast.success(`You follow ${firstName}’s public posts.`);
      }
      forgetPerson(targetId);
      loadUserPosts();
    } catch (err: unknown) {
      if (!current()) return;
      console.error('Follow error:', err);
      const status = (err as { statusCode?: number } | null)?.statusCode;
      toast.error(status === 403
        ? 'You can\'t follow this profile.'
        : (followState ? 'Couldn\'t unfollow.' : 'Couldn\'t follow.'));
    } finally {
      if (current()) setActionLoading(false);
    }
  };

  /** "Just follow" in the Connect sheet: true once following. */
  const followFromSheet = async (): Promise<boolean> => {
    if (!currentUser || !profile?.id) return false;
    const current = captureAction();
    const targetId = profile.id;
    try {
      await api.users.followUser(targetId);
      if (!current()) return false;
      setFollowState(true);
      forgetPerson(targetId);
      toast.success(`You follow ${firstName}’s public posts.`);
      return true;
    } catch (err: unknown) {
      if (!current()) return false;
      const status = (err as { statusCode?: number } | null)?.statusCode;
      toast.error(status === 403 ? 'You can\'t follow this profile.' : 'Couldn\'t follow. Try again.');
      return false;
    }
  };

  /** Send request from the Connect sheet, with the note when there is one: true once sent. */
  const sendConnectRequest = async (note: string): Promise<boolean> => {
    if (!currentUser || !profile?.id) return false;
    const current = captureAction();
    const targetId = profile.id;
    setActionLoading(true);
    try {
      await api.relationships.sendRequest(targetId, note || undefined);
      if (!current()) return false;
      setConnectionState('pending_sent');
      forgetPerson(targetId);
      toast.success(`Request sent. ${firstName} approves it first.`);
      return true;
    } catch (err: unknown) {
      if (!current()) return false;
      toast.error(err instanceof Error && err.message ? err.message : 'Couldn’t send your request. Try again.');
      return false;
    } finally {
      if (current()) setActionLoading(false);
    }
  };

  // Connection membership changes which posts and fields the server permits. Drop the previous audience's copy
  // before asking again, including offline.
  const reloadAsNewAudience = async (targetId: string, current: () => boolean) => {
    postsReadGeneration.current++;
    setSourcesRound((n) => n + 1);
    setUserPosts([]);
    setPostsNextCursor(null);
    setProfile(null);
    setLoading(true);
    await queryClient.cancelQueries({ queryKey: queryKeys.personPosts(targetId) });
    queryClient.removeQueries({ queryKey: queryKeys.personPosts(targetId) });
    if (current()) await Promise.all([loadProfile(), loadUserPosts()]);
  };

  /** Requested → withdraw your request, after a confirm. */
  const handleWithdraw = async () => {
    if (!currentUser || !profile?.id) return;
    const targetId = profile.id;
    const current = captureAction();
    const yes = await confirmStore.open({
      title: 'Withdraw your request?',
      description: `${firstName} won’t be told. You can send a new one later.`,
      confirmLabel: 'Withdraw',
      variant: 'destructive',
    });
    if (!yes || !current()) return;
    setActionLoading(true);
    try {
      const sent = await api.relationships.getSentRequests();
      if (!current()) return;
      const request = (sent.requests || []).find((r) => r.addressee?.id === targetId);
      if (request?.id) await api.relationships.disconnect(request.id);
      if (!current()) return;
      setConnectionState('none');
      forgetPerson(targetId);
    } catch (err: unknown) {
      if (current()) toast.error(err instanceof Error && err.message ? err.message : 'Couldn’t withdraw your request. Try again.');
    } finally {
      if (current()) setActionLoading(false);
    }
  };

  /** The request they sent you: Accept, or Not now (it is declined; they can ask again). */
  const answerRequest = async (accept: boolean) => {
    if (!currentUser || !profile?.id) return;
    const targetId = profile.id;
    const current = captureAction();
    setActionLoading(true);
    try {
      const pending = await api.relationships.getPendingRequests();
      if (!current()) return;
      const request = (pending.requests || []).find((r) => r.requester?.id === targetId);
      if (!request?.id) throw new Error('This request is no longer pending.');
      if (accept) await api.relationships.acceptRequest(request.id);
      else await api.relationships.rejectRequest(request.id);
      if (!current()) return;
      setConnectionState(accept ? 'connected' : 'none');
      forgetPerson(targetId);
      if (accept) {
        setSourcesRound((n) => n + 1);
        // A connection sees more: read the profile and posts again as one (the new profile also rereads the
        // relationship, follow included).
        await queryClient.cancelQueries({ queryKey: queryKeys.personPosts(targetId) });
        queryClient.removeQueries({ queryKey: queryKeys.personPosts(targetId) });
        if (current()) await Promise.all([loadProfile(), loadUserPosts(), loadRelationshipStatus()]);
      }
    } catch (err: unknown) {
      if (current()) toast.error(err instanceof Error && err.message ? err.message : 'Couldn’t answer this request. Try again.');
    } finally {
      if (current()) setActionLoading(false);
    }
  };

  /** Connected ▾ → Disconnect, after a confirm; whatever only connections see leaves the page at once. */
  const handleDisconnect = async () => {
    if (!currentUser || !profile?.id) return;
    const targetId = profile.id;
    const current = captureAction();
    const yes = await confirmStore.open({
      title: `Disconnect from ${firstName}?`,
      description: 'You’ll stop seeing each other’s connections-only posts. They aren’t notified. You can reconnect by sending a new request.',
      confirmLabel: 'Disconnect',
      variant: 'destructive',
    });
    if (!yes || !current()) return;
    setActionLoading(true);
    try {
      const connected = await api.relationships.getConnections();
      if (!current()) return;
      const relationship = (connected.relationships || []).find((r) => r.other_user?.id === targetId);
      if (!relationship?.id) throw new Error('You’re no longer connected.');
      await api.relationships.disconnect(relationship.id);
      if (!current()) return;
      setConnectionState('none');
      forgetPerson(targetId);
      await reloadAsNewAudience(targetId, current);
    } catch (err: unknown) {
      if (current()) toast.error(err instanceof Error && err.message ? err.message : 'Couldn’t update this connection. Try again.');
    } finally {
      if (current()) setActionLoading(false);
    }
  };

  // A door's message (P3.3): today's conversation, with the door's sentence in the composer, unsent (`?start=`).
  const openDoorConversation = async (userId: string, start: string | null) => {
    if (pendingMessage.current) return;
    pendingMessage.current = true;
    try {
      await api.chat.createDirectChat(userId);
      router.push(chatFromHere(`/app/chat/conversation/${encodeURIComponent(userId)}${start ? `?start=${encodeURIComponent(start)}` : ''}`));
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.message.trim() : '';
      toast.error(reason || 'Couldn\'t start a conversation. Try again.');
    } finally {
      pendingMessage.current = false;
    }
  };

  const handleMessage = async () => {
    // The public profile can render before the viewer's profile read finishes.
    // The session marker already covers cookie auth; the chat endpoint verifies it.
    if (!getAuthToken()) { router.push(signInHref); return; }
    const recipientId = profile?.id;
    if (!recipientId || pendingMessage.current) return;
    const current = captureAction();
    pendingMessage.current = true;
    try {
      const res = await api.chat.createDirectChat(recipientId) as Record<string, unknown>;
      if (!current()) return;
      const resRoom = res.room as Record<string, unknown> | undefined;
      const roomId = (res.roomId as string) || (resRoom?.id as string);
      if (roomId) {
        router.push(chatFromHere(`/app/chat/conversation/${recipientId}`));
      } else {
        toast.error('Couldn\'t start a conversation. Try again.');
      }
    } catch (err: unknown) {
      if (!current()) return;
      console.error('Failed to create chat:', err);
      // The server's reason (e.g. "You can't message this person", rate limits)
      // instead of a button that silently does nothing.
      const reason = err instanceof Error ? err.message.trim() : '';
      toast.error(reason || 'Couldn\'t start a conversation. Try again.');
    } finally {
      pendingMessage.current = false;
    }
  };

  /**
   * N04 — the personal block contract (`UserBlock`). This is the same
   * endpoint the iOS and Android Block actions call, and the only one
   * `backend/services/blockService.js` reads to refuse direct messages.
   * It is deliberately NOT the trust-graph block
   * (`POST /api/relationships/block-user`), which does not gate messaging.
   * The block is liftable from this profile's menu (Unblock) or Settings -> Blocked Users.
   */
  const handleBlock = async () => {
    if (!currentUser) { router.push('/login'); return; }
    if (pendingBlock.current) return;
    pendingBlock.current = true;
    const current = captureAction();
    const targetId = profile!.id;
    const yes = await confirmStore.open({
      title: 'Block user',
      description:
        `Block ${fullName}? You won't be able to message each other or see ` +
        `each other's posts. They aren't notified, and you can unblock ` +
        `them from Settings.`,
      confirmLabel: 'Block',
      variant: 'destructive',
    });
    if (!current()) return;
    if (!yes) { pendingBlock.current = false; return; }

    setActionLoading(true);
    try {
      const { tasks } = await api.blocks.blockUser(targetId);
      forgetPerson(targetId);
      void offerTaskAfterBlock(tasks).then((task) => { if (task && current()) router.push(task); });
      // Their posts leave every kept Pulse list too, as a mute's do, so going back to the feed doesn't show them.
      void removeUserFromFeedCaches(queryClient, targetId);
      if (!current()) return;
      // Mirrors the native clients: the connection edge drops to `blocked`
      // on the same success, which hides Connect, Message and Follow.
      setConnectionState('blocked');
      setFollowState(false);
      setBlockedByMe(true);
      setConnectOpen(false);
      // Nothing of theirs stays on the page: the posts list empties at once.
      postsReadGeneration.current++;
      setUserPosts([]);
      setPostsNextCursor(null);
      queryClient.removeQueries({ queryKey: queryKeys.personPosts(targetId) });
      setSourcesRound((n) => n + 1);
      toast.success(`${fullName} blocked`);
    } catch (err: unknown) {
      if (!current()) return;
      console.error('Block error:', err);
      toast.error('Couldn\'t block this user');
    } finally {
      if (current()) { pendingBlock.current = false; setActionLoading(false); }
    }
  };

  /** Lifts the viewer's own block, as Settings → Blocked users does, then reads the relationship and posts again. */
  const handleUnblock = async () => {
    if (!currentUser) { router.push('/login'); return; }
    if (pendingBlock.current) return;
    pendingBlock.current = true;
    const current = captureAction();
    const targetId = profile!.id;
    const yes = await confirmStore.open({
      title: 'Unblock user',
      description:
        `Unblock ${fullName}? You'll be able to see each other's posts and message each other again. ` +
        `They aren't notified.`,
      confirmLabel: 'Unblock',
    });
    if (!current()) return;
    if (!yes) { pendingBlock.current = false; return; }

    setActionLoading(true);
    try {
      await api.blocks.unblockUser(targetId);
      forgetPerson(targetId);
      if (!current()) return;
      setBlockedByMe(false);
      setSourcesRound((n) => n + 1);
      toast.success(`${fullName} unblocked`);
      await loadRelationshipStatus();
      loadUserPosts();
    } catch (err: unknown) {
      if (!current()) return;
      console.error('Unblock error:', err);
      toast.error('Couldn\'t unblock this user');
    } finally {
      if (current()) { pendingBlock.current = false; setActionLoading(false); }
    }
  };

  const handleReport = () => {
    if (!currentUser) { router.push('/login'); return; }
    setReportTarget({ id: profile!.id, current: captureAction() });
  };

  const submitReport = async (reason: string, details?: string) => {
    if (!reportTarget?.current()) throw new Error('Session changed');
    try {
      await api.users.reportUser(reportTarget.id, reason, details);
      if (reportTarget.current()) toast.success('Report submitted');
    } catch (error) {
      if (reportTarget.current()) toast.error('Couldn\'t submit your report. Please retry.');
      throw error;
    }
  };

  const handleRequestHire = () => {
    // Launch cut #4 (Open Gigs): "Request / Hire" opens the open-post composer.
    if (!launchFeatures.openGigs) return;
    if (!currentUser) {
      router.push('/login');
      return;
    }
    router.push(`/app/gigs/new?requestFor=${profile!.id}`);
  };

  /** Share or copy the profile link; false when neither worked (the browser refused both). */
  const shareProfileLink = async (linkUsername: string): Promise<boolean> => {
    const shareUrl = buildUserProfileShareUrl(linkUsername);
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({
          title: `${fullName} on Pantopus`,
          text: `Check out ${fullName}'s profile on Pantopus`,
          url: shareUrl,
        });
        return true;
      }
    } catch (err) {
      // Dismissed, or not allowed after the username dialog: copying the link still works.
      if ((err as { name?: string } | null)?.name === 'AbortError') return true;
    }
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
        setShareCopied(true);
        toast.success('Link copied');
        setTimeout(() => setShareCopied(false), 2000);
        return true;
      }
    } catch (err) {
      console.error('Share failed:', err);
    }
    toast.error('Couldn’t share the link. Try again.');
    return false;
  };

  const handleShare = async () => {
    const ownProfile = Boolean(currentUser && profile && currentUser.id === profile.id);
    if (ownProfile && withSources) {
      // A made-up username is never shared: choose one first, then the share sheet opens.
      if (currentUser?.usernameIsGenerated) setUsernamePromptOpen(true);
      else setShareSheetOpen(true);
      return;
    }
    if (ownProfile && shouldAskForUsername(currentUser)) {
      markAskedForUsername(String(currentUser!.id));
      setUsernamePromptOpen(true);
      return;
    }
    // Another person's profile, or your own without the profile sheet: in a chat, or by its link.
    shareStore.open({ kind: 'person', id: String(profile!.id), title: `${fullName} on Pantopus`, url: buildUserProfileShareUrl(username) });
  };

  // Where Sign in and Join bring someone back to: this profile.
  const profilePath = typeof window === 'undefined' ? `/${profileIdentifier}` : window.location.pathname;
  const signInHref = authPageHref('/login', profilePath);

  // Christmas cards (TABCARD 2c): "Send a card" beside Message on another person's page while cards are open and the
  // send flow could pick them. The arrivals read makes the same checks as sending them a card (Send one back asks it too).
  const openCards = useOpenCards({ enabled: mounted && viewerChecked && Boolean(currentUser) });
  const cardPersonId = openCards && profile?.id && currentUser && currentUser.id !== profile.id
    && (profile.accountType ?? profile.account_type) !== 'business' && connectionState !== 'blocked' ? profile.id : null;
  const cardArrivals = useCardArrivals(cardPersonId);

  // ── Loading / Error states ──

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20" role="status">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-600 mx-auto" aria-hidden="true"></div>
          <p className="mt-4 text-app-secondary">Loading profile…</p>
        </div>
      </div>
    );
  }

  if (!profile && loadFailed) {
    return (
      <ErrorState
        title="Couldn't load this profile"
        message="Check your connection and try again."
        onRetry={() => {
          setLoading(true);
          void loadProfile();
        }}
      />
    );
  }

  if (!profile) {
    return (
      <div className="flex items-center justify-center py-20 px-5">
        <div className="text-center">
          <h1 className="text-2xl font-bold text-app mb-2">{profileRestricted ? 'Profile unavailable' : 'Profile not found'}</h1>
          <p className="text-app-secondary mb-4">
            {profileRestricted ? "This profile isn't visible to your account." : "This user doesn't exist or has been removed."}
          </p>
          <button
            onClick={() => router.push('/app')}
            className="bg-primary-600 text-white px-6 py-2 rounded-lg hover:bg-primary-700"
          >
            Back to Home
          </button>
        </div>
      </div>
    );
  }

  // Business profiles get their own dedicated layout
  // The public profile routes send `accountType`.
  if ((profile.accountType ?? profile.account_type) === 'business') {
    return <BusinessPublicProfile username={username} currentUser={viewerChecked ? currentUser : undefined} />;
  }

  // Nothing to keep on screen while this viewer's page is read (or a card or a preview, which are never a stand-in).
  if (sourcesPending && (!standIn || cardView || previewAudience)) {
    return (
      <div className="flex items-center justify-center py-20" role="status">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-600 mx-auto" aria-hidden="true"></div>
          <p className="mt-4 text-app-secondary">Loading profile…</p>
        </div>
      </div>
    );
  }

  // ── Derived state ──

  const isOwnProfile = currentUser?.id === profile.id || currentUser?.username === profile.username;
  const signedIn = mounted && (Boolean(currentUser) || Boolean(getAuthToken()));
  // Who is looking is known: signed out, or the signed-in account has been read.
  const viewerReady = mounted && (!signedIn || viewerChecked);
  const previewing = isOwnProfile && previewAudience !== null;
  const showOwnerOnly = isOwnProfile && !previewing;
  // Anyone with the link: what someone who isn't signed in sees (and your preview of it).
  const anyoneView = mounted && (!signedIn || (previewing && previewAudience === 'anyone'));
  // A preview draws that audience's own read (`?as=`) once it arrives.
  const previewReady = Boolean(previewing && preview && preview.audience === previewAudience && !preview.refused && preview.profile);
  const viewProfile: PublicProfileData = previewReady ? preview.profile : profile;
  // Other people get the name, handle and photo neighbors see from the server. Your own profile shows you the same
  // name and photo (your Local Profile's); your account name appears only in the "stays private" line.
  const lpView = showOwnerOnly ? ownLocalProfile.data : undefined;
  const signedOutCopy = initialProfile && initialProfile.id === profile.id ? initialProfile : null;
  const ownerPhoto = lpView
    ? lpView.profile?.avatarUrl ?? null
    : signedOutCopy?.profile_picture_url || signedOutCopy?.avatar_url || null;
  const shownProfile: PublicProfileData = showOwnerOnly
    ? {
      ...profile,
      name: lpView?.profile?.displayName || readName(signedOutCopy) || readName(profile),
      firstName: null,
      lastName: null,
      profile_picture_url: ownerPhoto,
      avatar_url: ownerPhoto,
      profilePicture: ownerPhoto,
    }
    : viewProfile;
  // Until your Local Profile is read there is no right name to show (and no signed-out copy to borrow it from).
  const ownerNamePending = showOwnerOnly && !lpView && ownLocalProfile.isPending && !signedOutCopy;
  // The server says when the username was made up (user_…, or the pre-October-7 kind built from the email).
  const chosenHandle = shownProfile.usernameIsGenerated ? null : chosenUsername(shownProfile.username);
  const realName = readName(shownProfile);
  const fullName = realName || 'Pantopus member';
  // Other people get no first name, so "Connect with …" uses the name's first word, as the apps do.
  const shownFirstName = realName ? firstWord(realName) : null;
  const firstName = shownFirstName || 'this person';
  const photoUrl = shownProfile.profile_picture_url || shownProfile.avatar_url || shownProfile.profilePicture || null;
  // "Your account name, Rowan Park-Lee, stays private.": only when it differs from the name neighbors see.
  const accountName = lpView?.account?.displayName?.trim() || '';
  const privateAccountName = accountName && accountName !== lpView?.profile?.displayName?.trim() ? accountName : null;

  const residency = viewProfile.residency;
  const verifiedNeighbor = Boolean(residency?.hasHome && residency?.verified);
  // Only a city the read returns (the person's "Who sees your city" setting decides).
  const city = residency?.city || viewProfile.city || null;

  const displayReviewCount = reviewStats.total || profile.review_count || 0;
  const featuredSkills = Array.isArray(viewProfile.skills) ? viewProfile.skills : [];
  const blocked = connectionState === 'blocked';
  // Message is for people you're connected to or share a home with (founder, 2026-12-24), as the server's canMessageUser
  // has it. Until where you stand is read, the page's own view says. Doors the person keeps open still open a chat.
  const canMessage = !blocked && (shownSources?.view === 'household'
    || (connectionKnown ? connectionState === 'connected' : shownSources?.view === 'connection'));
  const canFollow = !blocked && !followUnavailable;

  // Worker history: tasks done, no-shows and late cancels. The score (100 less 15 per no-show and 5 per late
  // cancel) starts at 100, so it only means something once there is history.
  const reliabilityScore = typeof profile.reliability_score === 'number' ? profile.reliability_score : null;
  const workerHistory = (profile.gigs_completed || 0) + (profile.no_show_count || 0) + (profile.late_cancel_count || 0);
  const hasReliabilityHistory = workerHistory > 0;
  const reliabilityLabel = !hasReliabilityHistory
    ? 'New (no history yet)'
    : reliabilityScore != null
      ? (reliabilityScore >= 90 ? 'Highly Reliable' : reliabilityScore >= 75 ? 'Reliable' : 'Needs Consistency')
      : 'No score yet';

  // Work only when there is work to show (or a review for you to write).
  const reviewProps = {
    reviews,
    loading: reviewsLoading && reviews.length === 0,
    stats: reviewStats,
    pendingReview,
    isOwnProfile,
    onReviewSubmitted: () => {
      setPendingReview(null);
      forgetPerson(profile.id);
      void queryClient.invalidateQueries({ queryKey: queryKeys.myPendingReviews() });
      reviewsRequested.current = null;
      loadReviews();
      loadProfile();
    },
  };
  const showWork = (portfolio?.length ?? 0) > 0 || reviews.length > 0 || Boolean(pendingReview && !isOwnProfile)
    || (launchFeatures.openGigs && hasReliabilityHistory);
  // A preview shows that audience's posts; everyone else sees the posts the server gave them.
  const shownPosts = previewing ? preview?.posts ?? [] : userPosts;
  // Your own posts among the listed ones (the rest are posts you reposted).
  const ownListedPosts = userPosts.filter((post) => !post.reposted_at);
  const postsCount = previewing
    ? (shownPosts.length > 0 && shownPosts.length < POSTS_PAGE ? shownPosts.length : null)
    : (!postsHasMore && !postsLoading && !postsFailed && userPosts.length > 0 ? userPosts.length : null);
  const tabOptions: Array<{ key: ProfileTab; label: string; count?: number | null }> = [
    { key: 'posts', label: 'Posts', count: postsCount },
    { key: 'about', label: 'About' },
    ...(showWork ? [{ key: 'work' as const, label: 'Work', count: displayReviewCount > 0 ? displayReviewCount : null }] : []),
    // Launch cut #4 (Open Gigs): the Missions (Gigs) tab is hidden.
    ...(launchFeatures.openGigs ? [{ key: 'missions' as const, label: 'Missions' }] : []),
  ];
  const shownTab: ProfileTab = tabOptions.some((tab) => tab.key === activeTab) ? activeTab : 'posts';
  const moveTab = (event) => {
    const index = tabOptions.findIndex((tab) => tab.key === shownTab);
    let next = -1;
    if (event.key === 'ArrowRight') next = (index + 1) % tabOptions.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabOptions.length) % tabOptions.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabOptions.length - 1;
    if (next < 0) return;
    event.preventDefault();
    setActiveTab(tabOptions[next].key);
    document.getElementById(`${tabsId}-${tabOptions[next].key}-tab`)?.focus();
  };

  if (ownerNamePending) {
    return (
      <div className="flex items-center justify-center py-20" role="status">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-600 mx-auto" aria-hidden="true"></div>
          <p className="mt-4 text-app-secondary">Loading your profile…</p>
        </div>
      </div>
    );
  }

  // ── The card (board 17, `?card=1`) ──

  // A card is a hand-out whose code opens the main link, so it shows what the main link shows, whoever prints it
  // (REVIEWS #5511): yours is read as anyone with your link sees it (the page a signed-out visit drew first, until your
  // own read of it arrives); anyone else's is the signed-out page, never their own richer view. A profile kept to people
  // on Pantopus has no signed-out page: its card is what any signed-in person sees, so only a plain member's own page
  // is one (a connection's or household's is not, and they get the profile instead). The viewer's own read must open
  // (`shownSources`): a block either way gives no card.
  const signedOutCard = isProfilePage(initialPage) ? initialPage : null;
  const othersCard = signedOutCard ?? (shownSources?.view === 'member' ? shownSources : null);
  if (cardView && withSources && shownSources && (isOwnProfile || othersCard)) {
    const ownCard = isOwnProfile ? (ownerCard ?? (signedOutCard ? { round: -1, page: signedOutCard, failed: false } : null)) : null;
    const cardPage = isOwnProfile ? ownCard?.page ?? null : othersCard;
    const handle = cardPage?.header.username || shownSources.header.username || profileIdentifier;
    const shareUrl = (shownSources.actions || []).find((action) => action.kind === 'share' && action.url)?.url;
    const codeUrl = shareUrl || `${APP_WEB_URL}/${encodeURIComponent(handle)}`;
    const cardFirst = cardPage?.header.first_name?.trim() || firstName;
    const back = { href: `/${encodeURIComponent(profileIdentifier)}`, label: isOwnProfile ? 'Your profile' : `${cardFirst}'s profile` };
    const changeIt = (
      <button type="button" onClick={() => setShareSheetOpen(true)} className="font-semibold text-app-link hover:underline">
        Change what it shows
      </button>
    );
    let body;
    if (cardPage) {
      const keptToMembers = isOwnProfile && cardPage.preview_as === 'member';
      body = (
        <ProfileCardPage
          page={cardPage}
          codeUrl={codeUrl}
          back={back}
          title={isOwnProfile ? 'Your card' : `${cardFirst}'s card`}
          note={isOwnProfile ? (
            <p>
              {keptToMembers
                ? 'Your profile is for people on Pantopus, so your card shows what someone signed in sees. Whoever reads the code signs in first. '
                : 'Your card shows what anyone with your link sees. Hand it over, send the link, or print and mail it. '}
              {changeIt}
            </p>
          ) : null}
        />
      );
    } else if (isOwnProfile && !ownCard) {
      body = (
        <div className="py-16 text-center" role="status">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600 mx-auto" aria-hidden="true" />
          <p className="mt-4 text-app-secondary">Loading your card…</p>
        </div>
      );
    } else if (ownCard?.failed) {
      body = (
        <div className="mt-6 rounded-2xl border border-app bg-surface px-5 py-6 text-center" role="alert">
          <h1 className="text-[1.0625rem] leading-[1.375rem] font-semibold text-app">Couldn&apos;t load your card</h1>
          <p className="mt-1.5 text-[0.9375rem] leading-5 text-app-muted">Check your connection and try again.</p>
          <button type="button" onClick={() => setOwnerCardRound((n) => n + 1)} className={`mt-4 ${secondaryButton}`}>Try again</button>
        </div>
      );
    } else {
      // A private profile: the main link opens for nobody else, so a card's code would open nothing.
      body = (
        <div className="mt-6 mx-auto max-w-[28rem] rounded-2xl border border-app bg-surface px-5 py-6 text-center">
          <h1 className="text-[1.0625rem] leading-[1.375rem] font-semibold text-app">Your profile is private</h1>
          <p className="mt-1.5 text-[0.9375rem] leading-5 text-app-muted">
            A card&apos;s code would open nothing for anyone else. A link for one purpose still opens for anyone who has it: make one in Share your profile, then open its card.
          </p>
          <button type="button" onClick={() => setShareSheetOpen(true)} className={`mt-4 ${secondaryButton}`}>Share your profile</button>
        </div>
      );
    }
    return (
      <div className="bg-app min-h-screen">
        <div className="mx-auto w-full max-w-2xl lg:max-w-6xl px-5 lg:px-8 pt-4 pb-10">{body}</div>
        {isOwnProfile ? (
          <ShareSheet
            open={shareSheetOpen}
            onClose={() => setShareSheetOpen(false)}
            name={shownSources.header.name}
            seed={String(profile.id)}
            photoUrl={shownSources.header.portrait_url}
            rings={shownSources.header.rings}
            onSeeAsVisitor={() => { setShareSheetOpen(false); router.push(`/${encodeURIComponent(profileIdentifier)}?preview=anyone`); }}
            onSaveAsPdf={() => { setShareSheetOpen(false); window.setTimeout(() => window.print(), 300); }}
            onSaved={() => setOwnerCardRound((n) => n + 1)}
          />
        ) : null}
      </div>
    );
  }

  // ── Pieces ──

  const iconButton ='w-11 h-11 rounded-full flex items-center justify-center text-app hover-bg-app transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--color-link)]';

  const moreMenuItems = [
    { key: 'share', label: shareCopied ? 'Link copied' : 'Share profile', onSelect: handleShare },
    ...(signedIn && canFollow && !previewing
      ? [{ key: 'follow', label: followState ? `Unfollow ${firstName}` : `Follow ${firstName}’s public posts`, onSelect: handleFollow, disabled: actionLoading }]
      : []),
    ...(signedIn && !previewing
      ? [{ key: 'block', label: blockedByMe ? 'Unblock user' : 'Block user', onSelect: blockedByMe ? handleUnblock : handleBlock, disabled: actionLoading }]
      : []),
    ...(signedIn && !previewing ? [{ key: 'report', label: 'Report profile', onSelect: handleReport }] : []),
    // Launch cut #4 (Open Gigs): "Request / Hire" opens the open-post composer.
    ...(launchFeatures.openGigs && signedIn && !previewing && !blocked
      ? [{ key: 'hire', label: 'Request / Hire', onSelect: handleRequestHire }]
      : []),
  ];

  // Phones: Back and ⋯ (yours: "Your profile" and Share), as the drawings' top bar. /app/profile has no Back, and
  // neither has the profile with sources for someone signed out (board 22): they came by a link, with nowhere to go back to.
  const topRow = previewing ? null : (
    <div className="grid grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] lg:grid-cols-[auto_minmax(0,1fr)_2.75rem] items-center h-12 -mx-2 mb-1">
      {canGoBack && !ownerHome && !(withSources && !signedIn) ? (
        <button type="button" onClick={() => router.back()} aria-label="Back" className={iconButton}>
          <ChevronLeft aria-hidden="true" className="w-[1.625rem] h-[1.625rem]" strokeWidth={2.25} />
        </button>
      ) : <span className="lg:w-0" />}
      {showOwnerOnly ? (
        // Centered over the page on phones, as the drawings' top bar; at the left of the two columns on desktop.
        <p className="text-center lg:text-left lg:px-2 text-[1.0625rem] leading-[1.375rem] font-semibold text-app">Your profile</p>
      ) : <span />}
      {!viewerReady ? <span /> : showOwnerOnly || !signedIn ? (
        <button type="button" onClick={handleShare} aria-label={showOwnerOnly ? 'Share your profile' : 'Share this profile'} className={iconButton}>
          <Share aria-hidden="true" className="w-[1.375rem] h-[1.375rem]" strokeWidth={2} />
        </button>
      ) : (
        <ProfileMenu
          ariaLabel="More: share, follow, block or report"
          menuLabel={`${fullName}: more`}
          trigger={<Ellipsis aria-hidden="true" className="w-6 h-6" strokeWidth={2.5} />}
          triggerClassName={iconButton}
          items={moreMenuItems}
        />
      )}
    </div>
  );

  const audienceInfo = previewing ? ALL_PREVIEW_AUDIENCES.find((a) => a.key === previewAudience) : null;
  const previewBanner = audienceInfo ? (
    <div className="mb-3 -mx-1 rounded-2xl border border-sky-200 bg-sky-50 py-2 pl-3.5 pr-1 flex items-center gap-2.5" role="status">
      <Eye aria-hidden="true" className="w-5 h-5 shrink-0 text-app-link" strokeWidth={2} />
      <div className="min-w-0 flex-1">
        <p className="text-[0.9375rem] leading-5 font-semibold text-app">Previewing as {audienceInfo.label.charAt(0).toLowerCase() + audienceInfo.label.slice(1)}</p>
        <p className="text-[0.8125rem] leading-[1.125rem] text-app-muted">{audienceInfo.detail}</p>
      </div>
      <button type="button" onClick={leaveOwnerPreview} className="min-h-[44px] px-3 text-[1.0625rem] font-semibold text-app-link hover:underline">
        Done
      </button>
    </div>
  ) : null;

  // While a preview loads, or when that audience can't open your profile at all.
  let previewBody = null;
  if (previewing && !previewReady) {
    if (previewFailed) {
      previewBody = (
        <div className="mt-6 rounded-2xl border border-app bg-surface px-5 py-6 text-center" role="alert">
          <h2 className="text-[1.0625rem] leading-[1.375rem] font-semibold text-app">Couldn&apos;t load the preview</h2>
          <p className="mt-1.5 text-[0.9375rem] leading-5 text-app-muted">Check your connection and try again.</p>
          <button type="button" onClick={() => setPreviewAttempt((n) => n + 1)} className={`mt-4 ${secondaryButton}`}>Try again</button>
        </div>
      );
    } else if (preview?.refused && preview.audience === previewAudience) {
      previewBody = (
        <div className="mt-6 rounded-2xl border border-app bg-surface px-5 py-6 text-center">
          <span aria-hidden="true" className="mx-auto w-12 h-12 rounded-full bg-app-surface-sunken text-app-secondary flex items-center justify-center">
            <Lock className="w-[1.375rem] h-[1.375rem]" />
          </span>
          <h2 className="mt-3 text-[1.0625rem] leading-[1.375rem] font-semibold text-app">They can&apos;t open your profile</h2>
          <p className="mt-1.5 mx-auto max-w-[22rem] text-[0.9375rem] leading-5 text-app-muted">
            {audienceInfo?.label} {audienceInfo?.label?.startsWith('Someone') ? 'sees' : 'see'} a page saying your profile is private, because of who can find you in your privacy settings.
          </p>
          <button type="button" onClick={() => router.push('/app/profile/settings/privacy')} className={`mt-4 ${secondaryButton}`}>
            Privacy settings
          </button>
        </div>
      );
    } else {
      previewBody = (
        <div className="py-16 text-center" role="status">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600 mx-auto" aria-hidden="true" />
          <p className="mt-4 text-app-secondary">Loading the preview…</p>
        </div>
      );
    }
  }

  let actions = null;
  if (!viewerReady) {
    // Holds the buttons' place until the viewer is known.
    actions = <div aria-hidden="true" className="mt-[1.125rem] min-h-[3rem]" />;
  } else if (showOwnerOnly) {
    // Your own profile never offers Message or Connect; Edit profile and Preview as are first.
    actions = (
      <div className={`mt-[1.125rem] ${buttonRow}`}>
        {/* Phones: the two share one row (the profile with sources' hero), a little narrower so "Preview as" fits. */}
        <button type="button" onClick={() => router.push('/app/profile/edit')} className={withSources ? `${primaryButton} max-lg:px-3 max-lg:gap-1.5` : primaryButton}>
          <Pencil aria-hidden="true" className="w-[1.125rem] h-[1.125rem] shrink-0" strokeWidth={2.25} />
          Edit profile
        </button>
        <button type="button" onClick={() => setPreviewSheetOpen(true)} aria-haspopup="dialog" className={withSources ? `${secondaryButton} max-lg:px-3 max-lg:gap-1.5` : secondaryButton}>
          <Eye aria-hidden="true" className="w-[1.1875rem] h-[1.1875rem] shrink-0" strokeWidth={2.25} />
          Preview as
          <ChevronDown aria-hidden="true" className="w-[0.9375rem] h-[0.9375rem] shrink-0" strokeWidth={2.5} />
        </button>
        {withSources ? (
          // Phones: Edit profile and Preview as only; Share is the top row's (the profile with sources' hero, spec 5).
          <button type="button" onClick={() => void handleShare()} aria-haspopup="dialog" className={`${secondaryButton} max-lg:hidden`}>
            <Share aria-hidden="true" className="w-[1.1875rem] h-[1.1875rem] shrink-0" strokeWidth={2.25} />
            Share
          </button>
        ) : null}
      </div>
    );
  } else if (anyoneView) {
    actions = (
      <div className="mt-[1.125rem] flex">
        <button
          type="button"
          onClick={() => router.push(authPageHref('/register', profilePath))}
          disabled={previewing}
          className={`flex-1 ${primaryButton}`}
        >
          <UserPlus aria-hidden="true" className="w-[1.1875rem] h-[1.1875rem] shrink-0" strokeWidth={2.25} />
          Join Pantopus to connect with {firstName}
        </button>
      </div>
    );
  } else {
    actions = (
      <RelationshipActions
        name={fullName}
        // A preview shows the buttons that audience sees: your connections see Message and Connected.
        relationship={previewing ? (previewAudience === 'connections' ? 'connected' : 'none') : connectionState}
        relationshipKnown={previewing || connectionKnown}
        relationshipFailed={!previewing && connectionFailed}
        canMessage={previewing ? previewAudience === 'connections' : canMessage}
        busy={actionLoading}
        inert={previewing}
        onConnect={() => setConnectOpen(true)}
        onWithdraw={handleWithdraw}
        onAccept={() => void answerRequest(true)}
        onDecline={() => void answerRequest(false)}
        onDisconnect={handleDisconnect}
        onMessage={handleMessage}
        // The send flow opens at Pick a card with them already chosen, as Send one back does.
        onSendCard={!previewing && cardPersonId && cardArrivals.isSuccess
          ? () => router.push(sendOneBackPath({ userId: cardPersonId, name: fullName }))
          : undefined}
      />
    );
  }

  // Tips only you see, at most two at a time (a photo, a tagline, what you help with).
  const ownerTips = showOwnerOnly ? [
    !photoUrl && {
      key: 'photo', icon: <Camera className="w-5 h-5" />, title: 'Add a photo',
      detail: 'Your initials show until you do. Only you see this tip.',
      onOpen: () => router.push('/app/profile/edit#photo'),
    },
    !shownProfile.tagline && {
      key: 'tagline', icon: <PenLine className="w-5 h-5" />, title: 'Write a tagline',
      detail: 'One line about you, in bold under your name. Only you see this tip.',
      onOpen: () => router.push('/app/profile/edit#tagline'),
    },
    featuredSkills.length === 0 && {
      key: 'skills', icon: <HandHeart className="w-5 h-5" />, title: 'Add what you help with',
      detail: 'People who need a hand can find you. Only you see this tip.',
      onOpen: () => router.push('/app/profile/edit#helps-with'),
    },
    !(Array.isArray(shownProfile.prompts) && shownProfile.prompts.length > 0) && {
      key: 'prompt', icon: <MessageSquareQuote className="w-5 h-5" />, title: 'Answer a prompt',
      detail: 'Give people an easy way to start a conversation. Only you see this tip.',
      onOpen: () => router.push('/app/profile/edit#prompts'),
    },
    // Reposts can't be pinned: the tip is for a person with a post of their own.
    ownPinned.status === 'success' && (ownPinned.data?.posts ?? []).length === 0 && ownListedPosts.length > 0 && {
      key: 'pin', icon: <Pin className="w-5 h-5" />, title: 'Pin a post',
      detail: 'Keep up to 3 posts at the top of your profile, from a post’s ⋯ menu. Only you see this tip.',
      onOpen: () => router.push('/app/my-pulse'),
    },
  ].filter(Boolean) : [];

  const ownerPostsLink = showOwnerOnly && userPosts.length > 0 ? (
    <button type="button" onClick={() => router.push('/app/my-pulse')} className={`mt-3 w-full ${secondaryButton} !text-app-link`}>
      {postsHasMore ? 'See all your posts' : ownListedPosts.length > 2 ? `See all ${ownListedPosts.length} posts` : 'Manage your posts'}
    </button>
  ) : null;

  const tabs = (
    <section aria-label={`${fullName}’s posts and details`} className="min-w-0">
      <div role="tablist" aria-label="Profile" className="flex gap-7 border-b border-app overflow-x-auto">
        {tabOptions.map((tab) => (
          <TabButton
            key={tab.key}
            id={`${tabsId}-${tab.key}-tab`}
            controls={`${tabsId}-${tab.key}-panel`}
            label={tab.label}
            count={tab.count}
            active={shownTab === tab.key}
            onClick={() => setActiveTab(tab.key)}
            onKeyDown={moveTab}
          />
        ))}
      </div>
      <div
        role="tabpanel"
        id={`${tabsId}-${shownTab}-panel`}
        aria-labelledby={`${tabsId}-${shownTab}-tab`}
        className="pt-3 pb-10"
      >
        {shownTab === 'posts' && (
          // A preview's posts are the audience's view to look at, not to act on.
          <div inert={previewing || undefined}>
            <PostsTab
              posts={showOwnerOnly ? userPosts.slice(0, 2) : shownPosts}
              onPostsChange={(update) => {
                if (previewing) return;
                setUserPosts(update);
                // The next opening reads the list again rather than showing the old counts.
                void queryClient.invalidateQueries({ queryKey: queryKeys.personPosts(profile.id) });
              }}
              loading={!previewing && postsLoading}
              failed={previewing ? Boolean(preview?.postsFailed) : postsFailed}
              onRetry={previewing ? () => setPreviewAttempt((n) => n + 1) : () => void loadUserPosts()}
              blocked={!previewing && blocked}
              firstName={shownFirstName}
              currentUserId={previewing ? undefined : currentUser?.id}
              justJoined={joinedRecently(profile.created_at || profile.createdAt)}
              onSayHi={viewerReady && !isOwnProfile && canMessage ? handleMessage : undefined}
              isOwner={showOwnerOnly}
              authorColorSeed={profile.id}
            />
            {ownerPostsLink}
            {!isOwnProfile && postsHasMore && userPosts.length > 0 && !blocked && (
              <button
                type="button"
                onClick={() => void loadMorePosts()}
                disabled={postsMoreLoading}
                className={`mt-3 w-full ${secondaryButton}`}
              >
                {postsMoreLoading ? 'Loading…' : 'Show more posts'}
              </button>
            )}
          </div>
        )}
        {shownTab === 'about' && (
          <div className="pt-3">
            <AboutTab
              firstName={firstName.charAt(0).toUpperCase() + firstName.slice(1)}
              skills={featuredSkills}
              verifiedNeighbor={verifiedNeighbor}
              city={city}
              emailConfirmed={Boolean(viewProfile.verified)}
              socialLinks={viewProfile.socialLinks || viewProfile.social_links || null}
              // Only what the person chose to show: your own read carries your email and phone either way.
              contact={{
                email: (viewProfile.showEmail ?? viewProfile.show_email) ? viewProfile.email : null,
                phone: (viewProfile.showPhone ?? viewProfile.show_phone) ? (viewProfile.phoneNumber || viewProfile.phone_number) : null,
              }}
              onSkill={launchFeatures.openGigs && !isOwnProfile ? handleRequestHire : undefined}
            >
              {hasContributions(viewProfile.contributions) ? (
                <AroundTheNeighborhood firstName={firstName} contributions={viewProfile.contributions} />
              ) : null}
            </AboutTab>
          </div>
        )}
        {shownTab === 'work' && (
          <div className="pt-3" inert={previewing || undefined}>
            <WorkTab
              portfolio={portfolio || []}
              reviews={reviewProps}
              before={launchFeatures.openGigs && hasReliabilityHistory ? (
                <ReliabilityPanel profile={profile} reliabilityLabel={reliabilityLabel} reliabilityScore={reliabilityScore} />
              ) : null}
            />
          </div>
        )}
        {shownTab === 'missions' && (
          <div className="pt-3">
            <MissionsTab
              gigs={userGigs}
              loading={gigsLoading}
              completedCount={profile.gigs_completed || 0}
              postedCount={profile.gigs_posted || 0}
            />
          </div>
        )}
      </div>
    </section>
  );

  // The profile with sources: the server's page for this viewer (or, in Preview as, that audience's page), with today's
  // buttons, sheets and owner sections around it.
  const sourcesPage = previewing ? (previewReady ? preview?.page ?? null : null) : shownSources ?? standIn;
  const sourcesContent = sourcesPage ? (
    <SourcesProfile
      page={sourcesPage}
      viewerId={previewing ? '' : String(currentUser?.id ?? '')}
      actions={actions}
      afterHeader={showOwnerOnly && ownerTips.length > 0 ? <OwnerTips accountId={profile.id} tips={ownerTips} /> : !previewing && pendingReview && !isOwnProfile ? (
        // Today's Work tab offered the review you owe this person; the profile with sources keeps that way in.
        <button
          type="button"
          onClick={() => router.push(`/app/gigs/${encodeURIComponent(pendingReview.gig_id)}/review`)}
          className="rounded-[1.25rem] border border-app bg-surface px-4 py-3 min-h-[3rem] flex items-center gap-3 text-left hover-bg-app"
        >
          <PenLine aria-hidden="true" className="w-5 h-5 shrink-0 text-app-link" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm leading-5 font-semibold text-app">Review {firstName}</span>
            <span className="block text-xs leading-4 text-app-muted [overflow-wrap:anywhere]">For {pendingReview.gig_title}</span>
          </span>
        </button>
      ) : null}
      afterPage={(
        <>
          {/* Pulse, reinvented: the cabinet (CONTRACT 9d), only while the switch is on and the server lets this reader see it */}
          <Cabinet personId={String(profile.id)} viewerId={currentUser?.id ? String(currentUser.id) : null} own={Boolean(isOwnProfile)} enabled={Boolean(viewerReady && signedIn && profile.id && !blocked && !previewing)} />
          {showOwnerOnly ? (
            <div className="mt-7 flex flex-col gap-7 pb-4">
              <MonthLine />
              <AccountSection />
            </div>
          ) : null}
        </>
      )}
      postsReadable={Boolean(mounted && viewerReady && signedIn && !anyoneView && !blocked)}
      previewAs={previewing ? PREVIEW_VIEW[previewAudience!] : null}
      signedOut={anyoneView}
      onJoin={() => router.push(authPageHref('/register', profilePath))}
      onReport={isOwnProfile && !previewing ? null : handleReport}
      onChanged={isOwnProfile && !previewing ? refreshSources : null}
      onReread={previewing ? null : refreshSources}
      ready={mounted && !sourcesPending}
      onShare={showOwnerOnly ? () => void handleShare() : null}
      viewerFace={currentUser && !previewing ? {
        name: currentUser.name || [currentUser.firstName, currentUser.lastName].filter(Boolean).join(' ') || currentUser.username || 'You',
        portraitUrl: currentUser.profile_picture_url || currentUser.avatar_url || null,
        seed: String(currentUser.id),
      } : null}
      onDoor={(door) => {
        // Doors (P3.3): a signed-out visitor signs in first, then comes back to this profile. A message door opens
        // today's conversation with its sentence in the composer, unsent; Send a card opens the card flow for them.
        if (!getAuthToken()) { router.push(signInHref); return; }
        const link = ('link' in door ? door.link : null) as { kind?: string; user_id?: string; text?: string; name?: string } | null;
        if (link?.kind === 'message' && link.user_id) { void openDoorConversation(link.user_id, link.text ?? null); return; }
        if (door.key === 'send_card') {
          const to = link?.user_id || (cardArrivals.isSuccess ? cardPersonId : null);
          if (to) router.push(sendOneBackPath({ userId: to, name: link?.name || fullName }));
        }
      }}
      onConnect={() => {
        if (!getAuthToken()) { router.push(signInHref); return; }
        if (connectionKnown && connectionState === 'none') setConnectOpen(true);
      }}
    />
  ) : null;

  // ── Render ──

  return (
    <div className="bg-app min-h-screen">
      <ReportModal
        key={`${profileIdentifier}:${actionGeneration.current}`}
        open={!!reportTarget && reportTarget.current()}
        onClose={() => setReportTarget(null)}
        onSubmit={submitReport}
        entityType="user"
      />
      <div className="mx-auto w-full max-w-2xl lg:max-w-6xl px-5 lg:px-8 pt-2 pb-8">
        {topRow}
        {previewBanner}
        {sourcesFailed && standIn && !previewing ? (
          <div role="status" className="mb-3 rounded-2xl border border-app bg-surface py-2 pl-4 pr-1.5 flex items-center gap-3">
            <p className="min-w-0 flex-1 text-[0.8125rem] leading-[1.125rem] text-app-secondary">
              {isOwnProfile ? 'Couldn’t load your own view of this page.' : 'Couldn’t load everything you can see here.'}
            </p>
            <button type="button" onClick={() => setSourcesRound((n) => n + 1)} className="min-h-[2.75rem] px-3 text-[0.9375rem] font-semibold text-app-link hover:underline">Try again</button>
          </div>
        ) : null}
        {previewBody ?? sourcesContent ?? (
          // Phones: one column in the drawings' order. Desktop: who they are and how to say hi on the left, what
          // they share on the right.
          <div className="lg:grid lg:grid-cols-[minmax(0,23rem)_minmax(0,1fr)] lg:gap-x-12 xl:gap-x-16 lg:items-start">
            <div className="min-w-0 lg:pt-2">
              <ProfileHeader
                name={fullName}
                hasName={Boolean(realName)}
                handle={chosenHandle}
                photoUrl={photoUrl}
                colorSeed={profile.id}
                verifiedNeighbor={verifiedNeighbor}
                city={city}
                joinedAt={profile.created_at || profile.createdAt}
                tagline={shownProfile.tagline}
                bio={shownProfile.bio}
                ownerNote={privateAccountName ? (
                  <p className="mt-2 flex items-start gap-1.5 text-[0.8125rem] leading-[1.125rem] text-app-muted">
                    <Lock aria-hidden="true" className="mt-0.5 w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                    <span>Your account name, {privateAccountName}, stays private.</span>
                  </p>
                ) : null}
              >
                {actions}
                {showOwnerOnly && <OwnerTips accountId={profile.id} tips={ownerTips} />}
              </ProfileHeader>
              <YouAndSection
                personId={String(profile.id)}
                viewerId={String(currentUser?.id ?? '')}
                firstName={firstName}
                // A signed-in visitor once who's looking is known: never your own profile, a preview or a block.
                enabled={Boolean(viewerReady && signedIn && currentUser?.id && profile.id && !isOwnProfile && !blocked)}
              />
              <GetToKnowSection
                firstName={firstName}
                prompts={viewProfile.prompts}
                editHref={showOwnerOnly ? '/app/profile/edit#prompts' : null}
              />
              {/* Pulse, reinvented: the cabinet (CONTRACT 9d), only while the switch is on and the server lets this reader see it */}
              <Cabinet personId={String(profile.id)} viewerId={currentUser?.id ? String(currentUser.id) : null} own={Boolean(isOwnProfile)} enabled={Boolean(viewerReady && signedIn && profile.id && !blocked && !previewing)} />
            </div>
            <div className="min-w-0 mt-7 lg:mt-0">
              <PinnedPostsRow
                personId={String(profile.id)}
                // Signed in and allowed to see their posts; a preview reads as its audience (the "anyone" one has none).
                enabled={Boolean(mounted && viewerReady && signedIn && profile.id && !anyoneView && !blocked
                  && (!previewing || previewReady))}
                audience={previewing && previewAudience !== 'anyone' ? oldAudience(previewAudience) : null}
                editHref={showOwnerOnly ? '/app/profile/edit#pinned' : null}
                inert={previewing}
              />
              {!mounted ? (
                <div aria-hidden="true" className="h-11 border-b border-app" />
              ) : anyoneView ? (
                <PostsTab
                  posts={[]}
                  onPostsChange={() => {}}
                  loading={false}
                  firstName={shownFirstName}
                  signedOut
                  onSignIn={previewing ? undefined : () => router.push(signInHref)}
                />
              ) : tabs}
              {showOwnerOnly && (
                <div className="flex flex-col gap-7 pb-4">
                  <MonthLine />
                  <AccountSection saved />
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <PreviewAsSheet
        open={previewSheetOpen && showOwnerOnly}
        onClose={() => setPreviewSheetOpen(false)}
        onPick={startPreview}
        distances={Boolean(withSources && (shownSources?.actions || []).some((action) => action.kind === 'preview_as' && (action.views || []).includes('world')))}
      />

      <ConnectSheet
        open={connectOpen && !previewing && connectionState === 'none'}
        onClose={() => setConnectOpen(false)}
        name={fullName}
        firstName={firstName}
        photoUrl={photoUrl}
        colorSeed={profile.id}
        following={followState}
        canFollow={canFollow}
        onSend={sendConnectRequest}
        onFollow={followFromSheet}
      />

      {withSources && showOwnerOnly && shownSources ? (
        <ShareSheet
          open={shareSheetOpen}
          onClose={() => setShareSheetOpen(false)}
          name={shownSources.header.name}
          seed={String(profile.id)}
          photoUrl={shownSources.header.portrait_url}
          rings={shownSources.header.rings}
          onSeeAsVisitor={() => { setShareSheetOpen(false); startPreview('anyone'); }}
          onSaveAsPdf={() => { setShareSheetOpen(false); setPrintWhenReady(true); startPreview('anyone'); }}
          cardHref={`/${encodeURIComponent(shownSources.header.username || profileIdentifier)}?card=1`}
          onPreviewAs={(audience) => { setShareSheetOpen(false); if (audience in PREVIEW_VIEW) startPreview(audience as PreviewAudience); }}
        />
      ) : null}

      {usernamePromptOpen && currentUser && (
        <UsernamePrompt
          open
          currentUsername={currentUser.username}
          required={withSources}
          onShareAsIs={() => {
            setUsernamePromptOpen(false);
            if (!withSources) void shareProfileLink(username);
          }}
          onSaved={(saved) => {
            setUsernamePromptOpen(false);
            setCurrentUser((prev) => (prev ? { ...prev, ...saved } : saved));
            // The old address no longer opens this profile.
            router.replace(`/u/${encodeURIComponent(saved.username)}`);
            if (withSources) {
              toast.success(`Your username is @${saved.username}.`);
              setShareSheetOpen(true);
              return;
            }
            void shareProfileLink(saved.username).then((shared) => {
              // Sharing right after the dialog can be refused; the new link is still worth knowing.
              if (shared) toast.success(`Your username is @${saved.username}.`);
              else toast.success(`Your username is @${saved.username}. Your link: ${buildUserProfileShareUrl(saved.username).replace(/^https?:\/\//, '')}`);
            });
          }}
        />
      )}
    </div>
  );
}
