'use client';

// What the seller knows about an item (drawing 28; contract 07, section 3). Their words and photos only suggest: a suggestion
// stands beside its question and is never chosen for them. What isn't answered is left out, never sent as a no.

import type { dealItems } from '@pantopus/api';
import { TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { Caption, FIELD, FIELDS, FieldRow, Note, OneOf } from '../parts';
import { emptySize, factProblem, type ItemDraft, type SizeText } from './draft';

const YES_NO = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }];
const SMALL = `inline-flex min-h-[36px] items-center ${TEXT_BUTTON}`;

function Fact({ fact, typed, onChange, sees }: { sees?: string; fact: dealItems.FactRow; typed: string | SizeText | undefined; onChange: (value: string | SizeText | undefined) => void }) {
  const wrong = factProblem(fact, typed);
  const hint = wrong ? <p className="px-3.5 pb-2.5 text-[14px] leading-5 text-app-warning">{wrong}</p> : null;
  if (fact.type === 'yes_no') {
    const said = typeof typed === 'string' ? typed : null;
    return (
      <div data-testid={`facts.${fact.key}`}>
        <OneOf label={fact.question} options={YES_NO} value={said} onChange={onChange} testId={`facts.${fact.key}`} />
        {said ? <p className="-mt-1 px-3.5 pb-2 text-[14px] leading-5 text-app-text-secondary">{sees ?? fact.will_see?.[said]} <button type="button" onClick={() => onChange(undefined)} className={SMALL}>Take it back<span className="sr-only">: {fact.label}</span></button></p>
          : fact.suggested ? <p className="-mt-1 px-3.5 pb-2.5 text-[14px] font-semibold leading-5 text-primary-700" data-testid={`facts.${fact.key}.suggested`}>Suggested: {String(fact.suggested)}</p> : null}
      </div>
    );
  }
  if (fact.type === 'count') {
    return (
      <div data-testid={`facts.${fact.key}`}>
        <FieldRow label={fact.question}>
          {(id) => <span className="flex items-center gap-1.5 text-[15px] text-app-text-secondary"><input id={id} inputMode="numeric" autoComplete="off" value={typeof typed === 'string' ? typed : ''} aria-describedby={`${id}-unit`} onChange={(event) => onChange(event.target.value.replace(/\D/g, '').slice(0, 3))} className={`w-20 text-right ${FIELD}`} data-testid={`facts.${fact.key}.count`} /><span id={`${id}-unit`}>{fact.unit}</span></span>}
        </FieldRow>
        {!typed && typeof fact.suggested === 'number' ? <p className="-mt-1 px-3.5 pb-2 text-[14px] font-semibold leading-5 text-primary-700">Suggested: {fact.suggested} <button type="button" onClick={() => onChange(String(fact.suggested))} className={SMALL} data-testid={`facts.${fact.key}.use`}>Use it</button></p> : null}
        {hint}
      </div>
    );
  }
  const size: SizeText = typeof typed === 'object' ? typed : { w: '', d: '', h: '' };
  return (
    <fieldset className="min-w-0 px-3.5 py-2.5" data-testid={`facts.${fact.key}`}>
      <legend className="float-left mb-1.5 w-full break-words text-[15px] leading-5 text-app-text">{fact.question}</legend>
      <div className="clear-both flex flex-wrap gap-2">
        {([['w', 'Wide'], ['d', 'Deep'], ['h', 'Tall']] as const).map(([side, name]) => (
          <label key={side} className="flex min-w-0 flex-1 basis-24 flex-col text-[14px] text-app-text-secondary">{name}
            <input inputMode="decimal" autoComplete="off" value={size[side]} onChange={(event) => { const next = { ...size, [side]: event.target.value.replace(/[^\d.]/g, '').slice(0, 5) }; onChange(emptySize(next) ? undefined : next); }} className={`w-full ${FIELD}`} data-testid={`facts.${fact.key}.${side}`} />
          </label>
        ))}
      </div>
      {emptySize(typed) && fact.suggested && typeof fact.suggested === 'object' ? <p className="pt-1.5 text-[14px] font-semibold leading-5 text-primary-700" data-testid={`facts.${fact.key}.suggested`}>Suggested: {fact.suggested.w} wide, {fact.suggested.d} deep, {fact.suggested.h} tall <button type="button" onClick={() => { const said = fact.suggested as { w: number; d: number; h: number }; onChange({ w: String(said.w), d: String(said.d), h: String(said.h) }); }} className={SMALL} data-testid={`facts.${fact.key}.use`}>Use it</button></p> : null}
      {wrong ? <p className="pt-1.5 text-[14px] leading-5 text-app-warning">{wrong}</p> : null}
    </fieldset>
  );
}

/** Nothing for a category without a list. `failed`: the list couldn't be read, and the listing goes out without it. */
export default function FactFields({ list, draft, onChange, failed = false, onRetry, sees }: { /** For something only people it fits can see: a listing's own sentence would be wrong there. */ sees?: string; list: dealItems.FactList | null; draft: ItemDraft; onChange: (part: Partial<ItemDraft>) => void; failed?: boolean; onRetry?: () => void }) {
  if (!list) return failed ? <Note testId="facts.failed">What buyers can check about it couldn’t be loaded. <button type="button" onClick={onRetry} className={SMALL}>Try again</button></Note> : null;
  if (!list.kinds.length) return null;
  return (
    <section aria-label="About this item" className="space-y-2.5" data-testid="facts">
      <Caption>About this item</Caption>
      <div className={FIELDS}>
        <FieldRow label="What is it?">
          {(id) => (
            <select id={id} value={list.kind ?? ''} onChange={(event) => onChange({ kind: event.target.value || null })} className={`max-w-full ${FIELD}`} data-testid="facts.kind">
              {list.kind ? null : <option value="">Choose</option>}
              {list.kinds.map((kind) => <option key={kind.kind} value={kind.kind}>{kind.label}</option>)}
            </select>
          )}
        </FieldRow>
        {list.facts.map((fact) => <Fact key={`${list.kind}:${fact.key}`} sees={sees} fact={fact} typed={draft.answers[fact.key]} onChange={(value) => { const { [fact.key]: _was, ...rest } = draft.answers; onChange({ answers: value === undefined ? rest : { ...rest, [fact.key]: value } }); }} />)}
      </div>
      {list.facts.length ? <Note testId="facts.note">{list.note ? `${list.note} ` : ''}Leave out what you don’t know. Buyers can ask, and you get each question once.</Note> : null}
    </section>
  );
}
