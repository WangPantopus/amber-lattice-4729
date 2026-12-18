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
  /** A typed address can still be previewed when suggestions are unavailable. */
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
}: AddressAutocompleteProps) {
  const [query, setQuery] = useState(initialValue ?? '');
  const [suggestions, setSuggestions] = useState<GeoSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [selected, setSelected] = useState(Boolean(initialValue));
  // A failed suggestions read must not look like "no matches".
  const [lookupFailed, setLookupFailed] = useState(false);
  // Out of today's suggestions, or suggestions are busy: the server's sentence, no Try again.
  const [limitMessage, setLimitMessage] = useState<string | null>(null);

  const listId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
        setOpen(true);
        setActiveIndex(-1);
      })
      .catch((err) => {
        // Aborted: a newer search replaced this one. Failed: keep the field usable and say so.
        if (controller.signal.aborted) return;
        setSuggestions([]);
        setOpen(false);
        setActiveIndex(-1);
        const limit = lookupLimitMessage(err);
        if (limit) setLimitMessage(limit);
        else setLookupFailed(true);
        onFallbackChange?.(q);
      })
      .finally(() => {
        if (abortRef.current === controller) setLoading(false);
      });
  }, [onFallbackChange]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
      if (abortRef.current) abortRef.current.abort();
    };
  }, []);

  const onChange = (value: string) => {
    setQuery(value);
    // Invalidate results as soon as the text changes, including during debounce.
    abortRef.current?.abort();
    setSuggestions([]);
    setOpen(false);
    setActiveIndex(-1);
    setLoading(false);
    setLookupFailed(false);
    setLimitMessage(null);
    onFallbackChange?.(null);
    if (selected) {
      setSelected(false);
    }
    onClear?.();
    if (timerRef.current) clearTimeout(timerRef.current);
    const trimmed = value.trim();
    if (trimmed.length < MIN_CHARS) {
      setSuggestions([]);
      setOpen(false);
      setLoading(false);
      setLookupFailed(false);
      setLimitMessage(null);
      if (abortRef.current) abortRef.current.abort();
      return;
    }
    timerRef.current = setTimeout(() => runSearch(trimmed), DEBOUNCE_MS);
  };

  const choose = (s: GeoSuggestion) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    abortRef.current?.abort();
    onFallbackChange?.(null);
    setQuery(s.label);
    setSelected(true);
    setOpen(false);
    setSuggestions([]);
    onSelect({ label: s.label, latitude: s.center.lat, longitude: s.center.lng });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      if (open && activeIndex >= 0 && suggestions[activeIndex]) {
        e.preventDefault();
        choose(suggestions[activeIndex]);
      } else if (selected || (onFallbackChange && (limitMessage || lookupFailed) && query.trim().length >= MIN_CHARS)) {
        e.preventDefault();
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

  return (
    <div className="relative">
      <div
        className={`flex items-center gap-2.5 h-[54px] px-3.5 bg-app-surface rounded-2xl border transition ${
          active ? 'border-primary-600 ring-4 ring-primary-600/10' : 'border-app-border shadow-sm'
        }`}
      >
        <MapPin size={19} strokeWidth={2} className={active ? 'text-primary-600 shrink-0' : 'text-app-text-muted shrink-0'} />
        <input
          ref={inputRef}
          type="text"
          inputMode="text"
          autoComplete="off"
          autoFocus={autoFocus}
          value={query}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => suggestions.length > 0 && setOpen(true)}
          onBlur={() => {
            blurTimerRef.current = setTimeout(() => setOpen(false), 120);
          }}
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          className="flex-1 min-w-0 bg-transparent text-base text-app-text placeholder:text-app-text-muted focus:outline-none -tracking-[0.01em]"
        />
        {loading ? <Loader2 size={17} className="shrink-0 text-app-text-muted animate-spin" /> : null}
      </div>

      {open && suggestions.length > 0 ? (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-20 left-0 right-0 mt-2 bg-app-surface border border-app-border rounded-2xl shadow-lg p-1 max-h-72 overflow-auto"
        >
          {suggestions.map((s, i) => {
            const on = i === activeIndex;
            return (
              <li
                key={s.suggestion_id}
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
      ) : null}
      {onFallbackChange && (limitMessage || lookupFailed) ? (
        <p className="mt-1 text-[13.5px] text-app-text-secondary">
          Type the full address, including city and state, then choose {submitLabel}.
        </p>
      ) : null}
    </div>
  );
}
