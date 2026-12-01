'use client';

import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { ProfilePartSetting, ProfileShare, ProfileSharePart } from '@pantopus/api';
import Screen from './Screen';
import { card, overline } from './blocks';
import { GROUPS } from './parts';

// Board 15, "Who sees what" (SPEC phase 5): how far each part of the page travels, closest on the left. The server
// works out every distance from verified homes and never sends one; this screen only chooses settings.

/** Closest first, as the server's `choices` come. `members` is the older word for `world`. */
export const REACH_ORDER = ['connections', 'nearby', 'town', 'city', 'region', 'country', 'world', 'anyone'] as const;

export const REACH_WORD: Record<string, string> = {
  connections: 'Connections', nearby: 'Nearby', town: 'Town', city: 'City', region: 'Region', country: 'Country',
  world: 'World', members: 'World', anyone: 'Anyone with the link',
};

/** What each setting reaches, in words, for a screen reader and the share sheet. */
export const REACH_DETAIL: Record<string, string> = {
  connections: 'Your connections and the people you live with',
  nearby: 'People signed in within a mile of your home, and closer',
  town: 'People signed in within 5 miles, and closer',
  city: 'People signed in within 25 miles, and closer',
  region: 'People signed in within 150 miles, and closer',
  country: 'People signed in in your country, and closer',
  world: 'Everyone signed in to Pantopus',
  members: 'Everyone signed in to Pantopus',
  anyone: 'Anyone with your link, signed in or not',
};

/** A part's stored setting as a stop on the track (`members` is `world`). */
export const reachOf = (setting: string | null | undefined) => (setting === 'members' ? 'world' : String(setting || 'world'));

/** The stops a part may take: the server's `choices`, else every stop. */
export function choicesOf(part: ProfileSharePart): string[] {
  const list = Array.isArray(part.choices) && part.choices.length > 0 ? part.choices.map(String) : [...REACH_ORDER];
  return REACH_ORDER.filter((stop) => list.includes(stop));
}

