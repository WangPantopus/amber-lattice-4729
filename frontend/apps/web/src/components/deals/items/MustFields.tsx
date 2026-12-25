'use client';

import type { dealItems } from '@pantopus/api';
import { FIELD, FieldRow, OneOf } from '../parts';
import type { SizeText } from './draft';

/** What it must have, from the list for its kind: an answer, at least a number, at most a size. Everything starts as "Either". */
export default function MustFields({ facts, must, onChange }: { facts: dealItems.FactRow[]; must: Record<string, string | SizeText>; onChange: (must: Record<string, string | SizeText>) => void }) {
  const put = (key: string, value: string | SizeText) => onChange({ ...must, [key]: value });
  return (
    <div className="divide-y divide-app-border-subtle">
      {facts.map((fact) => {
        const typed = must[fact.key];
        if (fact.type === 'yes_no') return <OneOf key={fact.key} label={fact.label} options={[...(fact.choices ?? []), { value: '', label: 'Either' }]} value={typeof typed === 'string' ? typed : ''} onChange={(value) => put(fact.key, value)} testId={`must.${fact.key}`} />;
        if (fact.type === 'count') return (
          <FieldRow key={fact.key} label={`${fact.label}, at least`}>
            {(id) => <span className="flex items-center gap-1.5 text-[15px] text-app-text-secondary"><input id={id} inputMode="numeric" autoComplete="off" placeholder="Any" value={typeof typed === 'string' ? typed : ''} onChange={(event) => put(fact.key, event.target.value.replace(/\D/g, '').slice(0, 3))} className={`w-20 text-right ${FIELD}`} data-testid={`must.${fact.key}`} />{fact.unit}</span>}
          </FieldRow>
        );
        const size: SizeText = typeof typed === 'object' ? typed : { w: '', d: '', h: '' };
        return (
          <fieldset key={fact.key} className="min-w-0 px-3.5 py-2.5">
            <legend className="float-left mb-1.5 w-full text-[15px] leading-5 text-app-text">{fact.label}, at most, in inches</legend>
            <div className="clear-both flex flex-wrap gap-2">
              {([['w', 'Wide'], ['d', 'Deep'], ['h', 'Tall']] as const).map(([side, name]) => (
                <label key={side} className="flex min-w-0 flex-1 basis-20 flex-col text-[14px] text-app-text-secondary">{name}
                  <input inputMode="decimal" autoComplete="off" placeholder="Any" value={size[side]} onChange={(event) => put(fact.key, { ...size, [side]: event.target.value.replace(/[^\d.]/g, '').slice(0, 5) })} className={`w-full ${FIELD}`} data-testid={`must.${fact.key}.${side}`} />
                </label>
              ))}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}
