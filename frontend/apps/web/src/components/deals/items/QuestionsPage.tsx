'use client';

// A question about something they sell, asked once for everyone who wants to know (04B; contract 07, section 6). The box that
// makes it a fact of the listing starts unchecked, and what it does is said for each answer. Who asked is never said.

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { dealItems } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import Link from '@/components/takenCareOf/OnlineLink';
import { CouldNotLoad, FILLED_BUTTON, PageFrame, QUIET_BUTTON, RowsWaiting, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { toast } from '@/components/ui/toast-store';
import { useDealItems } from '@/lib/takenCareOf';
import { useDealPage } from '../guard';
import { Caption, Choice, FIELD, FIELDS, FieldRow, InfoCard, Note, OneOf } from '../parts';
import { useHeld } from '../useHeld';
import { NOT_CONFIRMED, NOT_LOADED, OFFLINE_NOT_SENT, codeOf, isRefusal, reasonOf, statusOf } from '../words';
import { factValue, type SizeText } from './draft';
import { listingPath } from './paths';

export const QUESTIONS_KEY = ['items', 'questions'] as const;
const UNSURE = 'unsure';

/** What waits for the seller of this item, the longest waiting first; with the version of the facts it is about. */
export function useQuestions(listingId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...QUESTIONS_KEY, listingId], enabled, staleTime: 0, refetchOnWindowFocus: true, retry: (count, error) => count < 1 && (statusOf(error) ?? 500) >= 500,
    queryFn: async () => { const [list, item] = await Promise.all([dealItems.getQuestions(listingId), dealItems.getItem(listingId)]); return { ...list, version: item.facts_version }; },
  });
}

function Question({ listingId, question, version, onDone }: { listingId: string; question: dealItems.ItemQuestion; version: number; onDone: () => Promise<unknown> }) {
  const offline = !useOnlineStatus().isOnline;
  const [typed, setTyped] = useState<string | SizeText | undefined>(undefined);
  const [unsure, setUnsure] = useState(false);
  const [publish, setPublish] = useState(question.publish.checked);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const held = useHeld(question.key);
  const yesNo = question.type === 'yes_no';
  const value = unsure || typed === UNSURE ? UNSURE : factValue({ ...question, suggested: null }, typed);
  const said = value !== undefined && value !== null;
  const claims = said && value !== UNSURE;
  const adds = publish && claims;
  const size: SizeText = typeof typed === 'object' ? typed : { w: '', d: '', h: '' };

  const run = async (what: string, send: () => Promise<dealItems.QuestionDone>) => {
    if (busy || held) return;
    setBusy(what); setProblem(null);
    try {
      toast.success((await send()).line);
      await onDone();
    } catch (error) {
      if (isRefusal(error)) {
        setProblem(reasonOf(error));
        if (['NOTHING_WAITING', 'QUESTION_NOT_FOUND', 'LISTING_CHANGED'].includes(codeOf(error) ?? '')) { toast.info(reasonOf(error)); await onDone(); }
      } else {
        // The answer may be there, and only the server's word got lost.
        const now = await dealItems.getQuestions(listingId).catch(() => null);
        if (now && !now.questions.some((one) => one.key === question.key)) { toast.success('Answered.'); await onDone(); } else setProblem(NOT_CONFIRMED);
      }
    } finally {
      setBusy(null);
    }
  };
  const answer = (toAll: boolean) => run(toAll ? 'publish' : 'once', () => dealItems.answerItemQuestion(listingId, question.key, { answer: value as dealItems.FactValue, publish: toAll, facts_version: version }));
  const off = busy !== null || offline || held;
  return (
    <article className="space-y-4" data-testid="question" data-key={question.key}>
      <h2 id="question-title" tabIndex={-1} className="break-words text-[22px] font-bold leading-8 text-app-text outline-none">{question.question}</h2>
      <InfoCard tone="plain" title={question.count_line} line={question.note} testId="question.count" />
      {yesNo ? (
        <div className={FIELDS}><OneOf label="Your answer" options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: UNSURE, label: question.unsure.label }]} value={typeof typed === 'string' ? typed : null} onChange={(next) => { setProblem(null); setTyped(next); }} testId="question.answer" /></div>
      ) : (
        <>
          <Caption>Your answer</Caption>
          <div className={FIELDS}>
            {question.type === 'count' ? (
              <FieldRow label={question.label}>{(id) => <span className="flex items-center gap-1.5 text-[15px] text-app-text-secondary"><input id={id} inputMode="numeric" autoComplete="off" disabled={unsure} value={typeof typed === 'string' ? typed : ''} onChange={(event) => setTyped(event.target.value.replace(/\D/g, '').slice(0, 3))} className={`w-20 text-right disabled:opacity-60 ${FIELD}`} data-testid="question.count-field" />{question.unit}</span>}</FieldRow>
            ) : (
              <div className="flex flex-wrap gap-2 px-3.5 py-2.5">
                {([['w', 'Wide'], ['d', 'Deep'], ['h', 'Tall']] as const).map(([side, name]) => (
                  <label key={side} className="flex min-w-0 flex-1 basis-24 flex-col text-[14px] text-app-text-secondary">{name}, in inches
                    <input inputMode="decimal" autoComplete="off" disabled={unsure} value={size[side]} onChange={(event) => setTyped({ ...size, [side]: event.target.value.replace(/[^\d.]/g, '').slice(0, 5) })} className={`w-full disabled:opacity-60 ${FIELD}`} data-testid={`question.${side}`} />
                  </label>
                ))}
              </div>
            )}
          </div>
          <Choice on={unsure} title={question.unsure.label} onChange={setUnsure} testId="question.unsure" />
        </>
      )}
      {value === UNSURE ? <Note testId="question.unsureLine">{question.unsure.line}</Note> : null}
      {claims ? (
        <>
          <Choice on={publish} title={question.publish.label} line={(yesNo ? question.publish.sees?.[String(value)] : question.publish.line) ?? undefined} onChange={setPublish} testId="question.publish" />
          {adds && yesNo && question.publish.what_they_see?.[String(value)] ? <InfoCard title="What they’ll see" line={question.publish.what_they_see[String(value)]} testId="question.theySee" /> : null}
          <Note>{adds ? 'Answer once instead to share only with the people who asked.' : `${question.once.label}: ${question.once.line.charAt(0).toLowerCase()}${question.once.line.slice(1)}`}</Note>
        </>
      ) : null}
      {problem ? <InfoCard tone="warn" title={problem} status testId="question.problem" /> : null}
      {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
      <div className="space-y-2.5">
        <button type="button" onClick={() => { void answer(adds); }} disabled={!said || off} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="question.send">{busy ? 'Saving…' : adds ? question.publish.button : question.once.label}</button>
        {adds ? <button type="button" onClick={() => { void answer(false); }} disabled={off} className={`w-full ${QUIET_BUTTON}`} data-testid="question.once">{question.once.label}</button> : null}
        <div className="text-center">
          <button type="button" onClick={() => { void run('skip', () => dealItems.skipItemQuestion(listingId, question.key)); }} disabled={off} aria-describedby="question-skip" className={TEXT_BUTTON} data-testid="question.skip">{question.skip.label}</button>
          <p id="question-skip" className="text-[14px] leading-5 text-app-text-secondary">{question.skip.line}</p>
        </div>
      </div>
    </article>
  );
}

