'use client';

// Taken care of: everything Pantopus is doing for the person, in one list, with the page about each thing beside it on a
// wide window. What is here, its order and its words are the server's (contract, sections 4 and 5).

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, History, Pause, Repeat, Sparkles } from 'lucide-react';
import { ai, chatItems, storefrontOrders } from '@pantopus/api';
import Badge from '@/components/deals/Badge';
import { toast } from '@/components/ui/toast-store';
import { ASSISTANT_PATH, webPathForAppLink } from '@/lib/appLinks';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { isOnline } from '@/lib/connectivity';
import AgainCard from '@/components/deals/learn/AgainCard';
import { PLAN_PATH } from '@/components/deals/learn/paths';
import SuggestionCard from '@/components/deals/learn/SuggestionCard';
import WeekBehind from '@/components/deals/learn/WeekBehind';
import { MEMORY_PATH, TABLES_PATH, TAKEN_CARE_OF_PATH, useAnyDeal, useDealAgent, useItemDeals, useLearning, usePlanMessages } from '@/lib/takenCareOf';
import DealControls, { isDealControl, roleOf } from '@/components/deals/DealControls';
import DealView from '@/components/deals/DealView';
import { factsOf } from '@/components/deals/Trail';
import PauseQuestion, { NOT_PAUSED } from '@/components/deals/PauseQuestion';
import { FIND_ITEM_PATH, FIND_WORK_PATH } from '@/components/deals/paths';
import { isTableMove, mayMove, moveTable } from '@/components/tableRequests/moves';
import { LOOKS } from '@/components/dayHelp/looks';
import TellGroup, { tellAbout, type Tell } from '@/components/planMessages/TellGroup';
import AgeLine from './AgeLine';
import Link from './OnlineLink';
import { NEEDS_YOU_KEY, TAKEN_CARE_OF_KEY } from './keys';
import { kindLook, pausedLook, restingLook, rowLook } from './looks';
import { CouldNotLoad, DANGER_BUTTON, FILLED_BUTTON, PageFrame, QUIET_BUTTON, Row, RowList, RowsWaiting, Section, TEXT_BUTTON, useSwitchedPage, type Look } from './parts';
import { DID_NOT_SAVE } from './useNeedsYou';
import { askFirst } from './useSettling';
import { tablePage, useSetTakingCare, useTakingCare } from './useTakingCare';

const EARLIER_LOOK: Look = { icon: History, tile: 'bg-app-surface-sunken text-app-text-secondary' };
const MEMORY_LOOK: Look = { icon: Bookmark, tile: 'bg-app-surface-sunken text-app-text-secondary' };
const pathOf = (id: string) => `${TAKEN_CARE_OF_PATH}/${encodeURIComponent(id)}`;
const GONE = 'That isn’t here any more.';
const EARLIER = 'earlier';

const statusOf = (error: unknown) => (error as { statusCode?: number } | null)?.statusCode;
/** Why the server said no, in its words; anything else is a change that didn't save. */
function reasonOf(error: unknown): string {
  const status = statusOf(error);
  const message = (error as { message?: string } | null)?.message;
  return status && status < 500 && message ? message : DID_NOT_SAVE;
}

// ─── Pause all, resume, and each thing's own buttons ──────────

/** A clear no. Anything else may have gone through, and only its answer was lost. */
const isRefusal = (error: unknown) => { const status = statusOf(error); return !!status && status >= 400 && status < 500 && status !== 408; };
const rowsOf = (page: ai.TakenCareOf) => [...page.coming_up, ...page.off];
/** The thing a button belongs to. */
const rowWith = (page: ai.TakenCareOf | undefined, id: string | null) => page && rowsOf(page).find((row) => row.controls.some((control) => control.id === id));
/** Whether the page as it is now says that this button's change went through. `was`: what it said before. */
function wentThrough(page: ai.TakenCareOf, { kind, id }: ai.TakenCareControl, was: string | undefined): boolean {
  const row = rowWith(page, id);
  const mine = row?.controls.filter((control) => control.id === id) ?? [];
  if (kind === 'pause') return mine.some((control) => control.kind === 'turn_on');
  if (kind === 'turn_on') return mine.length > 0 && !mine.some((control) => control.kind === 'turn_on');
  if (kind === 'extend') return mine.length > 0 && (!mine.some((control) => control.kind === 'extend') || row?.detail.sentence !== was);
  return !mine.some((control) => control.kind === kind);
}

