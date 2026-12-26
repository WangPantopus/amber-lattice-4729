'use client';

// "What I can learn from" (drawing 65; contract 10, section 2): three sources, each off at first, with what is read, how far back and
// what never is. What was suggested, what is remembered and what was declined stand under them. A toggle moves when the server has it.

import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { dealLearning } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { CouldNotLoad, PageFrame, Row, RowList, RowsWaiting, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { toast } from '@/components/ui/toast-store';
import { MEMORY_PATH, useLearning } from '@/lib/takenCareOf';
import { useDealPage } from '../guard';
import { Caption, InfoCard, Note } from '../parts';
import { NOT_CONFIRMED, NOT_LOADED, OFFLINE_NOT_SENT, codeOf, isRefusal, reasonOf } from '../words';
import { LEARNING_KEY, NOTHING_CHANGED, backTo, useLearningChanged } from './learning';
import { LEARNING_PATH, preferencePath } from './paths';
import SuggestionCard from './SuggestionCard';
import TouchedList from './TouchedList';

function Source({ source, busy, off, onChange }: { source: dealLearning.LearningSource; busy: boolean; off: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-app-border bg-app-surface p-4" data-testid={`learning.source.${source.id}`}>
      <div className="min-w-0 flex-1">
        <h3 id={`source-${source.id}`} className="text-[16px] font-bold leading-6 text-app-text">{source.title}</h3>
        <p id={`source-${source.id}-line`} className="mt-0.5 text-[15px] leading-6 text-app-text">{source.line}</p>
        <p className="mt-0.5 text-[14px] leading-5 text-app-text-secondary">{source.range}{source.since_line ? `. ${source.since_line}` : ''}</p>
      </div>
      <button type="button" role="switch" aria-checked={source.on} aria-labelledby={`source-${source.id}`} aria-describedby={`source-${source.id}-line`} disabled={busy || off} onClick={() => onChange(!source.on)}
        className={`relative mt-1 h-8 w-14 shrink-0 rounded-full transition before:absolute before:-inset-2 before:content-[''] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500 disabled:opacity-50 motion-reduce:transition-none ${source.on ? 'bg-primary-600' : 'bg-app-border-strong'}`} data-testid={`learning.toggle.${source.id}`}>
        <span aria-hidden className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-[left] motion-reduce:transition-none ${source.on ? 'left-7' : 'left-1'}`} />
      </button>
    </div>
  );
}

export default function LearningPage() {
  const client = useQueryClient();
  const offline = !useOnlineStatus().isOnline;
  const allowed = useDealPage(useLearning(), LEARNING_PATH, MEMORY_PATH);
  const read = useQuery({ queryKey: LEARNING_KEY, queryFn: dealLearning.getLearning, enabled: allowed, staleTime: 0, refetchOnWindowFocus: true, retry: 1 });
  const changed = useLearningChanged();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [after, setAfter] = useState<Pick<dealLearning.LearningPage, 'held' | 'touched'> | null>(null);
  const refused = codeOf(read.error) === 'LEARNING_OFF';
  useEffect(() => { if (refused) void client.invalidateQueries({ queryKey: ['featureFlag', 'deal_learning'] }); }, [refused, client]);
  const page = read.data;
  /** `went`: whether the page as it is now says that it did, when only its answer got lost. True when it is saved. */
  const save = async (what: string, send: () => Promise<dealLearning.LearningPage>, went: (now: dealLearning.LearningPage) => boolean): Promise<boolean> => {
    if (busy) return false;
    const at = document.activeElement as HTMLElement | null;
    setBusy(what); setProblem(null);
    try {
      const next = await send();
      client.setQueryData(LEARNING_KEY, next);
      setAfter(next.held?.length || next.touched?.length ? { held: next.held, touched: next.touched } : null);
      await changed();
      return true;
    } catch (error) {
      const now = (await read.refetch()).data;
      if (!isRefusal(error) && now && went(now)) { await changed(); return true; }
      setProblem(isRefusal(error) ? reasonOf(error) : now ? NOTHING_CHANGED : NOT_CONFIRMED);
      return false;
    } finally {
      setBusy(null);
      // A button that waited lost the keyboard: it goes back there.
      backTo(at);
    }
  };
  const turn = async (source: dealLearning.LearningSource, on: boolean) => {
    if (!on && !(await askFirst({ title: 'Stop using this?', description: 'What came from it isn’t used any more. You can keep or forget each one.', confirmLabel: 'Turn it off', cancelLabel: 'Leave it on' }))) return;
    await save(source.id, () => dealLearning.setSource(source.id, on), (now) => now.sources.find((one) => one.id === source.id)?.on === on);
  };
  return (
    <PageFrame title={page?.title ?? 'What I can learn from'} back={MEMORY_PATH} testId="learning.screen">
      {!page ? (read.isError || read.fetchStatus === 'paused' ? <CouldNotLoad title={NOT_LOADED} body="It may be your connection, or it may be us. Nothing was changed." trying={read.isFetching} onRetry={() => { void read.refetch(); }} testId="learning.error" /> : <RowsWaiting rows={3} label="Loading" />) : (
        <div className="space-y-4">
          <p className="px-1 text-[16px] leading-6 text-app-text">{page.promise}</p>
          {problem ? <InfoCard tone="warn" title={problem} status testId="learning.problem" /> : null}
          {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
          <div className="space-y-2.5">{page.sources.map((source) => <Source key={source.id} source={source} busy={busy !== null} off={offline} onChange={(on) => { void turn(source, on); }} />)}</div>
          <Note testId="learning.never">{page.never}</Note>
          {page.sources.some((one) => one.on) ? null : <Note>Everything stays off until you turn it on.</Note>}
          {after ? (
            <section aria-label="What changed" className="space-y-2.5" data-testid="learning.after">
              {after.held?.length ? <><Caption>Not used any more</Caption><RowList>{after.held.map((one) => <Row key={one.id} title={one.title} line="Keep or forget it" href={preferencePath(one.id)} />)}</RowList></> : null}
              {after.touched?.length ? <TouchedList touched={after.touched} /> : null}
            </section>
          ) : null}
          {page.suggestion ? <SuggestionCard key={page.suggestion.seen} suggestion={page.suggestion} /> : null}
          {page.preferences.length ? <section aria-label="Remembered" className="space-y-2.5" data-testid="learning.preferences"><Caption>Remembered</Caption><RowList>{page.preferences.map((one) => <Row key={one.memory_id} title={one.title} line={one.state_line} href={preferencePath(one.memory_id)} />)}</RowList></section> : null}
          {page.declined.length ? (
            <section aria-label="You said No thanks" className="space-y-2.5" data-testid="learning.declined"><Caption>You said No thanks</Caption>
              <RowList>{page.declined.map((one) => <Row key={one.id} title={one.title} trailing={<button type="button" onClick={() => { void save(one.id, () => dealLearning.askAgainAbout(one.id), (now) => !now.declined.some((other) => other.id === one.id)).then((went) => { if (went) toast.info('I may ask about it again.'); }); }} disabled={busy !== null || offline} className={TEXT_BUTTON} data-testid="learning.askAgain">{one.label}<span className="sr-only">: {one.title}</span></button>} />)}</RowList>
            </section>
          ) : null}
        </div>
      )}
    </PageFrame>
  );
}
