'use client';

// A café's table requests, in Business Mode (contract 15, section 6.4): the list, and one request with three answers. The
// café reads a first name, the group's size, the day and the time. The page is there for whoever may answer: the switch
// asks for the person, never for the café.

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, Clock, Info, MapPin, Users } from 'lucide-react';
import { businesses, getAuthToken, tableRequests } from '@pantopus/api';
import { Decision } from '@/components/decision/Decision';
import type { DecisionButton, DecisionView } from '@/components/decision/types';
import { LOOKS } from '@/components/dayHelp/looks';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { wallTime, zonedIso } from '@/components/quotes/zonedTime';
import AgeLine from '@/components/takenCareOf/AgeLine';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import { CouldNotLoad, FOCUS, PageFrame, Row, RowList, RowsWaiting, Section, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { askFirst, useSettling } from '@/components/takenCareOf/useSettling';
import { toast } from '@/components/ui/toast-store';
import { useHydrated } from '@/hooks/useHydrated';
import { useSocketEvent } from '@/hooks/useSocket';
import { cafeTablesPath } from '@/lib/takenCareOf';
import { cafeTablesKey, DID_NOT_SEND, isRefusal, LOOK_AGAIN_MS, MAYBE_SENT, movedOn, statusOf, whyNot } from './moves';

type Request = tableRequests.CafeTableRequest;
const HOUR = 3_600_000;
/** What each answer leads to; after "no" and "stop" it is gone from the list. */
const LEADS_TO: Record<string, string | undefined> = { hold: 'held', other_time: 'other_time', take_back: 'fell_through' };
/** An offer nobody has said yes to is taken back as a "no": that one is gone too. */
const leadsTo = (request: Request, answer: string) => (answer === 'take_back' && request.state === 'other_time' ? undefined : LEADS_TO[answer]);
const HEADING = 'cafe-table';
const FIELD = `min-h-[52px] w-full rounded-xl border border-app-border-strong bg-app-surface px-4 text-[17px] text-app-text ${FOCUS}`;

/** The list, or with `requestId` one of its requests. */
export default function CafeTables({ businessId, requestId = null }: { businessId: string; requestId?: string | null }) {
  const router = useRouter();
  const client = useQueryClient();
  const hydrated = useHydrated();
  const signedIn = hydrated && !!getAuthToken();
  const list = cafeTablesPath(businessId);
  const here = requestId ? `${list}/${requestId}` : list;
  useEffect(() => { if (hydrated && !signedIn) router.replace(`/login?redirectTo=${encodeURIComponent(here)}`); }, [hydrated, signedIn, router, here]);
  const key = cafeTablesKey(businessId);
  const read = useQuery({
    queryKey: key, queryFn: () => tableRequests.getCafeTables(businessId), enabled: signedIn, staleTime: 0, refetchOnWindowFocus: true, refetchInterval: LOOK_AGAIN_MS,
    retry: (tries, error) => tries < 1 && ![403, 404].includes(statusOf(error) ?? 0),
  });
  const { refetch } = read;
  const again = useCallback(() => { void refetch(); }, [refetch]);
  useSocketEvent('notification:new', again);
  // What was just answered may leave the list ("Gone"): kept here, so the page can still say what happened.
  const [answered, setAnswered] = useState<Request | null>(null);
  const requests = read.data?.requests ?? [];
  const inList = requests.find((one) => one.id === requestId);
  // Which place a table is for is said only where there is more than one.
  const places = useQuery({ queryKey: ['business-places', businessId], queryFn: () => businesses.getLocations(businessId), enabled: signedIn && requests.length > 0, staleTime: 5 * 60_000, retry: 1 });
  const several = (places.data?.locations.length ?? 0) > 1;
  // Only while nothing is left to do there: one that could still be answered and has left the list has ended.
  const one = requestId ? inList ?? (answered?.id === requestId && !answered.actions.length ? answered : null) : null;

  const answer = async (request: Request, what: tableRequests.CafeAnswer): Promise<string | null> => {
    // Null: it is gone from the café's list. What was said is still told on this page.
    const take = (now: Request | null, note?: string | null) => {
      const kept = now ?? { ...request, title: request.title.replace(/\?$/, ''), state: 'said_no', note: note ?? `${request.from.split(/[ ,]/)[0]} was told that you can’t`, actions: [], nothing_line: null, answer_line: null };
      setAnswered(kept);
      client.setQueryData<typeof read.data>(key, (was) => was && { ...was, requests: was.requests.flatMap((old) => (old.id !== request.id ? [old] : now ? [now] : [])) });
    };
    await client.cancelQueries({ queryKey: key });
    try {
      const said = await tableRequests.answerTable(businessId, request.id, what);
      take(said.request, said.note);
      return null;
    } catch (error) {
      // Only the answer may have been lost: what is so now decides.
      if (!isRefusal(error)) {
        const list = await tableRequests.getCafeTables(businessId).catch(() => null);
        if (!list) return MAYBE_SENT;
        client.setQueryData(key, list);
        const found = list.requests.find((other) => other.id === request.id);
        return (found?.state ?? undefined) === leadsTo(request, what.answer) ? null : DID_NOT_SEND;
      }
      const now = movedOn<Request>(error);
      // Nothing is left of it for the café: it goes from the list, and the reason is said where it can still be read.
      if (now) take(now); else if (statusOf(error) === 409) toast.info(whyNot(error));
      return whyNot(error);
    } finally {
      needsYouChanged(client);
      again();
    }
  };

  const refused = [403, 404].includes(statusOf(read.error) ?? 0) && !read.data;
  let body: ReactNode;
  if (refused) body = <p className="px-1 text-[15px] leading-6 text-app-text">Your role can’t open table requests. Ask the business owner for access.</p>;
  else if (!read.data) body = read.isError ? <CouldNotLoad title="Couldn’t load table requests" body="It may be your connection, or it may be us." trying={read.isFetching} onRetry={again} testId="cafeTables.error" /> : <RowsWaiting rows={3} label="Loading table requests" />;
  else if (requestId) body = one ? <OneRequest key={one.id} request={one} several={several} onAnswer={(what) => answer(one, what)} /> : read.isFetching ? <RowsWaiting rows={2} label="Loading the request" /> : <p className="px-1 text-[15px] leading-6 text-app-text" data-testid="cafeTables.gone">This request has ended.</p>;
  else body = <List requests={requests} several={several} hrefOf={(id) => `${list}/${id}`} />;
  return (
    <PageFrame title={requestId ? 'Table request' : 'Table requests'} back={requestId ? list : `/app/businesses/${businessId}/dashboard`} testId="cafeTables.screen">
      <AgeLine readAt={read.dataUpdatedAt} updating={read.isFetching && !!read.data} />
      {body}
    </PageFrame>
  );
}

export function List({ requests, several = false, hrefOf }: { requests: Request[]; /** The café has more than one place. */ several?: boolean; hrefOf: (id: string) => string }) {
  const waiting = requests.filter((one) => one.state === 'asked');
  const rest = requests.filter((one) => one.state !== 'asked');
  const rows = (some: Request[]) => <RowList>{some.map((one) => <Row key={one.id} look={LOOKS.shop} title={one.title} line={<>{one.line}{several && one.place ? <span className="block">{one.place}</span> : null}<span className="block">{one.state === 'asked' ? one.answer_line ?? one.from : one.note ?? one.from}</span></>} href={hrefOf(one.id)} testId={`cafeTables.row.${one.state}`} />)}</RowList>;
  if (!requests.length) return <p className="px-1 text-[15px] leading-6 text-app-text-secondary" data-testid="cafeTables.empty">Nobody has asked for a table right now.</p>;
  return <>{waiting.length ? <Section title="Waiting for you">{rows(waiting)}</Section> : null}{rest.length ? <Section title="Nothing to answer">{rows(rest)}</Section> : null}</>;
}

const local = (iso: string, zone: string) => { const { date, time } = wallTime(new Date(iso), zone); return `${date}T${time}`; };
const instant = (typed: string, zone: string) => zonedIso(typed.slice(0, 10), typed.slice(11, 16), zone);
const clock = (iso: string, zone: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone });

/** One request, with its answers. */
export function OneRequest({ request, several = false, onAnswer }: { request: Request; several?: boolean; onAnswer: (what: tableRequests.CafeAnswer) => Promise<string | null> }) {
  const id = useId();
  const { isOnline } = useOnlineStatus();
  const zone = request.time_zone;
  const [step, setStep] = useState<'answer' | 'time'>('answer');
  const [time, setTime] = useState('');
  /** Their own end of the hold, once they have changed it. */
  const [until, setUntil] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const acted = useRef(false);
  const said = `${step}|${request.state}|${request.title}|${request.note ?? ''}`;
  const settling = useSettling(said, acted);
  const before = useRef(said);
  const mine = useRef(false);
  useEffect(() => {
    if (before.current === said) return;
    before.current = said;
    if (mine.current) document.getElementById(HEADING)?.focus({ preventScroll: true });
    mine.current = false;
  }, [said]);

  const offered = step === 'time' ? zonedIso(wallTime(new Date(request.at), zone).date, time, zone) : null;
  const table = offered ?? request.at;
  // For an earlier time than they asked for, a hold that would end after it ends with it.
  const proposed = request.hold_until && Date.parse(request.hold_until) > Date.parse(table) ? table : request.hold_until ?? null;
  const end = until === null ? proposed : instant(until, zone);
  const endFits = !!end && Date.parse(end) >= Date.now() + HOUR - 60_000 && Date.parse(end) <= Date.parse(table);
  const timeFits = !!offered && Date.parse(offered) > Date.now() + HOUR && Date.parse(offered) !== Date.parse(request.at);

  const goTo = (next: typeof step) => { acted.current = true; mine.current = true; setProblem(null); setStep(next); };
  const send = async (name: string, what: tableRequests.CafeAnswer) => {
    if (busy) return;
    acted.current = true;
    mine.current = true;
    setBusy(name);
    setProblem(null);
    const words = await onAnswer(what);
    setBusy(null);
    setProblem(words);
    if (words) mine.current = false;
    if (!words) { setStep('answer'); setUntil(null); setChanging(false); }
  };
  const first = request.from.split(/[ ,]/)[0];
  const takeBack = async () => {
    if (await askFirst({ title: `Tell ${first} you can’t hold it?`, description: 'You can’t hold it again after this.', confirmLabel: `Tell ${first}`, cancelLabel: 'Keep holding it', variant: 'destructive' })) await send('table_take_back', { answer: 'take_back' });
  };
  const sayNo = async () => {
    if (await askFirst({ title: `Tell ${first} you can’t?`, confirmLabel: `Tell ${first}`, cancelLabel: 'Not yet', givesUp: true })) await send('table_no', { answer: 'no' });
  };
  const stop = async () => {
    if (await askFirst({ title: 'Stop getting requests like this?', description: 'Requests that wait are answered with “We can’t”. You can turn them on again in your ordering settings.', confirmLabel: 'Stop them', cancelLabel: 'Keep getting them', variant: 'destructive' })) await send('table_stop', { answer: 'stop' });
  };
  const has = (kind: string) => request.actions.find((action) => action.kind === kind);
  const button = (kind: string, press: () => void, more: Partial<DecisionButton> = {}): DecisionButton[] => {
    const action = has(kind);
    return action ? [{ label: action.label, disabled: !isOnline || (busy !== null && busy !== kind), working: busy === kind ? 'Saving…' : undefined, onPress: press, ...more }] : [];
  };
  const holdLine = until === null && proposed === request.hold_until ? request.hold_until_line : null;
  const hold = has('table_hold') || step === 'time' ? (
    <div className="flex items-start gap-3">
      <CalendarDays aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-app-text-secondary max-[260px]:hidden" />
      {/* Also when the proposed end no longer fits: then it says why, and asks for another. */}
      {changing || !proposed || !endFits ? (
        <div className="min-w-0 flex-1"><label htmlFor={`${id}-until`} className="mb-1.5 block text-[16px] font-semibold text-app-text">Hold it until</label>
          <input id={`${id}-until`} autoFocus={changing} type="datetime-local" step={900} value={until ?? (proposed ? local(proposed, zone) : '')} min={local(new Date(Date.now() + HOUR).toISOString(), zone)} max={local(table, zone)} onChange={(event) => { setChanging(true); setUntil(event.target.value); setProblem(null); }} aria-invalid={!endFits} aria-describedby={endFits ? undefined : `${id}-wrong`} className={FIELD} />
          {endFits ? null : <p id={`${id}-wrong`} role="alert" className="mt-1.5 text-[14px] font-semibold text-app-text">At least an hour from now, and not after the table itself.</p>}</div>
      ) : (
        <p className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3 text-[16px] font-semibold leading-6 text-app-text"><span className="min-w-0 break-words">Hold it until {holdLine ?? `${new Date(proposed).toLocaleDateString('en-US', { weekday: 'long', timeZone: zone })} at ${clock(proposed, zone)}`}</span>
          <button type="button" onClick={() => setChanging(true)} className={`-my-2.5 ${TEXT_BUTTON}`}>Change<span className="sr-only"> until when</span></button></p>
      )}
    </div>
  ) : null;

  const base: Pick<DecisionView, 'look' | 'business' | 'warning'> = { look: LOOKS.shop, business: true, warning: !isOnline ? 'You can look, but not answer.' : problem ?? undefined };
  const view: DecisionView = step === 'time' ? {
    ...base, title: 'Offer another time', line: `${request.from}. They asked for ${request.line}${several && request.place ? `, ${request.place}` : ''}.`,
    extra: <div className="space-y-5"><div><label htmlFor={`${id}-time`} className="mb-1.5 block text-[16px] font-semibold text-app-text">What time, the same day?</label>
      <input id={`${id}-time`} type="time" step={900} value={time} onChange={(event) => { setTime(event.target.value); setProblem(null); }} className={FIELD} /></div>{hold}</div>,
    yes: { label: offered && timeFits ? `Offer ${clock(offered, zone)}` : 'Offer this time', disabled: !isOnline || !timeFits || !endFits, working: busy === 'table_other_time' ? 'Saving…' : undefined, onPress: () => { if (offered && end) void send('table_other_time', { answer: 'other_time', at: offered, until: end }); } },
    // What happens if they do nothing belongs to "Please answer by …", on the card before.
    others: [{ label: 'Back', disabled: busy !== null, onPress: () => goTo('answer') }],
  } : {
    ...base, title: request.title, line: request.line,
    facts: [{ icon: Users, title: request.from }, ...(several && request.place ? [{ icon: MapPin, title: request.place }] : []), ...(request.note ? [{ icon: Info, title: request.note }] : []), ...(request.state === 'asked' && request.answer_line ? [{ icon: Clock, title: request.answer_line }] : [])],
    extra: hold ?? undefined,
    yes: button('table_hold', () => { if (end) void send('table_hold', { answer: 'hold', until: end }); }, endFits ? {} : { disabled: true })[0] ?? button('table_take_back', () => { void takeBack(); }).map((one) => ({ ...one, plain: true }))[0],
    others: [...button('table_other_time', () => goTo('time')), ...button('table_no', () => { void sayNo(); })],
    // The end is said once: by when to answer, above.
    nothing: request.state === 'asked' && !request.answer_line ? request.nothing_line ?? undefined : undefined,
  };
  return (
    <>
      <div {...settling} className="rounded-2xl border border-app-border bg-app-surface p-5" data-testid={`cafeTable.${request.state}`}><Decision view={view} headingId={HEADING} /></div>
      {step === 'answer' && has('table_stop') ? <p className="mt-6 text-center"><button type="button" onClick={() => { void stop(); }} disabled={!isOnline || busy !== null} className={TEXT_BUTTON.replace('text-primary-600', 'text-app-text-secondary')}>{has('table_stop')?.label}</button></p>
        : step === 'answer' && request.stop_line ? <p className="mt-6 text-center text-[14px] text-app-text-secondary">{request.stop_line}</p> : null}
    </>
  );
}