function useControls(onGone: (rowId: string | undefined) => void, forecasts = false, page: ai.TakenCareOf | undefined = undefined, readAt = 0) {
  const client = useQueryClient();
  const router = useRouter();
  const setPage = useSetTakingCare();
  /** What is being done now: "pause", "resume", or a control's kind and id. */
  const [busy, setBusy] = useState<string | null>(null);
  const [telling, setTelling] = useState<Tell | null>(null);
  /** A change got no answer, and the page couldn't be read either: the next one that can be says what came of it. */
  const [doubt, setDoubt] = useState<{ at: number; settle: (now: ai.TakenCareOf) => void } | null>(null);
  /** After a lost answer, what the page says now decides. */
  const decide = async (settle: (now: ai.TakenCareOf) => void): Promise<ai.TakenCareOf | null> => {
    const now = await ai.getTakenCareOf().catch(() => null);
    if (now) { setPage(now); settle(now); } else setDoubt({ at: Date.now(), settle });
    return now;
  };
  useEffect(() => {
    if (!doubt || !page || readAt <= doubt.at) return;
    setDoubt(null);
    doubt.settle(page);
  }, [doubt, page, readAt]);
  const readAgain = () => Promise.all([
    client.invalidateQueries({ queryKey: ['assistant'] }),
    client.invalidateQueries({ queryKey: NEEDS_YOU_KEY }),
  ]);

  /** With the deal agent on, "Pause all" says first what it stops (screen 08A), on a sheet of its own. */
  const [asking, setAsking] = useState(false);
  const pauseDeals = async (): Promise<string | null> => {
    setBusy('pause');
    setDoubt(null);
    try {
      let now = await ai.pauseTakenCareOf(true).catch(() => null);
      // Its answer was lost, or it was refused: only the page itself says how it stands.
      now ??= await ai.getTakenCareOf().catch(() => null);
      if (now) setPage(now);
      void readAgain();
      return now?.paused ? null : NOT_PAUSED;
    } finally {
      setBusy(null);
    }
  };

  const pauseAll = async (paused: boolean) => {
    if (busy) return;
    if (paused && page?.deals) { setAsking(true); return; }
    if (paused && !(await askFirst({
      title: 'Pause everything?',
      description: `Weekly and repeating plans, pickup reminders, reminders to order again, check-backs${forecasts ? ', plan alerts, forecast checks for your plans' : ', plan alerts'} and shop watches stop. Your briefings stay on. What is already posted stays up.`,
      confirmLabel: 'Pause all', cancelLabel: 'Not now',
    }))) return;
    setBusy(paused ? 'pause' : 'resume');
    setDoubt(null);
    const settle = (now: ai.TakenCareOf) => {
      if (!!now.paused !== paused) toast.error(DID_NOT_SAVE);
      else if (!paused) toast.success(now.off.some((row) => row.deal_id && row.why === 'review') ? 'Back on. Nothing is sent late. Review your deals to start them again.' : 'Everything is back on. Nothing is sent late.');
    };
    try {
      await ai.pauseTakenCareOf(paused).then((now) => { setPage(now); settle(now); }, async (error) => { if (isRefusal(error)) throw error; await decide(settle); });
      void client.invalidateQueries({ queryKey: NEEDS_YOU_KEY });
    } catch (error) {
      toast.error(reasonOf(error));
    } finally {
      setBusy(null);
    }
  };

  const run = async (control: ai.TakenCareControl) => {
    const { id, kind, confirm } = control;
    if (busy || !id) return;
    const mine = rowWith(page, id);
    const rowId = mine?.id;
    if (isTableMove(kind)) {
      if (!(await mayMove(kind, /^no\b/i.test(control.label)))) return;
      setBusy(`${kind}:${id}`);
      const { request, problem } = await moveTable(client, kind, id);
      if (problem) toast.error(problem); else toast.success(request?.title ?? 'Saved');
      // The plan still says the old time: the table's own page offers to move it.
      // And one that was exchanged meanwhile: the request that took its place.
      if (!problem && request && (request.id !== id || request.actions.some((next) => next.kind === 'plan_change'))) router.push(`${TABLES_PATH}/${request.id}`);
      else if (!problem) onGone(rowId);
      await readAgain();
      setBusy(null);
      return;
    }
    if (confirm && !(await askFirst({ title: confirm.title, description: confirm.body, confirmLabel: confirm.yes, cancelLabel: confirm.no, variant: 'destructive' }))) return;
    setBusy(`${kind}:${id}`);
    setDoubt(null);
    let waits = false;
    const words: Record<string, string> = { pause: 'Off', turn_on: 'On', extend: 'Extended for 12 weeks', cancel_check_back: 'Cancelled', take_back_refund: 'Taken back', take_back_ask: 'Yours again' };
    const said = words[kind] ?? 'Deleted';
    const stays = ['pause', 'turn_on', 'extend'].includes(kind);
    const was = mine?.detail.sentence;
    try {
      if (kind === 'pause') await ai.changeRule(id, { enabled: false });
      else if (kind === 'turn_on') waits = (await ai.changeRule(id, { enabled: true })).paused === true;
      else if (kind === 'extend') await ai.changeRule(id, { extend: true });
      else {
        const gone = (error: unknown) => { if (statusOf(error) !== 404) throw error; };
        if (kind === 'delete_rule') await ai.deleteRule(id).catch(gone);
        else if (kind === 'cancel_check_back') await ai.cancelFollowUp(id).catch(gone);
        else if (kind === 'delete_alert') await ai.forgetMemory(id).catch(gone);
        // The request is a card in their chat: taken back there, for both of them.
        // Until the shop has answered; the order says what is so after that.
        else if (kind === 'take_back_refund') await storefrontOrders.takeBackOrderHelp(id);
        else if (kind === 'take_back_ask') await chatItems.act(id, 'cancel').catch(gone);
        onGone(rowId);
      }
      // The words the phone apps say.
      if (!waits) toast.success(said);
      await readAgain();
    } catch (error) {
      // Gone already, on another device: back to the list.
      if (statusOf(error) === 404) { toast.info(GONE); onGone(rowId); await readAgain(); }
      else if (isRefusal(error)) {
        toast.error(reasonOf(error));
        // Answered at the same moment: the page as it is now.
        if (statusOf(error) === 409) await readAgain();
      } else {
        // Only the answer may have been lost: what the page says now decides.
        const now = await decide((page) => {
          if (stays && !rowWith(page, id)) { toast.info(GONE); onGone(rowId); }
          else if (wentThrough(page, control, was)) {
            if (!stays) onGone(rowId);
            if (kind !== 'turn_on' || !page.paused) toast.success(said);
          } else toast.error(DID_NOT_SAVE);
        });
        waits = kind === 'turn_on' && !!now?.paused && wentThrough(now, control, was);
        void client.invalidateQueries({ queryKey: NEEDS_YOU_KEY });
      }
    } finally {
      setBusy(null);
    }
    if (waits && await askFirst({ title: 'Everything is paused', description: 'This is on, but it won’t start until you resume.', confirmLabel: 'Resume everything', cancelLabel: 'Not now' })) await pauseAll(false);
  };
  return { busy, pauseAll, run, telling, setTelling, unsure: doubt !== null, asking, setAsking, pauseDeals };
}
type Held = ReturnType<typeof useControls>;
export type Controls = Pick<Held, 'busy' | 'pauseAll' | 'run'> & Partial<Pick<Held, 'setTelling'>>;

