'use client';

// Your week (docs/product/autopilot-v2/12-your-week-contract.md): a few jobs for the house, added with one tap and
// undone with another, then what sends a message, one at a time with its exact words. Every row, reason and word is the
// server's. A list on a phone, the house beside the question where there is room, seven days across on a wide window.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Cloud, CloudFog, CloudRain, CloudSnow, CloudSun, Moon, PauseCircle, Sun, Wind, Zap, type LucideIcon } from 'lucide-react';
import { ai, plans } from '@pantopus/api';
import { Added, AskedLine, Face, ForTheHouse, OneAtATime, SevenDays, ThenOneAtATime, type HouseJob } from '@/components/dayHelp/YourWeek';
import { LOOKS } from '@/components/dayHelp/looks';
import { DatedRows } from '@/components/dayHelp/Trip';
import type { DecisionButton } from '@/components/decision/types';
import { useKeyboardKept } from '@/components/findingThings/parts';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import AgeLine from '@/components/takenCareOf/AgeLine';
import { AllSetCard } from '@/components/takenCareOf/NeedsYouCard';
import { NEEDS_YOU_KEY, TAKEN_CARE_OF_KEY, WEEK_KEY } from '@/components/takenCareOf/keys';
import { CouldNotLoad, FILLED_BUTTON, PageFrame, RowsWaiting, useSwitchedPage, type Look } from '@/components/takenCareOf/parts';
import { useSettling } from '@/components/takenCareOf/useSettling';
import { useBeside, useTwoColumns } from '@/components/takenCareOf/useTwoColumns';
import { webPathForAppLink } from '@/lib/appLinks';
import { usePrimaryHome } from '@/lib/primaryHome';
import { TAKEN_CARE_OF_PATH, WEEK_PATH, useYourWeek } from '@/lib/takenCareOf';

/** The words the web holds itself (contract, sections 5 and 11). */
const SET = { title: 'Your week is set', line: 'That’s all for this week.' };
const CLOSED = { title: 'This week’s list has closed', line: 'The next one is ready on Sunday at 5:00 PM.' };
const QUIET_TILE = 'bg-app-surface-sunken text-app-text-secondary';
const CLOSED_LOOK = { icon: CalendarClock, tile: QUIET_TILE };
/** Only a week that is set, or quiet, gets the check. */
const END_LOOK: Record<string, Look> = { paused: { icon: PauseCircle, tile: QUIET_TILE }, over: CLOSED_LOOK, early: CLOSED_LOOK };
const FAILED = 'That didn’t go through. Please try again.';
const UNSURE = 'We couldn’t tell if that went through.';
/** No answer, or none that says what happened: it may have gone through. */
const isUnsure = (failure: unknown) => { const { statusCode: status, cause } = (failure ?? {}) as { statusCode?: number; cause?: unknown }; return cause !== 'partly' && (!status || status >= 500 || status === 408); };
/** Why the server said no, in its words; anything else is a try that didn't reach it. */
function whyNot(failure: unknown): string {
  const { statusCode: status, message, cause } = (failure ?? {}) as { statusCode?: number; message?: string; cause?: unknown };
  if (cause === 'partly' && message) return message;
  return status && status < 500 && message ? message : FAILED;
}
const codeOf = (failure: unknown) => (failure as { code?: string } | null)?.code ?? '';

const TITLE = 'week-title';
const ADDED = 'week-added';
const QUESTION = 'week-question';
const ASKED = 'week-asked';

function weatherIcon(condition: string | null): LucideIcon | null {
  const said = (condition ?? '').toLowerCase();
  if (!said) return null;
  if (/thunder|storm/.test(said)) return Zap;
  if (/snow|sleet|ice|flurr/.test(said)) return CloudSnow;
  if (/rain|drizzle|shower/.test(said)) return CloudRain;
  if (/fog|mist|haz/.test(said)) return CloudFog;
  if (/wind|breez/.test(said)) return Wind;
  if (/partly|mostly sunny|mostly clear/.test(said)) return CloudSun;
  if (/cloud|overcast/.test(said)) return Cloud;
  if (/night/.test(said)) return Moon;
  return Sun;
}
const dayNumber = (date: string) => Number(date.slice(8, 10));

/** "Ask Sam to take the bins?" for whoever is chosen: the server writes it for the first person. */
const forPerson = (words: string, first: string | undefined, chosen: string | undefined) => (first && chosen && first !== chosen
  ? words.replace(new RegExp(`(^|\\s)${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[\\s:?,.])`), (_, before: string) => before + chosen) : words);

