import { Minus, Plus } from 'lucide-react';

/** "− 2 +", as tall as a thumb. Below `min` the − is off; a bag's line passes 0, where − takes it out. */
export default function Stepper({ value, onChange, label, min = 1, max = 99, disabled }: {
  value: number;
  onChange: (value: number) => void;
  /** What is counted, for a screen reader. */
  label: string;
  min?: number;
  max?: number;
  disabled?: boolean;
}) {
  const button = 'flex h-10 w-10 items-center justify-center rounded-lg text-app-text hover:bg-app-hover disabled:opacity-40';
  return (
    <div className="inline-flex items-center rounded-lg border border-app-border" role="group" aria-label={`How many: ${label}`}>
      <button type="button" className={button} disabled={disabled || value <= min} onClick={() => onChange(value - 1)} aria-label={value - 1 < 1 ? `Take out ${label}` : `One less ${label}`}>
        <Minus className="h-4 w-4" aria-hidden />
      </button>
      <span className="min-w-[1.75rem] text-center text-sm font-semibold tabular-nums text-app-text" aria-live="polite">{value}</span>
      <button type="button" className={button} disabled={disabled || value >= max} onClick={() => onChange(value + 1)} aria-label={`One more ${label}`}>
        <Plus className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}
