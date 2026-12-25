'use client';

// One table asked for at a café (contract 15, section 6.3), from the person's side: where it stands, until when, and the
// one or two things they can do. It is the same page from asking to the day itself. "Held" is the café's word, never ours.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Clock, Info } from 'lucide-react';
import { getAuthToken, tableRequests } from '@pantopus/api';
import { Decision } from '@/components/decision/Decision';
import type { DecisionButton, DecisionView } from '@/components/decision/types';
import { LOOKS } from '@/components/dayHelp/looks';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import TellGroup, { tellAbout, type Tell } from '@/components/planMessages/TellGroup';
import { planChangePath } from '@/components/planMessages/planChange';
import AgeLine from '@/components/takenCareOf/AgeLine';
import { CouldNotLoad, PageFrame, RowsWaiting, type Look } from '@/components/takenCareOf/parts';
import { useSettling } from '@/components/takenCareOf/useSettling';
import { useHydrated } from '@/hooks/useHydrated';
import { useSocketEvent } from '@/hooks/useSocket';
import { webPathForAppLink } from '@/lib/appLinks';
import { TABLES_PATH } from '@/lib/takenCareOf';
import { ELSEWHERE, remember } from './elsewhere';
import { askAgain, isTableMove, keepTable, LOOK_AGAIN_MS, MAYBE_SENT, mayMove, moveTable, statusOf, tableKey, type Moved } from './moves';

const OVER: Look = { icon: Clock, tile: 'bg-app-surface-sunken text-app-text-secondary' };
const LOOK: Record<string, Look> = {
  asked: LOOKS.shop, held: LOOKS.shop, other_time: LOOKS.shop, taken: { icon: Check, tile: 'bg-app-success-bg text-app-success' }, fell_through: LOOKS.peopleWaiting,
};
const HEADING = 'table-stands';

const WAITS = new Set(['asked', 'held', 'other_time']);
/** Its end has passed, and nobody has told this page yet what came of it. */
const hasEnded = (request: { state: string; ends_at: string | null } | undefined, now = Date.now()) => !!request && WAITS.has(request.state) && Date.parse(request.ends_at ?? '') <= now;