const KNOWN = new Set(['pause', 'turn_on', 'extend', 'delete_rule', 'cancel_check_back', 'delete_alert', 'take_back_ask', 'take_back_refund', 'table_withdraw', 'table_let_go', 'table_take']);

/** `row`: on a row of the list, where the row's own name says what the button is about. */
function ControlButton({ control, about, controls, onRow = false }: { control: ai.TakenCareControl; about: string; controls: Controls; onRow?: boolean }) {
  const online = useOnlineStatus().isOnline;
  const look = onRow ? TEXT_BUTTON : `flex-1 basis-36 text-center ${control.style === 'destructive' ? DANGER_BUTTON : control.style === 'filled' ? FILLED_BUTTON : QUIET_BUTTON}`;
  const inside = <>{controls.busy === `${control.kind}:${control.id}` ? 'Saving…' : control.label}<span className="sr-only">: {about}</span></>;
  if (control.kind === 'open') {
    const href = webPathForAppLink(control.link);
    return href ? <Link href={href} className={look} data-testid="takenCareOf.control.open">{inside}</Link> : null;
  }
  const { plan_id: planId } = control;
  if (control.kind === 'plan_tell_open') {
    return planId ? <button type="button" onClick={() => controls.setTelling?.({ planId, about: tellAbout(control.about), requestId: control.request_id })} disabled={controls.busy !== null} className={look} data-testid="takenCareOf.control.plan_tell_open">{inside}</button> : null;
  }
  if (!KNOWN.has(control.kind)) return null;
  const away = !online && isTableMove(control.kind);
  return <button type="button" onClick={() => { void controls.run(control); }} disabled={controls.busy !== null || away} className={look} data-testid={`takenCareOf.control.${control.kind}`}>{inside}</button>;
}

