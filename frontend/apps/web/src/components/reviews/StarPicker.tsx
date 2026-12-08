'use client';

import { useId, useState } from 'react';
import { Star } from 'lucide-react';

const WORDS = ['', 'Poor', 'Fair', 'Good', 'Great', 'Excellent'];

/** Five stars to press: one choice, so one stop for the keyboard (arrows move it) and one group for a screen reader. */
export default function StarPicker({ value, onChange, size = 36, label = 'Rating' }: {
  value: number;
  onChange: (value: number) => void;
  size?: number;
  label?: string;
}) {
  const name = useId();
  const [hovered, setHovered] = useState(0);
  const shown = hovered || value;
  return (
    <fieldset className="flex items-center" onMouseLeave={() => setHovered(0)}>
      <legend className="sr-only">{label}</legend>
      {[1, 2, 3, 4, 5].map((n) => (
        <label key={n} onMouseEnter={() => setHovered(n)} className="cursor-pointer rounded-lg p-1 focus-within:ring-2 focus-within:ring-violet-500" data-testid={`star-${n}`}>
          <input type="radio" name={name} value={n} checked={value === n} onChange={() => onChange(n)} className="sr-only" aria-label={`${n} ${n === 1 ? 'star' : 'stars'}, ${WORDS[n]}`} />
          <Star size={size} aria-hidden className={shown >= n ? 'fill-amber-400 text-amber-500' : 'text-app-text-muted'} />
        </label>
      ))}
    </fieldset>
  );
}
