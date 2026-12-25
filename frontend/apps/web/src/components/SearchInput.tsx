'use client';

/**
 * SearchInput — lightweight search/filter bar for list-heavy pages.
 *
 * Renders a compact search input with a magnifying-glass icon.
 * The parent does the actual filtering; this just manages the input value.
 */
export default function SearchInput({
  value,
  onChange,
  onEnter,
  placeholder = 'Search…',
  className = '',
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  /** What Return does, where the results need more than the typed words. */
  onEnter?: () => void;
  placeholder?: string;
  className?: string;
  /** The box only appears once it is asked for, so the words can be typed at once. */
  autoFocus?: boolean;
}) {
  return (
    <div className={`relative ${className}`}>
      {/* Icon */}
      <svg
        className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-app-muted pointer-events-none"
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
        />
      </svg>

      <input
        type="text"
        autoCorrect="off"
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onEnter ? (e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); onEnter(); } } : undefined}
        placeholder={placeholder}
        className="w-full pl-9 pr-3 py-2 bg-surface border border-app rounded-lg text-sm text-app placeholder:text-app-muted focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500 transition"
      />

      {/* Clear button */}
      {value.length > 0 && (
        <button
          onClick={() => onChange('')}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-app-muted hover:text-app"
          aria-label="Clear search"
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      )}
    </div>
  );
}
