'use client';

// The simpler Today (founder, 2026-12-24) behind one switch, `taken_care_of`: the Ask bar, one thing at a time in
// "Needs you", and the pages Taken care of and What Pantopus remembers. It is read as `pulse_reinvented` is: from the
// server, again when the window gets focus and once a minute. Off is the website as it was.

import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { featureFlags, getAuthToken } from '@pantopus/api';
import { useMe } from '@/lib/me';
import { useHydrated } from '@/hooks/useHydrated';
import { launchFeatures } from '@/lib/featureFlags';

export const TAKEN_CARE_OF_PATH = '/app/taken-care-of';
export const NEEDS_YOU_PATH = '/app/today/needs-you';
export const MEMORY_PATH = '/app/settings/memory';
export const WEEK_PATH = '/app/today/week';
/** A table asked for at a café, by its request. */
export const TABLES_PATH = '/app/tables';
/** Home while they are away (contract 16). The address stays in a shared computer's history, so it says nothing of that. */
export const AWAY_PATH = '/app/at-home';
/** The café's side of them. */
export const cafeTablesPath = (businessId: string) => `/app/businesses/${businessId}/tables`;

/** The account the switch was last on for, on this device: its Today starts on the new screen instead of changing to it. */
export const TAKEN_CARE_OF_KEPT = 'pantopus.takenCareOf';

/** The same for `finding_things`. */
const FINDING_THINGS_KEPT = 'pantopus.findingThings';
/** And for `your_week`. */
const YOUR_WEEK_KEPT = 'pantopus.yourWeek';
/** And for `plan_messages`. */
const PLAN_MESSAGES_KEPT = 'pantopus.planMessages';
/** And for `home_while_away`: only whether the door is there, never whether they are away. */
const HOME_AWAY_KEPT = 'pantopus.homeWhileAway';
/** And for `table_requests`. */
const TABLE_REQUESTS_KEPT = 'pantopus.tableRequests';
/** And for `group_chats`. */
const GROUP_CHATS_KEPT = 'pantopus.groupChats';
/** And for `gig_scope` and `deal_agent`: only that the screens are there, never what is in them. */
const GIG_SCOPE_KEPT = 'pantopus.gigScope';
const DEAL_AGENT_KEPT = 'pantopus.dealAgent';
const NEGOTIATION_KEPT = 'pantopus.dealNegotiation';
/** And for `deal_items`. */
const DEAL_ITEMS_KEPT = 'pantopus.dealItems';
/** And for `deal_private`: that private matches can be drawn, never whether there is one. */
const PRIVATE_KEPT = 'pantopus.dealPrivate';
/** And for `deal_audience_change`: that something that is up can be changed. */
const AUDIENCE_CHANGE_KEPT = 'pantopus.dealAudienceChange';
/** And for `deal_household`: that a search can be shared at home, never whether one is. */
const HOUSEHOLD_KEPT = 'pantopus.dealHousehold';

/** And for `deal_learning`: that the pages are there, never what was learned. */
const LEARNING_KEPT = 'pantopus.dealLearning';

