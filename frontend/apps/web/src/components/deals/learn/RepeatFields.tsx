'use client';

import type { deals } from '@pantopus/api';
import { Choice, FIELD, FIELDS, FieldRow } from '../parts';
import { EVERY, repeatWrong, type RepeatDraft, type RepeatRole } from './repeat';

const WORDS = {
  buyer: { line: 'I start it again each time, with these terms. You still say yes to each one.', each: ['item', 'items'], cap: 'Spend, each time' },
  helper: { line: 'I start it again each time, with these terms. You still say yes to each job.', each: ['job', 'jobs'], cap: null },
  poster: { line: 'I use these for each new task you post. You still pick and pay each time.', each: ['task', 'tasks'], cap: 'Total for tasks, each time' },
} as const;

/** "Repeat this" (drawing 69): off at first, and then its clock and its caps. */
export default function RepeatFields({ role, draft, onChange, problems = [], always = false }: { role: RepeatRole; draft: RepeatDraft; onChange: (part: Partial<RepeatDraft>) => void; problems?: deals.DealProblem[]; /** It is the page of something that repeats: there is nothing to turn on. */ always?: boolean }) {
  const words = WORDS[role];
  const wrong = repeatWrong(draft);
  const said = (field: string) => problems.find((problem) => problem.field === `repeat.${field}`)?.line;
  const hint = (text: string | undefined) => (text ? <span data-problem>{text}</span> : undefined);
  const number = (label: string, key: 'mostEach' | 'most', unit: string, note: string | undefined, problem: string | undefined, placeholder = '') => (
    <FieldRow label={label} note={note} hint={hint(problem)}>
      {(id) => <span className="flex items-center gap-1.5 text-[15px] text-app-text-secondary"><input id={id} inputMode="numeric" autoComplete="off" placeholder={placeholder} value={draft[key]} aria-describedby={`${id}-unit`} onChange={(event) => onChange({ [key]: event.target.value.replace(/\D/g, '').slice(0, 3) })} className={`w-20 text-right ${FIELD}`} data-testid={`repeat.${key}`} /><span id={`${id}-unit`}>{unit}</span></span>}
    </FieldRow>
  );
  return (
    <div className="space-y-2.5" data-testid="repeat">
      {always ? null : <Choice on={draft.on} title="Repeat this" line={words.line} onChange={(on) => onChange({ on })} testId="repeat.on" />}
      {draft.on ? (
        <div className={FIELDS}>
          <FieldRow label="How often" hint={hint(said('every'))}>
            {(id) => <select id={id} value={draft.every} onChange={(event) => onChange({ every: event.target.value as RepeatDraft['every'] })} className={FIELD} data-testid="repeat.every">{EVERY.map((one) => <option key={one.value} value={one.value}>{one.label}</option>)}</select>}
          </FieldRow>
          <FieldRow label="Starts" note={draft.starts ? undefined : 'Empty: today.'} hint={hint(said('starts'))}>
            {(id) => <input id={id} type="date" value={draft.starts} onChange={(event) => onChange({ starts: event.target.value })} className={`max-w-full ${FIELD}`} data-testid="repeat.starts" />}
          </FieldRow>
          <FieldRow label="Ends" note={draft.until ? undefined : 'Empty: twelve weeks on. 26 weeks at most.'} hint={hint(said('until'))}>
            {(id) => <input id={id} type="date" value={draft.until} onChange={(event) => onChange({ until: event.target.value })} className={`max-w-full ${FIELD}`} data-testid="repeat.until" />}
          </FieldRow>
          {number('At most, each time', 'mostEach', words.each[draft.mostEach === '1' ? 0 : 1], undefined, wrong.mostEach ?? said('most_each'))}
          {number('At most, in all', 'most', words.each[draft.most === '1' ? 0 : 1], undefined, wrong.most ?? said('most'), 'None')}
          {words.cap ? (
            <FieldRow label={words.cap} note={role === 'buyer' ? 'With delivery. Only you see it.' : 'With fees. Only you see it.'} hint={hint(wrong.cap ?? said('cap_cents'))}>
              {(id) => <span className="flex items-center gap-1.5"><span aria-hidden className="text-[16px] font-semibold text-app-text-secondary">$</span><input id={id} inputMode="decimal" autoComplete="off" placeholder="None" value={draft.cap} onChange={(event) => onChange({ cap: event.target.value.replace(/[^\d.,]/g, '').slice(0, 9) })} className={`w-24 text-right ${FIELD}`} data-testid="repeat.cap" /></span>}
            </FieldRow>
          ) : null}
          <div className="space-y-2.5 p-3">
            <Choice on={draft.quiet} title="Quiet hours" line={draft.quiet ? 'Nothing is looked for or told in them.' : 'Off: I may tell you at any hour.'} onChange={(quiet) => onChange({ quiet })} testId="repeat.quiet" />
            {draft.quiet ? (
              <div className="flex flex-wrap items-center gap-2 text-[15px] text-app-text">
                <label className="flex items-center gap-2">From <input type="time" value={draft.from} onChange={(event) => onChange({ from: event.target.value || draft.from })} className={FIELD} data-testid="repeat.quietFrom" /></label>
                <label className="flex items-center gap-2">to <input type="time" value={draft.to} onChange={(event) => onChange({ to: event.target.value || draft.to })} className={FIELD} data-testid="repeat.quietTo" /></label>
              </div>
            ) : null}
            {hintLine(wrong.quiet ?? said('quiet'))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
const hintLine = (text: string | undefined) => (text ? <p data-problem className="px-1 text-[14px] font-semibold leading-5 text-app-warning">{text}</p> : null);
