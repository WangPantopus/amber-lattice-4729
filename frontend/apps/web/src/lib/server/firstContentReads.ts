// Server only: each tab's first content (lib/firstContent.ts), as the cache entries
// its screen's own queries would hold after their first reads: the same keys, the
// same shapes, the same copy rules (founder decision 3: a copy that may not show
// before its re-check is left to the browser, as its own first read's answer).
import { cache } from 'react';
import type { DehydratedState } from '@tanstack/query-core';
import type { AroundYou, HubPayload, MyHome } from '@pantopus/api';
import type { PrimaryHome } from '@pantopus/api/endpoints/homes';
import type { HubToday, PlaceIntelligence, UnifiedConversationItem } from '@pantopus/types';
import { isHubTodayPayload } from '@pantopus/api/endpoints/hub';
import type { OpenReads } from '@/lib/firstContent';
import { queryKeys } from '@/lib/query-keys';
import { CONVERSATIONS_LIMIT, compareConversationTime } from '@/lib/conversationOrder';
import { FEED_PAGE_SIZE, buildFeedKey, feedLocationKey } from '@/lib/feedKeys';
import { placeCopyGate, primaryHomeOf, showsHomeCopy, showsMyHomesCopy, showsPrimaryCopy } from '@/lib/householdCopyRules';
import { FirstContentEntries, firstContentSession, leaveToBrowser, openReads, readAsVisitor, settled, type FirstContentSession } from './firstContent';

type MyHomesReply = { homes: MyHome[]; primary_home?: PrimaryHome | null };

/** How long Today's first content waits for Around you once the briefing is in: a slower answer is the browser's. */
const AROUND_GRACE_MS = 250;
type ConversationsPage = {
  conversations: UnifiedConversationItem[];
  total: number;
  totalUnread: number;
  totalUnmutedUnread?: number;
  totalMessages: number;
  hasMore: boolean;
  nextCursor: string | null;
};

/**
 * Your homes and primary home, as lib/myHomes.ts and lib/primaryHome.ts keep them,
 * and the home Place opens on (PlaceDashboard: the primary home, else your private setup).
 */
function setHomes(session: FirstContentSession, entries: FirstContentEntries, reply: MyHomesReply | undefined): { homeId: string | null; homes: MyHome[] | null } {
  if (!reply || !Array.isArray(reply.homes)) return { homeId: null, homes: null };
  const at = Date.now();
  const homes = showsMyHomesCopy(reply) ? reply.homes : null;
  if (homes) entries.set(queryKeys.placeMyHomes(), reply, at);
  else leaveToBrowser(session, '/api/homes/my-homes');
  // Older servers omit primary_home; their primary home is the browser's to read.
  let primary: { home: PrimaryHome | null } | null = null;
  const picked = primaryHomeOf(reply);
  if (picked !== undefined && showsPrimaryCopy({ home: picked })) {
    primary = { home: picked };
    entries.set(queryKeys.placePrimaryHome(), primary, at);
  }
  const privateSetupId = homes?.find((home) => home.access_kind === 'private_setup')?.id ?? null;
  return { homeId: primary?.home?.id ?? privateSetupId, homes };
}

/** Place (/app/place): the setup checklist, your homes and the open home's PlaceIntelligence. */
export async function placeFirstContent(session: FirstContentSession): Promise<DehydratedState | null> {
  const entries = new FirstContentEntries();
  // Beside the homes and the place, never ahead of them: the hub is the slowest of the three.
  const hubRead = settled(readAsVisitor<HubPayload>(session, '/api/hub'));
  const homesReply = await settled(readAsVisitor<MyHomesReply>(session, '/api/homes/my-homes'));
  const { homeId, homes } = setHomes(session, entries, homesReply);
  if (homeId) {
    const home = homes?.find((candidate) => candidate.id === homeId);
    // Only a household's copy may show before its re-check (lib/householdCopyRules.ts).
    if (home && showsHomeCopy(home)) {
      const intelligence = await settled(readAsVisitor<PlaceIntelligence>(session, `/api/homes/${encodeURIComponent(homeId)}/intelligence`, { ballot: 1, vocabulary: '2' }));
      if (intelligence && placeCopyGate(home)(intelligence)) entries.set(queryKeys.placeIntelligence(homeId), intelligence);
    }
  }
  entries.set(['hub', 'setup'], await hubRead);
  return entries.dehydrate();
}

/**
 * Today (/app/today): the briefing, your homes for its ballot card, Around you for the briefing's place, so the
 * At home | Around you switch is in the first paint instead of pushing the page down once the browser's read answers,
 * and your main home's PlaceIntelligence, whose day At home shows too (one Today, 2026-12-03), read as soon as the
 * homes answer, beside the briefing.
 */
