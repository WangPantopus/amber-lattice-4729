'use client';

import { useState } from 'react';
import { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { isServerBehind } from '@/lib/optionalRead';
import PackageAnswers, { PackageSummary, answersOf } from '../PackageAnswers';
import { Busy, Card, Field, Problem, StateCard, TextArea, inputClass, secondaryButton } from '../parts';
import { useCrewAccess, type CrewScope } from './useCrewAccess';

type Scope = NonNullable<crewDays.CrewDayHome['package']>;

/** Checking the scope writes nothing. Only the usual extra-work flow can change the total. */
export default function PackageWork({ homeId, scope, board, busy, propose }: {
  homeId: string; scope: Scope; board: CrewScope; busy: boolean;
  propose?: (cents: number, minutes: number | null) => void;
}) {
  const { ask, current } = useCrewAccess(board.revoke, board.current, board.offRoute);
  const [checking, setChecking] = useState(false);
  const [answers, setAnswers] = useState(() => answersOf(scope));
  const [result, setResult] = useState<crewDays.CrewDayPackageCheck | null>(null);
  const [problem, setProblem] = useState('');
  const [pending, setPending] = useState(false);
  const check = async () => {
    if (pending || busy) return;
    setPending(true);
    setProblem('');
    setResult(null);
    try { setResult(await ask(() => crewDays.checkPackage(homeId, answers), isServerBehind)); }
    catch (error) { if (current()) setProblem(apiError(error).message); }
    finally { setPending(false); }
  };
  return (
    <Card title="What the household said">
      <div className="space-y-4">
        <PackageSummary scope={scope} />
        {!!scope.questions?.length && (
          <>
            <button type="button" className={secondaryButton} aria-expanded={checking} disabled={busy || pending} onClick={() => setChecking(!checking)}>{checking ? 'Close the check' : 'Check what’s here'}</button>
            {checking && <>
              <PackageAnswers crew questions={scope.questions} answers={answers} disabled={busy || pending} onChange={(next) => { setAnswers(next); setResult(null); setProblem(''); }} />
              <Problem>{problem}</Problem>
              <button type="button" disabled={pending || busy} className={secondaryButton} onClick={() => void check()}><Busy on={pending}>Check the package</Busy></button>
              {result && <StateCard tone={result.outcome === 'no' ? 'warn' : 'info'} title={result.label ?? 'At this home'} body={[result.text, ...result.reasons].join(' ')}>
                {propose && result.more_cents !== null && result.more_cents > 0 && <button type="button" className={secondaryButton} disabled={busy} onClick={() => propose(result.more_cents!, result.more_minutes)}>Propose extra work</button>}
              </StateCard>}
            </>}
          </>
        )}
      </div>
    </Card>
  );
}

export const proofFor = (needed: crewDays.CrewDayProofKind[], photos: crewDays.CrewDayPhoto[], labels: Record<string, string>) =>
  Object.fromEntries(needed.map(({ key }) => [key, photos.filter(({ path }) => (labels[path] ?? (needed.length === 1 ? key : '')) === key).map(({ path }) => path)]));

export function NameProof({ needed, photos, labels, onLabel, note, onNote, disabled }: {
  needed: crewDays.CrewDayProofKind[]; photos: crewDays.CrewDayPhoto[];
  labels: Record<string, string>; onLabel: (path: string, key: string) => void;
  note: string; onNote: (note: string) => void; disabled: boolean;
}) {
  const proof = proofFor(needed, photos, labels);
  const missing = needed.filter(({ key }) => !proof[key].length);
  return (
    <div className="space-y-3">
      <p className="text-sm leading-5 text-app-text-strong">Show each of these in a separate photo: {needed.map((item) => item.label).join(' · ')}.</p>
      {needed.length > 1 && photos.map(({ path }, index) => (
        <Field key={path} label={`Photo ${index + 1} shows`}>{(p) => (
          <select {...p} className={inputClass} disabled={disabled} value={labels[path] ?? ''} onChange={(e) => onLabel(path, e.target.value)}>
            <option value="">Other work</option>
            {needed.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
          </select>
        )}</Field>
      ))}
      {photos.length > 0 && missing.length > 0 && (
        <Field label="Why is there none?" hint={`Add the missing photos (${missing.map((one) => one.label).join(', ')}) or explain why. The household sees this.`}>
          {(p) => <TextArea {...p} rows={2} maxLength={300} disabled={disabled} value={note} onChange={(e) => onNote(e.target.value)} />}
        </Field>
      )}
    </div>
  );
}