/** Everything starts again. */
function ResumeButton({ controls, className = '' }: { controls: Controls; className?: string }) {
  return <button type="button" onClick={() => { void controls.pauseAll(false); }} disabled={controls.busy !== null} className={`${FILLED_BUTTON} ${className}`} data-testid="takenCareOf.resume">{controls.busy === 'resume' ? 'Resuming…' : 'Resume'}</button>;
}

// ─── The list ─────────────────────────────────────────────────

function Receipts({ items, onOpen }: { items: ai.TakenCareReceipt[]; onOpen?: (id: string) => void }) {
  return <RowList>{items.map((item) => <Row key={item.id} look={kindLook(item.kind)} title={item.title} line={item.line} href={webPathForAppLink(item.link)} onOpen={onOpen ? () => onOpen(item.id) : undefined} testId="takenCareOf.receipt" />)}</RowList>;
}

/** When Pantopus last looked, or that it couldn't: nothing found and not looked aren't the same. */
function CheckLine({ row, className }: { row: ai.TakenCareRow; className: string }) {
  return row.check_line ? <span className={`${className} ${row.check_failed_at ? 'font-semibold text-app-warning' : 'text-app-text-secondary'}`} data-testid="takenCareOf.checked">{row.check_line}</span> : null;
}

const quick = (row: ai.TakenCareRow) => row.controls.filter((control) => control.on_row && control.kind !== 'open' && !isDealControl(control.kind));
const leads = (row: ai.TakenCareRow) => row.controls.filter((control) => control.on_row && control.kind === 'open');

