'use client';

// A poster's instructions for each new task they post (drawing 70C; contract 10, section 8): which kinds of work and hours, the limit of
// one task and of all of them together. What must be included, the day and the end belong to each task. They still pick and pay.

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { deals, type dealLearning } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import Link from '@/components/takenCareOf/OnlineLink';
import { CouldNotLoad, FILLED_BUTTON, PageFrame, RowsWaiting, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { toast } from '@/components/ui/toast-store';
import { TAKEN_CARE_OF_PATH, useLearning } from '@/lib/takenCareOf';
import { previewAsking } from '../adult';
import { useDealPage } from '../guard';
import { DEAL_KEY } from '../keys';
import { Caption, FIELD, FIELDS, FieldRow, InfoCard, OpenRow, Segments, centsOf } from '../parts';
import { dealPath } from '../paths';
import Permission, { samePermission, useReadBack } from '../Permission';
import { WhatYouGet } from '../sheet';
import WindowFields, { windowText, windowsProblem } from '../WindowFields';
import { NOT_CONFIRMED, NOT_LOADED, OFFLINE_NOT_SENT, codeOf, hasRunOut, isRefusal, reasonOf } from '../words';
import Categories from './Categories';
import { takeRepeat } from './handed';
import { REPEAT_TASKS_PATH } from './paths';
import RepeatFields from './RepeatFields';
import { NO_REPEAT, repeatDraft, repeatTerms, repeatWrong, type RepeatDraft } from './repeat';

const PRIORITIES = [{ value: 'best_value', label: 'Best value' }, { value: 'lowest_cost', label: 'Lowest cost' }, { value: 'soonest', label: 'Soonest' }] as const;
interface Loaded { terms: Partial<deals.PosterTerms>; zone: string | null; was: dealLearning.RepeatTerms | null; repeat: RepeatDraft; categories: string[]; windows: deals.WorkWindow[]; saved: { id: string; revision: number } | null }

function TasksForm({ terms: start, zone, was, repeat: first, categories: kinds, windows: hours, saved, onDone, onReload }: Loaded & { onDone: (id: string) => void; onReload: () => void }) {
  const client = useQueryClient();
  const offline = !useOnlineStatus().isOnline;
  const [limit, setLimit] = useState(start.limit_cents ? String(start.limit_cents / 100) : '');
  const [priority, setPriority] = useState<deals.Priority>(start.priority ?? 'best_value');
  const [repeat, setRepeat] = useState(first);
  const [categories, setCategories] = useState(kinds);
  const [windows, setWindows] = useState(hours);
  const [tried, setTried] = useState(false);
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<{ words: string; id?: string; stale?: boolean; paused?: boolean } | null>(null);
  const limitWrong = !!limit.trim() && (centsOf(limit) ?? 0) < 100;
  const hoursWrong = windows.length ? windowsProblem(windows, 'Choose a day.') : null;
  const readable = !limitWrong && !hoursWrong && !Object.keys(repeatWrong(repeat)).length;
  // Whatever else was agreed on elsewhere, such as what it may offer, goes back as it came.
  const terms: Partial<deals.PosterTerms> = { ...start, limit_cents: limit.trim() ? centsOf(limit) : null, priority };
  const sent = repeatTerms(repeat, zone, was, { categories, windows: windows.length ? windows : null });
  const back = useReadBack(readable ? JSON.stringify([terms, sent, saved]) : null, () => deals.previewForTasks(terms, sent, saved));
  const problems = back.read?.problems ?? [];
  const said = (field: string) => (tried ? problems.find((problem) => problem.field === field)?.line : undefined);
  const others = problems.filter((problem) => !['limit_cents', 'repeat.categories', 'repeat.windows'].includes(problem.field ?? '') && !/^repeat\.(every|starts|until|most|most_each|cap_cents|quiet)$/.test(problem.field ?? ''));
  const begin = async () => {
    setTried(true);
    if (working || !readable || !back.settled || !back.read) return;
    if (problems.some((problem) => problem.code !== 'ADULT_CONFIRM_NEEDED')) { requestAnimationFrame(() => document.querySelector('[data-testid="repeatTasks"] [data-problem]')?.scrollIntoView({ block: 'center' })); return; }
    setWorking(true); setFailure(null);
    try {
      const fresh = back.read.card_id && Date.parse(back.read.expires_at ?? '') > Date.now() + 60_000 ? back.read : await previewAsking(() => deals.previewForTasks(terms, sent, saved));
      if (!fresh.card_id || !samePermission(back.read, fresh)) { back.again(); setFailure({ words: 'What I may do has changed. Read it once more.' }); return; }
      const rule = await deals.startDeal(fresh.card_id);
      void client.invalidateQueries({ queryKey: DEAL_KEY });
      needsYouChanged(client);
      toast.success(saved ? 'Saved.' : 'It repeats from now on. You pick and pay each time.');
      onDone(rule.id);
    } catch (error) {
      const code = codeOf(error);
      if (hasRunOut(error)) back.again();
      setFailure({ words: isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED, id: code === 'DEAL_EXISTS' ? (error as { data?: { rule_id?: string } }).data?.rule_id : undefined, stale: code === 'DEAL_CHANGED', paused: code === 'PAUSED_ALL' || code === 'DEAL_LIMIT' });
    } finally { setWorking(false); }
  };
  return (
    <form className="space-y-4" data-testid="repeatTasks" onSubmit={(event) => { event.preventDefault(); void begin(); }}>
      <h2 className="px-1 text-[21px] font-bold leading-7 text-app-text">Which of your new tasks?</h2>
      <div className={FIELDS}>
        <Categories label="For" value={categories} onChange={(next) => { setFailure(null); setCategories(next); }} hint={said('repeat.categories')} open={!kinds.length} testId="repeatTasks.categories" />
        <OpenRow label="Only at these hours" value={windows.length ? windows.map(windowText).join('; ') : 'Any'} hint={hoursWrong ?? said('repeat.windows')} testId="repeatTasks.hours">
          <WindowFields windows={windows} onChange={setWindows} added={{ days: [6], from: '09:00', to: '17:00' }} testId="repeatTasks.windows" />
          {windows.length ? <button type="button" onClick={() => setWindows([])} className={TEXT_BUTTON}>Any hours</button> : null}
        </OpenRow>
        <FieldRow label="Max total, with fees" note="For each task. Only you see it." hint={limitWrong ? <span data-problem>Check this amount.</span> : said('limit_cents') ? <span data-problem>{said('limit_cents')}</span> : undefined}>
          {(id) => <span className="flex items-center gap-1.5"><span aria-hidden className="text-[16px] font-semibold text-app-text-secondary">$</span><input id={id} inputMode="decimal" autoComplete="off" placeholder="None" value={limit} onChange={(event) => { setFailure(null); setLimit(event.target.value.replace(/[^\d.,]/g, '').slice(0, 9)); }} className={`w-24 text-right ${FIELD}`} data-testid="repeatTasks.limit" /></span>}
        </FieldRow>
      </div>
      <Segments label="What matters most" options={[...PRIORITIES]} value={priority} onChange={setPriority} testId="repeatTasks.priority" />
      <Caption>How it repeats</Caption>
      <RepeatFields role="poster" always draft={repeat} onChange={(part) => { setFailure(null); setRepeat((now) => ({ ...now, ...part, on: true })); }} problems={problems} />
      {back.read ? <div aria-busy={!back.settled} className={`space-y-4 ${back.settled ? '' : 'opacity-60'}`}><WhatYouGet lines={back.read.get} /><Permission words={back.read} ends={back.read.ends_line} /></div>
        : back.error ? <InfoCard tone="warn" title={isRefusal(back.error) ? reasonOf(back.error) : NOT_LOADED} status testId="repeatTasks.unread">{codeOf(back.error) === 'DEAL_CHANGED' ? <button type="button" onClick={onReload} className={TEXT_BUTTON}>Show what’s saved</button> : <button type="button" onClick={back.again} className={TEXT_BUTTON}>Try again</button>}</InfoCard>
          : <p role="status" className="px-1 text-[15px] text-app-text-secondary">{readable ? 'Reading it back…' : 'Check what’s above first.'}</p>}
      {tried ? others.map((problem) => <InfoCard key={problem.line} tone="warn" title={problem.line} status />) : null}
      {failure ? <InfoCard tone="warn" title={failure.words} status testId="repeatTasks.failure">{failure.id ? <Link href={dealPath(failure.id)} className={TEXT_BUTTON}>Open it</Link> : failure.paused ? <Link href={TAKEN_CARE_OF_PATH} className={TEXT_BUTTON}>Open Taken care of</Link> : failure.stale ? <button type="button" onClick={onReload} className={TEXT_BUTTON}>Show what’s saved</button> : null}</InfoCard> : null}
      {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
      <button type="submit" disabled={working || offline || !readable || !back.settled} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="repeatTasks.start">{working ? 'Saving…' : saved ? 'Save' : 'Start repeating'}</button>
    </form>
  );
}

/** `id`: the one being changed. */
export default function RepeatTasks({ id = null }: { id?: string | null }) {
  const router = useRouter();
  const allowed = useDealPage(useLearning(), id ? `${dealPath(id)}/edit` : REPEAT_TASKS_PATH, TAKEN_CARE_OF_PATH);
  const [read, setRead] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const { isOnline } = useOnlineStatus();
  // The connection is back: no tap is needed for that.
  useEffect(() => { if (isOnline && failed) setRound((n) => n + 1); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline]);
  useEffect(() => {
    if (!allowed) return undefined;
    let current = true;
    setRead(null); setFailed(false);
    (async () => {
      const now = id ? await deals.getDeal(id) : null;
      const saved = now ? (now.terms as unknown as { repeat?: dealLearning.RepeatTerms }).repeat ?? null : null;
      // From a task's own sheet, or after one that went well: handed over in memory, for a limit may be in it.
      const handed = now ? null : takeRepeat('poster');
      const repeat = saved ?? (handed?.repeat as Partial<dealLearning.RepeatTerms> | undefined) ?? null;
      const terms = (now?.terms ?? handed?.terms ?? {}) as Partial<deals.PosterTerms> & { zone?: string };
      const zone = saved?.zone ?? terms.zone ?? null;
      if (current) setRead({ terms: posterOnly(terms), zone, was: saved, repeat: repeat ? { ...repeatDraft(repeat, zone), on: true } : { ...NO_REPEAT, on: true }, categories: repeat?.categories ?? [], windows: repeat?.windows ?? [], saved: now ? { id: now.id, revision: now.revision } : null });
    })().catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [allowed, id, round]);
  return (
    <PageFrame title={id ? 'Change it' : 'Repeat for new tasks'} back={id ? dealPath(id) : TAKEN_CARE_OF_PATH} testId="repeatTasks.screen">
      {read ? <TasksForm key={read.saved?.revision ?? 0} {...read} onDone={(rule) => router.replace(dealPath(rule))} onReload={() => setRound((n) => n + 1)} />
        : failed ? <CouldNotLoad title={NOT_LOADED} body="It may be your connection, or it may be us." trying={false} onRetry={() => setRound((n) => n + 1)} testId="repeatTasks.error" /> : <RowsWaiting rows={4} label="Loading" />}
    </PageFrame>
  );
}
/** What holds for every task: not what one of them has to include, nor until when it is compared. */
const posterOnly = ({ limit_cents, priority, level, target_cents, last_cents }: Partial<deals.PosterTerms>): Partial<deals.PosterTerms> => ({ limit_cents: limit_cents ?? null, priority: priority ?? 'best_value', ...(level === 'negotiate' ? { level, target_cents, last_cents } : { level: 'assist' as const }) });
