import { useId } from 'react';

interface FieldProps {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  /** One line under the field. */
  hint?: string;
  maxLength?: number;
  inputMode?: 'text' | 'numeric' | 'decimal' | 'tel' | 'url' | 'email';
}

export default function Field({ label, value, onChange, placeholder, type = 'text', hint, maxLength, inputMode }: FieldProps) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-app-strong mb-1">{label}</label>
      <input
        id={id}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        maxLength={maxLength}
        inputMode={inputMode}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="w-full rounded-lg border border-app-strong px-3 py-2 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500"
      />
      {hint && <p id={`${id}-hint`} className="mt-1 text-xs text-app-muted">{hint}</p>}
    </div>
  );
}
