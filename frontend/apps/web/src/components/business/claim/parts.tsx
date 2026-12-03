'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Clock, Info, List, MapPin, ShieldCheck, Sparkles, Globe } from 'lucide-react';
import { checkedOnText } from './claimApi';

// Small pieces the claim screens share. They keep the create wizard's look: violet for the business, app surfaces
// and borders, plain sentences.

const RECORD_SOURCES = new Set([
  'wa_lni_contractor', 'or_ccb', 'irs_eo_bmf', 'nppes', 'fmcsa', 'or_sos', 'ny_dos', 'co_sos', 'ct_sos', 'fl_sunbiz',
  'wa_doh_health', 'wa_del_childcare', 'wa_lcb_liquor',
]);

type BadgeTone = 'record' | 'listing' | 'map' | 'website' | 'draft' | 'owner';

export function badgeToneFor(source: string | null | undefined): BadgeTone {
  if (!source) return 'owner';
  if (source === 'public_record' || RECORD_SOURCES.has(source)) return 'record';
  if (source === 'map_place' || source === 'osm') return 'map';
  if (source === 'website') return 'website';
  if (source === 'website_ai_draft') return 'draft';
  return 'listing';
}

/** Where a fact came from: "Public record · Washington L&I", "Business listing", "On the map", "Your website". */
export function SourceBadge({ source, label, date, className = '' }: {
  source: string | null | undefined;
  label: string;
  date?: string | null;
  className?: string;
}) {
  const tone = badgeToneFor(source);
  const when = checkedOnText(date);
  const Icon = tone === 'record' ? ShieldCheck : tone === 'map' ? MapPin : tone === 'website' ? Globe : tone === 'draft' ? Sparkles : List;
  const text = tone === 'record' && source === 'public_record' ? `Public record · ${label}` : label;
  return (
    <span
      className={`inline-flex max-w-full items-start gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${
        tone === 'record' ? 'bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300'
          : tone === 'draft' ? 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'
            : 'bg-app-surface-sunken text-app-text-secondary'
      } ${className}`}
      data-testid="claim-source-badge"
    >
      <Icon className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{text}{when ? ` · ${tone === 'website' || tone === 'draft' ? 'read' : 'checked'} ${when}` : ''}</span>
    </span>
  );
}

/** One plain sentence where a step can't go on, with what to do next under it. */
export function Notice({ tone, children, action, testId }: {
  tone: 'info' | 'warn' | 'error' | 'success';
  children: ReactNode;
  action?: ReactNode;
  testId?: string;
}) {
  const Icon = tone === 'error' ? AlertCircle : tone === 'warn' ? Clock : tone === 'success' ? CheckCircle2 : Info;
  const box = tone === 'error'
    ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200'
    : tone === 'warn'
      ? 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200'
      : tone === 'success'
        ? 'border-green-200 bg-green-50 text-green-900 dark:border-green-500/30 dark:bg-green-500/10 dark:text-green-200'
        : 'border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200';
  return (
    <div className={`rounded-lg border px-3 py-2.5 text-sm ${box}`} role={tone === 'error' ? 'alert' : 'status'} data-testid={testId}>
      <div className="flex gap-2">
        <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">{children}</div>
      </div>
      {action && <div className="mt-2.5 flex flex-wrap gap-2 pl-6">{action}</div>}
    </div>
  );
}

export function PrimaryButton({ children, onClick, disabled, testId, type = 'button' }: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  testId?: string;
  type?: 'button' | 'submit';
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      className="px-4 py-2 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 disabled:opacity-50"
    >
      {children}
    </button>
  );
}

export function SecondaryButton({ children, onClick, disabled, testId }: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      className="px-4 py-2 rounded-lg border border-app-border text-sm font-medium text-app-text-strong hover:bg-app-hover disabled:opacity-50"
    >
      {children}
    </button>
  );
}

