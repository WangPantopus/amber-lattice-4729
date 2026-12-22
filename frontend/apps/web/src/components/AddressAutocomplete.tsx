'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { geo } from '@pantopus/api';

type GeoSuggestion = geo.GeoSuggestion;

type Props = {
  value: string;
  onChange: (v: string) => void;
  /** Caller-owned address/session lifetime, captured when resolution starts. */
  onResolveStart?: () => () => boolean;

  // Called when user selects a suggestion.
  onSelectNormalized: (n: {
    address: string;
    city: string;
    state: string;
    zipcode: string;
    latitude?: number | null;
    longitude?: number | null;
    place_id?: string | null;
    verified: boolean;
    source: string;
  }) => void;

  placeholder?: string;
  /** Id of the visible <label> for this field, so the combobox is named. */
  labelId?: string;
  /** The field's name when no visible label points at it. */
  ariaLabel?: string;
  /** Id for the input, so a <label htmlFor> elsewhere names it. */
  id?: string;
  /** null leaves the hint line out, for forms whose own copy explains the field. */
  hintText?: string | null;
  /** Classes for the input, so the field matches the form it sits in. */
  inputClassName?: string;
  /** Favor suggestions near this point, e.g. the person's own home. */
  near?: { lat: number; lng: number } | null;
  /** Street addresses only, for a house-number-and-street field. */
  streetOnly?: boolean;
  /**
   * What a pick writes into the field (default: the street line). A form whose one field holds the whole
   * address (or only the city) says so here, so the picked text doesn't start a new search.
   */
  fillPicked?: (n: { address: string; city: string; state: string; zipcode: string }) => string;
  /**
   * Search only once the person types in the field (default false: any value change searches, which Add Home relies
   * on). For a form that loads a saved address into the field, so the list doesn't open by itself.
   */
  quietUntilTyped?: boolean;
};

const DEFAULT_INPUT_CLASS = 'w-full px-4 py-2 border border-app-border rounded-lg bg-app-surface text-app-text placeholder:text-app-text-secondary caret-gray-900 [color-scheme:light] focus:outline-none focus:ring-2 focus:ring-primary-500';

function useDebounced<T>(value: T, delayMs: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return v;
}

/**
 * Address autocomplete, implemented as an ARIA 1.2 combobox.
 *
 * UX-03: this previously had no combobox semantics at all — no role, no
 * aria-expanded, no aria-activedescendant, and no keyboard handler. A screen
 * reader user heard "edit text, Search address", was never told suggestions had
 * appeared, could not reach them with the arrow keys, and got nothing from
 * Enter. Since selecting a suggestion is the only way to populate the
 * normalized address the Next button requires, step 1 of Add Home could not be
 * completed at all without a mouse. That is WCAG 1.3.1 / 2.1.1 / 3.3.2 / 4.1.2,
 * and a total block rather than friction.
 *
 * The suggestion list is also no longer built from <button>s inside a 120ms
 * blur race: options are non-focusable <li role="option"> elements, focus stays
 * on the input, and selection is driven by aria-activedescendant, which is what
 * the pattern calls for and what removes the race.
 */
