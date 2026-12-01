'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ArrowUp, Sparkles } from 'lucide-react';
import * as api from '@pantopus/api';
import type { ProfileAskAnswer, ProfileAskBox } from '@pantopus/api';
import { extractApiError } from '@/lib/auth-utils';
import Screen from './Screen';
import { InkLine } from './ink';
import { dayText } from './Doors';

// Ask the record (board 16, rule 4.9): Pantopus AI answers only from the Seen and Signed lines this viewer may see
// (Said ones only when asked for), and shows every line it used. The answer's words and lines are the server's; this
// screen only asks and draws. Questions are not kept here or on the server: closing the page forgets them.

type Turn = {
  id: number;
  question: string;
  includeSaid: boolean;
  state: 'asking' | ProfileAskAnswer | { error: string; retry: boolean };
};

const isAnswer = (state: Turn['state']): state is ProfileAskAnswer => typeof state === 'object' && state !== null && 'sections' in state;

function Answer({ answer, firstName, onAskSaid, busy }: { answer: ProfileAskAnswer; firstName: string; onAskSaid: (() => void) | null; busy: boolean }) {
  const sections = (answer.sections || []).filter((section) => section?.text?.trim());
  const answered = dayText(answer.answered_on);
  return (
    <div className="rounded-[1.25rem] border border-[rgb(var(--app-border))] bg-surface px-4 pt-3.5 pb-4 flex flex-col gap-3 shadow-[0_1px_3px_rgba(0,0,0,0.04)]">
      <span className="self-start inline-flex items-center gap-1.5 rounded-full bg-violet-50 dark:bg-violet-500/15 px-2.5 py-1 text-xs leading-4 font-semibold text-violet-700 dark:text-violet-300">
        <Sparkles aria-hidden="true" className="w-3.5 h-3.5" />From {firstName}&apos;s record
      </span>
      {sections.map((section, i) => (
        <div key={i} className={`flex flex-col gap-2.5 ${i > 0 ? 'pt-3 border-t border-[rgb(var(--app-border-subtle))]' : ''}`}>
          <p className="text-[0.9375rem] leading-[1.3125rem] font-semibold text-app [overflow-wrap:anywhere]">{section.text}</p>
          {(section.lines || []).filter((line) => line?.text?.trim()).map((line, j) => <InkLine key={j} line={line} />)}
        </div>
      ))}
      {answer.note || answered ? (
        <p className="text-xs leading-4 text-app-muted">
          {[answer.note?.trim() || null, answered ? `Answered ${answered}.` : null].filter(Boolean).join(' ')}
        </p>
      ) : null}
      {answer.note && onAskSaid ? (
        <button type="button" onClick={onAskSaid} disabled={busy} className="self-start min-h-[2.75rem] -my-1 px-1 text-[0.8125rem] font-semibold text-app-link hover:underline disabled:opacity-60">
          Ask again with Said lines
        </button>
      ) : null}
    </div>
  );
}

