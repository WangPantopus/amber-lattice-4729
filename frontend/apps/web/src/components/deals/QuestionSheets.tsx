'use client';

// A question and its answer (drawing 22; contract 05, sections 4 and 10): made of taps, about what an offer leaves open, and
// nothing else. Neither uses one of the two offers.

import { useEffect, useState } from 'react';
import type { deals } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { FILLED_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { timesOf, type TypedTime } from './bid';
import { dayAlone, lengthChoices, timeProblem, timesGig } from './offer';
import { Caption, Choice, FIELD, FIELDS, FieldRow, InfoCard, Note, OneOf, SheetButtons } from './parts';
import TimeFields from './TimeFields';
import { toField } from './times';
import type { Went } from './useTalk';
import { NOT_CONFIRMED, OFFLINE_NOT_SENT } from './words';

/** Sends, keeps the sheet open with the words when it didn't go, and hands them to the page when that has moved on. */
function useSending(onStale: (words: string) => void) {
  const [working, setWorking] = useState(false);
  const [words, setWords] = useState<string | null>(null);
  const run = async (send: () => Promise<Went>) => {
    if (working) return;
    setWorking(true); setWords(null);
    const went = await send().catch(() => ({ talk: null, words: NOT_CONFIRMED, stale: false }) as Went);
    setWorking(false);
    if (went.words && went.stale) onStale(went.words); else setWords(went.words);
  };
  return { working, words, setWords, run };
}

export function AskSheet({ name, line, items, open, onClose, onSend, onStale }: {
  name: string; /** "Alex’s $70 offer doesn’t say these yet." */ line: string; items: deals.AskItem[]; open: boolean; onClose: () => void; onSend: (about: string[]) => Promise<Went>; onStale: (words: string) => void;
}) {
  const offline = !useOnlineStatus().isOnline;
  const [left, setLeft] = useState<string[]>([]);
  const { working, words, setWords, run } = useSending(onStale);
  useEffect(() => { if (open) { setLeft([]); setWords(null); } }, [open, setWords]);
  const about = items.map((item) => item.id).filter((id) => !left.includes(id));
  return (
    <DecisionSheet onClose={() => { if (!working) onClose(); }} opened={!open ? null : {
      kind: 'other', name: 'ask', body: (id) => (
        <div className="space-y-3" data-testid="ask">
          <h2 id={id} tabIndex={-1} className="break-words pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">What should {name} tell you?</h2>
          <Note>{line}</Note>
          <div role="group" aria-labelledby={id} className="space-y-2.5">
            {items.map((item) => <Choice key={item.id} on={!left.includes(item.id)} title={item.label} onChange={(on) => setLeft(on ? left.filter((one) => one !== item.id) : [...left, item.id])} testId={`ask.${item.id}`} />)}
          </div>
          <InfoCard title={`${name} gets one short question`} line="It has only what you tick here. You can ask once." />
          <SheetButtons>
            {words ? <InfoCard tone="warn" title={words} status testId="ask.problem" /> : null}
            {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
            <button type="button" onClick={() => { void run(() => onSend(about)); }} disabled={!about.length || working || offline} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="ask.send">{working ? 'Sending…' : 'Send question'}</button>
            <button type="button" onClick={onClose} disabled={working} className={`w-full justify-center ${TEXT_BUTTON}`}>Not now</button>
          </SheetButtons>
        </div>
      ),
    }} />
  );
}

export function AnswerSheet({ question, price, window, zone, poster, open, onClose, onSend, onStale }: {
  question: deals.TalkQuestion; /** "$70", of the offer it is about. */ price: string; window: { opens_at: string | null; closes_at: string | null } | null; zone: string; poster: boolean;
  open: boolean; onClose: () => void; onSend: (answer: deals.TalkReply) => Promise<Went>; onStale: (words: string) => void;
}) {
  const offline = !useOnlineStatus().isOnline;
  const gig = timesGig(window, zone, null);
  const empty = (): TypedTime => ({ day: gig.opens ? toField(gig.opens, zone).slice(0, 10) : '', from: '', to: '' });
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [time, setTime] = useState<TypedTime>(empty);
  const [length, setLength] = useState('');
  const { working, words, setWords, run } = useSending(onStale);
  useEffect(() => { if (open) { setAnswers({}); setTime(empty()); setLength(''); setWords(null); }
    // Only opening it starts over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const times = timesOf(gig, time);
  const answered = question.rows.every((row) => answers[row.key]);
  const said = question.rows.length ? answered : !!times || !!length;
  const send = () => {
    const wrong = !answered ? 'Answer each one. “Not sure” is an answer, too.' : timeProblem(gig, time) ?? dayAlone(gig, time) ?? (said ? null : question.asks_time ? 'Say when, or pass on the offer.' : 'Say how long it takes, or pass on the offer.');
    if (wrong) { setWords(wrong); return; }
    void run(() => onSend({
      answers: question.rows.map((row) => ({ key: row.key, answer: answers[row.key] })),
      ...(times ? { starts_at: times.from.toISOString(), ends_at: times.to.toISOString() } : length ? { duration_minutes: Number(length) } : {}),
    }));
  };
  return (
    <DecisionSheet onClose={() => { if (!working) onClose(); }} opened={!open ? null : {
      kind: 'other', name: 'answer', body: (id) => (
        <form className="space-y-3.5" data-testid="answerQuestion" onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); send(); }}>
          <h2 id={id} tabIndex={-1} className="break-words pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{question.line}</h2>
          {question.rows.length ? (
            <div className={FIELDS}>
              {question.rows.map((row) => <OneOf key={row.key} label={row.label} options={row.choices.map((choice) => ({ value: choice.answer, label: choice.label }))} value={answers[row.key] ?? null} onChange={(answer) => { setWords(null); setAnswers({ ...answers, [row.key]: answer }); }} testId={`answerQuestion.${row.key}`} />)}
            </div>
          ) : null}
          {question.asks_time || question.asks_length ? (
            <>
              <Caption>{question.asks_time ? 'When' : 'How long'}</Caption>
              <div className={FIELDS}>
                {question.asks_time ? <TimeFields gig={gig} value={time} onChange={(part) => { setWords(null); setTime({ ...time, ...part }); }} label="Time" chose={poster ? 'You chose' : 'The poster chose'} testId="answerQuestion" /> : null}
                {question.asks_length && !times ? (
                  <FieldRow label={question.asks_time ? 'Or how long' : 'It takes'}>
                    {(field) => <select id={field} value={length} onChange={(event) => { setWords(null); setLength(event.target.value); }} className={FIELD} data-testid="answerQuestion.length"><option value="">Not said</option>{lengthChoices('').map((one) => <option key={one.value} value={one.value}>{one.label}</option>)}</select>}
                  </FieldRow>
                ) : null}
              </div>
            </>
          ) : null}
          <InfoCard title={`Your ${price} stays as it is`} line="An answer isn’t a new offer." />
          <SheetButtons>
            {words ? <InfoCard tone="warn" title={words} status testId="answerQuestion.problem" /> : null}
            {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
            <button type="submit" disabled={working || offline} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="answerQuestion.send">{working ? 'Sending…' : 'Send answer'}</button>
            <button type="button" onClick={onClose} disabled={working} className={`w-full justify-center ${TEXT_BUTTON}`}>Not now</button>
          </SheetButtons>
        </form>
      ),
    }} />
  );
}