/** The page's list. `repeats`: how often a row happens ("Weekdays"), by its id. `alsoLast`: another quiet row at the end. */
export function TheList({ page, openId, controls, repeats = {}, hrefOf = pathOf, alsoLast, onReceipt }: {
  page: ai.TakenCareOf; openId: string | null; controls: Controls;
  repeats?: Record<string, string>; hrefOf?: (id: string) => string; alsoLast?: ReactNode; onReceipt?: (id: string) => void;
}) {
  const awayHref = webPathForAppLink(page.away_row?.link);
  const learning = useLearning().on ? page.learning ?? null : null;
  /** What they answered on this visit stays, with its reasons and the way back, though the server asks about something else by now. */
  const [answered, setAnswered] = useState<NonNullable<typeof learning>['again']>(null);
  const again = answered ?? learning?.again ?? null;
  const [gigDeals, itemDeals, planOn] = [useDealAgent().on, useItemDeals().on, useLearning().on];
  // What can be started from here: work, an item, or both.
  const findWork = (
    <>
      {gigDeals ? <Row look={LOOKS.help} title="Find work with Pantopus" line="Say which jobs fit. You choose which to apply for." href={FIND_WORK_PATH} testId="takenCareOf.findWork" /> : null}
      {gigDeals && planOn ? <Row look={LOOKS.calendar} title="Plan my weekend" line="Say how much you want to earn. I suggest jobs that don’t overlap." href={PLAN_PATH} testId="takenCareOf.planWeekend" /> : null}
      {itemDeals ? <Row look={kindLook('deal_buy')} title="Buy with Pantopus" line="Say what you’re looking for. You confirm before anything is bought." href={FIND_ITEM_PATH} testId="takenCareOf.findItem" /> : null}
    </>
  );
  /** What Pantopus is at now, in the server's order: a row that needs a decision has a badge, and stands first. */
  const working = (row: ai.TakenCareRow) => !!row.progress || !!row.badge;
  const away = page.away_row && awayHref ? <Row look={LOOKS.home} title={page.away_row.title} line={page.away_row.line} href={awayHref} testId="takenCareOf.away" /> : null;
  if (page.empty) {
    return (
      <>
        <div className="mb-6 flex flex-col items-center px-4 py-14 text-center" data-testid="takenCareOf.empty">
          <span aria-hidden className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300"><Sparkles className="h-7 w-7" /></span>
          <h2 className="text-[20px] font-bold text-app-text">Nothing yet</h2>
          <p className="mt-1 max-w-xs text-[16px] leading-6 text-app-text-secondary">When you ask Pantopus for something, you can follow it here.</p>
          <Link href={ASSISTANT_PATH} className={`mt-6 px-6 ${FILLED_BUTTON}`}>Ask for something</Link>
        </div>
        <RowList>{page.deals ? findWork : null}<Row look={MEMORY_LOOK} title="What Pantopus remembers" href={MEMORY_PATH} testId="takenCareOf.memory" />{away}</RowList>
      </>
    );
  }
  return (
    <>
      {page.paused ? (
        <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-app-border bg-app-surface p-4" data-testid="takenCareOf.paused">
          <p role="status" className="min-w-0 flex-1 basis-56 text-[15px] leading-6 text-app-text">{page.paused.line}</p>
          <ResumeButton controls={controls} />
        </div>
      ) : null}
      {[{ title: 'Working for you', testId: 'takenCareOf.working', rows: page.coming_up.filter(working) }, { title: 'Coming up', testId: 'takenCareOf.comingUp', rows: page.coming_up.filter((row) => !working(row)) }].map((part) => (part.rows.length ? (
        <Section key={part.title} title={part.title} testId={part.testId}>
          <RowList>
            {part.rows.map((row) => <Row key={row.id} look={row.state === 'paused' ? restingLook(row) : rowLook(row)} title={row.progress?.headline ?? row.title} line={<>{row.progress?.facts.length ? <span data-testid="takenCareOf.progress">{factsOf(row.progress)}</span> : row.line}<Badge badge={row.badge} className="mt-1 !flex" />{row.often ? <span className="mt-0.5 flex items-center gap-1.5 text-[13px] font-semibold"><Repeat aria-hidden className="h-3.5 w-3.5 shrink-0" />{row.often}</span> : null}{row.home_line ? <><br /><span className="font-semibold text-primary-700">{row.home_line}</span></> : null}<CheckLine row={row} className="mt-0.5 block text-[13px]" /></>} href={tablePage(row) ?? hrefOf(row.id)} current={row.id === openId} testId={`takenCareOf.row.${row.kind}`}
              // The one thing to do about it now, such as reading the terms that are settled.
              under={row.deal_id && row.controls.some((control) => control.on_row && isDealControl(control.kind)) ? <DealControls controls={row.controls} dealId={row.deal_id} revision={row.revision ?? 1} about={row.title} role={roleOf(row.kind)} onRow busy={controls.busy !== null} /> : undefined}
              tag={repeats[row.id] ? <><Repeat aria-hidden className="h-3.5 w-3.5" />{repeats[row.id]}</> : null} />)}
          </RowList>
        </Section>
      ) : null))}
      {learning?.suggestion ? <div className="mb-6"><SuggestionCard key={learning.suggestion.seen} suggestion={learning.suggestion} /></div> : null}
      {page.done_today.length || page.has_earlier || page.done_problem || again || learning?.week ? (
        <Section title="Done today" testId="takenCareOf.done"
          action={page.has_earlier && !page.deals ? <Link href={`${TAKEN_CARE_OF_PATH}/${EARLIER}`} className={TEXT_BUTTON} data-testid="takenCareOf.earlier">Earlier</Link> : null}>
          {page.done_problem ? <p role="status" className="px-1 text-[15px] text-app-text-secondary">{page.done_problem}</p>
            : page.done_today.length ? <Receipts items={page.done_today} onOpen={onReceipt} /> : <p className="px-1 text-[15px] text-app-text-secondary">Nothing yet today</p>}
          {again ? <AgainCard key={`${again.type}:${again.id}`} again={again} onAnswered={() => setAnswered(again)} /> : null}
          {learning?.week ? <WeekBehind week={learning.week} /> : null}
        </Section>
      ) : null}
      {page.off.length ? (
        <Section title="Off" testId="takenCareOf.off">
          <RowList>
            {page.off.map((row) => (
              <Row key={row.id} look={pausedLook} title={row.title} line={row.line} href={tablePage(row) ?? hrefOf(row.id)} current={row.id === openId} testId={`takenCareOf.row.${row.kind}`}
                // A button that opens a page has a long name: under the words, where a phone has room for it.
                trailing={quick(row).map((control) => <ControlButton key={control.kind} control={control} about={row.title} controls={controls} onRow />)}
                under={row.deal_id && row.controls.some((control) => control.on_row && isDealControl(control.kind))
                  ? <DealControls controls={row.controls} dealId={row.deal_id} revision={row.revision ?? 1} about={row.title} role={roleOf(row.kind)} onRow busy={controls.busy !== null} />
                  : leads(row).map((control) => <ControlButton key={control.kind} control={control} about={row.title} controls={controls} onRow />)} />
            ))}
          </RowList>
        </Section>
      ) : null}
      <RowList>{page.deals ? findWork : null}<Row look={MEMORY_LOOK} title="What Pantopus remembers" href={MEMORY_PATH} testId="takenCareOf.memory" />{page.recap && webPathForAppLink(page.recap.link) ? <Row look={EARLIER_LOOK} title={page.recap.title} href={webPathForAppLink(page.recap.link)} testId="takenCareOf.recap" /> : null}{alsoLast}{away}
        {/* With the deal agent on it has its own row, by the design's name (06A). */}
        {page.deals && page.has_earlier ? <Row look={EARLIER_LOOK} title="View earlier activity" href={`${TAKEN_CARE_OF_PATH}/${EARLIER}`} testId="takenCareOf.earlier" /> : null}</RowList>
    </>
  );
}

