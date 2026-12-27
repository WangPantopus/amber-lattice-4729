'use client';

// Reads Needs you (GET /api/ai/needs-you?view=today) and turns it into what the screens draw. The order, the words and
// what is left out are the server's; this keeps the first item still while someone is looking at it, takes an item off
// when its time has passed or its task was marked done, and runs the buttons.

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ai, plans } from '@pantopus/api';
import { DISPATCH_LOOK, NEED_LOOK, OTHER_LOOK } from '@/components/hub/TodayHouse';
import { answerNewTime } from '@/components/scheduling/NewTime';
import { TODAY_COMING_UP_ID, requestPickupLight } from '@/components/place/detail/pickupSaved';
import { toast } from '@/components/ui/toast-store';
import { useSocketEvent } from '@/hooks/useSocket';
import { webPathForAppLink } from '@/lib/appLinks';
import { launchFeatures } from '@/lib/featureFlags';
import { sayNotToday, saidNotToday } from '@/lib/findingThings';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { TABLES_PATH, useAnyDeal, useDealItems, useFindingThings, useGigScope } from '@/lib/takenCareOf';
import { planChangePath } from '@/components/planMessages/planChange';
import { tellAbout, type Tell } from '@/components/planMessages/TellGroup';
import { ELSEWHERE, remember } from '@/components/tableRequests/elsewhere';
import { keepTable, mayMove, moveTable } from '@/components/tableRequests/moves';
import type { Need, NeedButton } from './NeedsYouCard';
import { useDoneTask } from './doneTask';
import { NEEDS_YOU_KEY } from './keys';
import type { Look } from './parts';
import { askFirst, useSettling, type Settling } from './useSettling';

/** Section 9's words, for when the server gives none. */
export const DID_NOT_SAVE = 'That didn’t save. Try again.';
const COULD_NOT_CHECK = {
  title: 'We couldn’t check what needs you',
  line: 'Something may be waiting. Things you’ve set up, like a weekly plan, may still go ahead.',
};

/** What this website opens (contract 3.4). It has no page for one of the assistant's suggestions. */
const OPENS = ['plan', 'plan_requests', 'task', 'home_members', 'notifications', 'connections', 'post', 'dispatch', 'business_dispatch',
  'business_orders', 'order', 'invoice', 'activity', 'week', 'plan_tell', 'table', 'business_tables', 'away', 'chat', ...(launchFeatures.mailbox ? ['mailbox'] : [])];

const SAME_LOOK: Record<string, string> = {
  task: 'task_assigned', bill: 'commerce_bill', money_request: 'commerce_bill', order_ready: 'commerce_order', appointment: 'commerce_booking',
  booking_new_time: 'commerce_booking', quote: 'commerce_quote', pickup_tomorrow: 'pickup',
};
const lookOf = (item: ai.NeedItem): Look => {
  if (item.type === 'task' && item.line?.startsWith('Was due')) return NEED_LOOK.task_overdue;
  return NEED_LOOK[SAME_LOOK[item.type] ?? item.type] ?? (item.type.startsWith('dispatch') ? DISPATCH_LOOK : OTHER_LOOK);
};

/** The page a link of this item opens. A booking's new time: the list, with that booking first. A chat: with the way back to `here`. */
function pageFor(item: ai.NeedItem, link: string | null | undefined, here: string | null): string | null {
  const page = webPathForAppLink(link);
  if (page && here && /^\/app\/chat\/[^/?]+$/.test(page)) return `${page}?returnTo=${encodeURIComponent(here)}`;
  return page && item.type === 'booking_new_time' && item.subject?.id && page.includes('tab=bookings') ? `${page}&booking=${encodeURIComponent(item.subject.id)}` : page;
}

interface Shown { answer: ai.NeedsYouToday; homeId: string | null; readAt: number }