/** `first`: the one a notice or Needs you is about. After it come the others that wait. */
export default function QuestionsPage({ listingId, first = null }: { listingId: string; first?: string | null }) {
  const router = useRouter();
  const client = useQueryClient();
  const pathname = usePathname();
  const listing = listingPath(listingId);
  const allowed = useDealPage(useDealItems(), pathname, listing);
  const read = useQuestions(listingId, allowed);
  const [done, setDone] = useState(0);
  const waiting = read.data?.questions ?? [];
  const now = waiting.find((one) => one.key === first) ?? waiting[0] ?? null;
  const key = now?.key ?? null;
  useEffect(() => { if (key && done) document.getElementById('question-title')?.focus(); }, [key, done]);
  const next = async () => { setDone((n) => n + 1); needsYouChanged(client); await read.refetch(); };
  const hidden = [403, 404].includes(statusOf(read.error) ?? 0);
  return (
    <PageFrame title={read.data?.title ?? 'Questions'} back={listing} testId="questions.screen" action={waiting.length > 1 ? <span className="text-[15px] font-semibold text-primary-700" data-testid="questions.count">{waiting.length} wait</span> : null}>
      {read.data ? (now ? (
        <>
          {first && first !== now.key && !done ? <div className="mb-4"><InfoCard tone="plain" title="That question is answered already." line="This one still waits." status /></div> : null}
          <Question key={now.key} listingId={listingId} question={now} version={read.data.version} onDone={next} />
        </>
      ) : (
        <InfoCard tone={done ? 'good' : 'plain'} title={done ? 'That’s all. Nothing waits here any more.' : 'Nobody is waiting for an answer.'} status testId="questions.none"><button type="button" onClick={() => router.push(listing)} className={TEXT_BUTTON}>See your listing</button></InfoCard>
      )) : read.isError || read.fetchStatus === 'paused' ? (hidden
        ? <InfoCard tone="plain" title="This isn’t here." line="It may be someone else’s listing, or it’s gone." testId="questions.hidden"><Link href="/app/my-listings" className={TEXT_BUTTON}>Your listings</Link></InfoCard>
        : <CouldNotLoad title={NOT_LOADED} body="It may be your connection, or it may be us." trying={read.isFetching} onRetry={() => { void read.refetch(); }} testId="questions.error" />)
        : <RowsWaiting rows={3} label="Loading" />}
    </PageFrame>
  );
}
