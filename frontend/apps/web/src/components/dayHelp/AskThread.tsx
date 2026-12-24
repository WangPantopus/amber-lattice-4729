'use client';

import type { FormEvent } from 'react';
import { ArrowUp, Loader2 } from 'lucide-react';
import { AIMessageBubble } from '@/components/ai-assistant/AIMessageBubble';
import { ActionButton, Decision } from '@/components/decision/Decision';
import type { DecisionButton, DecisionView } from '@/components/decision/types';
import { FOCUS, QUIET_BUTTON, SOFT_BUTTON } from '@/components/takenCareOf/parts';

export type Answer =
  /** Still looking: what for. */
  | { kind: 'looking'; line: string }
  /** One that fits, as the same decision every other screen shows. */
  | { kind: 'found'; line: string; decision: DecisionView }
  /** Nothing does, with the nearest one. */
  | { kind: 'nothing'; title: string; line: string; buttons: DecisionButton[] };

/** One answer, as the assistant's thread shows it under what was asked. */
export function AskAnswer({ answer }: { answer: Answer }) {
  if (answer.kind === 'looking') return <p className="flex items-center gap-2.5 text-[16px] text-app-text-secondary"><Loader2 aria-hidden className="h-5 w-5 animate-spin text-violet-700 motion-reduce:animate-none dark:text-violet-300" />{answer.line}</p>;
  if (answer.kind === 'found') return <><p className="px-1 text-[16px] text-app-text">{answer.line}</p><div className="max-w-xl rounded-2xl border border-app-border bg-app-surface p-5 shadow-sm"><Decision view={answer.decision} /></div></>;
  return (
    <div className="max-w-xl rounded-2xl border border-app-border bg-app-surface p-5">
      <h2 className="text-[18px] font-bold text-app-text">{answer.title}</h2><p className="mt-1 text-[15px] leading-6 text-app-text-secondary">{answer.line}</p>
      <div className="mt-4 flex flex-wrap gap-2.5">{answer.buttons.map((button) => <ActionButton key={button.label} button={button} look={SOFT_BUTTON} className="flex-1 basis-36" />)}</div>
    </div>
  );
}

/** Ask Pantopus, with answers the person can say yes to. The page keeps the words being typed, so "Change my ask" can put them back. */
export default function AskThread({ turns, draft, onDraft, onAsk, onStop }: { turns: { id: string; asked: string; answer: Answer }[]; draft: string; onDraft: (words: string) => void; onAsk: (words: string) => void; onStop: () => void }) {
  const looking = turns[turns.length - 1]?.answer.kind === 'looking';
  const submit = (event: FormEvent) => { event.preventDefault(); if (draft.trim()) onAsk(draft.trim()); };
  return (
    <div className="flex min-h-[60vh] flex-col" data-testid="askThread">
      <div className="flex-1 space-y-4" aria-live="polite">
        {turns.map((turn) => <div key={turn.id} className="space-y-4"><AIMessageBubble message={{ id: turn.id, role: 'user', content: turn.asked, timestamp: '' }} /><AskAnswer answer={turn.answer} /></div>)}
      </div>
      <div className="sticky bottom-0 mt-6 bg-app pb-3 pt-2">
        {looking ? <button type="button" onClick={onStop} className={`min-h-[52px] w-full ${QUIET_BUTTON}`}>Stop</button> : (
          <form onSubmit={submit} className="flex items-center gap-2 rounded-full border border-app-border-strong bg-app-surface py-1.5 pl-5 pr-1.5 focus-within:border-primary-600 focus-within:ring-2 focus-within:ring-primary-500/40">
            <label className="min-w-0 flex-1"><span className="sr-only">Ask for anything</span><input value={draft} onChange={(event) => onDraft(event.target.value)} placeholder="Ask for anything" className="w-full bg-transparent py-2 text-[16px] text-app-text outline-none placeholder:text-app-text-muted" /></label>
            <button type="submit" aria-label="Ask" disabled={!draft.trim()} className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary-600 text-white hover:bg-primary-700 disabled:opacity-50 ${FOCUS}`}><ArrowUp aria-hidden className="h-5 w-5" /></button>
          </form>
        )}
      </div>
    </div>
  );
}
