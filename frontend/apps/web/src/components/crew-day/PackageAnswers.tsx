'use client';

import type { crewDays } from '@pantopus/api';
import { Picks, Rows } from './parts';

export const answersOf = (scope: crewDays.CrewDayPackage) => Object.fromEntries(scope.answers.map(({ key, value }) => [key, value]));

export function PackageSummary({ scope }: { scope: crewDays.CrewDayPackage }) {
  return (
    <div className="space-y-2 text-sm leading-5 text-app-text-strong">
      <p className="font-semibold">{scope.label}</p>
      <Rows rows={scope.answers.map(({ ask, label }) => ({ label: ask, value: label || 'Not sure', wide: true }))} />
      {scope.reasons.map((reason) => <p key={reason}>{reason}</p>)}
    </div>
  );
}

/** The server chooses the next question. A refusal leaves the previous answers available to correct. */
export default function PackageAnswers({ questions, answers, onChange, next, crew, disabled }: {
  questions: crewDays.CrewDayQuestion[]; answers: crewDays.CrewDayAnswers;
  onChange: (answers: crewDays.CrewDayAnswers) => void;
  next?: string; crew?: boolean; disabled?: boolean;
}) {
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-4">
      <legend className="sr-only">About this home</legend>
      {questions.filter(({ key }) => crew || key === next || Object.hasOwn(answers, key)).map(({ key, ask, options }) => (
        <div key={key} data-missing={key === next ? 'true' : undefined}>
          <Picks crew={crew} legend={ask} name={`crew-day-package-${key}`} options={[...options.filter((option) => option.value !== null), { value: null, label: 'Not sure' }]} value={answers[key]} onPick={(value) => onChange({ ...answers, [key]: value })} />
        </div>
      ))}
    </fieldset>
  );
}
