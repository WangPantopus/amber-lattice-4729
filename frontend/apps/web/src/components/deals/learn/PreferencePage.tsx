'use client';

// One remembered preference (08B, drawings 72 and 73; contract 10, section 5): why it is there, where it is used, what forgetting it
// changes, and what it changed. It never allowed anything, so forgetting it takes nothing back.

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { dealLearning } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import Link from '@/components/takenCareOf/OnlineLink';
import { CouldNotLoad, DANGER_BUTTON, FILLED_BUTTON, PageFrame, QUIET_BUTTON, Row, RowList, RowsWaiting, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { webPathForAppLink } from '@/lib/appLinks';
import { MEMORY_PATH, useLearning } from '@/lib/takenCareOf';
import { useDealPage } from '../guard';
import { Caption, Choice, InfoCard, Note } from '../parts';
import { NOT_LOADED, OFFLINE_NOT_SENT, isRefusal, reasonOf, statusOf } from '../words';
import { CHECK_MEMORY, LEARNING_KEY, NOTHING_CHANGED, useLearningChanged } from './learning';
import { preferencePath } from './paths';
import TouchedList from './TouchedList';

export default function PreferencePage({ memoryId }: { memoryId: string }) {
  const client = useQueryClient();
  const offline = !useOnlineStatus().isOnline;
  const allowed = useDealPage(useLearning(), preferencePath(memoryId), MEMORY_PATH);
  const key = [...LEARNING_KEY, memoryId];
  const [forgotten, setForgotten] = useState<dealLearning.Touched[] | null>(null);
  /** What it was called: it isn't there to be asked any more. */
  const [name, setName] = useState('');
  const read = useQuery({ queryKey: key, queryFn: () => dealLearning.getPreference(memoryId), enabled: allowed && !forgotten, staleTime: 0, refetchOnWindowFocus: true, retry: (count, error) => count < 1 && (statusOf(error) ?? 500) >= 500 });
  const changed = useLearningChanged();
  const [editing, setEditing] = useState<string | null>(null);
  const [touched, setTouched] = useState<dealLearning.Touched[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const top = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (forgotten) top.current?.focus(); }, [forgotten]);
  const page = read.data;
  const save = async (what: string, send: () => Promise<dealLearning.Preference>) => {
    if (busy) return;
    setBusy(what); setProblem(null);
    try {
      const next = await send();
      client.setQueryData(key, next);
      setTouched(next.touched ?? []); setEditing(null);
      await changed();
    } catch (error) { setProblem(isRefusal(error) ? reasonOf(error) : NOTHING_CHANGED); } finally { setBusy(null); }
  };
  const forget = async () => {
    if (!page || busy || !(await askFirst({ title: `Forget “${page.title}”?`, description: `${page.forget.line} ${page.forget.note}`, confirmLabel: 'Forget preference', cancelLabel: 'Keep it', variant: 'destructive' }))) return;
    setBusy('forget'); setProblem(null); setName(page.title);
    try {
      setForgotten((await dealLearning.forgetWithTouched(memoryId)).touched);
      await changed(memoryId);
    } catch (error) {
      // Gone already, on another device.
      if (statusOf(error) === 404) { setForgotten([]); await changed(memoryId); } else setProblem(isRefusal(error) ? reasonOf(error) : CHECK_MEMORY);
    } finally { setBusy(null); }
  };
  const label = (kind: string) => page?.actions.find((one) => one.kind === kind)?.label;
  const off = busy !== null || offline;
  return (
    <PageFrame title="What Pantopus remembers" back={MEMORY_PATH} testId="preference.screen">
      {forgotten ? (
        <div className="space-y-4" data-testid="preference.forgotten">
          <div className="px-1"><h2 ref={top} tabIndex={-1} className="text-[21px] font-bold leading-7 text-app-text outline-none">Forgotten</h2><p className="break-words text-[15px] leading-6 text-app-text-secondary" data-testid="preference.what">{name}</p></div>
          {forgotten.length ? <TouchedList touched={forgotten} /> : <Note>Nothing else changed.</Note>}
          <Link href={MEMORY_PATH} className={`w-full ${FILLED_BUTTON}`}>Done</Link>
        </div>
      ) : !page ? (statusOf(read.error) === 404 ? <InfoCard tone="plain" title="This isn’t remembered any more." status testId="preference.gone"><Link href={MEMORY_PATH} className={TEXT_BUTTON}>What Pantopus remembers</Link></InfoCard>
        : read.isError || read.fetchStatus === 'paused' ? <CouldNotLoad title={NOT_LOADED} body="It may be your connection, or it may be us. Nothing was changed." trying={read.isFetching} onRetry={() => { void read.refetch(); }} testId="preference.error" /> : <RowsWaiting rows={3} label="Loading" />) : (
          <div className="space-y-4" data-testid="preference" data-state={page.state}>
            <div className="px-1"><h2 className="break-words text-[22px] font-bold leading-8 text-app-text">{page.title}</h2><p className="text-[15px] leading-6 text-app-text-secondary">{page.remembered_line}</p></div>
            {page.state === 'held' ? <InfoCard tone="warn" title={page.why.line} testId="preference.held" /> : <InfoCard tone="plain" title={page.why.title} line={page.why.line} testId="preference.why" />}
            {problem ? <InfoCard tone="warn" title={problem} status testId="preference.problem" /> : null}
            {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
            {touched.length ? <TouchedList touched={touched} /> : null}
            <section aria-label={page.used_in.title} className="space-y-2.5" data-testid="preference.used">
              {page.used_in.rows.length ? <Caption>{page.used_in.title}</Caption> : <Note>{page.used_in.title}.</Note>}
              {page.used_in.rows.length ? <RowList>{page.used_in.rows.map((one) => <Row key={one.deal_id} title={one.title} line={one.line ?? undefined} href={webPathForAppLink(one.link)} />)}</RowList> : null}
            </section>
            {editing !== null && page.edit ? (
              <form className="space-y-3" data-testid="preference.edit" onSubmit={(event) => { event.preventDefault(); void save('edit', () => dealLearning.editPreference(memoryId, editing)); }}>
                <div role="radiogroup" aria-label={page.edit.title} className="space-y-2"><Caption>{page.edit.title}</Caption>{page.edit.choices.map((one) => <Choice key={one.value} type="radio" name="preference" on={editing === one.value} title={one.label} onChange={() => setEditing(one.value)} testId={`preference.choice.${one.value}`} />)}</div>
                <button type="submit" disabled={off || !!page.edit.choices.find((one) => one.value === editing)?.chosen} className={`w-full ${FILLED_BUTTON}`} data-testid="preference.save">{busy === 'edit' ? 'Saving…' : 'Save'}</button>
                <button type="button" onClick={() => setEditing(null)} className={`w-full justify-center ${TEXT_BUTTON}`}>Not now</button>
              </form>
            ) : (
              <>
                <InfoCard tone="plain" title={page.forget.title} line={`${page.forget.line} ${page.forget.note}`} testId="preference.ifForgotten" />
                <div className="flex flex-wrap gap-2.5">
                  {label('keep') ? <button type="button" onClick={() => { void save('keep', () => dealLearning.keepPreference(memoryId)); }} disabled={off} className={`flex-1 basis-40 ${FILLED_BUTTON}`} data-testid="preference.keep">{busy === 'keep' ? 'Saving…' : label('keep')}</button> : null}
                  {label('edit') && page.edit ? <button type="button" onClick={() => setEditing(page.edit?.choices.find((one) => one.chosen)?.value ?? '')} disabled={off} className={`flex-1 basis-40 ${QUIET_BUTTON}`} data-testid="preference.editOpen">{label('edit')}</button> : null}
                  <button type="button" onClick={() => { void forget(); }} disabled={off} className={`flex-1 basis-40 ${DANGER_BUTTON}`} data-testid="preference.forget">{busy === 'forget' ? 'Forgetting…' : label('forget') ?? 'Forget preference'}</button>
                </div>
              </>
            )}
          </div>
        )}
    </PageFrame>
  );
}
