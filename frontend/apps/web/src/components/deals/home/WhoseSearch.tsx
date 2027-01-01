'use client';

// "Just mine" or "Our home's" (drawings 46 and 48; contract 11, sections 3 and 4). Both sentences are the server's. Where the server
// says nothing about the home, nothing is here, and nothing explains it.

import { useId } from 'react';
import type { homeSearches } from '@pantopus/api';
import { Caption, Choice } from '../parts';

export default function WhoseSearch({ options, value, onChange, disabled = false }: { options: homeSearches.WhoseOption[]; value: homeSearches.Whose; onChange: (value: homeSearches.Whose) => void; disabled?: boolean }) {
  const name = useId();
  return (
    <div role="radiogroup" aria-labelledby={`${name}-title`} className="space-y-2.5" data-testid="whose">
      <Caption id={`${name}-title`}>Whose search is it?</Caption>
      {options.map((option) => (
        <Choice key={option.id} type="radio" name={name} on={value === option.id} title={option.title} disabled={disabled || !option.offered} onChange={() => onChange(option.id)} testId={`whose.${option.id}`}
          line={<>{option.line}{option.why ? <span className="mt-0.5 block text-app-warning">{option.why}</span> : null}</>} />
      ))}
    </div>
  );
}