export interface NeedsYou {
  /** Nothing to show yet: the first answer is on its way. */
  waiting: boolean;
  lead: Need | null;
  others: Need[];
  moreLine: string | null;
  pageLine: string | null;
  groups: { key: string; title: string; needs: Need[] }[];
  quiet: { title: string; line: string | null } | null;
  /** While nothing needs them: one plan or event soon (`finding_things`), until "Not today". */
  idea: ai.Idea | null;
  notToday: () => void;
  /** Nothing found, and not everything could be checked. */
  problem: { title: string; line: string | null } | null;
  /** Something was found, but not everything could be checked. */
  incomplete: boolean;
  elsewhere: string | null;
  /** While away: one line about home. Theirs alone, so it is drawn here and handed to nothing else. */
  away: ai.NeedsYouToday['away'];
  homeClock: ai.NeedsYouToday['home_clock'];
  takingCare: { count: number; paused: boolean; line: string | null } | null;
  /** The group being told, on the sheet over the page (contract 15, section 4). */
  telling: Tell | null;
  closeTelling: () => void;
  /** The group has been told: what needs them next may lead now. */
  told: () => void;
  /** The task that can still be undone. */
  undoing: { title: string } | null;
  undo: () => void;
  /** Keeps a double click, or a held Enter, from pressing what has just moved into its place. */
  settling: Settling;
  retry: () => void;
  trying: boolean;
  /** When what is shown was read (ms), and whether it is being read again. */
  readAt: number;
  updating: boolean;
  /** The kinds of things listed, so the rest of Today doesn't say them twice. */
  types: ReadonlySet<string>;
  /** And each thing itself (a task, a bill), by its id. */
  subjects: ReadonlySet<string>;
}