export default function AddressAutocomplete({
  value,
  onChange,
  onSelectNormalized,
  onResolveStart,
  placeholder = '123 Main St',
  hintText = 'Start typing, then pick a suggestion to verify.',
  labelId,
  ariaLabel,
  id,
  inputClassName = DEFAULT_INPUT_CLASS,
  near = null,
  streetOnly = false,
  fillPicked,
  quietUntilTyped = false,
}: Props) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [suggestions, setSuggestions] = useState<GeoSuggestion[]>([]);
  const [error, setError] = useState<string>('');
  const [activeIndex, setActiveIndex] = useState(-1);
  const [reopen, setReopen] = useState(0);

  const reactId = useId();
  const listboxId = `${reactId}-listbox`;
  const statusId = `${reactId}-status`;
  const errorId = `${reactId}-error`;
  const hintId = `${reactId}-hint`;
  const optionId = (i: number) => `${reactId}-option-${i}`;

  const debounced = useDebounced(value, 300);
  const searchOptions = useRef<geo.AutocompleteOptions>({ near, streetOnly });
  searchOptions.current = { near, streetOnly };
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const revision = useRef(0);
  const alive = useRef(true);
  const latestValue = useRef(value);
  latestValue.current = value;
  const suggestedFor = useRef<string | null>(null);
  // The address a pick wrote back into the field: it is an answer, not a new
  // query, so it must not reopen the list until the person types again.
  const pickedText = useRef<string | null>(null);
  // Whether the person has typed here yet (quietUntilTyped).
  const typedHere = useRef(false);
  useEffect(() => {
    alive.current = true;
    const cancel = () => { revision.current++; abortRef.current?.abort(); };
    const retire = () => { cancel(); suggestedFor.current = null;
      setLoading(false); setSuggestions([]); setActiveIndex(-1); setOpen(false); };
    const visible = () => setReopen(value => value + 1);
    const visibility = () => { if (document.visibilityState === 'hidden') retire(); else visible(); };
    window.addEventListener('pageshow', visible); window.addEventListener('pagehide', retire); document.addEventListener('visibilitychange', visibility);
    return () => { alive.current = false; cancel();
      window.removeEventListener('pageshow', visible); window.removeEventListener('pagehide', retire); document.removeEventListener('visibilitychange', visibility); };
  }, []);


  useEffect(() => {
    setError(''); setSuggestions([]); setActiveIndex(-1); suggestedFor.current = null;
    abortRef.current?.abort();
    const operation = ++revision.current;
    if ((debounced || '').trim().length < 4 || debounced !== value) { setLoading(false); return; }
    if (debounced === pickedText.current) { setLoading(false); return; }
    if (quietUntilTyped && !typedHere.current) { setLoading(false); return; }
    const ac = new AbortController(); abortRef.current = ac;
    const current = () => alive.current && operation === revision.current && !ac.signal.aborted
      && debounced === latestValue.current && document.visibilityState !== 'hidden';
    const run = async () => {
      setLoading(true);
      try {
        const data = await geo.autocompleteWithAbort(debounced, ac.signal, searchOptions.current);
        if (!current()) return;
        suggestedFor.current = debounced;
        setSuggestions(data.suggestions || []); setActiveIndex(-1); setOpen(true);
      } catch { if (current()) setError('Failed to load suggestions'); }
      finally { if (current()) setLoading(false); }
    };
    void run();
    return () => ac.abort();
  }, [debounced, value, reopen, quietUntilTyped]);

  // Keep the active option scrolled into view for sighted keyboard users.
  useEffect(() => {
    if (activeIndex < 0 || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`#${CSS.escape(optionId(activeIndex))}`);
    // Purely cosmetic: never let a missing/unsupported API break selection.
    if (typeof el?.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndex]);

  const selectSuggestion = async (s: GeoSuggestion) => {
    const selectedFor = suggestedFor.current;
    if (selectedFor === null || selectedFor !== latestValue.current) return;
    const operation = ++revision.current;
    abortRef.current?.abort(); suggestedFor.current = null;
    const parentCurrent = onResolveStart?.() ?? (() => true);
    const current = () => alive.current && operation === revision.current && selectedFor === latestValue.current
      && document.visibilityState !== 'hidden' && parentCurrent();
    setOpen(false); setSuggestions([]); setActiveIndex(-1);
    if (!current()) return;
    setLoading(true);
    try {
      const data = await geo.resolve(s.suggestion_id);
      if (!current()) return;
      const n = data.normalized;
      setLoading(false);
      const filled = fillPicked ? fillPicked(n) : n.address;
      pickedText.current = filled;
      onChange(filled); onSelectNormalized(n);
    } catch { if (current()) setError('Failed to resolve address. Please select it again.'); }
    finally { if (current()) setLoading(false); }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const hasOptions = open && suggestions.length > 0;

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        if (!hasOptions) {
          if (suggestions.length > 0) setOpen(true);
          return;
        }
        setActiveIndex((i) => (i + 1) % suggestions.length);
        break;

      case 'ArrowUp':
        e.preventDefault();
        if (!hasOptions) return;
        setActiveIndex((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
        break;

      case 'Home':
        if (!hasOptions) return;
        e.preventDefault();
        setActiveIndex(0);
        break;

      case 'End':
        if (!hasOptions) return;
        e.preventDefault();
        setActiveIndex(suggestions.length - 1);
        break;

      case 'Enter':
        if (!hasOptions || activeIndex < 0) return;
        // Only swallow Enter when it is actually selecting an option, so the
        // key still submits the form otherwise.
        e.preventDefault();
        selectSuggestion(suggestions[activeIndex]);
        break;

      case 'Escape':
        if (!open) return;
        e.preventDefault();
        // It closes the list only, not the window the field sits in.
        e.nativeEvent.stopImmediatePropagation();
        setOpen(false);
        setActiveIndex(-1);
        break;

      case 'Tab':
        // Moving on closes the list; never trap focus.
        setOpen(false);
        setActiveIndex(-1);
        break;

      default:
        break;
    }
  };

  const describedBy = [hintText != null ? hintId : null, error ? errorId : null].filter(Boolean).join(' ');

  return (
    <div className="relative">
      <input
        // ARIA 1.2 combobox: the input owns the popup rather than being wrapped in one.
        role="combobox"
        aria-expanded={open && suggestions.length > 0}
        aria-controls={listboxId}
        aria-autocomplete="list"
        aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
        aria-labelledby={labelId}
        aria-label={labelId ? undefined : ariaLabel}
        aria-describedby={describedBy || undefined}
        id={id}
        aria-invalid={error ? true : undefined}
        value={value}
        onChange={(e) => {
          revision.current++; abortRef.current?.abort(); suggestedFor.current = null; setSuggestions([]); setLoading(false);
          pickedText.current = null;
          typedHere.current = true;
          onChange(e.target.value);
          setActiveIndex(-1);
          setOpen(true);
        }}
        onFocus={() => value.trim().length >= 4 && setOpen(true)}
        // Options call preventDefault on mousedown, so focus never leaves the
        // input when one is clicked — a plain blur close is safe here and does
        // not reintroduce the 120ms race the old timeout was working around.
        // Without it the popup had no dismissal path at all for a mouse user
        // and stayed overlaid on the rest of step 1.
        onBlur={() => {
          setOpen(false);
          setActiveIndex(-1);
        }}
        onKeyDown={handleKeyDown}
        className={inputClassName}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
      />

      {loading && (
        <div className="absolute right-3 top-2.5 text-app-text-muted text-sm" aria-hidden="true">
          …
        </div>
      )}

      {/* Announces suggestion availability, which was previously silent. */}
      <p id={statusId} role="status" aria-live="polite" className="sr-only">
        {loading
          ? 'Searching addresses'
          : open && suggestions.length > 0
            ? `${suggestions.length} address ${suggestions.length === 1 ? 'suggestion' : 'suggestions'} available. Use the up and down arrow keys to review, and Enter to select.`
            : ''}
      </p>

      <ul
        id={listboxId}
        ref={listRef}
        role="listbox"
        aria-label="Address suggestions"
        className={
          open && suggestions.length > 0
            ? 'absolute z-50 mt-2 w-full bg-app-surface border border-app-border rounded-lg shadow-lg overflow-hidden max-h-72 overflow-y-auto [color-scheme:light]'
            : 'hidden'
        }
      >
        {suggestions.map((s, i) => (
          <li
            key={s.suggestion_id}
            id={optionId(i)}
            role="option"
            aria-selected={i === activeIndex}
            // Focus stays on the input; the mouse path must not steal it,
            // which is what the old 120ms blur timeout was working around.
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => setActiveIndex(i)}
            onClick={() => selectSuggestion(s)}
            className={`cursor-pointer px-4 py-2 text-sm text-app-text ${
              i === activeIndex ? 'bg-app-hover' : ''
            }`}
          >
            <span className="font-medium">{s.primary_text}</span>
            {s.secondary_text && (
              <span className="text-app-text-secondary ml-1">{s.secondary_text}</span>
            )}
          </li>
        ))}
      </ul>

      {error && (
        <p id={errorId} role="alert" className="mt-1 text-sm text-red-600">
          {error}
        </p>
      )}
      {hintText != null && (
        <p id={hintId} className="mt-1 text-xs text-app-text-secondary">
          {hintText}
        </p>
      )}
    </div>
  );
}
