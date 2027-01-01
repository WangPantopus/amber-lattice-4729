'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { geo } from '@pantopus/api';
import { lookupLimitMessage } from './place/lookupLimit';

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
  /** Another search than U.S. addresses: what it finds for the text, and what picking one of them gives. */
  source?: AddressSource;
};

export interface AddressSource {
  find: (text: string, signal: AbortSignal) => Promise<GeoSuggestion[]>;
  pick: (suggestion: GeoSuggestion) => geo.NormalizedAddress;
}

const MIN_CHARS = 4;
const NO_MATCH = 'No match. Check the spelling, or add the city and state.';
const POPUP_CLASS = 'absolute z-50 mt-2 w-full bg-app-surface border border-app-border rounded-lg shadow-lg overflow-hidden max-h-72 overflow-y-auto [color-scheme:light]';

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
  source,
}: Props) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [suggestions, setSuggestions] = useState<GeoSuggestion[]>([]);
  const [error, setError] = useState<string>('');
  /** The text the suggestions answer. The last ones stay on screen until the next answer. */
  const [answered, setAnswered] = useState<string | null>(null);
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
  const from = useRef(source);
  from.current = source;
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const revision = useRef(0);
  const alive = useRef(true);
  const latestValue = useRef(value);
  latestValue.current = value;
  // A pick is being looked up: the typing pause that ends meanwhile doesn't start a search over it.
  const resolving = useRef(false);
  // Return came before the suggestions for this text did: the first of them is what it meant.
  const enteredFor = useRef<string | null>(null);
  // The address a pick wrote back into the field: it is an answer, not a new
  // query, so it must not reopen the list until the person types again.
  const pickedText = useRef<string | null>(null);
  // Whether the person has typed here yet (quietUntilTyped).
  const typedHere = useRef(false);
  useEffect(() => {
    alive.current = true;
    const cancel = () => { revision.current++; abortRef.current?.abort(); resolving.current = false; };
    const retire = () => { cancel();
      setLoading(false); setSuggestions([]); setAnswered(null); setActiveIndex(-1); setOpen(false); };
    const visible = () => setReopen(value => value + 1);
    const visibility = () => { if (document.visibilityState === 'hidden') retire(); else visible(); };
    window.addEventListener('pageshow', visible); window.addEventListener('pagehide', retire); document.addEventListener('visibilitychange', visibility);
    return () => { alive.current = false; cancel();
      window.removeEventListener('pageshow', visible); window.removeEventListener('pagehide', retire); document.removeEventListener('visibilitychange', visibility); };
  }, []);


  useEffect(() => {
    if (resolving.current) return;
    setError('');
    abortRef.current?.abort();
    const operation = ++revision.current;
    if (value.trim().length < MIN_CHARS || value === pickedText.current || (quietUntilTyped && !typedHere.current)) {
      setSuggestions([]); setAnswered(null); setActiveIndex(-1); setLoading(false);
      return;
    }
    if (debounced !== value) return;
    const ac = new AbortController(); abortRef.current = ac;
    const current = () => alive.current && operation === revision.current && !ac.signal.aborted
      && debounced === latestValue.current && document.visibilityState !== 'hidden';
    const run = async () => {
      setLoading(true);
      try {
        const found = from.current ? await from.current.find(debounced, ac.signal)
          : (await geo.autocompleteWithAbort(debounced, ac.signal, searchOptions.current)).suggestions || [];
        if (!current()) return;
        setSuggestions(found); setAnswered(debounced); setActiveIndex(-1);
        // Typed and left: the list doesn't open over what the person went on to.
        if (!typedHere.current || document.activeElement === inputRef.current) setOpen(true);
        if (enteredFor.current === debounced && found.length > 0) void pick.current(found[0]);
      } catch (failure) {
        if (!current()) return;
        setSuggestions([]); setAnswered(null); setActiveIndex(-1);
        setError(lookupLimitMessage(failure) ?? 'Couldn’t load suggestions.');
      } finally { if (current()) setLoading(false); }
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
    const selectedFor = latestValue.current;
    const operation = ++revision.current;
    abortRef.current?.abort(); resolving.current = true; enteredFor.current = null;
    const parentCurrent = onResolveStart?.() ?? (() => true);
    const current = () => alive.current && operation === revision.current && selectedFor === latestValue.current
      && document.visibilityState !== 'hidden' && parentCurrent();
    setOpen(false); setSuggestions([]); setAnswered(null); setActiveIndex(-1); setError('');
    if (!current()) { resolving.current = false; return; }
    setLoading(true);
    try {
      const n = source ? source.pick(s) : (await geo.resolve(s.suggestion_id)).normalized;
      if (!current()) return;
      setLoading(false);
      const filled = fillPicked ? fillPicked(n) : n.address;
      pickedText.current = filled;
      onChange(filled); onSelectNormalized(n);
    } catch (failure) { if (current()) setError(lookupLimitMessage(failure) ?? 'Couldn’t open that address.'); }
    finally { if (operation === revision.current) resolving.current = false; if (current()) setLoading(false); }
  };
  const pick = useRef(selectSuggestion);
  pick.current = selectSuggestion;
  const noMatch = answered !== null && answered === value && !loading && suggestions.length === 0;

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
        if (hasOptions && activeIndex >= 0) {
          e.preventDefault();
          void selectSuggestion(suggestions[activeIndex]);
        } else if (e.nativeEvent.isComposing || value.trim().length < MIN_CHARS || value === pickedText.current) {
          return;
        } else if (e.currentTarget.form?.querySelector('[type="submit"], button:not([type])')) {
          // The form takes the text as typed: the list is done with it.
          pickedText.current = value; revision.current++; abortRef.current?.abort();
          setSuggestions([]); setAnswered(null); setLoading(false); setOpen(false);
        } else {
          e.preventDefault();
          if (answered === value && suggestions.length > 0) void selectSuggestion(suggestions[0]);
          else enteredFor.current = value;
        }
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
        autoCorrect="off"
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
        ref={inputRef}
        value={value}
        onChange={(e) => {
          revision.current++; abortRef.current?.abort(); resolving.current = false; enteredFor.current = null; setLoading(false);
          pickedText.current = null;
          typedHere.current = true;
          onChange(e.target.value);
          setActiveIndex(-1);
          setOpen(true);
        }}
        onFocus={() => value.trim().length >= MIN_CHARS && setOpen(true)}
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
            : noMatch ? NO_MATCH : ''}
      </p>

      <ul
        id={listboxId}
        ref={listRef}
        role="listbox"
        aria-label="Address suggestions"
        className={
          open && suggestions.length > 0
            ? POPUP_CLASS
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
      {open && noMatch && (
        <div aria-hidden="true" onMouseDown={(e) => e.preventDefault()} className={`${POPUP_CLASS} px-4 py-2 text-sm text-app-text-secondary`}>
          {NO_MATCH}
        </div>
      )}

      {error && (
        <p id={errorId} role="alert" className="mt-1 text-sm text-red-600">
          {error}{' '}
          <button type="button" onClick={() => { inputRef.current?.focus(); setReopen((n) => n + 1); }} className="font-semibold underline">Try again</button>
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
