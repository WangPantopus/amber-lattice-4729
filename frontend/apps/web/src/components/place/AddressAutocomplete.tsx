// ============================================================
// AddressAutocomplete — public typeahead for the signed-out funnel.
//
// Uses api.geo (services/geo, country=us) which is public — unlike
// check-address/property-suggestions, which require auth. Each
// suggestion already carries its center {lat,lng}, so selecting one
// gives us the coords we need to save the place after sign-up.
// ============================================================

'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { MapPin, CornerDownLeft, Loader2 } from 'lucide-react';
import * as api from '@pantopus/api';
import type { GeoSuggestion } from '@pantopus/api';
import { lookupLimitMessage } from './lookupLimit';

export interface SelectedAddress {
  label: string;
  latitude: number;
  longitude: number;
}

export interface AddressAutocompleteProps {
  onSelect: (place: SelectedAddress) => void;
  /** Editing invalidates a selected suggestion or a submitted typed address. */
  onClear?: () => void;
  /** The text typed so far, which can be looked up as it is; null when there is too little of it, or a suggestion was picked. */
  onFallbackChange?: (address: string | null) => void;
  onSubmit?: () => void;
  placeholder?: string;
  autoFocus?: boolean;
  /** The field's accessible name where no visible label points at it. */
  ariaLabel?: string;
  /** The words on the button beside the field, which the hint tells people to choose when suggestions fail. */
  submitLabel?: string;
  /** Text the field opens with, as if typed and chosen (the homepage's sample addresses); remount with a new `key` to change it. */
  initialValue?: string;
  /** Optional controlled input value so parent draft state and visible text never drift out of sync. */
  value?: string;
  /** Notified whenever the visible text changes (typing, selecting a suggestion, or clearing). */
  onValueChange?: (value: string) => void;
  /** When true, shows an inline clear button while the field has text. */
  showClear?: boolean;
}

const DEBOUNCE_MS = 200;
const MIN_CHARS = 3;