function keptFor(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Whether the switch is on, for code outside rendering (which notices to show): the last answer on this device. */
export const takenCareOfOn = (): boolean => typeof window !== 'undefined' && !!keptFor(TAKEN_CARE_OF_KEPT);
/** Both switches (contract 11, section 3): finding things shows only inside the simpler Today. */
export const findingThingsOn = (): boolean => takenCareOfOn() && !!keptFor(FINDING_THINGS_KEPT);

function useKeptSwitch(name: string, key: string, enabled: boolean): { on: boolean; known: boolean } {
  const hydrated = useHydrated();
  const account = useMe({ enabled: enabled && hydrated && !!getAuthToken() }).data?.id ?? null;
  const flag = useQuery({
    queryKey: ['featureFlag', name],
    queryFn: () => featureFlags.getFeatureFlag(name),
    enabled: enabled && hydrated && !!getAuthToken(),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
    retry: false,
  });
  const answer = flag.data ? flag.data.enabled === true : undefined;
  useEffect(() => {
    if (!enabled || !account || answer === undefined) return;
    try {
      if (answer) localStorage.setItem(key, account);
      else localStorage.removeItem(key);
    } catch {
      // Storage refused (a private window): the server's answer still decides each time.
    }
  }, [enabled, account, answer, key]);
  if (!enabled || !hydrated) return { on: false, known: false };
  if (answer !== undefined) return { on: answer, known: true };
  const kept = keptFor(key);
  return { on: !!kept && (!account || kept === account), known: flag.isError };
}

/** `on`: whether to draw the new screens. `known`: the server has answered (or can't), so `on` is final. */
export const useTakenCareOf = (enabled = true): { on: boolean; known: boolean } => useKeptSwitch('taken_care_of', TAKEN_CARE_OF_KEPT, enabled);

/** Starting group chats, a switch of its own (`group_chats`). What someone may do in one comes with the group (`room.group`). */
export const useGroupChats = (enabled = true): { on: boolean; known: boolean } => useKeptSwitch('group_chats', GROUP_CHATS_KEPT, enabled);

/** A switch that shows only inside the simpler Today: with that off, it isn't even read. */
function useInnerSwitch(name: string, key: string, enabled: boolean): { on: boolean; known: boolean } {
  const simpler = useTakenCareOf(enabled);
  const inner = useKeptSwitch(name, key, enabled && simpler.on);
  return simpler.on ? inner : { on: false, known: simpler.known };
}
/** Finding things (`finding_things`). */
export const useFindingThings = (enabled = true): { on: boolean; known: boolean } => useInnerSwitch('finding_things', FINDING_THINGS_KEPT, enabled);
/** Your week (`your_week`). */
export const useYourWeek = (enabled = true): { on: boolean; known: boolean } => useInnerSwitch('your_week', YOUR_WEEK_KEPT, enabled);
/** Asking a café for a table (`table_requests`). */
export const useTableRequests = (enabled = true): { on: boolean; known: boolean } => useInnerSwitch('table_requests', TABLE_REQUESTS_KEPT, enabled);
/** Telling a plan's group, and the forecast on Taken care of (`plan_messages`). */
export const usePlanMessages = (enabled = true): { on: boolean; known: boolean } => useInnerSwitch('plan_messages', PLAN_MESSAGES_KEPT, enabled);
/** Home while you're away (`home_while_away`). */
export const useHomeWhileAway = (enabled = true): { on: boolean; known: boolean } => useInnerSwitch('home_while_away', HOME_AWAY_KEPT, enabled);

/** What a job includes, the answers in a bid and Compare bids (`gig_scope`; docs/product/deal-agent/02-pilot-contract.md). Inside open Gigs. */
export const useGigScope = (enabled = true): { on: boolean; known: boolean } => {
  const flag = useKeptSwitch('gig_scope', GIG_SCOPE_KEPT, enabled && launchFeatures.openGigs);
  return launchFeatures.openGigs ? flag : { on: false, known: true };
};
/** "Let Pantopus handle it" and "Find work for me" (`deal_agent`): only beside `gig_scope` and the page that shows and stops them. */
export const useDealAgent = (enabled = true): { on: boolean; known: boolean } => {
  const scope = useGigScope(enabled);
  const deals = useInnerSwitch('deal_agent', DEAL_AGENT_KEPT, enabled && scope.on);
  return scope.on ? deals : { on: false, known: scope.known };
};
/**
 * Beginning an offer for discussion (`deal_negotiation`; docs/product/deal-agent/05-negotiation-contract.md, section 2): by hand it needs only
 * `gig_scope`. One that is under way opens whatever this says.
 */
export const useNegotiation = (enabled = true): { on: boolean; known: boolean } => {
  const scope = useGigScope(enabled);
  const talks = useKeptSwitch('deal_negotiation', NEGOTIATION_KEPT, enabled && scope.on);
  return scope.on ? talks : { on: false, known: scope.known };
};
/**
 * Buying and selling items (`deal_items`; docs/product/deal-agent/07-items-contract.md, section 2): facts, a day and an hour in an offer, one
 * question for everyone, a seller's offers in one list. Inside the Marketplace, and nothing to do with `gig_scope`.
 */
export const useDealItems = (enabled = true): { on: boolean; known: boolean } => {
  const items = useKeptSwitch('deal_items', DEAL_ITEMS_KEPT, enabled && launchFeatures.marketplace);
  return launchFeatures.marketplace ? items : { on: false, known: true };
};
/**
 * Private matches beside public listings (`deal_private`; docs/product/deal-agent/08-private-matches-contract.md, section 2). The server also asks for
 * Dispatch, and answers 404 without it: whatever is drawn from an answer isn't there then.
 */
export const useDealPrivate = (enabled = true): { on: boolean; known: boolean } => {
  const items = useDealItems(enabled);
  const hidden = useKeptSwitch('deal_private', PRIVATE_KEPT, enabled && items.on);
  return items.on ? hidden : { on: false, known: items.known };
};
/** Changing something that is up between public and private (`deal_audience_change`): a step of its own, later than the rest. */
export const useAudienceChange = (enabled = true): { on: boolean; known: boolean } => {
  const hidden = useDealPrivate(enabled);
  const change = useKeptSwitch('deal_audience_change', AUDIENCE_CHANGE_KEPT, enabled && hidden.on);
  return hidden.on ? change : { on: false, known: hidden.known };
};
/** "Find it for me" and "Sell with Pantopus": `deal_agent` beside `deal_items` and the page that shows and stops them. */
export const useItemDeals = (enabled = true): { on: boolean; known: boolean } => {
  const items = useDealItems(enabled);
  const deals = useInnerSwitch('deal_agent', DEAL_AGENT_KEPT, enabled && items.on);
  return items.on ? deals : { on: false, known: items.known };
};
/** A search shared with the people one lives with (`deal_household`; docs/product/deal-agent/11-household-search-contract.md, section 2). */
export const useHomeSearches = (enabled = true): { on: boolean; known: boolean } => {
  const deals = useItemDeals(enabled);
  const home = useKeptSwitch('deal_household', HOUSEHOLD_KEPT, enabled && deals.on);
  return deals.on ? home : { on: false, known: deals.known };
};
/** A deal's own page and its rows: a task's, a search's, a buyer's or a seller's. */
export const useAnyDeal = (enabled = true): { on: boolean; known: boolean } => {
  const [gigs, items] = [useDealAgent(enabled), useItemDeals(enabled)];
  return { on: gigs.on || items.on, known: gigs.on || items.on || (gigs.known && items.known) };
};
/** What Pantopus may learn from, "Repeat this" and "Plan my weekend" (`deal_learning`; docs/product/deal-agent/10-learning-contract.md, section 1). */
export const useLearning = (enabled = true): { on: boolean; known: boolean } => {
  const deals = useAnyDeal(enabled);
  const learning = useKeptSwitch('deal_learning', LEARNING_KEPT, enabled && deals.on);
  return deals.on ? learning : { on: false, known: deals.known };
};
/** What this device keeps while buying (`useItemDeals`) and finding work (`useDealAgent`) are on, for a page that isn't alive yet. */
export const DEAL_KEPT = {
  buy: [TAKEN_CARE_OF_KEPT, DEAL_ITEMS_KEPT, DEAL_AGENT_KEPT],
  work: [TAKEN_CARE_OF_KEPT, GIG_SCOPE_KEPT, DEAL_AGENT_KEPT],
} as const;
/** For code outside rendering (which links to open): the last answers on this device. */
export const learningOn = (): boolean => takenCareOfOn() && !!keptFor(DEAL_AGENT_KEPT) && !!keptFor(LEARNING_KEPT);
export const dealItemsOn = (): boolean => launchFeatures.marketplace && typeof window !== 'undefined' && !!keptFor(DEAL_ITEMS_KEPT);
export const itemDealsOn = (): boolean => dealItemsOn() && takenCareOfOn() && !!keptFor(DEAL_AGENT_KEPT);
export const homeSearchesOn = (): boolean => itemDealsOn() && !!keptFor(HOUSEHOLD_KEPT);
export const gigScopeOn = (): boolean => launchFeatures.openGigs && typeof window !== 'undefined' && !!keptFor(GIG_SCOPE_KEPT);
export const dealAgentOn = (): boolean => gigScopeOn() && takenCareOfOn() && !!keptFor(DEAL_AGENT_KEPT);