/** `homeId`: the home Today shows. `onPickupDays`: shows the pickup days; without it, Today opens on them. */
export function useNeedsYou({ enabled, homeId, onPickupDays, account = null }: { enabled: boolean; homeId: string | null; onPickupDays?: () => void; /** Whose Today this is: "Not today" is kept for them. Without one, no idea is shown. */ account?: string | null }): NeedsYou {
  const router = useRouter();
  const here = usePathname();
  const client = useQueryClient();
  /** The first item on the screen, for the line under it when a new answer would lead with another. */
  const firstShown = useRef<string | null>(null);
  // With the deal agent's switches on also Compare bids, one bid, an offer for discussion, a task, and a deal's own page.
  const scope = useGigScope(enabled).on;
  const itemsOn = useDealItems(enabled).on;
  const dealsOn = useAnyDeal(enabled).on;
  const alsoOpens = [...(scope ? ['bids', 'bid', 'talk', 'gig'] : []), ...(itemsOn ? ['listing', 'listing_offers', 'listing_ask', 'listing_talk'] : []), ...(dealsOn ? ['deal'] : [])];
  const query = useQuery({
    queryKey: [...NEEDS_YOU_KEY, homeId, ...alsoOpens],
    queryFn: () => ai.getNeedsYouToday(homeId, [...OPENS, ...alsoOpens, ...(homeId ? ['pickup_days'] : [])], firstShown.current),
    enabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: 1,
  });
  const latest = query.data?.view ? query.data : undefined;
  // An answer without `view`: the switch went off for this person. Read the switch again; the old screen comes back.
  const switchedOff = enabled && !!query.data && !query.data.view;
  useEffect(() => { if (switchedOff) void client.invalidateQueries({ queryKey: ['featureFlag', 'taken_care_of'] }); }, [switchedOff, client]);

  const { dataUpdatedAt, refetch } = query;
  const [openedAt] = useState(() => Date.now());
  // From when a new answer may bring another first item: since the page appeared, or since a refresh or an act.
  const takeFrom = useRef<number | null>(openedAt);
  const takeNext = useCallback(() => { takeFrom.current = Date.now(); }, []);
  const acted = useRef(false);
  const act = useCallback(() => { acted.current = true; takeNext(); }, [takeNext]);
  const { undo: undoing, gone, done, undoIt } = useDoneTask(act);
  const [now, setNow] = useState(openedAt);
  const stillThere = (from: Shown) => [...(from.answer.lead ? [from.answer.lead] : []), ...from.answer.more].filter((item) => {
    const told = gone.get(item.id);
    return !(told === null || (told !== undefined && from.readAt <= told)) && !(item.hide_after && Date.parse(item.hide_after) <= now);
  });

  // ── Today's idea ──
  const finding = useFindingThings(enabled).on;
  const online = useOnlineStatus().isOnline;
  const [refused, setRefused] = useState(0);
  const ideaOf = (from: ai.NeedsYouToday | undefined): ai.Idea | null => {
    const idea = finding && from?.state === 'quiet' ? from.idea ?? null : null;
    return idea && account && !(idea.hide_after && Date.parse(idea.hide_after) <= now) && !saidNotToday(account, from?.time_zone) && refused === 0 ? idea : null;
  };

  // ── The first item stays still ──
  // A new answer with another first item waits until Today next appears, a refresh, or the person acts.
  const [shown, setShown] = useState<Shown | null>(null);
  useEffect(() => {
    if (!latest) return;
    const leads = shown?.homeId === homeId ? stillThere(shown)[0]?.id : undefined;
    // Neither is an idea swapped while it is read, nor "You're all set" for one.
    const reading = finding && !!shown && shown.homeId === homeId && shown.answer.state === 'quiet' && (!!ideaOf(shown.answer) || latest.state === 'quiet')
      && (ideaOf(shown.answer)?.id ?? null) !== (ideaOf(latest)?.id ?? null);
    if (reading && takeFrom.current === null) return;
    if (!leads || takeFrom.current !== null || leads === latest.lead?.id) setShown({ answer: latest, homeId, readAt: dataUpdatedAt });
    if (takeFrom.current !== null && dataUpdatedAt >= takeFrom.current) takeFrom.current = null;
    // Only a new answer (or another home) is weighed, against what is on the screen then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latest, dataUpdatedAt, homeId]);
  useEffect(() => {
    // The clock first: after a sleep, also without a connection, what has passed goes before anything is read.
    const back = () => { if (document.visibilityState === 'visible') { setNow(Date.now()); takeNext(); } };
    const awake = () => setNow(Date.now());
    document.addEventListener('visibilitychange', back);
    for (const name of ['focus', 'pageshow', 'online', 'offline']) window.addEventListener(name, awake);
    return () => {
      document.removeEventListener('visibilitychange', back);
      for (const name of ['focus', 'pageshow', 'online', 'offline']) window.removeEventListener(name, awake);
    };
  }, [takeNext]);

  // Any notice may be about an order, a bill, a booking, a letter or a task: read again, once for several at a time.
  const soon = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (soon.current) clearTimeout(soon.current); }, []);
  useSocketEvent('notification:new', useCallback(() => {
    if (!enabled || soon.current) return;
    soon.current = setTimeout(() => { soon.current = null; void client.invalidateQueries({ queryKey: NEEDS_YOU_KEY }); }, 800);
  }, [enabled, client]));

  const refresh = useCallback(() => { takeNext(); void refetch(); }, [takeNext, refetch]);

  // ── What is still there ──
  const from = shown?.homeId === homeId ? shown : null;
  const answer = from?.answer;
  const total = answer ? answer.more.length + (answer.lead ? 1 : 0) : 0;
  const left = from ? stillThere(from) : [];
  const firstId = left[0]?.id ?? null;
  useEffect(() => { firstShown.current = firstId; }, [firstId]);
  // Wakes up when the next one's time has passed, and reads the list again.
  const idea = ideaOf(answer);
  const nextHide = Math.min(...left.map((item) => (item.hide_after ? Date.parse(item.hide_after) : Infinity)), idea?.hide_after ? Date.parse(idea.hide_after) : Infinity);
  const leadHide = left[0]?.hide_after ? Date.parse(left[0].hide_after) : idea ? nextHide : Infinity;
  useEffect(() => {
    if (!Number.isFinite(nextHide)) return;
    const timer = setTimeout(() => {
      setNow(Date.now());
      // The one that leads has gone: the next answer may bring another. One behind it leaves the first where it is.
      if (leadHide <= nextHide) takeNext();
      void refetch();
    }, Math.min(Math.max(nextHide - Date.now(), 0) + 50, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [nextHide, leadHide, takeNext, refetch]);

  // ── A second press isn't for the next one ──
  const listed = `${undoing?.itemId ?? ''}|${idea?.id ?? ''}|${left.map((item) => item.id).join('|')}`;
  const settling = useSettling(listed, acted);
  const undo = useCallback(() => { acted.current = true; undoIt(); }, [undoIt]);

  const zone = answer?.time_zone;
  const notToday = useCallback(() => {
    sayNotToday(account, zone);
    acted.current = true;
    setRefused((n) => n + 1);
  }, [account, zone]);

  // ── Buttons ──
  const [telling, setTelling] = useState<Tell | null>(null);
  const closeTelling = useCallback(() => setTelling(null), []);
  const told = useCallback(() => { act(); void refetch(); }, [act, refetch]);
  const [busy, setBusy] = useState<string | null>(null);
  const showPickupDays = useCallback(() => {
    if (onPickupDays) { onPickupDays(); return; }
    requestPickupLight();
    router.push(`/app/today#${TODAY_COMING_UP_ID}`);
  }, [onPickupDays, router]);
  const answerPlan = async (item: ai.NeedItem, action: ai.NeedAction, i: number) => {
    if (busy) return;
    if (!action.coming && !(await askFirst({ title: 'Leave this plan and its chat?', confirmLabel: 'Leave plan', cancelLabel: 'Not now', variant: 'destructive' }))) return;
    setBusy(`${item.id}:${i}`);
    try {
      await plans.stillComing(action.plan_id as string, action.coming === true);
      void client.invalidateQueries({ queryKey: ['plans'] });
      act();
      await refetch();
    } catch {
      toast.error(DID_NOT_SAVE);
    } finally {
      setBusy(null);
    }
  };
  // "Not now" on Your week: it leaves this list; the page itself stays open until the week closes.
  const notNow = async (item: ai.NeedItem, action: ai.NeedAction, i: number) => {
    if (busy) return;
    setBusy(`${item.id}:${i}`);
    try {
      await ai.weekNotNow(action.week_id as string);
      act();
      await refetch();
    } catch {
      toast.error(DID_NOT_SAVE);
    } finally {
      setBusy(null);
    }
  };
  // A table's answer (contract 15, 6.3). What it leaves to decide, such as moving the plan to the time the café offered, is
  // on its own page.
  const table = async (item: ai.NeedItem, action: ai.NeedAction, i: number) => {
    // An offer is refused, a held table is let go: the item's own words say which.
    if (busy || !(await mayMove(action.kind, /^no\b/i.test(action.label)))) return;
    setBusy(`${item.id}:${i}`);
    const { request, problem: words } = await moveTable(client, action.kind, action.request_id as string, action.change);
    if (words) toast.error(words);
    if (request) {
      if (!words && (request.id !== action.request_id || request.actions.some((next) => next.kind === 'plan_change'))) router.push(`${TABLES_PATH}/${request.id}`);
      else if (!words) toast.success(request.title);
      act();
      await refetch();
    }
    setBusy(null);
  };
  // The plan has changed, and the table stays as it is.
  const keep = async (item: ai.NeedItem, action: ai.NeedAction, i: number) => {
    if (busy) return;
    setBusy(`${item.id}:${i}`);
    const { problem: words } = await keepTable(client, action.request_id as string, action.change as string);
    if (words) toast.error(words);
    act();
    await refetch();
    setBusy(null);
  };
  // A business's new time for a booking: a yes counts only for the time that was here to read.
  const newTime = async (item: ai.NeedItem, action: ai.NeedAction, i: number) => {
    if (busy) return;
    setBusy(`${item.id}:${i}`);
    const { done, words } = await answerNewTime(action.booking_id as string, action.start_at as string, action.kind === 'booking_new_time_yes');
    if (!done && words) toast.info(words);
    act();
    await refetch();
    setBusy(null);
  };
  const buttonOf = (item: ai.NeedItem, action: ai.NeedAction, i: number): NeedButton[] => {
    const button = { key: `${action.kind}-${i}`, label: action.label, filled: action.style === 'filled', busy: busy === `${item.id}:${i}`, waits: busy !== null, moves: action.kind !== 'open' };
    switch (action.kind) {
      case 'open': {
        const href = pageFor(item, action.link, here);
        return href ? [{ ...button, href }] : [];
      }
      case 'task_done':
        return action.home_id && action.task_id
          ? [{ ...button, onPress: () => done({ itemId: item.id, homeId: action.home_id as string, taskId: action.task_id as string, title: item.title }) }] : [];
      case 'still_coming': return action.plan_id ? [{ ...button, onPress: () => { void answerPlan(item, action, i); } }] : [];
      case 'week_not_now': return action.week_id ? [{ ...button, onPress: () => { void notNow(item, action, i); } }] : [];
      case 'plan_change': return action.plan_id ? [{ ...button, moves: false, href: planChangePath(action) }] : [];
      case 'table_take':
      // "Take it" never without the line that says which table, and when.
      case 'table_let_go': return action.request_id && (action.kind !== 'table_take' || item.subtitle) ? [{ ...button, waits: button.waits || !online, onPress: () => { void table(item, action, i); } }] : [];
      case 'table_keep': return action.request_id && action.change ? [{ ...button, waits: button.waits || !online, onPress: () => { void keep(item, action, i); } }] : [];
      // On its own page, where what becomes of the old table is said before the tap.
      case 'table_ask_again': return action.request_id ? [{ ...button, href: `${TABLES_PATH}/${action.request_id}` }] : [];
      case 'table_elsewhere': return [{ ...button, moves: false, href: ELSEWHERE, onPress: () => remember(action) }];
      case 'plan_tell_open': { const planId = action.plan_id; return planId ? [{ ...button, onPress: () => setTelling({ planId, about: tellAbout(action.about), requestId: action.request_id }) }] : []; }
      case 'booking_new_time_yes':
      case 'booking_new_time_no': return action.booking_id && action.start_at ? [{ ...button, onPress: () => { void newTime(item, action, i); } }] : [];
      case 'pickup_days': return [{ ...button, onPress: showPickupDays }];
      default: return [];
    }
  };
  const needOf = (item: ai.NeedItem): Need => {
    const buttons = item.actions.flatMap((action, i) => buttonOf(item, action, i)).slice(0, 2);
    const href = pageFor(item, item.link, here);
    const only = href ? undefined : buttons.find((button) => button.onPress && !button.filled)?.onPress;
    return { id: item.id, type: item.type, group: item.group, look: lookOf(item), title: item.title, subtitle: item.subtitle, line: item.line, buttons, href, onOpen: only };
  };

  const needs = left.map(needOf);
  const [lead = null, ...others] = needs;
  // The app took one off itself: only how many are left is still known, not what comes next.
  const same = left.length === total ? latest : undefined;
  // While another item stays first, the newest answer's own line leaves out the one it would lead with.
  const kept = !!same && !!same.lead && same.lead.id !== left[0]?.id;
  const moreLine = others.length === 0 ? null : same ? (kept ? same.more_line_kept : null) ?? same.more_line ?? answer?.more_line ?? null : `${others.length} more`;
  const state = answer?.state;
  const failed = !answer && (query.isError || (query.fetchStatus === 'paused' && !query.data));
  const problem = failed ? COULD_NOT_CHECK : state === 'partial' && !lead ? answer?.problem ?? COULD_NOT_CHECK : null;
  return {
    waiting: enabled && !answer && !failed && !switchedOff,
    lead,
    others,
    moreLine,
    pageLine: same && same === answer ? answer.page_line : null,
    groups: (answer?.groups ?? []).map((group) => ({ ...group, needs: needs.filter((need) => need.group === group.key) })).filter((group) => group.needs.length > 0),
    // Never beside something at home that is open, also while an older answer is still shown.
    quiet: state === 'quiet' && !latest?.away?.open ? answer?.quiet ?? null : null,
    idea,
    notToday,
    problem,
    incomplete: state === 'partial' && !!lead,
    elsewhere: state === 'items' && !lead ? answer?.elsewhere?.line ?? null : null,
    away: latest?.away ?? null,
    homeClock: latest?.home_clock ?? null,
    takingCare: latest?.taking_care ?? null,
    telling,
    closeTelling,
    told,
    undoing: undoing ? { title: undoing.title } : null,
    undo,
    settling,
    retry: refresh,
    trying: query.isFetching,
    readAt: dataUpdatedAt,
    updating: query.isFetching && !!answer,
    types: new Set(left.map((item) => item.type)),
    subjects: new Set(left.flatMap((item) => (item.subject?.id ? [item.subject.id] : []))),
  };
}