export default function AddressAutocomplete({
  onSelect,
  onClear,
  onFallbackChange,
  onSubmit,
  placeholder = 'Enter your address',
  autoFocus = false,
  ariaLabel,
  submitLabel = 'See your place',
  initialValue,
  value: controlledValue,
  onValueChange,
  showClear = false,
}: AddressAutocompleteProps) {
  const isControlled = controlledValue !== undefined;
  const [uncontrolledQuery, setUncontrolledQuery] = useState(initialValue ?? '');
  const query = isControlled ? controlledValue : uncontrolledQuery;
  const [suggestions, setSuggestions] = useState<GeoSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [selected, setSelected] = useState(Boolean(initialValue));
  // The text the suggestions answer. The last ones stay on screen until the next answer.
  const [answered, setAnswered] = useState<string | null>(null);
  // A failed suggestions read must not look like "no matches".
  const [lookupFailed, setLookupFailed] = useState(false);
  // Out of today's suggestions, or suggestions are busy: the server's sentence, no Try again.
  const [limitMessage, setLimitMessage] = useState<string | null>(null);

  const listId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const left = useRef(false);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // If a controlled parent resets or replaces the value externally (e.g. blank clear or sample pick),
  // drop any inflight autocomplete lookup and stale suggestions immediately.
  useEffect(() => {
    if (!isControlled) return;
    const trimmed = controlledValue.trim();
    if (trimmed.length < MIN_CHARS) {
      if (timerRef.current) clearTimeout(timerRef.current);
      abortRef.current?.abort();
      setLoading(false);
      setSuggestions([]);
      setAnswered(null);
      setOpen(false);
      setActiveIndex(-1);
      setSelected(false);
    }
  }, [isControlled, controlledValue]);

  const runSearch = useCallback((q: string) => {
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setLookupFailed(false);
    setLimitMessage(null);
    api.geo
      .autocompleteWithAbort(q, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setSuggestions(res.suggestions ?? []);
        setAnswered(q);
        // Typed and left: the list doesn't open over what the person went on to.
        if (!left.current) setOpen(true);
        setActiveIndex(-1);
      })
      .catch((err) => {
        // Aborted: a newer search replaced this one. Failed: keep the field usable and say so.
        if (controller.signal.aborted) return;
        setSuggestions([]);
        setAnswered(null);
        setOpen(false);
        setActiveIndex(-1);
        const limit = lookupLimitMessage(err);
        if (limit) setLimitMessage(limit);
        else setLookupFailed(true);
      })
      .finally(() => {
        if (abortRef.current === controller) setLoading(false);
      });
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
      if (abortRef.current) abortRef.current.abort();
    };
  }, []);

  const onChange = (value: string) => {
    if (!isControlled) setUncontrolledQuery(value);
    onValueChange?.(value);
    // An answer to the text before this one never lands; what it had listed stays until the next answer.
    abortRef.current?.abort();
    setActiveIndex(-1);
    setLoading(false);
    setLookupFailed(false);
    setLimitMessage(null);
    const trimmed = value.trim();
    onFallbackChange?.(trimmed.length >= MIN_CHARS ? trimmed : null);
    if (selected) {
      setSelected(false);
    }
    onClear?.();
    if (timerRef.current) clearTimeout(timerRef.current);
    if (trimmed.length < MIN_CHARS) {
      setSuggestions([]);
      setAnswered(null);
      setOpen(false);
      return;
    }
    timerRef.current = setTimeout(() => runSearch(trimmed), DEBOUNCE_MS);
  };

  const choose = (s: GeoSuggestion) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    abortRef.current?.abort();
    onFallbackChange?.(null);
    if (!isControlled) setUncontrolledQuery(s.label);
    onValueChange?.(s.label);
    setSelected(true);
    setOpen(false);
    setSuggestions([]);
    setAnswered(null);
    onSelect({ label: s.label, latitude: s.center.lat, longitude: s.center.lng });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      const trimmed = query.trim();
      // The highlighted suggestion, else the first of those for this very text, else the text as it was typed.
      const first = answered === trimmed ? suggestions[0] : undefined;
      const meant = open ? suggestions[activeIndex] ?? first : undefined;
      if (meant) {
        e.preventDefault();
        choose(meant);
      } else if (trimmed.length >= MIN_CHARS && (selected || onFallbackChange || isControlled)) {
        e.preventDefault();
        if (timerRef.current) clearTimeout(timerRef.current);
        abortRef.current?.abort();
        setLoading(false);
        setOpen(false);
        onSubmit?.();
      }
      return;
    }
    if (!open || suggestions.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  const active = open || loading;
  const noMatch = answered !== null && answered === query.trim() && !loading && suggestions.length === 0;

  return (
    <div className="relative">
      <div
        className={`flex items-center gap-2.5 h-[54px] px-3.5 bg-app-surface rounded-2xl border transition ${
          active ? 'border-primary-600 ring-4 ring-primary-600/10' : 'border-app-border shadow-sm'
        }`}
      >
        <MapPin size={19} strokeWidth={2} className={active ? 'text-primary-600 shrink-0' : 'text-app-text-muted shrink-0'} />
        <input
          autoCorrect="off"
          ref={inputRef}
          type="text"
          inputMode="text"
          autoComplete="off"
          autoFocus={autoFocus}
          value={query}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => {
            left.current = false;
            if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
            if (suggestions.length > 0 && answered === query.trim()) setOpen(true);
          }}
          onBlur={() => {
            left.current = true;
            blurTimerRef.current = setTimeout(() => setOpen(false), 120);
          }}
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
          className="flex-1 min-w-0 bg-transparent text-base text-app-text placeholder:text-app-text-muted focus:outline-none -tracking-[0.01em]"
        />
        {loading ? (
          <Loader2 size={17} className="shrink-0 text-app-text-muted animate-spin" />
        ) : showClear && query.length > 0 ? (
          <button
            type="button"
            aria-label="Clear address"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onChange('');
              inputRef.current?.focus();
            }}
            className="shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-xs text-app-text-muted hover:text-app-text hover:bg-app-hover"
          >
            ✕
          </button>
        ) : null}
      </div>

      {open && suggestions.length > 0 ? (
        <ul
          id={listId}
          role="listbox"
          aria-label="Address suggestions"
          className="absolute z-20 left-0 right-0 mt-2 bg-app-surface border border-app-border rounded-2xl shadow-lg p-1 max-h-72 overflow-auto"
        >
          {suggestions.map((s, i) => {
            const on = i === activeIndex;
            return (
              <li
                key={s.suggestion_id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={on}
                // onMouseDown (not onClick) so it fires before the input blur closes the list.
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(s);
                }}
                onMouseEnter={() => setActiveIndex(i)}
                className={`flex items-center gap-3 px-2.5 py-2.5 rounded-xl cursor-pointer ${on ? 'bg-primary-50' : ''}`}
              >
                <MapPin size={16} strokeWidth={2} className={on ? 'text-primary-600 shrink-0' : 'text-app-text-muted shrink-0'} />
                <span className="flex-1 min-w-0">
                  <span className="block text-[14.5px] font-semibold text-app-text -tracking-[0.01em] truncate">{s.primary_text}</span>
                  <span className="block text-[12.5px] text-app-text-secondary truncate">{s.secondary_text}</span>
                </span>
                {on ? <CornerDownLeft size={15} strokeWidth={2} className="shrink-0 text-primary-600" /> : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {limitMessage ? (
        <p role="alert" className="mt-2 text-[13.5px] text-app-text-secondary">{limitMessage}</p>
      ) : lookupFailed ? (
        <p role="alert" className="mt-2 flex flex-wrap items-center gap-x-2 text-[13.5px] text-app-text-secondary">
          We couldn&apos;t look up addresses right now.
          <button
            type="button"
            onClick={() => {
              // Back to the field (and cancel its pending close) so the new suggestions stay open.
              if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
              inputRef.current?.focus();
              runSearch(query.trim());
            }}
            className="font-semibold text-primary-700 dark:text-primary-300"
          >
            Try again
          </button>
        </p>
      ) : noMatch ? (
        <p role="status" className="mt-2 text-[13.5px] text-app-text-secondary">No match yet.</p>
      ) : null}
      {onFallbackChange && (limitMessage || lookupFailed || noMatch) ? (
        <p className="mt-1 text-[13.5px] text-app-text-secondary">
          Type the full address, including city and state, then choose {submitLabel}.
        </p>
      ) : null}
    </div>
  );
}