/** Tells the page when a request's time is over, once, so it never shows a hold that has ended. */
export function useEnd(endsAt: string | null | undefined, onEnd: () => void) {
  useEffect(() => {
    const at = Date.parse(endsAt ?? '');
    if (!Number.isFinite(at) || at <= Date.now()) return;
    const timer = setTimeout(onEnd, Math.min(at - Date.now() + 1000, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [endsAt, onEnd]);
}

/** The request that has just taken another's place: its page is a new one, and the keyboard goes on there. */
let arriving: string | null = null;

export default function TablePage({ id }: { id: string }) {
  const router = useRouter();
  const client = useQueryClient();
  const hydrated = useHydrated();
  const signedIn = hydrated && !!getAuthToken();
  useEffect(() => { if (hydrated && !signedIn) router.replace(`/login?redirectTo=${encodeURIComponent(`${TABLES_PATH}/${id}`)}`); }, [hydrated, signedIn, router, id]);
  const read = useQuery({
    queryKey: tableKey(id), queryFn: () => tableRequests.getTable(id), enabled: signedIn, staleTime: 0, refetchOnWindowFocus: true,
    refetchInterval: ({ state: { data } }) => (hasEnded(data) ? LOOK_AGAIN_MS / 6 : data && (WAITS.has(data.state) || data.state === 'taken') ? LOOK_AGAIN_MS : false),
    retry: (tries, error) => tries < 1 && statusOf(error) !== 404,
  });
  const { refetch } = read;
  const again = useCallback(() => { void refetch(); }, [refetch]);
  // The café's answer comes with a notice.
  useSocketEvent('notification:new', again);
  const request = read.data;
  useEnd(request?.ends_at, again);
  const gone = statusOf(read.error) === 404;
  // An answer that comes after they have left doesn't bring them back.
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  // The request that took this one's place is another page; the old one isn't gone back to.
  const follow = (answer: Moved) => {
    if (here.current && answer.request && answer.request.id !== id) {
      arriving = answer.request.id;
      router.replace(`${TABLES_PATH}/${answer.request.id}`);
    }
    return answer;
  };

  return (
    <PageFrame title={request ? `Table at ${request.business.name}` : 'Your table'} note={request?.location && request.location.name !== request.business.name ? request.location.name : null} back="/app/today" testId="table.screen">
      <AgeLine readAt={read.dataUpdatedAt} updating={read.isFetching && !!request} />
      {gone ? <p className="px-1 text-[15px] leading-6 text-app-text" data-testid="table.gone">This request isn’t here any more.</p>
        : request ? <Stands request={request} onMove={async (kind, change) => follow(await moveTable(client, kind, id, change))} onAskAgain={async (at) => follow(await askAgain(client, id, at))} onKeep={(change) => keepTable(client, id, change)} />
          : read.isError ? <CouldNotLoad title="Couldn’t load your table" body="It may be your connection, or it may be us. Nothing has changed." trying={read.isFetching} onRetry={again} testId="table.error" />
            : <RowsWaiting rows={2} label="Loading your table" />}
    </PageFrame>
  );
}

/** Where it stands. */
export function Stands({ request, onMove, onAskAgain, onKeep }: { request: tableRequests.TableRequest; onMove: (kind: string, change?: string) => Promise<Moved>; onAskAgain?: (at: string) => Promise<Moved>; onKeep?: (change: string) => Promise<Moved> }) {
  const { isOnline } = useOnlineStatus();
  const [busy, setBusy] = useState<string | null>(null);
  // Past its end, a hold isn't shown as one, whatever this page last read.
  const [ended, setEnded] = useState(() => hasEnded(request));
  const over = useCallback(() => setEnded(true), []);
  useEnd(request.ends_at, over);
  useEffect(() => { setEnded(hasEnded(request)); }, [request]);
  useEffect(() => {
    setBusy(null);
    if (arriving === request.id) document.getElementById(HEADING)?.focus({ preventScroll: true });
    arriving = null;
  }, [request.id]);
  const [problem, setProblem] = useState<string | null>(null);
  const [telling, setTelling] = useState<Tell | null>(null);
  const acted = useRef(false);
  const said = `${request.id}|${request.state}|${request.title}|${request.ends_at ?? ''}|${request.moved?.line ?? ''}|${ended}`;
  // "Let it go" comes where "Take it" was.
  const settling = useSettling(said, acted);
  const before = useRef(said);
  const mine = useRef(false);
  useEffect(() => {
    if (before.current === said) return;
    before.current = said;
    // What came of it is known now.
    setProblem((words) => (words === MAYBE_SENT ? null : words));
    // Only after their own tap: an answer that comes in while they read doesn't move the keyboard.
    if (mine.current && !document.querySelector('[role="alertdialog"]')) document.getElementById(HEADING)?.focus({ preventScroll: true });
    mine.current = false;
  }, [said]);

  const press = async (kind: string, act: () => Promise<Moved> = () => onMove(kind)) => {
    if (busy || !(await mayMove(kind, request.state === 'other_time'))) return;
    acted.current = true;
    mine.current = true;
    setBusy(kind);
    setProblem(null);
    const { problem: words, request: now } = await act();
    if (now && now.id !== request.id) return;
    setBusy(null);
    setProblem(words);
    if (words) mine.current = false;
    // A question over it gives the keyboard back to a button that may say something else by now: to where it stands instead.
    else setTimeout(() => {
      document.getElementById(HEADING)?.focus({ preventScroll: true });
      // Nothing else is this tap's: an answer that comes later moves neither the keyboard nor the buttons' wait.
      mine.current = false;
      acted.current = false;
    }, 60);
  };
  const again = async (at: string) => {
    if (busy || !onAskAgain) return;
    acted.current = true;
    mine.current = true;
    setBusy('table_ask_again');
    setProblem(null);
    const { problem: words, request: now } = await onAskAgain(at);
    // Busy until the new request is here: the second click of a double click finds nothing to press.
    if (now && now.id !== request.id) return;
    setBusy(null);
    setProblem(words);
    if (words) mine.current = false;
  };
  const buttonOf = (action: tableRequests.TableAction): (DecisionButton & { filled: boolean }) | null => {
    const base = { label: action.label, filled: action.style === 'filled', disabled: busy !== null && busy !== action.kind };
    if (isTableMove(action.kind)) return { ...base, disabled: base.disabled || !isOnline, working: busy === action.kind ? 'Saving…' : undefined, onPress: () => { void press(action.kind, () => onMove(action.kind, action.change)); } };
    const { plan_id: planId, at, change } = action;
    // The plan has changed, and the table stays as it is: said once, and nobody asks again.
    if (action.kind === 'table_keep') return change && onKeep ? { ...base, disabled: base.disabled || !isOnline, working: busy === action.kind ? 'Saving…' : undefined, onPress: () => { void press(action.kind, () => onKeep(change)); } } : null;
    if (action.kind === 'table_ask_again') return at && onAskAgain ? { ...base, disabled: base.disabled || !isOnline, working: busy === action.kind ? 'Asking…' : undefined, onPress: () => { void again(at); } } : null;
    if (action.kind === 'plan_tell_open' && planId) return { ...base, onPress: () => setTelling({ planId, about: tellAbout(action.about), requestId: action.request_id }) };
    if (action.kind === 'plan_change' && planId) return { ...base, href: planChangePath(action) };
    if (action.kind === 'table_elsewhere') return { ...base, href: ELSEWHERE, onPress: () => remember(action) };
    const href = action.kind === 'open' ? webPathForAppLink(action.link) : null;
    return href ? { ...base, href } : null;
  };
  const buttons = (ended ? [] : request.actions).map(buttonOf).filter((button) => button !== null);
  const yes = buttons.find((button) => button.filled) ?? buttons[0];
  const waits = WAITS.has(request.state);
  const moved = ended ? null : request.moved;
  const asksAgain = request.actions.some((action) => action.kind === 'table_ask_again');
  const view: DecisionView = ended ? { look: OVER, title: 'The time for this has passed', line: request.line ?? undefined, facts: [{ icon: Clock, title: 'We’re checking what came of it' }], warning: !isOnline ? 'You can look, but not answer.' : undefined } : {
    look: LOOK[request.state] ?? OVER,
    title: request.title,
    line: request.line ?? undefined,
    facts: [
      ...request.facts.map((title, i) => ({ icon: waits && i === 0 ? Clock : Info, title })),
    ],
    // A refusal that says what the page is called now says nothing new.
    warning: !isOnline ? 'You can look, but not answer.' : problem && problem.replace(/\.$/, '') !== request.title ? problem : undefined,
    yes: yes ? { ...yes, plain: !yes.filled, note: asksAgain ? moved?.note ?? undefined : undefined } : undefined,
    others: buttons.filter((button) => button !== yes),
  };
  return (
    <>
      <div {...settling} className="rounded-2xl border border-app-border bg-app-surface p-5" data-testid={`table.${request.state}`}>
        {moved ? (
          <p role="status" className="mb-5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-[16px] font-semibold leading-6 text-app-warning" data-testid="table.moved">{moved.line}
            {moved.note && !asksAgain ? <span className="mt-1 block font-normal">{moved.note}</span> : null}</p>
        ) : null}
        <Decision view={view} headingId={HEADING} /></div>
      <TellGroup tell={telling} onClose={() => setTelling(null)} />
    </>
  );
}