/** The labels under the track (board 15): every stop, alternately above and below so they never run together. */
function Legend() {
  return (
    <div aria-hidden="true" className="relative pt-5 pb-6">
      <div className="grid grid-cols-8">
        {REACH_ORDER.map((stop, i) => (
          <div key={stop} className="relative flex flex-col items-center">
            {/* The end labels keep inside the card: the first starts at its dot's column, the last ends at its own. */}
            <span className={`absolute ${i % 2 === 0 ? '-top-5' : 'top-[1.125rem]'} ${i === 0 ? 'left-0' : i === REACH_ORDER.length - 1 ? 'right-0' : ''} whitespace-nowrap text-[0.6875rem] leading-4 font-semibold text-app-secondary`}>
              {stop === 'anyone' ? 'Link' : REACH_WORD[stop]}
            </span>
            <span className="w-3 h-3 rounded-full border-[1.5px] border-app-strong bg-surface" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** One part's track: a radio group of the stops it may take; the stops at or inside its setting are filled. */
function Track({ part, label, note, disabled, onPick }: {
  part: ProfileSharePart;
  label: string;
  /** A sentence under the track when something else keeps the part closer than its stop. */
  note?: ReactNode;
  disabled: boolean;
  onPick: (setting: string) => void;
}) {
  const id = useId();
  const choices = choicesOf(part);
  const current = reachOf(part.setting);
  const at = REACH_ORDER.indexOf(current as (typeof REACH_ORDER)[number]);
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const move = (event: KeyboardEvent<HTMLButtonElement>, stop: string) => {
    const i = choices.indexOf(stop);
    let next = -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = Math.min(choices.length - 1, i + 1);
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = Math.max(0, i - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = choices.length - 1;
    if (next < 0 || next === i) return;
    event.preventDefault();
    refs.current[next]?.focus();
    onPick(choices[next]);
  };
  return (
    <div className="px-4 py-3.5 flex flex-col gap-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <p id={`${id}-label`} className="text-[0.9375rem] leading-5 font-semibold text-app">{label}</p>
        <p className="shrink-0 text-[0.8125rem] leading-[1.125rem] font-semibold text-app-link">{REACH_WORD[current] ?? current}</p>
      </div>
      <div role="radiogroup" aria-labelledby={`${id}-label`} className="relative grid grid-cols-8 items-center">
        {/* The line through the filled stops. */}
        <span aria-hidden="true" className="absolute left-[6.25%] h-[2px] bg-[rgb(var(--app-text))]" style={{ width: `${Math.max(0, at) * 12.5}%` }} />
        {REACH_ORDER.map((stop, i) => {
          const allowed = choices.includes(stop);
          const filled = i <= at;
          if (!allowed) return <span key={stop} aria-hidden="true" />;
          const checked = stop === current;
          return (
            <button
              key={stop}
              ref={(el) => { refs.current[choices.indexOf(stop)] = el; }}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={`${REACH_WORD[stop]}: ${REACH_DETAIL[stop]}`}
              tabIndex={checked || (!choices.includes(current) && i === 0) ? 0 : -1}
              disabled={disabled}
              onClick={() => { if (!checked) onPick(stop); }}
              onKeyDown={(event) => move(event, stop)}
              className="relative z-[1] justify-self-center w-11 h-11 -my-2 flex items-center justify-center rounded-full disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--color-link)]"
            >
              <span className={`block rounded-full ${filled ? 'w-3.5 h-3.5 bg-[rgb(var(--app-text))]' : 'w-3.5 h-3.5 border-[1.5px] border-app-strong bg-surface'} ${checked ? 'ring-2 ring-offset-2 ring-offset-[rgb(var(--app-surface))] ring-[color:var(--color-link)]' : ''}`} />
            </button>
          );
        })}
      </div>
      {note ? <p className="text-xs leading-4 text-app-muted">{note}</p> : null}
    </div>
  );
}

/** "See your profile as" (board 15): the owner's preview at a distance. */
export const SEE_AS: Array<{ key: string; label: string; detail: string }> = [
  { key: 'world', label: 'Someone far away', detail: 'World' },
  { key: 'nearby', label: 'Someone nearby', detail: 'Nearby' },
  { key: 'connections', label: 'A connection', detail: 'Connections' },
];

/**
 * Who sees what (board 15): one track per part, closest on the left, farthest on the right; a pick saves at once.
 * `onPreview` opens Preview as at that distance (or as a connection).
 */
export default function WhoSeesWhat({ open, onClose, share, saving, onSet, onPreview, status, error }: {
  open: boolean;
  onClose: () => void;
  share: ProfileShare | null;
  saving: boolean;
  onSet: (part: ProfileSharePart, setting: ProfilePartSetting) => void;
  onPreview: ((audience: string) => void) | null;
  status: string;
  error: string;
}) {
  const byKey = new Map((share?.parts || []).map((p) => [p.key, p]));
  // The privacy setting "Who sees your city" wins over the City part's stop (as the share sheet says).
  const cityLimit = share?.city_limit;
  const cityNote = cityLimit && cityLimit !== 'anyone' ? (
    <>
      Your privacy settings keep your city {cityLimit === 'none' ? 'to you' : 'to connections'}, whatever you pick here.{' '}
      <Link href="/app/profile/settings/privacy" className="font-semibold text-app-link hover:underline">Change it</Link>
    </>
  ) : null;
  const rows = GROUPS.flatMap((group) => group.parts)
    .map((p) => ({ ...p, part: byKey.get(p.key) }))
    .filter((row) => row.part && (row.part.has_content || ['says', 'prompts', 'shelf', 'city', 'doors'].includes(row.key)));
  return (
    <Screen open={open} onClose={onClose} title="Who sees what" z="z-[60]">
      <div className="px-5 pt-5 pb-6 flex flex-col gap-4 max-w-xl mx-auto w-full">
        <div>
          <h3 className="text-[1.375rem] leading-7 font-bold tracking-[-0.01em] text-app">Choose how far each part travels</h3>
          <p className="mt-1 text-[0.9375rem] leading-[1.3125rem] text-app-secondary">
            Each part of your profile shows out to the distance you pick, and to everyone closer than that.
          </p>
        </div>
        <div className={`${card} px-4 pt-3 pb-3`}>
          <Legend />
          <p className="mt-1 text-center text-xs leading-4 text-app-muted">Closest on the left, farthest on the right</p>
        </div>
        <div className="sr-only" role="status" aria-live="polite">{status}</div>
        {error ? <p role="alert" className="text-[0.8125rem] leading-[1.125rem] text-app-error">{error}</p> : null}
        {rows.length > 0 ? (
          <section aria-label="Parts of your profile" className={`${card} overflow-hidden divide-y divide-app`}>
            {rows.map((row) => (
              <Track
                key={row.key}
                part={row.part!}
                label={row.label}
                note={row.key === 'city' ? cityNote : null}
                disabled={saving}
                onPick={(setting) => onSet(row.part!, setting as ProfilePartSetting)}
              />
            ))}
            <div className="px-4 py-3.5 flex items-baseline justify-between gap-3">
              <div>
                <p className="text-[0.9375rem] leading-5 font-semibold text-app">Phone and email</p>
                <p className="text-xs leading-4 text-app-muted">Never on a link. Connections only.</p>
              </div>
              <p className="shrink-0 text-[0.8125rem] leading-[1.125rem] font-semibold text-app-secondary">Connections</p>
            </div>
          </section>
        ) : null}
        {onPreview ? (
          <section aria-label="See your profile as" className={`${card} overflow-hidden`}>
            <h4 className={`${overline} px-4 pt-3.5 pb-0.5`}>See your profile as</h4>
            <ul className="divide-y divide-app">
              {SEE_AS.map((as) => (
                <li key={as.key}>
                  <button type="button" onClick={() => onPreview(as.key)} className="w-full flex items-center gap-3 px-4 py-3 min-h-[3.5rem] text-left hover-bg-app focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[color:var(--color-link)]">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[0.9375rem] leading-5 font-semibold text-app">{as.label}</span>
                      <span className="block text-xs leading-4 text-app-muted">{as.detail}</span>
                    </span>
                    <ChevronRight aria-hidden="true" className="w-[1.125rem] h-[1.125rem] shrink-0 text-app-muted" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <p className="rounded-2xl border border-sky-200 bg-sky-50 px-3.5 py-3 text-[0.8125rem] leading-[1.125rem] text-sky-900">
          Your address is never part of your profile, at any distance. Your city shows only to people who are signed in.
        </p>
      </div>
    </Screen>
  );
}
