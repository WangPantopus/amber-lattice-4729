'use client';

import { ActionButton } from '@/components/decision/Decision';
import type { DecisionButton } from '@/components/decision/types';
import { FOCUS, QUIET_BUTTON, Row, RowList, Section, SOFT_BUTTON } from '@/components/takenCareOf/parts';

/** A word of the sentence: plain, or one the person can change. */
export type Word = string | { id: string; label: string };

/** Something regular, as one sentence the person can edit instead of a form. */
export default function RegularThing({ sentence, onChange, next, skip, controls, lately }: {
  sentence: Word[]; onChange: (id: string) => void;
  next: { title: string; line: string }; skip: DecisionButton; controls: DecisionButton[];
  lately: { id: string; day: string; line: string; onOpen?: () => void }[];
}) {
  return (
    <div className="space-y-4" data-testid="regularThing">
      <div className="rounded-2xl border border-app-border bg-app-surface p-5">
        <p className="text-[20px] leading-10 text-app-text">
          {sentence.map((word, i) => (typeof word === 'string' ? <span key={i}>{word}</span>
            : <button key={word.id} type="button" onClick={() => onChange(word.id)} aria-label={`${word.label}. Change it`}
              className={`inline rounded border-b-2 border-sky-400 font-bold leading-7 text-primary-600 hover:bg-primary-50 ${FOCUS}`}>{word.label}</button>))}
        </p>
        <p className="mt-2 text-[14px] text-app-text-secondary">Tap a blue word to change it.</p>
      </div>
      <div className="rounded-2xl border border-app-border bg-app-surface p-4">
        <h2 className="text-[16px] font-bold leading-6 text-app-text">{next.title}</h2>
        <p className="mt-0.5 text-[15px] leading-6 text-app-text-secondary">{next.line}</p>
        <ActionButton button={skip} look={SOFT_BUTTON} className="mt-3 w-full" />
      </div>
      <div className="flex flex-wrap gap-2.5">{controls.map((button) => <ActionButton key={button.label} button={button} look={QUIET_BUTTON} className="flex-1 basis-36" />)}</div>
      <Section title="Lately"><RowList>{lately.map((run) => <Row key={run.id} title={run.day} line={run.line} onOpen={run.onOpen} />)}</RowList></Section>
    </div>
  );
}
