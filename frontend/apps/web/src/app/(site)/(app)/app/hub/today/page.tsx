'use client';

import TodayPlans from '@/components/plans/PlanFollowUp';
import TodayCrewDays from '@/components/crew-day/TodayCrewDays';
import { useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import ChangeLocationModal from '@/components/hub/ChangeLocationModal';
import {
  AlertTriangle,
  ArrowLeft,
  Briefcase,
  Calendar,
  CloudRain,
  Clock,
  CreditCard,
  Droplets,
  Leaf,
  Mail,
  MapPin,
  RefreshCw,
  Sparkles,
  Sun,
  Thermometer,
  Wind,
  Wrench,
} from 'lucide-react';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { queryKeys } from '@/lib/query-keys';
import { hubTodayQuery } from '@/lib/hubToday';
import { withoutLaunchCutTodayRows } from '@/lib/featureFlags';
import { resolveWebNotificationPath } from '@/lib/notificationRoutes';
import type { HubToday, IdeaWant } from '@pantopus/types';
import BallotTodaySection, { useBallotToday } from '@/components/ballot/BallotTodaySection';
import { claimInReviewNote, claimsInReview, myClaimsQuery, myHomesQuery } from '@/lib/myHomes';
import { VerifyBanner } from '@/components/archetypes/place';
import TodayDetail, {
  PlaceDayAlerts, PlaceDayCalendarSource, PlaceDayComingSoon, PlaceDayConditions, PlaceDayHours, placeDaySlots, placeShows, placeSkyExtras,
  type DaySlotHeight,
  placeWeatherChips, shareAlert,
} from '@/components/place/detail/TodayDetail';
import { detailAddress } from '@/components/place/detail/sections';
import { PlaceRefreshContext } from '@/components/place/detail/SectionGap';
import AddressCalendarCard, { type PickupCardAsk } from '@/components/place/detail/AddressCalendarCard';
import { NeedsYouPlace, TodayNeedsYouCard, TodayPickupQuestion, generalGarbageDate, generalSchedule, pickupKindsLine, webPathForNeed, type NeedsYouRow } from '@/components/hub/TodayHouse';
import TodayAsk from '@/components/hub/TodayAskBar';
import TodayStarts from '@/components/hub/TodayStarts';
import AgeLine from '@/components/takenCareOf/AgeLine';
import { NeedsYouHeld } from '@/components/takenCareOf/NeedsYouPlace';
import { CouldNotLoad, Row, RowList } from '@/components/takenCareOf/parts';
import TodayNeeds from '@/components/takenCareOf/TodayNeeds';
import ComingTasks, { useComingTasks } from '@/components/takenCareOf/ComingTasks';
import { useNeedsYou } from '@/components/takenCareOf/useNeedsYou';
import { useShortWindow, useTwoColumns } from '@/components/takenCareOf/useTwoColumns';
import { useCommerceNeedsRows } from '@/components/hub/commerceNeeds';
import FindSomething, { ChoiceRows, FirstVisitPage, useOpenChoice } from '@/components/findingThings/FindSomething';
import RightNowIdea, { useRightNow } from '@/components/findingThings/RightNowIdea';
import { LOOKS } from '@/components/dayHelp/looks';
import { useFindingThings, useTakenCareOf } from '@/lib/takenCareOf';
import { useTodayHouse } from '@/lib/todayHouse';
import { useBadges } from '@/contexts/BadgeContext';
import { launchFeatures } from '@/lib/featureFlags';
import { pickupTomorrow } from '@/components/sky/todaySky';
import type { SkyHousePresses } from '@/components/sky/TodaySkyCanvas';
import { TODAY_COMING_UP_ID } from '@/components/place/detail/pickupSaved';
import SkyCard from '@/components/sky/SkyCard';
import type { TodaySkyInput } from '@/components/sky/todaySky';
import { claimWaitingLabel } from '@/components/homes/ClaimApprovalChecklist';
import { usePrimaryHome } from '@/lib/primaryHome';
import { PLACE_FRESH_MS, gatedStaleTime, placeCopyGate, useAfterRecheck } from '@/lib/householdCopy';
import { useHydrated } from '@/hooks/useHydrated';
import ChristmasCountdown from '@/components/mailbox/cards/ChristmasCountdown';
import SunCard from '@/components/sky/SunCard';
import { ADDRESS_FIRST_PATH, TodayAreaAddAddress, TodayAreaStart, TodayDoorCards } from '@/components/hub/TodayAreaCards';
import { hasNonAddressIntent } from '@/lib/entryIntent';
import { useBusinessMapOn } from '@/components/businessMap/useBusinessMapOn';
import { useMe } from '@/lib/me';
import { AroundYouPanel, TodayHalfSwitch } from '@/components/hub/AroundYou';
import AroundYouView, { AroundYouLoading, useWideLayout } from '@/components/hub/around-you/AroundYouView';
import { useTodayHalfHint } from '@/components/hub/around-you/TodayHalfHint';
import TopicsButton from '@/components/hub/around-you/TopicsButton';
import TodayDayBrief from '@/components/hub/TodayDayBrief';
import LocalBriefs from '@/components/hub/around-you/LocalBriefs';
import StoryReader from '@/components/hub/around-you/StoryReader';
import { townOf } from '@/components/hub/around-you/AroundYouMagazine';
import {
  aroundYouQuery, briefsFromEdition, leaveStory, pushStoryPath, replaceStoryPath, storyIdFromPath, storyPath, type TodayHalf,
} from '@/lib/aroundYou';
import GuidanceScreen from '@/components/guidance/GuidanceScreen';
import WhatDoYouNeed from '@/components/dispatch/WhatDoYouNeed';
import { useDispatchOn } from '@/lib/dispatch';
import { isRefusal } from '@/lib/optionalRead';
import {
  AREA_REREAD_MS,
  areaSunData,
  areaTodayQuery,
  briefingFromArea,
  locationAlreadyAllowed,
  readRoundedLocation,
  useHasNoPlace,
  useKeptArea,
} from '@/lib/todayArea';

// ── Icon helpers ─────────────────────────────────────────────────

function SignalIcon({ kind, className }: { kind: string; className?: string }) {
  const cls = className || 'w-4 h-4';
  switch (kind) {
    case 'alert': return <AlertTriangle className={cls} />;
    case 'weather': return <Sun className={cls} />;
    case 'precipitation': return <CloudRain className={cls} />;
    case 'aqi': return <Wind className={cls} />;
    case 'temperature': return <Thermometer className={cls} />;
    case 'bill_due': return <CreditCard className={cls} />;
    case 'task_due': return <Wrench className={cls} />;
    case 'calendar': return <Calendar className={cls} />;
    case 'mail': return <Mail className={cls} />;
    case 'gig': return <Briefcase className={cls} />;
    case 'seasonal': return <Leaf className={cls} />;
    case 'local_update': return <Sparkles className={cls} />;
    default: return <Sparkles className={cls} />;
  }
}

const URGENCY_BG: Record<string, string> = {
  critical: 'bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800/40',
  high: 'bg-orange-50 dark:bg-orange-900/20 border-orange-200 dark:border-orange-800/40',
  medium: 'bg-amber-50 dark:bg-amber-900/20 border-amber-200 dark:border-amber-800/40',
  low: 'bg-blue-50 dark:bg-blue-900/20 border-blue-200 dark:border-blue-800/40',
};

const URGENCY_TEXT: Record<string, string> = {
  critical: 'text-red-700 dark:text-red-400',
  high: 'text-orange-700 dark:text-orange-400',
  medium: 'text-amber-700 dark:text-amber-400',
  low: 'text-blue-700 dark:text-blue-400',
};

// The footer names its sources the way the Place cards do, not by provider code.
const PROVIDER_NAMES: Record<string, string> = {
  OPEN_METEO: 'Open-Meteo',
  WEATHERKIT: 'Apple Weather',
  AIRNOW: 'AirNow (EPA)',
  NOAA: 'National Weather Service',
};
const SECTION_NAMES: Record<string, string> = { weather: 'weather', aqi: 'air quality', alerts: 'alerts' };

function freshnessLabel(fetchedAt: string): string {
  const mins = Math.round((Date.now() - new Date(fetchedAt).getTime()) / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  return `${Math.round(mins / 60)}h ago`;
}

/** On a quiet day the summary is only the weather line ("Overcast."), which the card already shows. */
function repeatsCondition(summary: string, label?: string | null): boolean {
  const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '');
  return !!label && plain(summary) === plain(label);
}

// Instant Screens contract §4: how old a shown briefing may be after a failed refresh before the
// page says so ("Couldn't refresh"), and how old its alerts may be before they show as unavailable.
const TODAY_MAX_SHOWN_MS = 2 * 60 * 60 * 1000;
const ALERTS_MAX_SHOWN_MS = 30 * 60 * 1000;

// ── Page ─────────────────────────────────────────────────────────

/** The place kept for a part of At home that isn't drawn yet, at its usual height, so nothing under it moves. */
// "Coming up at home" with a usual two weeks (its label and card), until the household calendar answers.
const COMING_UP_SLOT: DaySlotHeight = { phone: 259, wide: 242 };

function DaySlot({ height }: { height: DaySlotHeight }) {
  return (
    <div
      aria-hidden="true"
      className="h-[var(--slot-phone)] animate-pulse rounded-2xl bg-surface-muted sm:h-[var(--slot-wide)]"
      style={{ '--slot-phone': `${height.phone}px`, '--slot-wide': `${height.wide}px` } as React.CSSProperties}
      data-testid="todayDaySlot"
    />
  );
}

/** The task or the bill a signal is about. */
const signalSubject = (signal: { kind: string; data?: unknown }): string | null => {
  const { task_id: task, bill_id: bill } = (signal.data ?? {}) as { task_id?: string; bill_id?: string };
  return signal.kind === 'task_due' ? task ?? null : signal.kind === 'bill_due' ? bill ?? null : null;
};

export default function HubTodayPage() {
  const router = useRouter();
  // The briefing's routes are the apps' (e.g. '/place/today', '/app/pulse'): open the web's page for each.
  const openRoute = (route: string) => {
    const to = resolveWebNotificationPath(route);
    // Place's Today ('/place/today', e.g. "See your calendar") is this page now (one Today, 2026-12-03): go to its
    // "Coming up at home" instead of opening the page again.
    if (to === '/app/today') {
      const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      document.getElementById(TODAY_COMING_UP_ID)?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
      return;
    }
    if (to) router.push(to);
  };
  // /app/today is a tab (bottom bar, sidebar): nothing to go back to. The Back
  // arrow stays on /app/hub/today, which a card or the morning push opens.
  // /app/today/around/<id> is the tab with a story of Around you open in its Story Reader.
  const pathname = usePathname();
  const routeStory = storyIdFromPath(pathname);
  const isTab = pathname === '/app/today' || routeStory !== null;
  const todayBase = pathname?.startsWith('/app/hub/today') ? '/app/hub/today' : '/app/today';
  const queryClient = useQueryClient();
  const [showLocationPicker, setShowLocationPicker] = useState(false);

  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // Times follow this browser's clock, time zone and locale: shown once hydrated,
  // so the server's first content (lib/firstContent.ts) hydrates as rendered.
  const hydrated = useHydrated();

  useEffect(() => {
    if (!mounted) return;
    if (!getAuthToken()) router.replace(`/login?redirectTo=${encodeURIComponent(routeStory ? storyPath(routeStory) : '/app/hub/today')}`);
  }, [router, mounted, routeStory]);

  const hasToken = mounted && !!getAuthToken();

  const query = useQuery<HubToday | null>({
    ...hubTodayQuery(),
    enabled: hasToken,
  });

  const today = query.data ? withoutLaunchCutTodayRows(query.data) : null;
  // No briefing yet, but a claim in review: say so, as the apps' Today does (a claim makes its Home
  // yours only once it's approved).
  const noBriefing = query.isSuccess && (!today || today.display_mode === 'hidden');
  const claims = useQuery({ ...myClaimsQuery(), enabled: hasToken && noBriefing });
  const claim = claimsInReview(claims.data)[0] ?? null;
  const claimNote = claim ? claimInReviewNote(claim, 'Today') : null;

  // Today before an address (TABCARD 4a): with no briefing, no Home, no saved address and no claim in review, Today
  // starts where you are. Its reads wait for the briefing to say there's no place, so a place's Today sends nothing more.
  const placeChecks = hasToken && noBriefing;
  const me = useMe({ enabled: placeChecks });
  const userId = me.data?.id ?? null;
  const places = useHasNoPlace(userId, placeChecks);
  const checkingPlaces = placeChecks && !claim && (me.isPending || places.checking);
  const noPlace = places.noPlace;
  // The area this browser keeps for you (rounded on the device); with one, Today shows its city.
  const [keptArea, keepArea] = useKeptArea(noPlace ? userId : null);
  const areaView = noPlace && !!keptArea;
  const areaQuery = useQuery({ ...areaTodayQuery(userId, keptArea), enabled: areaView });
  const areaBriefing = useMemo(() => (areaView && areaQuery.data ? briefingFromArea(areaQuery.data) : null), [areaView, areaQuery.data]);
  const areaSun = areaView ? areaSunData(areaQuery.data) : null;
  // The city's name, kept with the point.
  useEffect(() => {
    const area = areaQuery.data?.area;
    if (!areaView || !keptArea || !area || (keptArea.label === area.label && keptArea.city === area.city)) return;
    keepArea({ ...keptArea, label: area.label, city: area.city });
  }, [areaView, keptArea, areaQuery.data, keepArea]);
  // "Use my location": the browser's own question if it never asked, then a fix rounded here.
  const [readingLocation, setReadingLocation] = useState(false);
  const [locationOff, setLocationOff] = useState(false);
  const readLocation = async () => {
    if (!userId) return;
    setReadingLocation(true);
    setLocationOff(false);
    try {
      const point = await readRoundedLocation();
      keepArea({ ...point, label: null, city: null, read_at: new Date().toISOString() });
    } catch {
      setLocationOff(true);
    } finally {
      setReadingLocation(false);
    }
  };
  // An area over an hour old is read again quietly, only while the browser already allows it: never a question.
  const rereadArea = useRef<string | null>(null);
  useEffect(() => {
    if (!areaView || !keptArea || !userId) return;
    const age = Date.now() - Date.parse(keptArea.read_at);
    if (!(age > AREA_REREAD_MS)) return;
    const key = `${userId}:${keptArea.read_at}`;
    if (rereadArea.current === key) return;
    rereadArea.current = key;
    void (async () => {
      if (!(await locationAlreadyAllowed())) return;
      try {
        const point = await readRoundedLocation();
        const read_at = new Date().toISOString();
        const moved = point.latitude !== keptArea.latitude || point.longitude !== keptArea.longitude;
        keepArea(moved ? { ...point, label: null, city: null, read_at } : { ...keptArea, read_at });
      } catch { /* the kept area stays */ }
    })();
  }, [areaView, keptArea, userId, keepArea]);

  // The briefing shown: your place's, else your area's city, fed through the same page.
  const briefing = today && today.display_mode !== 'hidden' ? today : areaBriefing;
  // Around you, Today's second half (2026-11-14): local headlines for the place this briefing is about. The switch
  // shows only when the server has something to show; "At home" is the page as it was.
  const aroundRead = aroundYouQuery(areaView ? userId : null, areaView && keptArea ? keptArea : null);
  const around = useQuery({ ...aroundRead, enabled: hasToken && !!briefing });
  // The half follows the address: a story (/app/today/around/<id>) or ?half=around opens Around you, so a reload, a
  // link and Back keep it. A story opened from At home's briefing rows goes back to At home when it closes. The first
  // paint already has it (the story from the path; ?half=around as /app/today's server page tells it), so At home isn't
  // drawn and then swapped out.
  const halfHint = useTodayHalfHint();
  const [half, setHalf] = useState<TodayHalf>(() => (routeStory || halfHint === 'around' ? 'around' : 'home'));
  const openedFromHome = useRef(false);
  useEffect(() => {
    if (routeStory) { setHalf('around'); return; }
    if (openedFromHome.current) { openedFromHome.current = false; setHalf('home'); return; }
    if (new URLSearchParams(window.location.search).get('half') === 'around') setHalf('around');
  }, [routeStory]);
  const chooseHalf = (next: TodayHalf) => {
    setHalf(next);
    openedFromHome.current = false;
    window.history.replaceState(null, '', next === 'around' ? `${todayBase}?half=around` : todayBase);
  };
  const openBrief = (storyId: string) => {
    openedFromHome.current = true;
    pushStoryPath(storyId);
  };
  const aroundData = briefing && around.data?.available ? around.data : null;
  const showAround = !!aroundData && half === 'around';
  // The magazine (2026-12-02); a server from before it sends the headlines alone, drawn as they were.
  const magazine = aroundData?.magazine ?? null;
  // At home's "Top local briefs around you": the server's two for your place. In area view (a kept point, no address)
  // Today's answer has none, so the same two (the lead and the first row) come from the area's own edition, as the
  // apps draw them (2026-12-03).
  const localBriefs = useMemo(
    () => (briefing?.local_briefs?.length ? briefing.local_briefs : areaView ? briefsFromEdition(magazine) : []),
    [briefing, areaView, magazine],
  );
  const wide = useWideLayout();
  const viewer = useMe();
  const viewerId = viewer.data?.id ?? null;
  // A story's address opens its reader even where Around you has no magazine to sit beside (no place yet, a
  // place Around you doesn't cover, an older server): on its own, with "← Today".
  const aroundSettled = (query.isFetched && (!today || today.display_mode === 'hidden') && !areaView)
    || around.isFetched || around.isError;
  const loneStory = !!routeStory && mounted && hasToken && aroundSettled && !(aroundData?.magazine);
  const split = showAround && !!magazine && wide;
  const reading = (showAround && !!magazine && !wide && !!routeStory) || loneStory;
  // "3 hr ago" follows this browser's clock, read when the half opens or its answer changes.
  const [aroundNow, setAroundNow] = useState<number | null>(null);
  useEffect(() => {
    if (showAround) setAroundNow(Date.now());
  }, [showAround, around.dataUpdatedAt]);
  // The Weather box's sky: the briefing's own weather, sun times and clock. The kind of home comes from your primary
  // home, which the page already holds (first content, or the shell's read), when the briefing is about that home.
  // Guests and service providers get the scene's first house, as on the apps, where the Your Home section isn't theirs.
  // The simpler Today (founder, 2026-12-24; `taken_care_of`): one Ask bar in place of the four buttons, one thing at a
  // time in Needs you, read whole from the server, and what Pantopus is taking care of. Off, the page is as it was.
  const simpler = useTakenCareOf(hasToken).on;
  // Finding things (`finding_things`, only with the one above): the first visit's four choices for someone with no
  // address, and one card "Right now" over Around you. Off, nothing is asked and the page is as it was.
  const finding = useFindingThings(hasToken);
  // What this device remembers of the switch isn't enough to ask for anything: only the server's own answer is.
  const findOn = finding.on && finding.known;
  const openChoice = useOpenChoice(todayBase);
  const rightNow = useRightNow(showAround && findOn);
  const rightNowCard = findOn && rightNow.place ? <RightNowIdea ideas={rightNow.ideas} /> : null;
  const rightNowOver = rightNow.place === 'over' ? rightNowCard : null;
  const rightNowBelow = rightNow.place === 'below' ? rightNowCard : null;
  const primaryRead = usePrimaryHome({ enabled: hasToken && (simpler || (!!today && today.display_mode !== 'hidden')) });
  const primaryHome = primaryRead.data?.home;
  // The links under the Ask bar: the two that search near home need one. A read that failed doesn't take them away; their pages say what is missing.
  const hasHome = primaryRead.data ? !!primaryHome : primaryRead.isError ? true : undefined;
  const weather = briefing?.weather ?? null;
  const location = briefing?.location;
  // One Today (founder, 2026-12-03): At home is also Place's Today page for your main home, as on the apps: the hours
  // ahead, the forecast, "Good day to…", the air, the alerts and the sun, from the home's PlaceIntelligence (the same
  // read and copy rule as Place, so going between the two is instant), with what both said only once.
  const placeHomeId = briefing && !areaView && location?.source === 'primary_home' ? primaryHome?.id ?? null : null;
  const homesList = useQuery({ ...myHomesQuery(), enabled: hasToken && !!placeHomeId });
  const placeShowsCopy = placeCopyGate(homesList.data?.homes.find((home) => home.id === placeHomeId));
  const placeQuery = useQuery({
    queryKey: placeHomeId ? queryKeys.placeIntelligence(placeHomeId) : ['place', 'intelligence', 'none'],
    queryFn: () => api.place.getPlaceIntelligence(placeHomeId as string),
    enabled: hasToken && !!placeHomeId,
    staleTime: gatedStaleTime(PLACE_FRESH_MS, placeShowsCopy),
  });
  const placeRead = useAfterRecheck(placeQuery, placeShowsCopy).data;
  // “Try again” on one of its parts reads the home's day again, in place.
  const dayRefresh = { refresh: () => { void placeQuery.refetch(); }, refreshing: placeQuery.isFetching };
  const placeIntel = placeHomeId ? placeRead ?? null : null;
  // Its parts carry this browser's clock (the hours, "as of" times, the sun): drawn once hydrated, like the page's times.
  const placeDay = hydrated ? placeIntel : null;
  // Ballot P0 (ballot_p0): a part of that reading, once the briefing says it is about your main home; otherwise, or when
  // it failed, the card reads its own section. Sends nothing for a viewer who does not have the flag.
  const readsHome = query.data === undefined || (!!briefing && !areaView && location?.source === 'primary_home');
  const ballot = useBallotToday(hasToken, readsHome && !(placeQuery.isError && !placeIntel) ? placeDay : undefined);
  // One Today's frame (1,200 px, two columns from 1,280 px) follows whether this briefing is about your main home, which
  // the first paint knows (the server's included), not when that home's day can be drawn: the page used to widen then
  // and move everything (CLS 0.34 at 1,440 px, 2026-12-03). Until the day is drawn (it waits for the page to come alive,
  // and without a first answer for its read), its parts keep their places at their usual heights (placeDaySlots).
  const dayFrame = !!placeHomeId && !showAround && !loneStory;
  const dayWaiting = dayFrame && !placeDay && !(placeQuery.isError || (placeQuery.isFetched && !placeIntel));
  const slots = dayWaiting ? placeDaySlots(placeIntel) : null;
  const homeType = location?.source === 'primary_home' && primaryHome?.role_base !== 'guest' && primaryHome?.role_base !== 'service_provider'
    ? primaryHome?.home_type
    : null;
  // Coming up at home (JOURNEYS, 2026-11-21): your home's dates for the next two weeks, in the card Place's Today
  // page shows, read through the household's own endpoint (a refusal leaves the section out). A saved pickup
  // schedule's "See it in Today" lands here.
  const calendarHomeId = briefing && !areaView ? primaryHome?.id ?? null : null;
  const homeCalendar = useQuery({
    queryKey: ['household-calendar', calendarHomeId],
    queryFn: () => api.getAddressCalendar(calendarHomeId as string),
    enabled: hasToken && !!calendarHomeId,
    staleTime: 0,
    retry: false,
  });
  // The house on Today (JOURNEYS, 2026-11-21; the profile's `today_house`), for a Today about a home or a saved
  // address: the picture grows and shows a mailbox (its flag up while mail waits unopened), a note on the door
  // while something needs the person, and the bins on a pickup evening; each is a button, and the "Needs you" card
  // under the picture says the same in words. With the switch off none of this is read or drawn.
  const houseSwitch = useTodayHouse();
  const houseOn = houseSwitch && !!today && today.display_mode !== 'hidden';
  // The card's rows are read for them also while the briefing can't be (navigation simplification).
  const needsOn = houseOn || (houseSwitch && query.isError && query.data === undefined);
  const { unreadMail, mailKnown } = useBadges();
  const mailWaiting = needsOn && launchFeatures.mailbox ? unreadMail : 0;
  // Came for a plan, a card or a business and has no place yet (Growth G6.2): Today leads with what is live for them
  // (their plans, their mail, the business map) and doesn't end the city view with "Add your address". Read from this
  // device after the first paint, so the server's frame and the browser's agree.
  const [doorIntent, setDoorIntent] = useState(false);
  useEffect(() => { setDoorIntent(hasNonAddressIntent()); }, []);
  const doorFirst = noPlace && doorIntent;
  // Read only for them: every other Today sends nothing more.
  const businessMapOn = useBusinessMapOn(doorFirst);
  // "What do you need?" (Track A): one card under Needs you while dispatch is on for this person; an ask about the home
  // carries its id so the server can read its allowed facts. A 404 from an older server takes the card away.
  const dispatchOn = useDispatchOn(hasToken);
  const [dispatchGone, setDispatchGone] = useState(false);
  const showDispatchAsk = hasToken && dispatchOn && !dispatchGone && !!briefing;
  const needs = useQuery({
    queryKey: ['today', 'needs-you'],
    queryFn: () => api.ai.getNeedsYou(),
    // Also read while dispatch is on without the house: its quotes and jobs are listed in Needs you (spec §4 2A).
    enabled: hasToken && !simpler && (needsOn || dispatchOn),
    staleTime: 60_000,
    retry: false,
  });
  const upcoming = houseOn ? homeCalendar.data?.calendar?.upcoming : undefined;
  // The card's own asks: the editor ("Change day"), the schedule's place in the list (the bins, the pickup row),
  // and the green box after the question's "Yes, Tuesday".
  const [pickupAsk, setPickupAsk] = useState<PickupCardAsk | null>(null);
  const askN = useRef(0);
  const showPickups = () => setPickupAsk({ n: ++askN.current, kind: 'show' });
  const needsRows = useMemo<NeedsYouRow[]>(() => (needsOn ? needs.data?.items ?? []
    : dispatchOn ? (needs.data?.items ?? []).filter((item) => String(item.type).startsWith('dispatch')) : []).map((item) => {
    const to = webPathForNeed(item.link);
    return { key: item.id, testId: `needsYou.row.${item.type}`, type: item.type, title: item.title, subtitle: item.subtitle, onOpen: to ? () => router.push(to) : undefined };
  // The router is the same for the page's life.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [needsOn, dispatchOn, needs.data]);
  // Tomorrow's pickup, from 4 pm: the household's own days only, as the bins are.
  const pickupKinds = hydrated && upcoming ? pickupTomorrow(upcoming, location?.timezone, Date.now()) : [];
  const houseRows: NeedsYouRow[] = needsOn ? [
    ...(mailWaiting > 0 ? [{ key: 'mail', testId: 'today.house.mailRow', type: 'mail', title: 'You have mail', subtitle: `${mailWaiting} unopened`, onOpen: () => router.push('/app/mailbox/personal') }] : []),
    ...needsRows,
    ...(pickupKinds.length > 0 ? [{ key: 'pickup', testId: 'today.house.pickupRow', type: 'pickup', title: 'Pickup is tomorrow', subtitle: pickupKindsLine(pickupKinds), onOpen: showPickups }] : []),
  ] : [];
  const briefingAnswered = query.data !== undefined || query.isError;
  // What waits with businesses (navigation simplification): rows above the others, only while there is any. Read once
  // Today's briefing has answered, so its own reads go first; also with no briefing to show (no place yet, a failed read).
  const { rows: commerceRows, reading: commerceReading, failed: commerceFailed } = useCommerceNeedsRows(hasToken && briefingAnswered && !simpler);
  const oneNeed = useNeedsYou({
    // It doesn't wait for the weather: only for which home this is.
    enabled: hasToken && simpler && !primaryRead.isPending,
    homeId: primaryHome?.id ?? null,
    onPickupDays: showPickups,
    account: viewerId,
  });
  // The home's tasks from tomorrow on, under its dates: Needs you leaves them to this list.
  const coming = useComingTasks({ homeId: simpler ? calendarHomeId : null, zone: location?.timezone, me: viewerId, above: oneNeed.subjects });
  // The note on the door opens the first thing that needs them: its page, or its first button when it has none.
  const lead = oneNeed.lead;
  const leadPress = lead ? (lead.href ? () => router.push(lead.href as string) : lead.onOpen ?? lead.buttons[0]?.onPress) : undefined;
  const firstNeed = simpler ? (lead && leadPress ? { title: lead.title, onOpen: leadPress } : null) : needsRows.find((row) => row.onOpen) ?? null;
  const hasNote = simpler ? !!firstNeed : needsRows.length > 0;
  const presses: SkyHousePresses | null = houseOn ? {
    mail: { label: 'You have mail. Opens Mail.', onPress: () => router.push('/app/mailbox/personal') },
    note: firstNeed?.onOpen ? { label: `${firstNeed.title}${/[.?!]$/.test(firstNeed.title) ? '' : '.'} Opens it.`, onPress: firstNeed.onOpen } : null,
    bins: { label: 'Pickup is tomorrow. Shows your pickup schedule.', onPress: showPickups },
  } : null;
  // One question, already answered: while the home still runs on its city's general schedule and that shows a garbage date.
  const calendarNow = homeCalendar.data?.calendar;
  const question = houseOn && calendarHomeId && calendarNow?.needs_pickup_day ? generalGarbageDate(calendarNow.upcoming ?? []) : null;
  const [savingQuestion, setSavingQuestion] = useState(false);
  const [questionError, setQuestionError] = useState<string | null>(null);
  const answerQuestion = async () => {
    if (!calendarHomeId || !calendarNow || savingQuestion) return;
    setSavingQuestion(true);
    setQuestionError(null);
    try {
      // The same request the editor's "Save schedule" sends. The web sets no reminder (that is a phone's), so its
      // question asks only "Is that your day?".
      const saved = await api.setPickupDay(calendarHomeId, {
        collections: generalSchedule(calendarNow.upcoming ?? []),
        ...(calendarNow.pickup_version ? { expected_version: calendarNow.pickup_version } : {}),
      });
      queryClient.setQueryData(['household-calendar', calendarHomeId], { calendar: saved.calendar });
      void queryClient.invalidateQueries({ queryKey: queryKeys.placeIntelligence(calendarHomeId) });
      setPickupAsk({ n: ++askN.current, kind: 'saved', collections: saved.calendar.pickup_schedule?.collections ?? [] });
    } catch (err) {
      setQuestionError(err instanceof Error ? err.message : 'Could not save your pickup schedule. Try again.');
      void homeCalendar.refetch();
    } finally {
      setSavingQuestion(false);
    }
  };

  const sky = useMemo<TodaySkyInput | null>(() => (weather ? {
    condition: weather.condition_code,
    tempF: weather.current_temp_f,
    sunrise: weather.sunrise_utc,
    sunset: weather.sunset_utc,
    timeZone: location?.timezone,
    homeType,
    ...(placeDay ? placeSkyExtras(placeDay) : {}),
    ...(houseOn ? {
      pickups: upcoming,
      objects: { mailbox: launchFeatures.mailbox, flagUp: mailWaiting > 0, note: hasNote },
    } : {}),
  } : null), [weather, location?.timezone, homeType, placeDay, houseOn, upcoming, mailWaiting, hasNote]);
  // The claimed address's public Today (the server's view for an open claim) under the claim's status;
  // the Place page reads the same copy. A refusal (an older server, a closed Home) keeps the claim's note.
  const claimTodayQuery = useQuery({
    queryKey: claim ? queryKeys.placeIntelligence(claim.home_id) : ['place', 'intelligence', 'none'],
    queryFn: () => api.place.getPlaceIntelligence(claim?.home_id as string),
    enabled: hasToken && !!claim,
    staleTime: gatedStaleTime(PLACE_FRESH_MS, () => false),
  });
  const { data: claimToday, waiting: claimTodayWaiting } = useAfterRecheck(claimTodayQuery, () => false);
  const claimTodayPending = !!claim && claimToday === undefined && (claimTodayQuery.isPending || claimTodayWaiting);
  // The first frame shows what this tab already loaded; the skeleton only while nothing has been
  // (a fresh page load starts with an empty cache, like the server).
  // The area's city loads and fails like the briefing.
  const loading = (query.data === undefined && (!mounted || (query.isPending && hasToken)))
    || (areaView && areaQuery.data === undefined && areaQuery.isPending);
  // Only a briefing that never loaded shows the error. A failed refresh keeps the briefing
  // (contract §3) and says so once it is older than Today's max shown age (§4: 2 hours; alerts 30 minutes).
  const error = query.data === undefined && query.error instanceof Error
    ? query.error.message
    : areaView && areaQuery.data === undefined && areaQuery.isError ? 'Today’s briefing could not be loaded.' : '';
  // Around you asked for and its answer still on its way (or Today's own, which it waits for): Around you's frame with
  // Today's title and switch where they will stay, rather than At home drawn and then swapped out (CLS ~0.22, 12-03).
  // An answer without Around you (none here, an older server) lets At home show as before.
  const aroundPending = half === 'around' && !aroundData && !loneStory
    && (loading || (!!briefing && !around.isFetched && !around.isError));
  const refreshFailed = query.isError && query.data !== undefined;
  const shownAge = Date.now() - query.dataUpdatedAt;
  const showStaleLine = refreshFailed && shownAge > TODAY_MAX_SHOWN_MS;
  const alertsUnavailable = refreshFailed && shownAge > ALERTS_MAX_SHOWN_MS;
  // Quiet refreshes show nothing; the icon turns only after a tap on Refresh.
  const [refreshing, setRefreshing] = useState(false);
  // The alert whose link was just copied (a browser without a share sheet), for its "Link copied".
  const [alertCopied, setAlertCopied] = useState<string | null>(null);
  const refresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([query.refetch(), claim ? claimTodayQuery.refetch() : null, areaView ? areaQuery.refetch() : null,
        aroundData ? around.refetch() : null, calendarHomeId ? homeCalendar.refetch() : null]);
      if (simpler) oneNeed.retry();
    } finally { setRefreshing(false); }
  };

  // "Needs you", right under the house and the quick buttons (spec 2.1). "Nothing needs you today." is said only once
  // every read of it has answered, and never after one that failed or left a part out: then it says nothing at all.
  const mailOut = needsOn && launchFeatures.mailbox && !mailKnown;
  const needsReading = !mounted || (hasToken && (!briefingAnswered || commerceReading || mailOut
    || ((needsOn || dispatchOn) && needs.isPending) || (houseOn && !!calendarHomeId && homeCalendar.isPending)));
  const cardRows = needsOn ? houseRows : needsRows;
  const needsFailed = commerceFailed || needs.isError || needs.data?.partial === true || (homeCalendar.isError && !isRefusal(homeCalendar.error));
  const quietLine = needsOn && !!calendarHomeId && !needsReading && !needsFailed;
  // Two columns with the home's day (dayFrame): what needs them leads the second one, where the window is wide enough.
  const twoColumns = useTwoColumns();
  const needsBeside = simpler && dayFrame && twoColumns;
  // Where there is little height (200% zoom, a phone on its side), what needs them comes before the weather.
  const needsFirst = useShortWindow() && simpler && !needsBeside;
  const oneNeedCard = <TodayNeeds needs={oneNeed} wide={needsBeside} />;
  const needsYou = simpler ? (needsBeside ? null : oneNeedCard) : (
    <NeedsYouPlace reading={needsReading} failed={needsFailed} home={needsOn && !!calendarHomeId}>
      {commerceRows.length + cardRows.length > 0 || quietLine ? <TodayNeedsYouCard live={commerceRows} rows={cardRows} quiet={quietLine} /> : null}
    </NeedsYouPlace>
  );

  // With the house's mail row up, the mail signal would say the same thing twice.
  const comingIds = new Set(coming.map((task) => task.id));
  const saidAbove = (kind: string, id: string | null = null) => (simpler
    // A task or a bill only when that very one is there.
    ? (kind === 'mail' && oneNeed.types.has('mail')) || (!!id && oneNeed.subjects.has(id)) || (!!id && comingIds.has(id))
    : mailWaiting > 0 && kind === 'mail');
  // Its tasks and bills are above, in Needs you, when that could be read: the brief keeps the rest of the day.
  const saidTasks = simpler && !!briefing && !oneNeed.waiting && !oneNeed.problem;
  const brief = briefing?.morning_brief && saidTasks
    ? { ...briefing.morning_brief, groups: briefing.morning_brief.groups.map((group) => ({ ...group, lines: group.lines.filter((line) => !line.id.startsWith('due_')) })).filter((group) => group.lines.length > 0) }
    : briefing?.morning_brief;
  const summary = saidTasks ? (briefing?.summary ?? '').replace(/(?:^|\s)(?:You have \d+|Plus \d+ more)[^.]*\./g, '').trim() : briefing?.summary;
  const signals = (briefing?.signals ?? []).filter((signal) => !saidAbove(signal.kind, signalSubject(signal)));

  // No address: the four choices, on the first visit's own page, or on the city's Today once there is one.
  const finds = findOn && noPlace && !routeStory && !loading && !error;
  const firstVisit = finds && !areaView;

  // Today's title (with Around you's edition and Topics while it shows) and the At home | Around you switch: over the
  // page, or over the magazine's rail in two panes. A story read on a phone is a page of its own, without them.
  const edition = showAround && magazine ? `${townOf(magazine.place_label)} · ${magazine.date_label}` : null;
  // `rail`: over the magazine's rail in two panes (a little smaller); else over the page.
  const topFor = (rail: boolean) => (
    <>
      <div className={`relative flex items-center justify-between gap-3 ${rail ? 'mb-3' : 'mb-5'}`}>
        <div className="flex min-w-0 items-center gap-3">
          {!isTab && (
            <button
              onClick={() => router.back()}
              className="p-1.5 hover:bg-app-hover rounded-lg transition"
              aria-label="Back"
            >
              <ArrowLeft className="w-5 h-5 text-app-text" />
            </button>
          )}
          <div className="min-w-0">
            <h1 className={`${rail ? 'text-lg' : 'text-xl'} font-bold leading-tight text-app-text`}>Today</h1>
            {edition ? <p className="truncate text-xs font-medium text-app-text-secondary" data-testid="aroundYouEdition">{edition}</p> : null}
            {firstVisit ? <p className="text-[14px] font-medium text-app-text-secondary">No address yet</p> : null}
            {/* The edition's line is held while Around you is on its way, so the switch under it doesn't move. */}
            {!edition && aroundPending ? <p className="text-xs" aria-hidden="true">&nbsp;</p> : null}
          </div>
        </div>
        <div className="flex flex-shrink-0 items-center gap-2">
          {showAround && magazine ? <TopicsButton magazine={magazine} /> : null}
          <button
            onClick={() => { void refresh(); }}
            disabled={refreshing}
            className="flex items-center gap-1.5 text-sm text-app-text-secondary hover:text-app-text transition disabled:opacity-50"
            aria-label="Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span className={rail ? 'sr-only' : undefined}>Refresh</span>
          </button>
        </div>
      </div>

      {aroundData || aroundPending ? <TodayHalfSwitch half={half} onChange={chooseHalf} compact={rail} /> : null}
      {/* Today has loaded, with its At home | Around you switch if there is one: its guidance card may show. */}
      {!loading && !error && !around.isLoading ? <GuidanceScreen name="today" /> : null}
    </>
  );
  const todayTop = reading ? null : topFor(split);

  const firstVisitPage = (opening: IdeaWant | null) => {
    const doorCards = doorFirst ? (
      <TodayDoorCards mailWaiting={launchFeatures.mailbox ? unreadMail : 0} businessMap={businessMapOn}
        onOpenMail={() => router.push('/app/mailbox/personal')} onOpenBusinesses={() => router.push('/app/discover')} />
    ) : null;
    // Only what needs them: "You're all set" would answer a question nobody asked yet. Before the question only when it
    // can't wait; a letter comes after it.
    const waits = oneNeed.lead || oneNeed.undoing || oneNeed.problem || oneNeed.elsewhere || oneNeed.takingCare?.line;
    const first = !!oneNeed.undoing || oneNeed.lead?.group === 'soon';
    return (
      <FirstVisitPage top={topFor(false)} opening={opening} onChoose={openChoice.choose} underAsk={<TodayStarts home={hasHome} />}
        before={<><TodayPlans /><TodayCrewDays />{doorCards}{waits && first ? oneNeedCard : null}</>}
        after={(
          <>
            {waits && !first ? oneNeedCard : null}
            {/* What the start card offered before: this city's Today, and an address. */}
            <RowList>
              <Row look={LOOKS.sun} title="Today starts where you are" line={locationOff ? 'Location is off for Pantopus. You can type your address instead.' : 'See the sun, weather and air for your city now.'}
                onOpen={readingLocation ? () => undefined : () => { void readLocation(); }} testId="today.areaStart.useLocation" />
              <Row look={LOOKS.home} title="Add your address" line="Pickup day, tax deadlines, council meetings and alerts for your street." href={ADDRESS_FIRST_PATH} testId="today.areaStart.typeAddress" />
            </RowList>
            <BallotTodaySection data={ballot} />
          </>
        )} />
    );
  };

  const page = (opening: IdeaWant | null) => (
    // Two panes fill the window under the app's header exactly (the shell's main already sits below it), so the page
    // itself never scrolls; the panes do.
    // While Around you is on its way the frame is the one it will have: the page below 1,024 px, two panes from it (CSS,
    // so it is right from the server's first paint).
    <div className={`bg-app ${split ? 'min-h-[calc(100dvh-3.5rem)]' : aroundPending ? 'min-h-screen pb-16 lg:min-h-[calc(100dvh-3.5rem)] lg:pb-0' : 'min-h-screen pb-16'}`}>
      <div className={split ? 'mx-auto max-w-[1480px] lg:px-6' : aroundPending ? `mx-auto max-w-3xl ${routeStory ? 'sm:px-4 sm:py-6' : 'px-4 py-6'} lg:max-w-[1480px] lg:px-6 lg:py-0` : reading ? 'max-w-3xl mx-auto sm:px-4 sm:py-6' : `max-w-3xl mx-auto px-4 py-6${dayFrame ? ' xl:max-w-[1200px]' : ''}`}>
        {split || aroundPending ? null : todayTop}
        {simpler && !loading && query.data !== undefined ? <AgeLine readAt={showAround ? around.dataUpdatedAt : query.dataUpdatedAt} updating={showAround ? around.isFetching : query.isFetching} /> : null}
        {aroundPending ? <AroundYouLoading top={topFor(false)} railTop={topFor(true)} story={!!routeStory} /> : null}
        {loneStory && routeStory ? (
          <div className="sm:border sm:border-app">
            <StoryReader
              storyId={routeStory}
              account={viewerId}
              card={null}
              prev={null}
              next={null}
              onOpenStory={(step) => replaceStoryPath(step.id)}
              onBack={() => leaveStory(todayBase)}
              backLabel="Today"
              layout="page"
              now={hydrated ? Date.now() : null}
              currentUserId={viewerId ?? undefined}
            />
          </div>
        ) : null}
        {showAround && aroundData && magazine ? (
          <AroundYouView
            data={{ ...aroundData, magazine }}
            queryKey={aroundRead.queryKey}
            account={viewerId}
            now={hydrated ? aroundNow : null}
            storyId={routeStory}
            basePath={`${todayBase}?half=around`}
            top={split ? todayTop : null}
            rightNow={rightNowOver}
            rightNowBelow={rightNowBelow}
            currentUserId={viewerId ?? undefined}
          />
        ) : null}
        {showAround && !magazine && rightNowOver ? <div className="mb-5">{rightNowOver}</div> : null}
        {showAround && aroundData && !magazine ? <AroundYouPanel data={aroundData} now={hydrated ? aroundNow : null} queryKey={aroundRead.queryKey} /> : null}
        {showAround && !magazine && rightNowBelow ? <div className="mt-5">{rightNowBelow}</div> : null}

        {/* At home: Today as it was. It stays mounted under Around you, so coming back is instant. */}
        <div className={showAround || loneStory || aroundPending ? 'hidden' : undefined} data-testid="todayAtHome">
        {!loading && !showAround && <><TodayPlans /><TodayCrewDays /></>}
        {!loading && !showAround && doorFirst ? (
          <div className="mb-4">
            <TodayDoorCards
              mailWaiting={launchFeatures.mailbox ? unreadMail : 0}
              businessMap={businessMapOn}
              onOpenMail={() => router.push('/app/mailbox/personal')}
              onOpenBusinesses={() => router.push('/app/discover')}
            />
          </div>
        ) : null}
        {/* Loading skeleton */}
        {loading && (
          <div className="rounded-2xl border border-app bg-surface dark:bg-surface-dark p-6 animate-pulse space-y-5">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded-xl bg-surface-muted dark:bg-gray-700" />
              <div className="space-y-2 flex-1">
                <div className="h-5 bg-surface-muted dark:bg-gray-700 rounded w-24" />
                <div className="h-3 bg-surface-muted dark:bg-gray-700 rounded w-40" />
              </div>
            </div>
            <div className="h-4 bg-surface-muted dark:bg-gray-700 rounded w-full" />
            <div className="h-4 bg-surface-muted dark:bg-gray-700 rounded w-5/6" />
            <div className="h-20 bg-surface-muted dark:bg-gray-700 rounded" />
          </div>
        )}
        {/* The Ask bar works at once, before the day is here */}
        {loading && simpler ? <div className="mt-4 space-y-4"><TodayAsk on homeId={null} home={hasHome} />{oneNeedCard}</div> : null}

        {/* A refresh failed and the briefing shown is older than its max shown age */}
        {!loading && showStaleLine && !(simpler && query.isFetching) && (
          <div className="mb-3 flex items-center justify-between gap-3 px-1 text-xs text-app-text-secondary" role="status">
            <span>Couldn’t refresh. Showing {new Date(query.dataUpdatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.</span>
            <button onClick={() => { void refresh(); }} disabled={refreshing} className="font-semibold text-primary-600 dark:text-primary-400 hover:underline disabled:opacity-50">
              Retry
            </button>
          </div>
        )}

        {/* No house to sit under (no place yet, a claim in review, a briefing that couldn't be read): the quick buttons and
            what needs you come first all the same */}
        {!loading && !briefing ? (
          <div className="mb-4 space-y-4">
            <TodayAsk on={simpler} homeId={null} home={hasHome} />
            {needsYou}
          </div>
        ) : null}
        {!loading && error && simpler ? (
          <CouldNotLoad title="Couldn’t load your day" body="It may be your connection, or it may be us. Things you’ve set up, like a weekly plan, may still go ahead."
            trying={refreshing || query.isFetching} onRetry={() => { void refresh(); }} testId="today.couldNotLoad" />
        ) : null}

        {/* Error */}
        {!loading && error && !simpler && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-800/40 bg-amber-50 dark:bg-amber-900/20 p-4 flex items-center justify-between">
            <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400 text-sm">
              <AlertTriangle className="w-4 h-4" />
              <span>{error || 'Could not load today’s briefing'}</span>
            </div>
            <button
              onClick={() => { void refresh(); }}
              className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline"
            >
              Retry
            </button>
          </div>
        )}

        {/* A claim in review: its address's Today, the claim's status on top */}
        {!loading && !error && (!today || today.display_mode === 'hidden') && claim && claimToday ? (
          <div className="space-y-4">
            <VerifyBanner
              icon={Clock}
              title={`Your claim is in review. ${claimWaitingLabel(claim)}.`}
              cta="Check claim status"
              onClick={() => router.push('/app/homes')}
            />
            <PlaceRefreshContext.Provider value={{ refresh: () => { void claimTodayQuery.refetch(); }, refreshing: claimTodayQuery.isFetching }}>
              <TodayDetail intelligence={claimToday} embedded />
            </PlaceRefreshContext.Provider>
          </div>
        ) : null}

        {/* Empty; with no place at all, Today starts where you are (TABCARD 4a) */}
        {!loading && !error && (!today || today.display_mode === 'hidden') && !(claim && claimToday) && !areaView && (
          <div className="space-y-4">
            {noPlace && !(simpler && !finding.known) ? (
              <TodayAreaStart
                reading={readingLocation}
                denied={locationOff}
                onUseLocation={() => { void readLocation(); }}
                onTypeAddress={() => router.push(ADDRESS_FIRST_PATH)}
              />
            ) : (
              <div className="rounded-xl border border-app bg-surface dark:bg-surface-dark p-8 text-center">
                {/* Wait for the claims and your places, so "No briefing" doesn't flash before a claim in review or the start card. */}
                {claims.isPending || claimTodayPending || checkingPlaces || (noPlace && simpler) ? (
                  <p className="text-sm text-app-text-secondary" aria-hidden="true">&nbsp;</p>
                ) : claimNote ? (
                  <>
                    <p className="text-base font-semibold text-app-text">{claimNote.title}</p>
                    <p className="mt-1 text-sm text-app-text-secondary">{claimNote.description}</p>
                    <button
                      onClick={() => router.push('/app/homes')}
                      className="mt-4 text-sm font-semibold text-primary-600 dark:text-primary-400 hover:underline"
                    >
                      Check status
                    </button>
                  </>
                ) : (
                  <p className="text-sm text-app-text-secondary">No briefing available right now.</p>
                )}
              </div>
            )}
            <BallotTodaySection data={ballot} />
          </div>
        )}

        {/* Content. With the home's day (one Today, 2026-12-03), two columns on a wide window, as the apps lay out the
            open iPhone Duo and iPad: the day at home beside the day outside; one column in that order below. */}
        {!loading && !error && briefing && (
          <div className={dayFrame ? 'space-y-4 xl:grid xl:grid-cols-[minmax(0,7fr)_minmax(0,6fr)] xl:items-start xl:gap-6 xl:space-y-0' : 'space-y-4'}>
          <div className="space-y-4">
            {needsFirst ? needsYou : null}
            {/* Main card */}
            <div className="rounded-2xl border border-app bg-surface dark:bg-surface-dark overflow-hidden">
              {/* Location + freshness */}
              <div className="flex flex-wrap items-center justify-between gap-x-3 px-5 pt-4">
                <div className="flex min-w-0 items-center gap-1.5 text-xs text-app-text-muted">
                  <MapPin className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{placeIntel ? detailAddress(placeIntel.place) : briefing.location.label}</span>
                </div>
                <span className="text-[11px] text-app-text-muted">
                  {hydrated ? `Updated ${freshnessLabel(briefing.fetched_at)}` : null}
                </span>
              </div>

              {/* Weather panel */}
              {briefing.weather && sky && (
                <SkyCard
                  input={sky}
                  at={Date.parse(briefing.fetched_at)}
                  temp={briefing.weather.current_temp_f}
                  label={briefing.weather.condition_label}
                  chips={[
                    ...(briefing.weather.high_f != null && briefing.weather.low_f != null ? [`H ${briefing.weather.high_f}° · L ${briefing.weather.low_f}°`] : []),
                    // No clock in them: drawn from the first paint, so the sky's chips don't wrap later.
                    ...(placeIntel ? placeWeatherChips(placeIntel) : []),
                  ]}
                  className="mt-3 mb-4"
                  presses={presses}
                  short={simpler}
                />
              )}

              {/* Ask Pantopus, Order & Book, Pay and Post, right under the house (navigation simplification, spec 2.1) */}
              <div className={`mx-5 mb-4${briefing.weather && sky ? '' : ' mt-3'}`}>
                <TodayAsk on={simpler} homeId={primaryHome?.id ?? null} home={hasHome} />
              </div>
            </div>

            {hydrated ? null : <NeedsYouHeld id="today-one-need" className={dayFrame ? 'xl:hidden' : ''} />}
            {needsFirst ? null : needsYou}
            {finds && areaView ? <ChoiceRows opening={opening} onChoose={openChoice.choose} /> : null}

            {/* The day in words; left out while there is none of it */}
            <div className="overflow-hidden rounded-2xl border border-app bg-surface pt-4 empty:hidden dark:bg-surface-dark [&>section:first-child]:border-t-0 [&>section:first-child]:pt-0">
              {/* Precipitation outlook */}
              {briefing.weather?.precipitation_next_6h && (
                <div className="mx-5 mb-3 flex items-center gap-2 px-3 py-2 rounded-lg bg-blue-50 dark:bg-blue-900/20">
                  <Droplets className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span className="text-xs text-blue-700 dark:text-blue-400">
                    Precipitation expected in the next 6 hours
                    {/* An hour that has already started isn't "expected around" its first minute. */}
                    {hydrated && briefing.weather.precipitation_start_at && new Date(briefing.weather.precipitation_start_at).getTime() > Date.now() && (
                      <> — around {new Date(briefing.weather.precipitation_start_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</>
                    )}
                    {/* Until this browser's clock is known, the time's room is held, so a phone's line wraps as it will. */}
                    {!hydrated && briefing.weather.precipitation_start_at && Date.parse(briefing.weather.precipitation_start_at) > Date.parse(briefing.fetched_at) ? (
                      <span className="invisible" aria-hidden="true"> — around 12:00 PM</span>
                    ) : null}
                  </span>
                </div>
              )}

              {/* Today's long brief (2026-12-04) in place of the summary; the summary when the server has none */}
              {brief?.groups?.length ? (
                <TodayDayBrief
                  brief={brief}
                  onSaved={() => { void queryClient.invalidateQueries({ queryKey: queryKeys.hubToday() }); }}
                />
              ) : null}

              {/* Summary */}
              {!briefing.morning_brief?.groups?.length && summary && !repeatsCondition(summary, briefing.weather?.condition_label) && (
                <p className="px-5 pb-4 text-[15px] leading-relaxed text-app-text">
                  {summary}
                </p>
              )}

              {/* AQI */}
              {briefing.aqi?.is_noteworthy && !(placeIntel && placeShows(placeIntel, 'air_quality')) && (
                <div className="mx-5 mb-4 flex items-center gap-2 px-3 py-2 rounded-lg bg-orange-50 dark:bg-orange-900/20">
                  <Wind className="w-4 h-4 text-orange-500 dark:text-orange-400" />
                  <span className="text-sm font-semibold text-orange-700 dark:text-orange-400">
                    AQI {briefing.aqi.index} — {briefing.aqi.category}
                  </span>
                </div>
              )}

              {/* Top local briefs around you (2026-12-02): open in Around you's Story Reader */}
              {localBriefs.length ? <LocalBriefs briefs={localBriefs} onOpen={openBrief} /> : null}

              {/* Actions (one that opens this page has no button) */}
              {briefing.actions.some((action) => action.route !== '/app/hub/today') && (
                <div className="border-t border-app-border/50 px-5 py-3 flex flex-wrap gap-2 first:border-t-0 first:pt-0">
                  {briefing.actions.map((action, i) => {
                    const isChangeLocation = action.route === '/app/location';
                    const isViewDetails = action.route === '/app/hub/today';
                    if (isViewDetails) return null; // already on this page
                    return (
                      <button
                        key={i}
                        onClick={() => {
                          if (isChangeLocation) {
                            setShowLocationPicker(true);
                          } else {
                            openRoute(action.route);
                          }
                        }}
                        className="text-sm font-semibold px-3.5 py-2 rounded-lg border border-app text-primary-600 dark:text-primary-400 hover:bg-primary-50 dark:hover:bg-primary-900/20 transition"
                      >
                        {action.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* The hours ahead, under the sky (Place's Today page) */}
            {placeDay ? <PlaceDayHours intelligence={placeDay} /> : slots?.hours ? <DaySlot height={slots.hours} /> : null}

            {/* The house on Today: the question that is already answered */}
            {question ? (
              <TodayPickupQuestion event={question} saving={savingQuestion} error={questionError}
                onYes={() => { void answerQuestion(); }} onChange={() => setPickupAsk({ n: ++askN.current, kind: 'edit' })} />
            ) : null}
            {showDispatchAsk ? <WhatDoYouNeed homeId={calendarHomeId} onGone={() => setDispatchGone(true)} /> : null}

            {/* Your area's city (TABCARD 4a): the sun, how long until it rises or sets */}
            {areaSun ? <SunCard data={areaSun} countdown /> : null}

            {/* Ballot P0 (ballot_p0): ballot week and "Moved this year?" */}
            <BallotTodaySection data={ballot} />

            {/* Alerts: an out-of-date alert check is never shown as "no alerts" (contract §4) */}
            {alertsUnavailable && (
              <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-app bg-surface dark:bg-surface-dark" role="status">
                <span className="text-sm text-app-text-secondary">Alerts unavailable</span>
                <button onClick={() => { void refresh(); }} disabled={refreshing} className="text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline disabled:opacity-50">
                  Retry
                </button>
              </div>
            )}
            {/* The home's alerts with "No active alerts" (Place's Today page), else the briefing's */}
            {!alertsUnavailable && placeDay ? <PlaceRefreshContext.Provider value={dayRefresh}><PlaceDayAlerts intelligence={placeDay} /></PlaceRefreshContext.Provider> : null}
            {!alertsUnavailable && slots?.alerts ? <DaySlot height={slots.alerts} /> : null}
            {!alertsUnavailable && !(placeIntel && placeShows(placeIntel, 'alerts')) && briefing.alerts.length > 0 && (
              <div className="space-y-2">
                {briefing.alerts.map((alert) => (
                  <div
                    key={alert.id}
                    className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800/40"
                  >
                    <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 flex-shrink-0 mt-0.5" />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-semibold text-red-700 dark:text-red-400">
                        {alert.title}
                      </div>
                      {hydrated && (alert.starts_at || alert.ends_at) && (
                        <div className="text-[11px] text-red-600/80 dark:text-red-400/80 mt-0.5">
                          {alert.starts_at && new Date(alert.starts_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                          {alert.ends_at && <> – {new Date(alert.ends_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</>}
                        </div>
                      )}
                    </div>
                    {/* Share (2026-11-29: what can be public is shareable): the alert's name and the town's public page,
                        which shows its weather, air and alerts to anyone. Only for a home's Today: never the street. */}
                    {briefing.location.town ? (
                      <button
                        type="button"
                        data-testid="today.alert.share"
                        onClick={() => {
                          void shareAlert(alert.title, briefing.location.town!).then((done) => {
                            if (done === 'copied') setAlertCopied(alert.id);
                          });
                        }}
                        className="shrink-0 min-h-[44px] px-1 text-xs font-semibold text-red-700 dark:text-red-400 hover:underline"
                      >
                        {alertCopied === alert.id ? 'Link copied' : 'Share'}
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}

            {/* Christmas cards (TABCARD 2a): the countdown, under the sky and what needs you (ballot, alerts), above
                the rest of the day. Shown once hydrated: it goes by this browser's date. */}
            {hydrated ? <ChristmasCountdown /> : null}

            {/* Coming up at home: the household's next two weeks, with the pickup schedule one tap away */}
            {calendarHomeId && !homeCalendar.data && homeCalendar.isPending ? <DaySlot height={COMING_UP_SLOT} /> : null}
            {calendarHomeId && (homeCalendar.data?.calendar || coming.length > 0) ? (
              <section id={TODAY_COMING_UP_ID} aria-labelledby="today-coming-up" className="scroll-mt-24">
                {/* The small label every At home section has (one Today, 2026-12-03). */}
                <h2 id="today-coming-up" className="mb-2 px-1 text-[11px] font-bold uppercase tracking-[0.08em] text-app-text-muted">Coming up at home</h2>
                {homeCalendar.data?.calendar ? <AddressCalendarCard homeId={calendarHomeId} data={homeCalendar.data.calendar} onToday ask={pickupAsk} /> : null}
                {homeCalendar.data?.calendar && placeIntel ? <PlaceDayCalendarSource intelligence={placeIntel} /> : null}
                <ComingTasks homeId={calendarHomeId} tasks={coming} />
              </section>
            ) : null}
          </div>

          <div className="space-y-4">
            {hydrated || !dayFrame ? null : <NeedsYouHeld id="today-one-need-beside" className="hidden xl:block" />}
            {needsBeside ? oneNeedCard : null}
            {/* The day outside (Place's Today page): the next five days, "Good day to…", the air and the sun */}
            {placeDay ? <PlaceRefreshContext.Provider value={dayRefresh}><PlaceDayConditions intelligence={placeDay} /></PlaceRefreshContext.Provider> : slots?.conditions ? <DaySlot height={slots.conditions} /> : null}

            {/* Seasonal tip — only when the ranked signals did not already
                surface it as a card (they usually do; showing both read as
                the same sentence twice). */}
            {briefing.seasonal?.tip && !briefing.signals.some((s) => s.kind === 'seasonal') && (
              <div className="flex items-start gap-2.5 p-4 rounded-xl bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800/40">
                <Leaf className="w-4 h-4 text-green-600 dark:text-green-400 flex-shrink-0 mt-0.5" />
                <p className="text-sm text-green-800 dark:text-green-400 leading-relaxed">
                  {briefing.seasonal.tip}
                </p>
              </div>
            )}

            {/* Signals */}
            {signals.length > 0 && (
              <div className="rounded-2xl border border-app bg-surface dark:bg-surface-dark p-5">
                <h2 className="text-xs font-bold text-app-text-muted uppercase tracking-wider mb-3">
                  Signals
                </h2>
                <div className="space-y-2">
                  {signals.map((signal, i) => {
                    const bg = URGENCY_BG[signal.urgency] || URGENCY_BG.low;
                    const text = URGENCY_TEXT[signal.urgency] || URGENCY_TEXT.low;
                    const body = (
                      <>
                        <div className={`mt-0.5 ${text}`}>
                          <SignalIcon kind={signal.kind} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className={`text-sm font-semibold ${text}`}>
                            {signal.label}
                          </div>
                          {signal.detail && (
                            <div className="text-xs text-app-text-secondary mt-1 leading-relaxed">
                              {signal.detail}
                            </div>
                          )}
                        </div>
                        {signal.action && (
                          <span className={`text-[11px] font-semibold ${text} opacity-80 flex-shrink-0 mt-1 whitespace-nowrap`}>
                            {signal.action.label} →
                          </span>
                        )}
                      </>
                    );
                    const baseCls = `w-full flex items-start gap-3 px-3.5 py-3 rounded-xl border ${bg} text-left`;
                    return signal.action ? (
                      <button
                        key={i}
                        onClick={() => openRoute(signal.action!.route)}
                        className={`${baseCls} hover:opacity-80 transition`}
                      >
                        {body}
                      </button>
                    ) : (
                      <div key={i} className={baseCls}>
                        {body}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {placeDay || dayWaiting ? <PlaceDayComingSoon /> : null}

            {/* Your area's city ends with the way to the rest of Today */}
            {areaView && !doorIntent ? <TodayAreaAddAddress onAdd={() => router.push(ADDRESS_FIRST_PATH)} /> : null}

            {/* Meta footer; with the home's day each part names its own source instead */}
            {!placeDay && !dayWaiting && briefing.meta.providers_used.length > 0 && (
              <div className="text-[11px] text-app-text-muted px-1">
                Sources: {briefing.meta.providers_used.map((p) => PROVIDER_NAMES[p] ?? p).join(', ')}
                {briefing.meta.partial_failures.length > 0 && (
                  <> · Some data unavailable: {briefing.meta.partial_failures.map((f) => SECTION_NAMES[f] ?? f).join(', ')}</>
                )}
              </div>
            )}
          </div>
          </div>
        )}
        </div>
      </div>

      {showLocationPicker && (
        <ChangeLocationModal
          onClose={() => setShowLocationPicker(false)}
          onLocationChanged={() => {
            queryClient.invalidateQueries({ queryKey: queryKeys.hubToday() });
            queryClient.invalidateQueries({ queryKey: queryKeys.hub() });
          }}
        />
      )}
    </div>
  );

  if (!finds) return page(null);
  return (
    <div className="min-h-screen bg-app">
      {openChoice.follow}
      <FindSomething base={todayBase} want={openChoice.want} onLeave={openChoice.leave}>{(opening) => (firstVisit ? firstVisitPage(opening) : page(opening))}</FindSomething>
    </div>
  );
}