/** Beside the list, before anything is chosen: how much there is, and nothing of what it is about. */
function Overview({ page }: { page: ai.TakenCareOf }) {
  const count = (kind: string) => page.coming_up.filter((row) => row.kind === kind).length;
  // "Negotiate for me" says so; the rest of a poster's only compare.
  const negotiating = page.coming_up.filter((row) => row.kind === 'deal_bids' && row.level === 'negotiate').length;
  const items = count('deal_buy') + count('deal_sell') + count('deal_repeat');
  const lines = [
    [count('deal_work'), 'search for work', 'searches for work'], [count('deal_bids') - negotiating, 'comparison', 'comparisons'], [negotiating, 'negotiation', 'negotiations'],
    [count('deal_buy'), 'search for an item', 'searches for items'], [count('deal_sell'), 'thing for sale', 'things for sale'], [count('deal_repeat'), 'thing that repeats', 'things that repeat'],
    [page.coming_up.length - count('deal_work') - count('deal_bids') - items, 'other thing coming up', 'other things coming up'], [page.done_today.length, 'thing done today', 'things done today'], [page.off.length, 'thing off', 'things off'],
  ] as const;
  return (
    <div className="px-6 py-16 text-center" data-testid="takenCareOf.overview">
      <p className="text-[17px] font-bold text-app-text">Choose one to see what it’s doing.</p>
      <ul className="mt-3 space-y-1 text-[15px] text-app-text-secondary">{lines.filter(([n]) => n > 0).map(([n, one, many]) => <li key={many}>{n} {n === 1 ? one : many}</li>)}</ul>
    </div>
  );
}

// ─── One thing ────────────────────────────────────────────────

function OneThing({ row, controls }: { row: ai.TakenCareRow; controls: Controls }) {
  const { sentence, next, note } = row.detail;
  return (
    <>
      <p className="mb-4 rounded-2xl border border-app-border bg-app-surface p-5 text-[19px] leading-8 text-app-text" data-testid="takenCareOf.sentence">{sentence}</p>
      {next || note || row.state !== 'on' ? (
        <div className="mb-4 rounded-2xl border border-app-border bg-app-surface p-4">
          {next ? <h2 className="text-[16px] font-bold leading-6 text-app-text">{next}</h2> : row.state !== 'on' ? <h2 className="text-[16px] font-bold leading-6 text-app-text">{row.line}</h2> : null}
          {note ? <p className="mt-0.5 text-[15px] leading-6 text-app-text-secondary">{note}</p> : null}
          <CheckLine row={row} className="mt-1 block text-[15px] leading-6" />
          {row.state === 'paused' ? <ResumeButton controls={controls} className="mt-3 lg:hidden" /> : null}
        </div>
      ) : null}
      <div className="mb-6 flex flex-wrap gap-2.5">
        {row.controls.map((control) => <ControlButton key={control.kind} control={control} about={row.title} controls={controls} />)}
      </div>
      {row.lately.length ? (
        <Section title="Lately">
          <RowList>{row.lately.map((run) => <Row key={run.at} title={run.day} line={run.line} href={webPathForAppLink(run.link)} />)}</RowList>
        </Section>
      ) : null}
    </>
  );
}

