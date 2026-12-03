import { useId } from 'react';

/** A catalog price box: the owner types dollars beside a "$". */
export default function PriceField({
  label = 'Price',
  value,
  onChange,
  placeholder = '15.00',
  className = 'border-app-strong',
}: {
  label?: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-app-strong mb-1">{label}</label>
      <div className={`flex items-center rounded-lg border bg-surface px-3 focus-within:ring-2 focus-within:ring-violet-500 focus-within:border-violet-500 ${className}`}>
        <span className="text-sm text-app-secondary" aria-hidden="true">$</span>
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="w-full bg-transparent py-2 pl-1 text-sm outline-none"
        />
      </div>
    </div>
  );
}
