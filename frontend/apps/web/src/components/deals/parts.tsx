'use client';

// What the deal agent's screens are made of (docs/product/deal-agent): a choice, rows with a label and a value, a card that
// says something, a small caption. The buttons, the frame and the sheet are the ones Taken care of and every decision use.

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import Link from '@/components/takenCareOf/OnlineLink';
import { FOCUS } from '@/components/takenCareOf/parts';
import type { deals } from '@pantopus/api';
import Badge from './Badge';
import { usePinned } from './usePinned';

/** The section's name over it: "EVERYONE SEES THIS". */
export function Caption({ children, id }: { children: ReactNode; id?: string }) {
  return <h3 id={id} className="px-1 text-[13px] font-bold uppercase tracking-wide text-app-text-secondary">{children}</h3>;
}

export function Note({ children, testId }: { children: ReactNode; testId?: string }) {
  return <p className="px-1 text-[14px] leading-5 text-app-text-secondary" data-testid={testId}>{children}</p>;
}

/** One choice: a box to tick, or one of several. `under` is its own small line, with a button of its own. */
export function Choice({ type = 'checkbox', name, on, title, line, onChange, disabled = false, under, testId }: {
  type?: 'checkbox' | 'radio'; name?: string; on: boolean; title: string; line?: ReactNode; onChange: (on: boolean) => void;
  disabled?: boolean; under?: ReactNode; testId?: string;
}) {
  return (
    <div className={`rounded-xl border-2 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary-500 ${on ? 'border-primary-600 bg-primary-50' : 'border-app-border bg-app-surface'} ${disabled ? 'opacity-60' : ''}`} data-testid={testId}>
      {/* `relative`: the hidden input stays inside its label, or the sheet would scroll to wherever it is. */}
      <label className={`relative flex min-h-[48px] items-center gap-3 px-3.5 py-2.5 ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
        <input type={type} name={name} checked={on} disabled={disabled} onChange={(event) => onChange(event.target.checked)} className="sr-only" />
        <span className="min-w-0 flex-1">
          <span className={`block break-words text-[15px] font-semibold leading-5 ${on ? 'text-primary-700' : 'text-app-text'}`}>{title}</span>
          {line ? <span className="mt-0.5 block break-words text-[14px] leading-5 text-app-text-secondary">{line}</span> : null}
        </span>
        <span aria-hidden className={`flex h-5 w-5 shrink-0 items-center justify-center ${on ? 'text-primary-700' : `border border-app-border-strong ${type === 'radio' ? 'rounded-full' : 'rounded'}`}`}>{on ? <Check className="h-5 w-5" strokeWidth={2.75} /> : null}</span>
      </label>
      {under ? <div className="-mt-2 px-3.5 pb-2 text-[14px] leading-5 text-app-text-secondary">{under}</div> : null}
    </div>
  );
}

export interface Line { label: string; value: ReactNode; strong?: boolean; /** Opens something that changes it. */ onPress?: () => void; expanded?: boolean; testId?: string }

/** Rows with a name and a value. One that can be changed is a button with an arrow. */
export function Lines({ rows, testId }: { rows: Line[]; testId?: string }) {
  const look = 'flex min-h-[44px] w-full flex-wrap items-center justify-between gap-x-4 gap-y-0.5 px-3.5 py-2.5 text-left';
  return (
    <div className="divide-y divide-app-border-subtle overflow-hidden rounded-xl border border-app-border bg-app-surface" data-testid={testId}>
      {rows.map((row) => {
        const inside = (
          <>
            <span className={`break-words ${row.strong ? 'text-[17px] font-bold text-primary-700' : 'text-[15px] text-app-text'}`}>{row.label}</span>
            <span className={`flex min-w-0 items-center gap-1 break-words text-right tabular-nums ${row.strong ? 'text-[17px] font-bold text-primary-700' : 'text-[15px] font-semibold text-app-text'}`}>
              {row.value}{row.onPress ? <ChevronRight aria-hidden className={`h-4 w-4 shrink-0 text-app-text-muted ${row.expanded ? 'rotate-90' : ''}`} strokeWidth={2.25} /> : null}
            </span>
          </>
        );
        return row.onPress
          ? <button key={row.label} type="button" onClick={row.onPress} aria-expanded={row.expanded} data-testid={row.testId} className={`${look} transition hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-500`}>{inside}</button>
          : <div key={row.label} className={look} data-testid={row.testId}>{inside}</div>;
      })}
    </div>
  );
}

/** "Typical here", "You said so": where what stands in a field comes from. */
function From({ children }: { children: ReactNode }) {
  return <span className="ml-2 inline-block rounded-full bg-app-surface-sunken px-2 text-[13px] font-semibold leading-5 text-app-text-secondary" data-testid="from">{children}</span>;
}

/** A row that opens in place, among others that are filled in. */
export function OpenRow({ label, tag, value, long = false, hint, children, startOpen = false, testId }: { label: string; /** Where it comes from. */ tag?: string | null; value: ReactNode; /** Written out under the label. */ long?: boolean; hint?: ReactNode; children: ReactNode; startOpen?: boolean; testId?: string }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <div>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-[60px] w-full flex-wrap items-center justify-between gap-x-4 gap-y-0.5 px-3.5 py-2 text-left transition hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-500" data-testid={testId}>
        {long ? (
          <span className="flex w-full items-center justify-between gap-3"><span className="min-w-0"><span className="block text-[15px] leading-5 text-app-text">{label}</span><span className="mt-0.5 block break-words text-[14px] font-semibold leading-5 text-app-text">{value}</span></span><ChevronRight aria-hidden className={`h-4 w-4 shrink-0 text-app-text-muted ${open ? 'rotate-90' : ''}`} strokeWidth={2.25} /></span>
        ) : (
          <>
            <span className="text-[15px] text-app-text">{label}{tag ? <From>{tag}</From> : null}</span>
            <span className="flex min-w-0 items-center gap-1 text-right text-[15px] font-semibold text-app-text"><span className="min-w-0 break-words">{value}</span><ChevronRight aria-hidden className={`h-4 w-4 shrink-0 text-app-text-muted ${open ? 'rotate-90' : ''}`} strokeWidth={2.25} /></span>
          </>
        )}
      </button>
      {hint ? <p className="px-3.5 pb-2 text-[14px] leading-5 text-app-warning">{hint}</p> : null}
      {open ? <div className="space-y-2 px-3 pb-3">{children}</div> : null}
    </div>
  );
}

/** A row that is filled in here: the name, then its field. `note` says what it is for, `hint` what is wrong with it. */
export function FieldRow({ label, tag, hint, note, children, id: own }: { label: string; /** Where what stands in it comes from: "Typical here". */ tag?: string | null; hint?: ReactNode; note?: ReactNode; children: (id: string) => ReactNode; /** To put the keyboard in it from elsewhere. */ id?: string }) {
  const made = useId();
  const id = own ?? made;
  const [noteId, hintId] = [`${id}-note`, `${id}-hint`];
  const [hasNote, hasHint] = [!!note, !!hint];
  // What stands under a field is read out with it. Beside what the field names itself, such as its unit.
  useLayoutEffect(() => {
    const field = document.getElementById(id);
    if (!field) return;
    const others = (field.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((one) => one && one !== noteId && one !== hintId);
    const all = [...others, ...(hasNote ? [noteId] : []), ...(hasHint ? [hintId] : [])];
    if (all.length) field.setAttribute('aria-describedby', all.join(' ')); else field.removeAttribute('aria-describedby');
  });
  return (
    <div className="px-3.5 py-2">
      <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <label htmlFor={id} className="text-[15px] text-app-text">{label}{tag ? <From>{tag}</From> : null}</label>
        {children(id)}
      </div>
      {note ? <p id={noteId} className="pb-1 text-[14px] leading-5 text-app-text-secondary">{note}</p> : null}
      {hint ? <p id={hintId} role="status" className="pb-1 text-[14px] leading-5 text-app-warning">{hint}</p> : null}
    </div>
  );
}
export const FIELD = `min-h-[44px] rounded-lg border border-app-border-strong bg-app-surface px-3 py-2 text-[16px] font-semibold text-app-text ${FOCUS}`;
/** An amount in dollars, as it is typed. */
export function Dollars({ id, value, onChange, placeholder = 'None', testId }: { id: string; value: string; onChange: (value: string) => void; placeholder?: string; testId: string }) {
  return <span className="flex min-w-0 max-w-full items-center gap-1.5"><span aria-hidden className="text-[16px] font-semibold text-app-text-secondary">$</span><input id={id} inputMode="decimal" autoComplete="off" placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value.replace(/[^\d.]/g, '').slice(0, 8))} className={`w-24 min-w-0 text-right ${FIELD}`} data-testid={testId} /></span>;
}
/** Holds rows that are filled in. */
export const FIELDS = 'divide-y divide-app-border-subtle rounded-xl border border-app-border bg-app-surface';

/**
 * A sheet's buttons, and over them why one didn't work: in sight at its end while what is above them scrolls. They come after it where they would take more than
 * a third of the window (17-founder-review.md, 1.6): with large text, on a turned phone, in a low window.
 */
export function SheetButtons({ children, after = false }: { children: ReactNode; /** They come after what has to be read first, and aren't held in sight over it. */ after?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const pinned = usePinned(box, !after);
  if (after) return <div className="-mx-4 -mb-4 space-y-1 border-t border-app-border-subtle bg-app-surface px-4 pb-3 pt-3 [&>[role=status]]:!mb-2.5">{children}</div>;
  return <div ref={box} data-pinned={pinned} className={`-mx-4 -mb-4 space-y-1 border-t border-app-border-subtle bg-app-surface px-4 pb-3 pt-3 [&>[role=status]]:!mb-2.5 ${pinned ? '[@media(min-height:561px)]:sticky [@media(min-height:561px)]:-bottom-4 [@media(min-height:561px)]:z-10' : ''}`}>{children}</div>;
}

export const TONES = {
  info: { box: 'border-primary-200 bg-primary-50 dark:border-primary-800', title: 'text-primary-700' },
  plain: { box: 'border-app-border bg-app-surface', title: 'text-app-text' },
  warn: { box: 'border-amber-300 bg-amber-50', title: 'text-app-warning' },
  good: { box: 'border-green-200 bg-app-success-bg', title: 'text-app-success' },
};
export type Tone = keyof typeof TONES;
export const toneOf = (tone: string): Tone => (tone in TONES ? tone as Tone : 'plain');

/** A card that says something, or opens something. */
export function InfoCard({ tone = 'info', title, line, badge, onPress, href, children, status = false, testId }: {
  tone?: Tone; title: string; line?: ReactNode; onPress?: () => void; href?: string | null; children?: ReactNode;
  /** Where the deal stands, above the words. */ badge?: deals.Badge | null;
  /** It appears while the person is here: said to a screen reader. */
  status?: boolean; testId?: string;
}) {
  const look = TONES[tone];
  const opens = !!onPress || !!href;
  const inside = (
    <>
      {badge ? <Badge badge={badge} className="mb-1.5" /> : null}
      <span className={`block break-words text-[15px] font-bold leading-5 ${look.title}`}>{title}{opens ? <span aria-hidden> ›</span> : null}</span>
      {line ? <span className="mt-0.5 block break-words text-[14px] leading-5 text-app-text-secondary">{line}</span> : null}
      {children}
    </>
  );
  const box = `block w-full rounded-xl border px-3.5 py-3 text-left ${look.box}`;
  if (href) return <Link href={href} className={`${box} transition hover:brightness-95 ${FOCUS}`} data-testid={testId}>{inside}</Link>;
  if (onPress) return <button type="button" onClick={onPress} className={`${box} transition hover:brightness-95 ${FOCUS}`} data-testid={testId}>{inside}</button>;
  return <div role={status ? 'status' : undefined} className={box} data-testid={testId}>{inside}</div>;
}

/** To the first thing that is missing or wrong, with the keyboard too: the field it stands under, else its own words. */
export function toProblem(within: string) {
  setTimeout(() => {
    const said = document.querySelector<HTMLElement>(`[data-testid="${within}"] :is([data-problem], [role="alert"], [id$="-hint"], [data-testid$=".autoProblem"])`);
    if (!said) return;
    said.scrollIntoView({ block: 'center' });
    const field = document.getElementById(said.closest('[id$="-hint"]')?.id.replace(/-hint$/, '') ?? '');
    if (!field) said.tabIndex = -1;
    (field ?? said).focus({ preventScroll: true });
  }, 60);
}

/** One of three, side by side: "Best value | Lowest cost | Soonest". */
export function Segments<T extends string>({ label, options, value, onChange, testId }: { label: string; options: { value: T; label: string }[]; value: T; onChange: (value: T) => void; testId?: string }) {
  const name = useId();
  // Numbers stay on one line.
  const short = options.every((option) => option.label.length < 3);
  return (
    <fieldset className="min-w-0" data-testid={testId}>
      <legend className="mb-2 px-1 text-[13px] font-bold uppercase tracking-wide text-app-text-secondary">{label}</legend>
      <div className="flex flex-wrap gap-1 rounded-xl bg-app-surface-sunken p-1 dark:bg-app-surface-raised">
        {options.map((option) => (
          <label key={option.value} className={`relative flex min-h-[44px] flex-1 ${short ? 'basis-10' : 'basis-24'} cursor-pointer items-center justify-center rounded-lg px-2 text-center text-[14px] font-semibold has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary-500 ${option.value === value ? 'bg-app-surface text-primary-700 shadow-sm' : 'text-app-text'}`}>
            <input type="radio" name={name} checked={option.value === value} onChange={() => onChange(option.value)} className="sr-only" />{option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** One thing and what it can be, side by side: "Haul away all bags: Included | Not included". Nothing may be chosen yet. */
export function OneOf<T extends string>({ label, options, value, onChange, testId }: { label: string; options: { value: T; label: string }[]; value: T | null; onChange: (value: T) => void; testId?: string }) {
  const name = useId();
  return (
    <fieldset className="min-w-0 px-3.5 py-2.5" data-testid={testId}>
      <legend className="float-left mb-1.5 w-full break-words text-[15px] leading-5 text-app-text">{label}</legend>
      <div className="clear-both flex flex-wrap gap-1 rounded-xl bg-app-surface-sunken p-1 dark:bg-app-surface-raised">
        {options.map((option) => (
          <label key={option.value} className={`relative flex min-h-[44px] flex-1 basis-20 cursor-pointer items-center justify-center rounded-lg px-1.5 text-center text-[14px] font-semibold leading-5 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary-500 ${option.value === value ? 'bg-app-surface text-primary-700 shadow-sm' : 'text-app-text'}`}>
            <input type="radio" name={name} checked={option.value === value} onChange={() => onChange(option.value)} className="sr-only" data-testid={testId ? `${testId}.${option.value}` : undefined} />{option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** "− 2 +": a small number, never typed. */
export function Stepper({ id, value, most, onChange, name, testId }: { id: string; value: number; most: number; onChange: (value: number) => void; /** "jobs" */ name: string; testId?: string }) {
  const step = (to: number, sign: string, label: string) => <button type="button" onClick={() => onChange(to)} disabled={to < 1 || to > most} aria-label={label} className={`flex h-11 w-11 items-center justify-center rounded-lg border border-app-border-strong bg-app-surface text-[20px] font-semibold text-app-text disabled:opacity-40 ${FOCUS}`}>{sign}</button>;
  return <span className="flex items-center gap-2" data-testid={testId}>{step(value - 1, '−', `Fewer ${name}`)}<output id={id} aria-live="polite" className="min-w-8 text-center text-[17px] font-bold text-app-text">{value}</output>{step(value + 1, '+', `More ${name}`)}</span>;
}

const NUMBERS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
/** Numbers to ten as words, as these screens say them. */
export const numberWord = (n: number): string => NUMBERS[n] ?? String(n);

/** "$85", or "$72.50": what a person typed, never what the server said. */
export const dollarsOf = (cents: number): string => `$${(cents / 100).toLocaleString('en-US', Number.isInteger(cents / 100) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Whole cents from a typed amount, or null. */
export function centsOf(typed: string): number | null {
  const text = typed.replace(/[$,\s]/g, '');
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const cents = Math.round(Number(text) * 100);
  return cents > 0 ? cents : null;
}