/** What was done before today, a page at a time, under the day it happened. */
function Earlier({ enabled }: { enabled: boolean }) {
  const read = useInfiniteQuery({
    queryKey: [...TAKEN_CARE_OF_KEY, EARLIER],
    queryFn: ({ pageParam }) => ai.getTakenCareOfEarlier(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_before,
    enabled,
    retry: 1,
  });
  const items = read.data?.pages.flatMap((part) => part.items) ?? [];
  const days = items.reduce<{ day: string; items: ai.TakenCareReceipt[] }[]>((all, item) => {
    if (all[all.length - 1]?.day === item.day) all[all.length - 1].items.push(item);
    else all.push({ day: item.day, items: [item] });
    return all;
  }, []);
  if (!read.data && !read.isError) return <RowsWaiting rows={5} label="Loading what was done earlier" />;
  if (!read.data) return <PageProblem trying={read.isFetching} onRetry={() => { void read.refetch(); }} />;
  return (
    <>
      {items.length === 0 ? <p className="px-1 text-[15px] text-app-text-secondary">Nothing here yet.</p> : days.map(({ day, items: done }) => <Section key={day} title={day}><Receipts items={done} /></Section>)}
      {read.hasNextPage ? <button type="button" onClick={() => { void read.fetchNextPage(); }} disabled={read.isFetchingNextPage} className={`w-full ${QUIET_BUTTON}`}>{read.isFetchingNextPage ? 'Loading…' : read.isFetchNextPageError ? 'Try again' : 'Show more'}</button> : null}
    </>
  );
}

/** A change got no answer, and how it stands couldn't be read. */
function Unsure({ trying, onCheck }: { trying: boolean; onCheck: () => void }) {
  return (
    <div role="status" className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-amber-300 bg-amber-50 p-4" data-testid="takenCareOf.unsure">
      <p className="min-w-0 flex-1 basis-56 text-[15px] font-semibold leading-6 text-app-warning">We couldn’t tell if that went through.</p>
      <button type="button" onClick={onCheck} disabled={trying} className={QUIET_BUTTON}>{trying ? 'Checking…' : 'Check again'}</button>
    </div>
  );
}

function PageProblem({ trying, onRetry }: { trying: boolean; onRetry: () => void }) {
  return <CouldNotLoad title="Couldn’t load this page" body="It may be your connection, or it may be us. Things you’ve set up may still go ahead." trying={trying} onRetry={onRetry} testId="takenCareOf.error" />;
}

/** The list, and beside it (or, on a narrow window, in its place) the thing the address names. */
export default function TakenCareOf() {
  const router = useRouter();
  const pathname = usePathname();
  const named = decodeURIComponent(pathname.slice(TAKEN_CARE_OF_PATH.length + 1).replace(/\/$/, ''));
  const allowed = useSwitchedPage(pathname, '/app/today');
  const read = useTakingCare(allowed);
  const client = useQueryClient();
  const page = read.data;
  // Back from a thing goes back to the list it was opened from, so the list's own Back leaves; one opened by its address
  // has no list behind it, and is replaced by it.
  const [fromList, setFromList] = useState(false);
  const before = useRef(named);
  useEffect(() => {
    if (before.current !== named) setFromList(!!named && !before.current);
    before.current = named;
  }, [named]);
  /** The one that was deleted, or done with, here: its going isn't news. */
  const left = useRef<string | null>(null);
  const toList = () => (fromList ? router.back() : isOnline() ? router.replace(TAKEN_CARE_OF_PATH) : window.history.replaceState(null, '', TAKEN_CARE_OF_PATH));
  const controls = useControls((rowId) => { if (!named || rowId !== named) return; left.current = named; router.replace(TAKEN_CARE_OF_PATH); }, usePlanMessages(allowed).on, page, read.dataUpdatedAt);
  const open = page && named && named !== EARLIER ? [...page.coming_up, ...page.off].find((row) => row.id === named) ?? null : null;
  // The switch went off while the page was open.
  const refused = statusOf(read.error) === 404;
  useEffect(() => { if (refused) void client.invalidateQueries({ queryKey: ['featureFlag', 'taken_care_of'] }); }, [refused, client]);
  // Deleted, or done: the list says what there is now.
  const missing = !!page && !!named && named !== EARLIER && !open && !read.isFetching && !controls.busy;
  useEffect(() => {
    if (!missing) return;
    if (left.current !== named) toast.info(GONE);
    left.current = named;
    router.replace(TAKEN_CARE_OF_PATH);
  }, [missing, named, router]);
  // A table's own page, also from an older address of this one.
  const table = open ? tablePage(open) : null;
  useEffect(() => { if (table) router.replace(table); }, [table, router]);
  const unsure = controls.unsure
    ? <Unsure trying={read.isFetching} onCheck={() => { void read.refetch(); }} /> : null;
  const dealsOn = useAnyDeal(allowed).on;
  const overview = !!page?.deals && dealsOn && !named && !page.empty;
  const beside = named === EARLIER || !!open || (!!named && !page) || overview;
  // On a narrow window the opened thing takes the list's place: a screen reader starts at its name.
  const pane = useRef<HTMLDivElement>(null);
  useEffect(() => { if (named && pane.current && window.matchMedia?.('(max-width: 1023px)').matches) { window.scrollTo(0, 0); pane.current.focus({ preventScroll: true }); } }, [named]);

  // Pause all and Resume take each other's place: the keyboard goes from one to the other.
  const paused = page ? !!page.paused : null;
  const wasPaused = useRef(paused);
  useEffect(() => {
    if (wasPaused.current !== null && paused !== null && wasPaused.current !== paused && document.activeElement === document.body) {
      document.querySelector<HTMLElement>(`[data-testid="takenCareOf.${paused ? 'resume' : 'pauseAll'}"]`)?.focus({ preventScroll: true });
    }
    wasPaused.current = paused;
  }, [paused]);

  const failed = !page && (read.isError || read.fetchStatus === 'paused');
  const waiting = !allowed || (!page && !failed);
  const canPause = !!page && !page.paused && page.count > 0;
  return (
    <div className={beside ? 'lg:mx-auto lg:grid lg:max-w-6xl lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]' : ''}>
      <div className={beside && !overview ? 'hidden lg:block' : ''}>
        <PageFrame title="Taken care of" back="/app/today" testId="takenCareOf.screen"
          action={canPause ? <button type="button" onClick={() => { void controls.pauseAll(true); }} disabled={controls.busy !== null} data-testid="takenCareOf.pauseAll" className={`gap-2 rounded-full ${QUIET_BUTTON.replace('rounded-xl ', '')}`}><Pause aria-hidden className="h-4 w-4" />{controls.busy === 'pause' ? 'Pausing…' : 'Pause all'}</button> : null}>
          {page ? <AgeLine readAt={read.dataUpdatedAt} updating={read.isFetching} /> : null}
          {waiting ? <RowsWaiting rows={4} label="Loading what Pantopus is taking care of" />
            : page ? <>{unsure}<TheList page={page} openId={named || null} controls={controls} /></>
              : <PageProblem trying={read.isFetching} onRetry={() => { void read.refetch(); }} />}
        </PageFrame>
      </div>
      {beside ? (
        <div ref={pane} tabIndex={-1} className={`${overview ? 'hidden lg:block ' : ''}outline-none lg:sticky lg:top-14 lg:max-h-[calc(100dvh-3.5rem)] lg:self-start lg:overflow-y-auto`}>
          {overview && page ? <Overview page={page} /> : <PageFrame title={named === EARLIER ? 'Earlier' : open?.title ?? 'Taken care of'} back={TAKEN_CARE_OF_PATH} onBack={toList} backClass="lg:hidden" testId="takenCareOf.detail">
            {page ? <AgeLine className="lg:hidden" readAt={read.dataUpdatedAt} updating={read.isFetching} /> : null}
            {named === EARLIER ? <Earlier enabled={allowed} />
              : open ? <>{unsure ? <div className="lg:hidden">{unsure}</div> : null}{open.deal_id ? <DealView key={open.deal_id} id={open.deal_id} titled busy={controls.busy !== null} onGone={() => { left.current = named; router.replace(TAKEN_CARE_OF_PATH); }} /> : <OneThing row={open} controls={controls} />}</>
                : failed ? <PageProblem trying={read.isFetching} onRetry={() => { void read.refetch(); }} />
                  : <RowsWaiting rows={2} label="Loading" />}
          </PageFrame>}
        </div>
      ) : null}
      <TellGroup tell={controls.telling} onClose={() => controls.setTelling(null)} />
      <PauseQuestion open={controls.asking} onClose={() => controls.setAsking(false)} onPause={controls.pauseDeals} />
    </div>
  );
}