function useWeek(enabled: boolean, homeId: string | null) {
  return useQuery({
    queryKey: [...WEEK_KEY, homeId],
    queryFn: () => ai.getWeek(homeId),
    enabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}

export default function YourWeekPage() {
  const signedIn = useSwitchedPage(WEEK_PATH, '/app/today');
  const sw = useYourWeek(signedIn);
  // Only the server's own answer is enough to ask for anything.
  const allowed = signedIn && sw.on && sw.known;
  const home = usePrimaryHome({ enabled: allowed });
  const homeId = home.data?.home?.id ?? null;
  const client = useQueryClient();
  const read = useWeek(allowed && !home.isPending, homeId);
  const { isOnline } = useOnlineStatus();
  const seven = useTwoColumns();
  const beside = useBeside();

  // Off for this person: Today, as if there were no such page.
  const off = signedIn && ((sw.known && !sw.on) || codeOf(read.error) === 'YOUR_WEEK_OFF');
  useLeave(off);

  // From `closes_at` on it isn't shown, also from the copy that is still here offline.
  const week = read.data;
  const closes = week?.closes_at ? Date.parse(week.closes_at) : Infinity;
  const [closed, setClosed] = useState(false);
  const { refetch } = read;
  useEffect(() => {
    if (!Number.isFinite(closes)) { setClosed(false); return; }
    const look = () => { const past = Date.now() >= closes; setClosed(past); if (past) void refetch(); };
    if (Date.now() < closes) setClosed(false); else setClosed(true);
    const timer = setTimeout(look, Math.min(Math.max(closes - Date.now(), 0) + 50, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [closes, refetch]);

  // Whatever the page turns into (closed, paused elsewhere), the keyboard keeps a place on it.
  const box = useRef<HTMLDivElement>(null);
  useKeyboardKept(box, TITLE);
  const frame = (children: ReactNode, note: ReactNode = null, wide = false) => (
    <PageFrame titleId={TITLE} title={week?.title || 'Your week'} note={note} back="/app/today" testId="week.screen" width={`${wide && seven ? 'max-w-[1200px]' : wide && beside ? 'max-w-5xl' : 'max-w-2xl'} pb-24`}>
      <AgeLine readAt={read.dataUpdatedAt} updating={read.isFetching && !!week} />
      <div ref={box}>{children}</div>
    </PageFrame>
  );
  if (!allowed || (!week && !read.isError && isOnline)) return frame(<RowsWaiting rows={4} label="Getting your week ready" />);
  if (!week) {
    return frame(<CouldNotLoad title="Couldn’t load your week" body="It may be your connection, or it may be us." trying={read.isFetching} onRetry={() => { void refetch(); }} testId="week.couldNotLoad" />);
  }
  if (closed) return frame(<AllSetCard look={CLOSED_LOOK} title={CLOSED.title} body={CLOSED.line} />);
  return frame(
    <WeekBody week={week} online={isOnline} seven={seven} beside={beside}
      onWeek={async (next) => {
        // A read that began before the tap would put the page from before it back.
        await client.cancelQueries({ queryKey: [...WEEK_KEY, homeId] });
        client.setQueryData([...WEEK_KEY, homeId], next);
        void client.invalidateQueries({ queryKey: NEEDS_YOU_KEY });
        void client.invalidateQueries({ queryKey: TAKEN_CARE_OF_KEY });
      }}
      onAgain={async () => { const { data, isError } = await refetch(); return isError ? undefined : data; }} />,
    week.line, true,
  );
}

/** Leaves for Today once the page is off. */
function useLeave(off: boolean) {
  const router = useRouter();
  useEffect(() => { if (off) router.replace('/app/today'); }, [off, router]);
}

function WeekBody({ week, online, seven, beside, onWeek, onAgain }: { week: ai.Week; online: boolean; seven: boolean; beside: boolean; onWeek: (week: ai.Week) => Promise<void>; onAgain: () => Promise<ai.Week | undefined> }) {
  const client = useQueryClient();
  // Left unticked when the others were added: set aside, until Undo.
  const rows = (week.house?.rows ?? []).filter((row) => row.state !== 'left_out');
  const added = week.house?.added ?? null;

  // What the person ticked or unticked, over how the server starts each row.
  const [changed, setChanged] = useState<ReadonlyMap<string, boolean>>(new Map());
  const open = rows.filter((row) => row.state === 'open');
  const picked = new Set(open.filter((row) => changed.get(row.id) ?? row.ticked).map((row) => row.id));
  const pick = (id: string) => setChanged((was) => new Map(was).set(id, !picked.has(id)));

  const [busy, setBusy] = useState<string | null>(null);
  // `about`: the question it was said to, which may be gone when the page has been read again.
  const [problem, setProblem] = useState<{ at: 'house' | 'added' | 'question'; words: string; about?: ai.WeekQuestion } | null>(null);
  /** Not known whether the last tap went through, and the page couldn't be read either: nothing else is pressed before it is. */
  const [unsure, setUnsure] = useState<{ went: (page: ai.Week) => boolean; after: () => void; next: string; at: 'house' | 'added' | 'question'; about?: ai.WeekQuestion } | null>(null);
  /** Somebody else had added them first. */
  const [others, setOthers] = useState(false);
  /** Who was just asked. */
  const [asked, setAsked] = useState<string | null>(null);
  const acted = useRef(false);
  // What only partly worked is said in the answer to the tap alone, and the page is read again right after: kept here
  // until the next tap.
  const [partly, setPartly] = useState<string | null>(null);
  // A phone starts on the house; what sends a message is opened from its list, or follows once the jobs are added.
  const [asking, setAsking] = useState<string | null>(null);
  const goTo = useRef<string | null>(null);

  const run = async (name: string, at: 'house' | 'added' | 'question', act: () => Promise<ai.Week | void>, next: string, went: (page: ai.Week) => boolean, about?: ai.WeekQuestion, after: () => void = () => undefined) => {
    if (busy || !online || unsure) return;
    setBusy(name);
    setProblem(null);
    setPartly(null);
    setAsked(null);
    setOthers(false);
    acted.current = true;
    try {
      const page = await act();
      goTo.current = next;
      // Busy until the page says what is so now: what comes next is the server's to say.
      if (page) { setPartly(page.house?.added?.problem ?? null); await onWeek(page); } else await onAgain();
      after();
    } catch (failure) {
      const status = (failure as { statusCode?: number } | null)?.statusCode;
      if (isUnsure(failure)) {
        // Only the answer may have been lost: what the page says now decides, before a word about failing.
        const now = await onAgain().catch(() => undefined);
        if (!now) setUnsure({ went, after, next, at, about });
        else if (went(now)) { goTo.current = next; after(); } else setProblem({ at, words: FAILED, about });
      } else {
        setProblem({ at, words: whyNot(failure), about });
        // It changed since, or part of it went through: the page as it is now.
        if (at === 'question' || (status && status !== 429)) { goTo.current = about ? QUESTION : null; await onAgain().catch(() => undefined); }
      }
    } finally {
      setBusy(null);
    }
  };

  const checkAgain = async () => {
    if (!unsure || busy) return;
    acted.current = true;
    setBusy('check');
    const now = await onAgain().catch(() => undefined);
    setBusy(null);
    if (!now) return;
    const { went, after, next, at, about } = unsure;
    setUnsure(null);
    if (went(now)) { goTo.current = next; after(); } else { goTo.current = about ? QUESTION : TITLE; setProblem({ at, words: FAILED, about }); }
  };
  const gone = (from: ai.WeekQuestion) => (page: ai.Week) => !page.questions.some((one) => one.id === from.id && one.title === from.title);

  // ── For the house ──
  const add = () => {
    const ids = [...picked];
    const notOpen = (page: ai.Week) => ids.every((id) => page.house?.rows.find((row) => row.id === id)?.state !== 'open');
    const mine = (page: ai.Week) => !!page.house?.added?.line;
    return run('add', 'house', async () => {
      const page = await ai.addToWeek(week.id as string, ids);
      if (!mine(page) && !page.house?.added?.problem && notOpen(page)) setOthers(true);
      return page;
    }, ADDED, notOpen);
  };
  const undo = () => run('undo', 'added', () => ai.undoWeek(week.id as string, added?.id as string), TITLE, (page) => page.house?.added?.id !== added?.id || !page.house?.added?.line);
  const jobOf = (row: ai.WeekRow): HouseJob => {
    const day = week.days.find((one) => one.date === row.date);
    return {
      id: row.id, day: row.label, weather: weatherIcon(day?.condition ?? null), weatherLabel: day?.condition ?? '', temperature: row.high === null ? '–' : `${row.high}°`,
      title: row.title, reason: row.reason, settled: row.state !== 'open', note: row.note ?? (row.state === 'added' ? 'Added' : null),
    };
  };

  // ── One at a time ──
  const { questions } = week;
  const listing = !beside && open.length > 0 && !added?.line && asking === null;
  // "Skip for now" only goes on to the next one, and round again after the last. Nobody is told.
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const question = questions.find((one) => one.id === asking && !skipped.has(one.id)) ?? questions.find((one) => !skipped.has(one.id)) ?? questions[0] ?? null;
  const skip = () => {
    if (!question) return;
    acted.current = true;
    goTo.current = QUESTION;
    setProblem(null);
    setAsking(asking === null ? null : question.id);
    setSkipped((was) => { const next = new Set(was).add(question.id); return questions.every((one) => next.has(one.id)) ? new Set([question.id]) : next; });
  };
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const person = question?.type === 'ask_home' ? question.people.find((one) => one.user_id === chosen[question.id]) ?? question.people[0] : undefined;
  const first = question?.people[0]?.name;

  const answerPlan = (from: ai.WeekQuestion, action: ai.WeekAction, answer: 'accept' | 'decline') => run(`${from.id}:${action.kind}`, 'question', async () => {
    // One tap answers everyone named, one request each.
    const requests = action.request_ids ?? [];
    let through = 0;
    try {
      for (const request of requests) { await plans.decide(action.plan_id as string, request, answer); through += 1; }
    } catch (failure) {
      throw through ? new Error(`${through} of ${requests.length} answers went through. Try again for the rest.`, { cause: 'partly' }) : failure;
    } finally {
      void client.invalidateQueries({ queryKey: ['plans'] });
    }
  }, QUESTION, gone(from), from);
  const buttonOf = (from: ai.WeekQuestion, action: ai.WeekAction): (DecisionButton & { filled: boolean }) | null => {
    const base = { label: forPerson(action.label, first, person?.name), filled: action.style === 'filled', disabled: !online || !!unsure || (busy !== null && busy !== `${from.id}:${action.kind}`), working: busy === `${from.id}:${action.kind}` ? 'Sending…' : undefined };
    switch (action.kind) {
      case 'plan_requests_accept': return { ...base, onPress: () => { void answerPlan(from, action, 'accept'); } };
      case 'plan_requests_decline': return { ...base, onPress: () => { void answerPlan(from, action, 'decline'); } };
      case 'week_ask': return person ? { ...base, onPress: () => { void run(`${from.id}:${action.kind}`, 'question', async () => { return ai.askFromWeek(week.id as string, from.id, person.user_id); }, ASKED, gone(from), from, () => setAsked(person.name)); } } : null;
      case 'week_mine': return { ...base, working: busy === `${from.id}:${action.kind}` ? 'Saving…' : undefined, onPress: () => { void run(`${from.id}:${action.kind}`, 'question', () => ai.weekMine(week.id as string, from.id), QUESTION, gone(from), from); } };
      // Somebody new, a note, a price: looked at on the plan's own page.
      case 'open': { const href = webPathForAppLink(action.link); return href ? { label: action.label, filled: base.filled, href } : null; }
      default: return null;
    }
  };
  const [yes = null, no = null] = question ? question.actions.map((action) => buttonOf(question, action)).filter((button) => button !== null).sort((a, b) => Number(b.filled) - Number(a.filled)) : [];
  const after = questions.length - 1;

  // The keyboard goes where the page goes on: what was added, then the question, then "Your week is set".
  const step = `${unsure ? 'unsure' : ''}|${others}|${week.state}|${added?.id ?? ''}|${question?.id ?? ''}|${question?.title ?? ''}|${open.length}|${asking ?? ''}|${asked ?? ''}`;
  // "Say yes" pressed twice is one yes: the next question's buttons come under the same finger.
  const settling = useSettling(step, acted);
  useEffect(() => {
    const to = goTo.current;
    if (!to) return;
    goTo.current = null;
    // Not taken back by the next change: one tap can change the page twice (who was asked, then the page itself).
    setTimeout(() => (document.getElementById(to) ?? document.getElementById(ADDED) ?? document.getElementById(TITLE))?.focus(), 60);
  }, [step]);

  // A source couldn't be read: said, never passed off as a quiet week.
  const unread = week.problem ? <p role="status" className="mb-4 px-1 text-[15px] text-app-text-secondary">{[week.problem.title, week.problem.line].filter(Boolean).join('. ').replace(/\.\. /, '. ')}</p> : null;
  // Said to a question that is gone: above what is there now, with what it was about.
  const orphan = problem?.about && problem.about.id !== question?.id ? <p role="alert" className="mb-4 px-1 text-[15px] leading-5 text-app-text" data-testid="week.problem"><span className="block text-app-text-secondary">{problem.about.title}</span><span className="font-semibold">{problem.words}</span></p> : null;
  const say = (at: string) => (problem?.at === at && !orphan ? <p role="alert" className="mt-3 text-[15px] font-semibold leading-5 text-app-text" data-testid="week.problem">{problem.words}</p> : null);
  const unsaved = added?.line ? null : partly;
  const banner = added?.line ? <><Added headingId={ADDED} title={added.line} line={added.seen_line} problem={partly} onUndo={added.can_undo && online && !unsure ? () => { void undo(); } : null} undoing={busy === 'undo'} />{problem?.at === 'added' ? <div className="-mt-4 mb-6 px-1">{say('added')}</div> : null}</> : null;
  // The server's own lines, also when the page is opened again; an older one says it only right after the tap.
  const waiting = week.asked ?? (asked ? [{ id: 'just', title: `${asked} has been asked`, line: `Still yours unless ${asked} says yes.`, link: null }] : []);
  // Right after a tap the keyboard goes to the one just asked.
  const newest = Math.max(0, waiting.findIndex((one) => !!asked && one.title.startsWith(`${asked} `)));
  const askedLine = waiting.length ? <>{waiting.map((one, i) => <AskedLine key={one.id} headingId={i === newest ? ASKED : undefined} title={one.title} line={one.line ?? ''} href={webPathForAppLink(one.link) ?? TAKEN_CARE_OF_PATH} label="See it" />)}</> : null;
  const done = !question && (!!added?.line || open.length === 0) && (!!added || rows.length > 0);
  const end = week.end ?? (done ? SET : null);
  const alreadyThere = others ? <p role="status" className="mb-4 px-1 text-[15px] leading-6 text-app-text" data-testid="week.others">Already on the list. Someone at home added them.</p> : null;
  const unsureLine = unsure ? <div role="alert" className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-app-border bg-app-surface p-4" data-testid="week.unsure"><p className="min-w-0 flex-1 basis-52 text-[15px] font-semibold text-app-text">{UNSURE}</p><button type="button" onClick={() => { void checkAgain(); }} aria-busy={busy === 'check' || undefined} className={FILLED_BUTTON}>{busy === 'check' ? 'Checking…' : 'Check again'}</button></div> : null;
  const endCard = end ? <div><AllSetCard look={END_LOOK[week.state]} title={end.title === week.title && end.line ? end.line : end.title} body={end.title === week.title ? null : end.line} />{week.state === 'paused' ? <Link href={TAKEN_CARE_OF_PATH} className={`mt-4 w-full sm:w-auto ${FILLED_BUTTON}`}>Taken care of</Link> : null}</div> : null;

  const questionCard = question ? (
    <OneAtATime key={question.id} headingId={QUESTION} people={person ? [person.name] : question.people.map((one) => one.name)}
      title={forPerson(question.title, first, person?.name)} line={question.line} wordsLabel={question.message ? forPerson(question.message.label, first, person?.name) : undefined} words={question.message?.text}
      yes={yes} no={no} after={after > 0 ? `${after} more after this` : week.questions.length === 1 ? week.questions_line : null} problem={say('question')} onSkip={questions.length > 1 ? skip : null}
      choose={question.type === 'ask_home' && question.people.length > 1 ? (
        <fieldset className="mt-4 min-w-0"><legend className="mb-1.5 px-1 text-[14px] font-semibold text-app-text-secondary">Who to ask</legend>
          <div className="flex flex-wrap gap-2">{question.people.map((one) => (
            <label key={one.user_id} className={`flex min-h-[44px] min-w-0 max-w-full cursor-pointer items-center gap-2 rounded-full border px-4 text-[15px] font-semibold text-app-text has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary-500 ${one.user_id === person?.user_id ? 'border-primary-600 bg-primary-50' : 'border-app-border-strong bg-app-surface hover:bg-app-hover'}`}>
              <input type="radio" name={`who-${question.id}`} checked={one.user_id === person?.user_id} onChange={() => setChosen((was) => ({ ...was, [question.id]: one.user_id }))} className="h-4 w-4 shrink-0 accent-sky-700 dark:accent-sky-400" /><span className="min-w-0 break-words">{one.name}</span>
            </label>))}</div>
        </fieldset>
      ) : null} />
  ) : null;

  // Once some are added, the list keeps only what can still be: the rest is said above it.
  const listed = added?.line ? open : rows;
  const showsHouse = !!week.house && listed.length > 0;
  const houseSays = <>{unsaved ? <p role="alert" className="mt-3 text-[15px] font-semibold leading-5 text-app-text">{unsaved}</p> : null}{say('house')}</>;
  const house = showsHouse && week.house ? (
    <ForTheHouse title={week.house.title} jobs={listed.map(jobOf)} picked={picked} onPick={pick} onAdd={() => { void add(); }} adding={busy === 'add'} off={!online || !!unsure || (busy !== null && busy !== 'add')} whoSees={week.house.seen_by} problem={houseSays} />
  ) : null;

  const count = picked.size;
  if (seven && week.days.length === 7) {
    return (
      <div {...settling}>
        {unread}{unsureLine}{alreadyThere}{banner}{askedLine}{orphan}
        {week.state === 'thin' && endCard ? <div className="mb-6 max-w-2xl">{endCard}</div> : null}
        {open.length ? <p className="mb-4 text-[15px] text-app-text-secondary">The ones with a box are ideas for the house. Untick one to leave it out.</p> : null}
        <SevenDays off={!online || !!unsure || busy !== null} picked={picked} onPick={pick} days={week.days.map((day) => ({
          date: day.date, label: day.label, day: dayNumber(day.date), high: day.high, weather: weatherIcon(day.condition), weatherLabel: day.condition ?? '',
          // One that is on the list already is there as the household's own task.
          jobs: rows.filter((row) => row.date === day.date && !(row.state !== 'open' && day.has.some((thing) => thing.title === row.title))).map(jobOf),
          has: day.has.map((thing) => ({ title: thing.title, line: thing.line, href: webPathForAppLink(thing.link) })),
        }))} />
        {open.length ? (
          <div className="mt-5">
            <div className="flex flex-wrap items-center gap-4">
              <button type="button" onClick={busy === 'add' ? undefined : () => { void add(); }} disabled={count === 0 || !online || !!unsure || (busy !== null && busy !== 'add')} aria-busy={busy === 'add' || undefined} className={`min-h-[52px] px-6 text-[17px] ${FILLED_BUTTON}`}>{busy === 'add' ? 'Adding…' : count === 0 ? 'Pick at least one' : count === 1 ? 'Add this one' : `Add these ${count}`}</button>
              {week.house?.seen_by ? <p className="text-[15px] text-app-text-secondary">{week.house.seen_by}</p> : null}
            </div>
            {houseSays}
          </div>
        ) : null}
        <div className="mt-8 max-w-2xl">{questionCard}{week.state === 'thin' ? null : endCard}</div>
      </div>
    );
  }

  const list = listing && questions.length ? (
    <ThenOneAtATime note={week.questions_line} rows={questions.map((one, i) => ({
      id: one.id, look: one.people.length ? undefined : LOOKS.people, lead: one.people.length ? <Face letter={one.people[0].name[0]} tone={i} /> : undefined, title: one.title, line: one.line ?? '',
      onOpen: () => { acted.current = true; goTo.current = QUESTION; setAsking(one.id); },
    }))} />
  ) : null;
  // A thin week still has its days.
  const days = week.state === 'thin' && week.days.length ? (
    <div className="mt-6"><DatedRows rows={week.days.map((day) => ({ id: day.date, top: day.label, day: String(dayNumber(day.date)), title: day.has.map((thing) => thing.title).join(', ') || [day.high === null ? null : `${day.high}°`, day.condition].filter(Boolean).join(' · ') || 'No forecast yet',
      line: day.has.length ? [day.has.length === 1 ? day.has[0].line : null, day.high === null ? null : `${day.high}°`, day.condition].filter(Boolean).join(' · ') : '', href: day.has.length === 1 ? webPathForAppLink(day.has[0].link) ?? undefined : undefined }))} /></div>
  ) : null;
  const people = listing ? list : questionCard;
  return (
    <div {...settling}>
      {unread}{unsureLine}{alreadyThere}{banner}{askedLine}{orphan}
      {/* One tree for both shapes, so the keyboard keeps its place when the window crosses from one to the other. */}
      {added?.line ? <div className="max-w-2xl">{people}{endCard}{house ? <div className="mt-6">{house}</div> : null}</div> : (
        <div className={house && people && beside ? 'grid grid-cols-2 items-start gap-6' : 'max-w-2xl'}><div className="min-w-0">{house}</div><div className="min-w-0">{people}{endCard}</div></div>
      )}
      {days}
    </div>
  );
}
