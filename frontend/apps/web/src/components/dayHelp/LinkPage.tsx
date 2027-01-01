'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Check, Loader2, type LucideIcon } from 'lucide-react';
import { ActionButton } from '@/components/decision/Decision';
import type { DecisionButton } from '@/components/decision/types';
import { FILLED_BUTTON, FOCUS, QUIET_BUTTON } from '@/components/takenCareOf/parts';
import { Face } from './YourWeek';

export interface LinkView {
  /** Who it is from ("Maya asks"). With a letter, their face. */
  from?: { letter?: string; line: string };
  /** Answered: a tick in place of the face. */
  done?: boolean;
  title: string;
  line?: string;
  facts?: { icon: LucideIcon; text: string }[];
  /** The yes, first. */
  yes?: DecisionButton;
  others?: (DecisionButton & { icon?: LucideIcon; quiet?: boolean })[];
  /** The last answer didn't go through. */
  problem?: string;
  /** At the foot: who sees the answer. */
  foot?: string;
  stop?: DecisionButton;
  /** One line to fill in: where a reminder should go, for someone without an account. */
  field?: { label: string; note: string; send: string; onSend: (words: string) => void; onCancel: () => void };
}

/**
 * What someone sees who opens a link from Pantopus: one question, two or three buttons, no account. On a phone first,
 * and a card in the middle of a wider window. The buttons work with the keyboard alone and wrap at large text.
 */
export default function LinkPage({ view }: { view: LinkView }) {
  // After an answer the page says something else, and the button that was pressed is gone: the keyboard goes to what it says.
  const heading = useRef<HTMLHeadingElement>(null);
  const said = useRef(view.title);
  // A field takes it instead: its label says what is asked.
  const hasField = !!view.field;
  useEffect(() => {
    if (said.current !== view.title && !hasField) heading.current?.focus();
    said.current = view.title;
  }, [view.title, hasField]);
  return (
    <div className="min-h-dvh bg-app-surface sm:flex sm:items-center sm:justify-center sm:bg-app sm:p-6">
      <main className="mx-auto flex min-h-dvh w-full max-w-[480px] flex-col px-6 py-8 sm:min-h-[560px] sm:rounded-3xl sm:border sm:border-app-border sm:bg-app-surface sm:p-10" data-testid="linkPage">
        <p className="mb-10 text-[18px] font-bold text-primary-600">Pantopus</p>
        <div className="flex-1" aria-live="polite">
          {view.done ? <span aria-hidden className="mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-700 text-white"><Check className="h-8 w-8" strokeWidth={2.75} /></span> : null}
          {view.from ? <p className="mb-4 flex items-center gap-3 text-[17px] font-semibold text-app-text-secondary">{view.from.letter ? <Face letter={view.from.letter} tone={3} /> : null}<span className="min-w-0">{view.from.line}</span></p> : null}
          <h1 ref={heading} tabIndex={-1} className="break-words text-[28px] font-bold leading-9 text-app-text outline-none">{view.title}</h1>
          {view.line ? <p className="mt-3 text-[17px] leading-7 text-app-text-secondary">{view.line}</p> : null}
          {view.facts?.length ? <ul className="mt-4 space-y-3">{view.facts.map(({ icon: Icon, text }) => <li key={text} className="flex items-start gap-3 text-[16px] font-medium leading-6 text-app-text"><Icon aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-app-text-secondary" />{text}</li>)}</ul> : null}
          {view.field ? <Field field={view.field} /> : null}
          {view.problem ? <p role="alert" className="mt-5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-[15px] font-semibold text-app-warning">{view.problem}</p> : null}
          {!view.field && (view.yes || view.others?.length) ? (
            <div className="mt-6 space-y-2.5">
              {view.yes ? <ActionButton button={view.yes} look={FILLED_BUTTON} className="min-h-[56px] w-full text-[17px]" /> : null}
              {view.others?.map(({ icon: Icon, quiet, ...button }) => (
                <button key={button.label} type="button" onClick={button.onPress} disabled={button.disabled || !!button.working}
                  className={`w-full gap-2 text-[17px] ${quiet ? `min-h-[48px] rounded-xl font-semibold text-app-text-secondary hover:bg-app-hover hover:text-app-text ${FOCUS}` : `min-h-[56px] ${QUIET_BUTTON}`}`}>
                  {button.working ? <Loader2 aria-hidden className="h-5 w-5 animate-spin motion-reduce:animate-none" /> : Icon ? <Icon aria-hidden className="h-5 w-5" /> : null}{button.working ?? button.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="mt-10 text-center text-[14px] text-app-text-secondary">
          {view.stop ? <button type="button" onClick={view.stop.onPress} className={`min-h-[44px] rounded-lg px-3 font-semibold hover:underline ${FOCUS}`}>{view.stop.label}</button> : null}
          {view.foot ? <p>{view.foot}</p> : null}
        </div>
      </main>
    </div>
  );
}

function Field({ field }: { field: NonNullable<LinkView['field']> }) {
  const id = useId();
  const [words, setWords] = useState('');
  const send = (event: FormEvent) => { event.preventDefault(); if (words.trim()) field.onSend(words.trim()); };
  return (
    <form onSubmit={send} className="mt-6 space-y-2.5">
      <label htmlFor={id} className="block text-[17px] font-semibold text-app-text">{field.label}</label>
      {/* It opens because the person asked for it. */}
      <input id={id} autoFocus value={words} onChange={(event) => setWords(event.target.value)} aria-describedby={`${id}-note`} className={`min-h-[56px] w-full rounded-xl border border-app-border-strong bg-app-surface px-4 text-[17px] text-app-text ${FOCUS}`} />
      <p id={`${id}-note`} className="text-[14px] text-app-text-secondary">{field.note}</p>
      <button type="submit" disabled={!words.trim()} className={`min-h-[56px] w-full text-[17px] ${FILLED_BUTTON}`}>{field.send}</button>
      <button type="button" onClick={field.onCancel} className={`min-h-[48px] w-full rounded-xl text-[17px] font-semibold text-app-text-secondary hover:bg-app-hover ${FOCUS}`}>Not now</button>
    </form>
  );
}