export async function todayFirstContent(session: FirstContentSession): Promise<DehydratedState | null> {
  const entries = new FirstContentEntries();
  const aroundRead = settled(readAsVisitor<AroundYou>(session, '/api/hub/today/around'));
  const homesRead = settled(readAsVisitor<MyHomesReply>(session, '/api/homes/my-homes'));
  const placeRead = homesRead.then(async (reply) => {
    const homeId = (reply && primaryHomeOf(reply)?.id) ?? null;
    const home = homeId ? reply?.homes?.find((candidate) => candidate.id === homeId) : undefined;
    // Only a household's copy may show before its re-check (lib/householdCopyRules.ts), as on Place.
    if (!homeId || !home || !showsHomeCopy(home)) return null;
    const intelligence = await settled(readAsVisitor<PlaceIntelligence>(session, `/api/homes/${encodeURIComponent(homeId)}/intelligence`, { ballot: 1, vocabulary: '2' }));
    return intelligence && placeCopyGate(home)(intelligence) ? { homeId, intelligence } : null;
  });
  const [today, homesReply] = await Promise.all([
    settled(readAsVisitor<HubToday | { today: null; error?: string }>(session, '/api/hub/today')),
    homesRead,
  ]);
  // Around you and the home's day never hold the briefing back for long.
  const grace = () => new Promise<undefined>((resolve) => { setTimeout(resolve, AROUND_GRACE_MS); });
  const [around, place] = await Promise.all([Promise.race([aroundRead, grace()]), Promise.race([placeRead, grace()])]);
  // As api.hub.getHubToday: a briefing, or null for none; a reply that says it failed is the browser's to retry.
  if (today !== undefined && !(today as { error?: unknown } | null)?.error) {
    entries.set(queryKeys.hubToday(), isHubTodayPayload(today) ? today : null);
  }
  const { homes } = setHomes(session, entries, homesReply);
  // The home's day goes with a briefing about that home (the page reads it only then).
  const homesDay = !!place && isHubTodayPayload(today) && today.location?.source === 'primary_home';
  if (place && homesDay) entries.set(queryKeys.placeIntelligence(place.homeId), place.intelligence);
  // The page asks for it itself once a briefing that comes later says so, and where no homes list says whose copy it is
  // (gatedStaleTime).
  if (place && (!homesDay || !homes)) leaveToBrowser(session, `/api/homes/${place.homeId}/intelligence?ballot=1&vocabulary=2`);
  // The hub's place, as lib/aroundYou.ts keys it (an area view reads its own in the browser).
  if (around && typeof around.available === 'boolean' && Array.isArray(around.sections)) {
    entries.set(queryKeys.aroundYou(null, null, null), around);
  }
  return entries.dehydrate();
}

/** Messages (/app/chat): the inbox's first page, as lib/conversations.ts keeps it. */
export async function messagesFirstContent(session: FirstContentSession): Promise<DehydratedState | null> {
  const entries = new FirstContentEntries();
  const page = await settled(readAsVisitor<ConversationsPage>(session, '/api/chat/unified-conversations', { limit: CONVERSATIONS_LIMIT }));
  if (page && Array.isArray(page.conversations)) {
    const conversations = [...page.conversations].sort((a, b) => compareConversationTime(b.last_message_at, a.last_message_at));
    entries.set(queryKeys.conversations(), { ...page, conversations, refreshId: crypto.randomUUID() });
  }
  return entries.dehydrate();
}

type ResolvedArea = { viewingLocation: { latitude?: number | null; longitude?: number | null; radiusMiles?: number | null } | null };

/**
 * Pulse (/app/feed): your viewing area (hooks/useAreaPicker.ts), its Place feed's first page
 * (hooks/useFeedData.ts), your feed preferences and whether you may post there.
 */
export async function pulseFirstContent(session: FirstContentSession): Promise<DehydratedState | null> {
  const entries = new FirstContentEntries();
  const [area, preferences] = await Promise.all([
    settled(readAsVisitor<ResolvedArea>(session, '/api/location/resolve')),
    settled(readAsVisitor<{ preferences?: unknown }>(session, '/api/posts/feed-preferences')),
  ]);
  if (preferences?.preferences !== undefined) entries.set(queryKeys.feedPreferences(), preferences.preferences);
  if (area) entries.set(queryKeys.viewingArea(), area);
  const at = area?.viewingLocation;
  if (at?.latitude == null || at.longitude == null) return entries.dehydrate();
  const { latitude, longitude } = at;
  const radiusMiles = at.radiusMiles ?? null;
  const [page, eligibility] = await Promise.all([
    settled(readAsVisitor<unknown>(session, '/api/posts/feed', { surface: 'place', limit: FEED_PAGE_SIZE, latitude, longitude, radiusMiles: radiusMiles ?? 100 })),
    settled(readAsVisitor<{ eligible: boolean; reason?: string | null }>(session, '/api/posts/place-eligibility', { latitude, longitude })),
  ]);
  if (page !== undefined) {
    const key = buildFeedKey('place', 'all', feedLocationKey('place', latitude, longitude, radiusMiles), null, 'for_you', null);
    entries.set(key, { pages: [page], pageParams: [null] });
  }
  // The feed shows this one and checks again (hooks/useFeedData.ts): that check is this read.
  if (eligibility) {
    entries.set(['posts', 'place-eligibility', latitude, longitude], { eligible: eligibility.eligible, reason: eligibility.reason || null });
    leaveToBrowser(session, `/api/posts/place-eligibility?latitude=${latitude}&longitude=${longitude}`);
  }
  return entries.dehydrate();
}

const TAB_READS: Record<string, (session: FirstContentSession) => Promise<DehydratedState | null>> = {
  '/app/place': placeFirstContent,
  '/app/today': todayFirstContent,
  '/app/chat': messagesFirstContent,
  '/app/feed': pulseFirstContent,
};

/** Messages takes its history fence before it asks (lib/conversations.ts), so its read can't be one made here. */
const ASKS_ITSELF = '/app/chat';

export type TabFirstContent = { state: DehydratedState | null; open: OpenReads | null; tag: string };

/**
 * A tab document's first content, read once per request (React cache): the tab's page
 * renders its screen from it, outside every Suspense boundary, so the screen goes out
 * with the frame (components/first-content/FirstContent.tsx).
 */
export const tabFirstContent = cache(async (route: string): Promise<TabFirstContent | null> => {
  const session = await firstContentSession(route !== ASKS_ITSELF);
  const read = TAB_READS[route];
  if (!session || !read) return null;
  const state = await read(session).catch(() => null);
  return { state, open: openReads(session), tag: session.tag };
});