/** Ask the record, a screen of its own over the page (board 16). */
export default function AskRecord({ open, onClose, identifier, firstName }: {
  open: boolean;
  onClose: () => void;
  /** The person's username (or account id). */
  identifier: string;
  firstName: string;
}) {
  const [box, setBox] = useState<'loading' | 'failed' | { cannot: string } | ProfileAskBox>('loading');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState('');
  const [left, setLeft] = useState<{ left: number; of: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const nextId = useRef(1);
  const inputId = useId();

  const loadBox = () => {
    setBox('loading');
    api.profilePage.getAsk(identifier).then(
      (read) => { setBox(read); setLeft({ left: read.left_today, of: read.of }); },
      (err) => {
        const status = (err as { statusCode?: number } | null)?.statusCode;
        // Who may not ask gets one sentence, the server's, with no reason in it.
        if (status === 404 || status === 403) setBox({ cannot: extractApiError(err, 'You can’t ask about this record.') });
        else setBox('failed');
      },
    );
  };
  useEffect(() => {
    if (!open) return;
    setTurns([]);
    setText('');
    loadBox();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- read the box once each time the screen opens
  }, [open, identifier]);
  useEffect(() => {
    if (turns.length) endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [turns]);

  const asking = turns.some((turn) => turn.state === 'asking');
  const send = (question: string, includeSaid = false) => {
    const words = question.trim();
    if (!words || asking || typeof box !== 'object' || 'cannot' in box) return;
    const id = nextId.current++;
    setTurns((prev) => [...prev, { id, question: words, includeSaid, state: 'asking' }]);
    if (!includeSaid) setText('');
    api.profilePage.ask(identifier, { question: words, include_said: includeSaid }).then(
      (answer) => {
        setTurns((prev) => prev.map((turn) => (turn.id === id ? { ...turn, state: answer } : turn)));
        if (typeof answer?.left_today === 'number') setLeft({ left: answer.left_today, of: answer.of });
      },
      (err) => {
        const status = (err as { statusCode?: number } | null)?.statusCode;
        setTurns((prev) => prev.map((turn) => (turn.id === id
          ? { ...turn, state: { error: extractApiError(err, 'Pantopus AI can’t answer right now. Try again later.'), retry: status === 503 || !status } }
          : turn)));
      },
    );
    inputRef.current?.focus();
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    send(text);
  };

  const ready = typeof box === 'object' && !('cannot' in box) ? box : null;
  const asked = new Set(turns.map((turn) => turn.question.toLowerCase()));
  const suggestions = (ready?.suggestions || []).filter((s) => s?.trim() && !asked.has(s.trim().toLowerCase())).slice(0, 3);
  const maxChars = ready?.max_chars || 200;
  const outOfQuestions = left !== null && left.left <= 0;

  let body;
  if (box === 'loading') {
    body = <div className="py-12 flex justify-center" role="status"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" aria-hidden="true" /><span className="sr-only">Loading</span></div>;
  } else if (box === 'failed') {
    body = (
      <div className="py-10 text-center">
        <p className="text-[0.9375rem] text-app-secondary">Couldn&apos;t open this. Check your connection and try again.</p>
        <button type="button" onClick={loadBox} className="mt-3 min-h-[2.75rem] px-4 rounded-xl border border-app-strong text-[0.9375rem] font-semibold text-app hover-bg-app">Try again</button>
      </div>
    );
  } else if ('cannot' in box) {
    body = <p className="py-10 text-center text-[0.9375rem] text-app-secondary">{box.cannot}</p>;
  } else {
    body = (
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-3">
          <span aria-hidden="true" className="w-10 h-10 shrink-0 rounded-xl bg-violet-50 dark:bg-violet-500/15 text-violet-600 dark:text-violet-300 flex items-center justify-center">
            <Sparkles className="w-5 h-5" />
          </span>
          <p className="text-[0.875rem] leading-5 text-app-secondary">{box.intro}</p>
        </div>
        <div aria-live="polite" className="flex flex-col gap-4">
          {turns.map((turn) => (
            <div key={turn.id} className="flex flex-col gap-3">
              <p className="self-end max-w-[85%] rounded-[1.25rem] rounded-br-md bg-primary-600 px-4 py-2.5 text-[0.9375rem] leading-[1.3125rem] font-semibold text-white [overflow-wrap:anywhere]">
                {turn.question}
                {turn.includeSaid ? <span className="block text-xs font-normal opacity-90">With Said lines</span> : null}
              </p>
              {turn.state === 'asking' ? (
                <p role="status" className="text-[0.8125rem] text-app-muted">Reading {firstName}&apos;s record…</p>
              ) : isAnswer(turn.state) ? (
                <Answer
                  answer={turn.state}
                  firstName={firstName}
                  busy={asking || outOfQuestions}
                  onAskSaid={turn.includeSaid ? null : () => send(turn.question, true)}
                />
              ) : (
                <div role="alert" className="rounded-2xl border border-app bg-surface px-4 py-3 text-[0.875rem] text-app-secondary">
                  {turn.state.error}
                  {turn.state.retry ? (
                    <button type="button" onClick={() => { setTurns((prev) => prev.filter((t) => t.id !== turn.id)); send(turn.question, turn.includeSaid); }} className="ml-2 font-semibold text-app-link hover:underline">Try again</button>
                  ) : null}
                </div>
              )}
            </div>
          ))}
        </div>
        {suggestions.length > 0 && !outOfQuestions ? (
          <ul aria-label="Questions to ask" className="flex flex-col items-start gap-2">
            {suggestions.map((s) => (
              <li key={s}>
                <button type="button" onClick={() => send(s)} disabled={asking} className="min-h-[2.75rem] px-4 rounded-full border border-app-strong bg-surface text-[0.875rem] font-semibold text-app hover-bg-app text-left disabled:opacity-60">
                  {s}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <div ref={endRef} />
      </div>
    );
  }

  return (
    <Screen
      open={open}
      onClose={onClose}
      title="Ask the record"
      footer={ready ? (
        <form onSubmit={onSubmit} className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <label htmlFor={inputId} className="sr-only">{ready.placeholder || `Ask about ${firstName}`}</label>
            <input
              ref={inputRef}
              id={inputId}
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, maxChars))}
              maxLength={maxChars}
              placeholder={ready.placeholder || `Ask about ${firstName}`}
              disabled={outOfQuestions}
              autoComplete="off"
              className="min-w-0 flex-1 min-h-[3rem] rounded-xl border border-app-strong bg-surface px-3.5 text-[1rem] text-app placeholder:text-app-muted focus:outline-none focus:ring-2 focus:ring-[color:var(--color-link)] disabled:opacity-60"
            />
            <button
              type="submit"
              aria-label="Ask"
              disabled={!text.trim() || asking || outOfQuestions}
              className="shrink-0 w-12 h-12 rounded-xl bg-primary-600 text-white flex items-center justify-center hover:bg-primary-700 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--color-link)]"
            >
              <ArrowUp aria-hidden="true" className="w-5 h-5" strokeWidth={2.5} />
            </button>
          </div>
          {left && (outOfQuestions || left.left <= 5) ? (
            <p className="text-xs leading-4 text-app-muted">
              {outOfQuestions ? `You can ask ${left.of} questions a day. Try again tomorrow.` : `${left.left} of ${left.of} questions left today.`}
            </p>
          ) : null}
        </form>
      ) : null}
    >
      <div className="px-4 pt-4 pb-5 max-w-xl mx-auto w-full">{body}</div>
    </Screen>
  );
}
