'use client';

import { useState, type FormEvent } from 'react';
import { ArrowUp, Loader2 } from 'lucide-react';
import { AIMessageBubble } from '@/components/ai-assistant/AIMessageBubble';
import { ActionButton, Decision } from '@/components/decision/Decision';
import type { DecisionButton, DecisionView } from '@/components/decision/types';
import { FOCUS, QUIET_BUTTON, SOFT_BUTTON } from '@/components/takenCareOf/parts';

export type Answer =
  /** Still looking: what for, and the way to stop. */
  | { kind: 'looking'; line: string; onStop: () => void }
  /** One that fits, as the same decision every other screen shows. */
  | { kind: 'found'; line: string; decision: DecisionView }
  /** Nothing does, with the nearest one. */
  | { kind: 'nothing'; title: string; line: string; buttons: DecisionButton[] };

/** Ask Pantopus with an answer the person can say yes to. */
export default function AskThread({ asked, answer, onAsk }: { asked: string; answer: Answer; onAsk: (words: string) => void }) {
  const [words, setWords] = useState('');
  const submit = (event: FormEvent) => { event.preventDefault(); if (words.trim()) { onAsk(words.trim()); setWords(''); } };
  return (
    <div className="flex min-h-[60vh] flex-col" data-testid="askThread">
      <div className="flex-1 space-y-4" aria-live="polite">
        <AIMessageBubble message={{ id: 'asked', role: 'user', content: asked, timestamp: '' }} />
        {answer.kind === 'looking' ? <p className="flex items-center gap-2.5 text-[16px] text-app-text-secondary"><Loader2 aria-hidden className="h-5 w-5 animate-spin text-violet-700 motion-reduce:animate-none dark:text-violet-300" />{answer.line}</p> : null}
        {answer.kind === 'found' ? <><p className="px-1 text-[16px] text-app-text">{answer.line}</p><div className="max-w-xl rounded-2xl border border-app-border bg-app-surface p-5 shadow-sm"><Decision view={answer.decision} /></div></> : null}
        {answer.kind === 'nothing' ? (
          <div className="max-w-xl rounded-2xl border border-app-border bg-app-surface p-5">
            <h2 className="text-[18px] font-bold text-app-text">{answer.title}</h2><p className="mt-1 text-[15px] leading-6 text-app-text-secondary">{answer.line}</p>
            <div className="mt-4 flex flex-wrap gap-2.5">{answer.buttons.map((button) => <ActionButton key={button.label} button={button} look={SOFT_BUTTON} className="flex-1 basis-36" />)}</div>
          </div>
        ) : null}
      </div>
      <div className="sticky bottom-0 mt-6 bg-app pb-3 pt-2">
        {answer.kind === 'looking' ? <button type="button" onClick={answer.onStop} className={`min-h-[52px] w-full ${QUIET_BUTTON}`}>Stop</button> : (
          <form onSubmit={submit} className="flex items-center gap-2 rounded-full border border-app-border-strong bg-app-surface py-1.5 pl-5 pr-1.5 focus-within:border-primary-600">
            <label className="min-w-0 flex-1"><span className="sr-only">Ask for anything</span><input value={words} onChange={(event) => setWords(event.target.value)} placeholder="Ask for anything" className="w-full bg-transparent py-2 text-[16px] text-app-text outline-none placeholder:text-app-text-muted" /></label>
            <button type="submit" aria-label="Ask" disabled={!words.trim()} className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary-600 text-white hover:bg-primary-700 disabled:opacity-50 ${FOCUS}`}><ArrowUp aria-hidden className="h-5 w-5" /></button>
          </form>
        )}
      </div>
    </div>
  );
}
