import type { ReactNode } from 'react';

/** One choice of a few in a sheet: a round one or a tick, its words, a small line, and what belongs beside it. */
export default function Pick({ type = 'radio', name, checked, disabled, label, line, testId, onChange, children }: {
  type?: 'radio' | 'checkbox';
  name?: string;
  checked: boolean;
  disabled?: boolean;
  label: string;
  line?: string | null;
  testId?: string;
  onChange: (checked: boolean) => void;
  children?: ReactNode;
}) {
  return (
    <div className={`flex min-h-12 items-center gap-3 rounded-xl border px-3 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-violet-600 ${checked ? 'border-violet-600 bg-violet-50 dark:bg-violet-950/30' : 'border-app-border'} ${disabled ? 'opacity-60' : ''}`}>
      <label className={`flex min-w-0 flex-1 items-center gap-3 py-2.5 ${disabled ? '' : 'cursor-pointer'}`}>
        <input type={type} name={name} checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} data-testid={testId} className="h-5 w-5 shrink-0 accent-violet-600" />
        <span className="min-w-0"><span className="block break-words text-[15px] font-semibold text-app-text">{label}</span>{line ? <span className="block break-words text-sm text-app-text-secondary">{line}</span> : null}</span>
      </label>
      {children}
    </div>
  );
}

export const QUESTION = 'mb-2 block text-base font-bold text-app-text';

export function Amount({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return <div className={`flex items-baseline justify-between gap-4 text-[15px] text-app-text ${strong ? 'font-bold' : ''}`}><dt className="min-w-0 break-words">{label}</dt><dd className="shrink-0 tabular-nums">{value}</dd></div>;
}
