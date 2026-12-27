'use client';

// What somebody wants to know about a private thing, answered on its own page (drawing 44A; contract 08, section 6). The box starts empty, says what it does for
// the answer that is chosen, and what it ends. How many want to know is said nowhere, not even here.

import { useId, useState } from 'react';
import { privateItems } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { FILLED_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { toast } from '@/components/ui/toast-store';
import { factValue, type SizeText } from '../items/draft';
import { Choice, FIELD, FIELDS, FieldRow, InfoCard, Note, OneOf } from '../parts';
import { NOT_CONFIRMED, OFFLINE_NOT_SENT, isRefusal, reasonOf } from '../words';
import { useOwnerQuestions } from './usePrivate';

const UNSURE = 'unsure';

function Question({ id, question, onDone }: { id: string; question: privateItems.PrivateQuestion; onDone: () => Promise<unknown> }) {
  const offline = !useOnlineStatus().isOnline;
  const title = useId();
  const [typed, setTyped] = useState<string | SizeText | undefined>();
  const [publish, setPublish] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const yesNo = question.type === 'yes_no';
  const unsure = typed === UNSURE;
  const value = unsure ? UNSURE : factValue({ ...question, suggested: null }, typed);
  const claims = value !== undefined && value !== null && !unsure;
  const size: SizeText = typeof typed === 'object' ? typed : { w: '', d: '', h: '' };
  const adds = publish && claims;
  const ends = adds && yesNo ? question.publish.ends?.[String(value)] : null;
  const run = async (what: string, send: () => Promise<{ line: string }>) => {
    if (busy) return;
    setBusy(what); setProblem(null);
    try { toast.success((await send()).line); } catch (error) { setProblem(isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED); } finally { await onDone(); setBusy(null); }
  };
  return (
    <article aria-labelledby={title} className="space-y-3 rounded-xl border border-app-border bg-app-surface p-4" data-testid="private.question" data-key={question.key}>
      <div>
        <p className="text-[14px] font-semibold leading-5 text-app-text-secondary">{question.count_line}</p>
        <h3 id={title} className="break-words text-[17px] font-bold leading-6 text-app-text">{question.question}</h3>
      </div>
      <div className={FIELDS}>
        {yesNo ? <OneOf label="Your answer" options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: UNSURE, label: question.unsure.label }]} value={typeof typed === 'string' ? typed : null} onChange={setTyped} testId="private.question.answer" />
          : question.type === 'count' ? <FieldRow label={question.label}>{(field) => <input id={field} inputMode="numeric" autoComplete="off" value={typeof typed === 'string' && !unsure ? typed : ''} onChange={(event) => setTyped(event.target.value.replace(/\D/g, '').slice(0, 3))} className={`w-24 text-right ${FIELD}`} />}</FieldRow>
            : (
              <div className="flex flex-wrap gap-2 px-3.5 py-2.5">
                {([['w', 'Wide'], ['d', 'Deep'], ['h', 'Tall']] as const).map(([side, name]) => <label key={side} className="flex min-w-0 flex-1 basis-24 flex-col text-[14px] text-app-text-secondary">{name}, in inches<input inputMode="decimal" autoComplete="off" value={size[side]} onChange={(event) => setTyped({ ...size, [side]: event.target.value.replace(/[^\d.]/g, '').slice(0, 5) })} className={`w-full ${FIELD}`} /></label>)}
              </div>
            )}
      </div>
      {yesNo ? null : <Choice on={unsure} title={question.unsure.label} onChange={(on) => setTyped(on ? UNSURE : undefined)} />}
      {unsure ? <Note>{question.unsure.line}</Note> : null}
      {claims ? (
        <>
          <Choice on={publish} title={question.publish.label} line={(yesNo ? question.publish.sees?.[String(value)] : question.publish.line) ?? undefined} onChange={setPublish} testId="private.question.publish" />
          {adds && yesNo && question.publish.what_they_see?.[String(value)] ? <InfoCard title="What they see" line={question.publish.what_they_see[String(value)]} /> : null}
          {ends ? <InfoCard tone="warn" title={ends} status testId="private.question.ends" /> : null}
          {adds ? null : <Note>{question.once.label}: {question.once.line.charAt(0).toLowerCase()}{question.once.line.slice(1)}</Note>}
        </>
      ) : null}
      {problem ? <InfoCard tone="warn" title={problem} status testId="private.question.problem" /> : null}
      {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
      <button type="button" onClick={() => { void run('answer', () => privateItems.answerOwnerQuestion(id, question.key, { answer: value as string, publish: adds })); }} disabled={value === undefined || value === null || busy !== null || offline} className={`w-full ${FILLED_BUTTON}`} data-testid="private.question.send">{busy === 'answer' ? 'Saving…' : adds ? question.publish.button : question.once.label}</button>
      <div className="text-center">
        <button type="button" onClick={() => { void run('skip', () => privateItems.skipOwnerQuestion(id, question.key)); }} disabled={busy !== null || offline} className={TEXT_BUTTON} data-testid="private.question.skip">{question.skip.label}<span className="sr-only">: {question.question}</span></button>
        <p className="text-[14px] leading-5 text-app-text-secondary">{question.skip.line}</p>
      </div>
    </article>
  );
}

export default function OwnerQuestions({ id, onChanged }: { id: string; onChanged: () => Promise<unknown> }) {
  const questions = useOwnerQuestions(id, true).data?.questions ?? [];
  return <>{questions.map((question) => <Question key={question.key} id={id} question={question} onDone={onChanged} />)}</>;
}