export function TextButton({ children, onClick, disabled, testId }: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      className="text-sm font-medium text-violet-700 hover:text-violet-800 hover:underline disabled:opacity-50 dark:text-violet-300"
    >
      {children}
    </button>
  );
}

/**
 * Six boxes for a six-digit code. A digit typed in a box takes that box (over what was there) and moves on; a paste
 * fills from the first box. The code is sent by itself only when the last empty box is filled, never by retyping a
 * code that was already complete (a wrong code stays in the boxes, so the owner can fix one digit).
 */
export function CodeBoxes({ value, onChange, invalid, disabled, onComplete }: {
  value: string;
  onChange: (code: string) => void;
  invalid?: boolean;
  disabled?: boolean;
  onComplete?: (code: string) => void;
}) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  useEffect(() => {
    if (!disabled) refs.current[Math.min(value.length, 5)]?.focus();
    // Focus follows the code only when it is cleared or first shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled, value === '']);

  const put = (at: number, digits: string) => {
    if (!digits) return;
    const start = Math.min(at, value.length);
    const chars = value.split('');
    for (let k = 0; k < digits.length && start + k < 6; k += 1) chars[start + k] = digits[k];
    const next = chars.join('').slice(0, 6);
    onChange(next);
    if (value.length < 6 && next.length === 6) onComplete?.(next);
    refs.current[Math.min(start + digits.length, 5)]?.focus();
  };

  return (
    <div className="flex gap-2 sm:gap-3" role="group" aria-label="Six-digit code" data-testid="claim-code-boxes">
      {Array.from({ length: 6 }, (_, i) => (
        <input
          key={i}
          ref={(el) => { refs.current[i] = el; }}
          value={value[i] || ''}
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          aria-label={`Digit ${i + 1}`}
          disabled={disabled}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            const typed = e.target.value.replace(/\D/g, '');
            // A box that already held a digit reports both; the new one is the one that isn't the old.
            const old = value[i] || '';
            const fresh = typed.length > 1 && old && typed.startsWith(old) ? typed.slice(old.length) : typed;
            put(i, fresh.length > 6 ? fresh.slice(0, 6) : fresh);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace') {
              e.preventDefault();
              const cut = value[i] ? i : Math.max(0, i - 1);
              onChange(value.slice(0, cut));
              refs.current[cut]?.focus();
            }
          }}
          onPaste={(e) => {
            e.preventDefault();
            const digits = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
            if (digits.length === 6) {
              onChange(digits);
              onComplete?.(digits);
            } else put(i, digits);
          }}
          className={`h-12 w-10 sm:h-14 sm:w-12 rounded-lg border bg-app-surface text-center text-xl font-semibold text-app-text focus:outline-none focus:ring-2 ${
            invalid ? 'border-red-500 text-red-700 focus:ring-red-400' : 'border-app-border focus:border-violet-500 focus:ring-violet-500'
          }`}
        />
      ))}
    </div>
  );
}

/** Seconds left until a resend is allowed; restarts when `key` changes. */
export function useCountdown(seconds: number | null | undefined, key: unknown): number {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    const until = seconds && seconds > 0 ? Date.now() + seconds * 1000 : 0;
    const tick = () => setLeft(Math.max(0, Math.ceil((until - Date.now()) / 1000)));
    tick();
    if (!until) return undefined;
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [seconds, key]);
  return left;
}

export function mmss(total: number): string {
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** When a resend opens: "in 0:42", "in 3 hours", "in 5 days". */
export function waitText(seconds: number): string {
  if (seconds < 3600) return `in ${mmss(seconds)}`;
  if (seconds < 48 * 3600) return `in ${Math.ceil(seconds / 3600)} hours`;
  return `in ${Math.ceil(seconds / 86400)} days`;
}

/** What the owner typed as a website, as the full URL the server takes ("example.com" → "https://example.com"). */
export function websiteUrl(text: string): string {
  const t = text.trim();
  if (!t) return '';
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}
