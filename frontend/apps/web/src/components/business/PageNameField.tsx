import { useEffect, useId, useState } from 'react';
import * as api from '@pantopus/api';

const LEAST = 3;
const MOST = 30;

/** A page address to start from: "Rosa's Café & Bakery" → "rosas_cafe_bakery". */
export function pageNameFrom(businessName: string): string {
  const name = businessName.normalize('NFKD').replace(/[\u0300-\u036f'’]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, MOST).replace(/_+$/, '');
  return name.length >= LEAST ? name : '';
}

type Answer = { name: string; available: boolean; reason?: 'reserved' | 'taken' | 'invalid' };

/** The business's own address on Pantopus (its username), and whether it is free while it is being typed. */
export function PageNameField({ value, onChange, disabled = false }: { value: string; onChange: (value: string) => void; disabled?: boolean }) {
  const id = useId();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const name = value.trim();

  useEffect(() => {
    if (disabled || name.length < LEAST) return;
    let current = true;
    const timer = setTimeout(() => {
      api.businesses.checkUsername(name).then((said) => { if (current) setAnswer({ name, ...said }); })
        // A check that didn't run says nothing: Next asks the server again.
        .catch(() => {});
    }, 350);
    return () => { current = false; clearTimeout(timer); };
  }, [name, disabled]);

  const said = !disabled && answer?.name === name ? answer : null;
  const taken = said?.available === false && (said.reason === 'taken' || said.reason === 'reserved');
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-app-text-strong mb-1">Page address *</label>
      <div className="flex items-center rounded-lg border border-app-border px-3 focus-within:border-violet-500 focus-within:ring-2 focus-within:ring-violet-500">
        <span className="shrink-0 text-sm text-app-text-secondary" aria-hidden>pantopus.com/b/</span>
        <input id={id} value={value} disabled={disabled} maxLength={MOST} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" placeholder="mybusiness"
          onChange={(e) => onChange(e.target.value.toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, ''))}
          aria-describedby={`${id}-hint`} aria-invalid={taken || undefined} className="w-full min-w-0 bg-transparent py-2 pl-0.5 text-sm outline-none disabled:opacity-60" />
      </div>
      <p id={`${id}-hint`} role="status" className={`mt-1 text-xs ${taken ? 'text-red-600' : said?.available ? 'text-green-700' : 'text-app-text-secondary'}`}>
        {taken ? 'Someone already has this one. Try adding your town, like joes_pizza_camas.' : said?.available ? 'This one is free.' : 'Where people find your page. Letters, numbers and underscores.'}
      </p>
    </div>
  );
}
