'use client';

// "Negotiate for me" (drawings 23 and 24; contract 05, section 7): what Pantopus may do and never does, whole, above the
// button that allows it. The lists are the server's, for what is on the screen: they are read again a moment after a change,
// and only the reading that was shown can be turned on.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import type { deals } from '@pantopus/api';
import VerifyCard from '@/components/verify/VerifyCard';
import { Caption, Choice, Note } from './parts';

/** The pause in typing before the terms are read back: the routes have a limit of their own. */
const PAUSE_MS = 700;

export interface Allowed { allowed: string[]; never: string[]; others_see: string }
/** The same permission in the same words: nothing in it is new to whoever has just read it. */
export const samePermission = (a: Allowed | null, b: Allowed | null): boolean => !!a && !!b && JSON.stringify([a.allowed, a.never, a.others_see]) === JSON.stringify([b.allowed, b.never, b.others_see]);

function List({ lines, no = false, mark }: { lines: string[]; no?: boolean; mark?: (line: string) => boolean }) {
  const Icon = no ? X : Check;
  return (
    <ul className="space-y-1.5 px-1">
      {lines.map((line) => <li key={line} className={`flex items-start gap-2.5 text-[15px] leading-6 ${mark?.(line) ? '-mx-1 rounded-lg bg-amber-50 px-1 py-1.5 font-semibold text-app-warning' : 'text-app-text'}`} data-marked={mark?.(line) || undefined}><Icon aria-hidden className={`mt-0.5 h-5 w-5 shrink-0 ${no ? 'text-red-600' : 'text-app-success'}`} strokeWidth={2.5} /><span className="min-w-0 break-words">{line}</span></li>)}
    </ul>
  );
}

/** Whole and word for word, right before the button that allows it. `more`: what the server says beside what others see. */
export default function Permission({ words, more, ends, mark }: { words: Allowed; more?: (string | null | undefined)[]; /** Until when. */ ends?: string | null; /** A line that lets it say yes by itself stands out. */ mark?: (line: string) => boolean }) {
  return (
    <div className="space-y-3" data-testid="permission">
      <Caption>What you allow</Caption>
      <List lines={words.allowed} mark={mark} />
      <Caption>Never</Caption>
      <List lines={words.never} no />
      <Caption>What others see</Caption>
      <Note testId="permission.others">{[words.others_see, ...(more ?? [])].filter(Boolean).join(' ')}</Note>
      {ends ? <Note testId="permission.ends">{ends}</Note> : null}
    </div>
  );
}

/** The ways to be helped, and exactly one of them chosen. One that isn't offered is there only with its reason, in gray. */
export function Levels({ id, levels, value, onChange, verify }: { /** Where somebody who has to be verified first comes back to. */ verify?: { back: string; onLeave?: () => void }; id: string; levels: deals.LevelChoice[]; value: deals.Level; onChange: (level: deals.Level) => void }) {
  // One that needs both people verified has a way to get there in its place, and is no choice yet.
  const first = verify ? levels.filter((level) => !level.offered && level.blocked?.needs?.length) : [];
  const shown = levels.filter((level) => (level.offered || level.why) && !first.includes(level));
  return (
    <>
    <div role="radiogroup" aria-labelledby={id} className="space-y-2.5" data-testid="levels">
      {shown.map((level) => <Choice key={level.id} type="radio" name={`${id}-level`} on={value === level.id} disabled={!level.offered} title={level.title} line={level.offered ? value === level.id && level.also ? <>{level.line} <span className="block">{level.also}</span></> : level.line : level.why} onChange={() => onChange(level.id as deals.Level)} testId={`level.${level.id}`} />)}
    </div>
    {first.map((level) => <VerifyCard key={level.id} title={level.title} blocked={level.blocked as deals.Blocked} chosen={value === level.id} back={verify?.back ?? ''} onLeave={verify?.onLeave} />)}
    </>
  );
}

/**
 * The terms as the server reads them, a moment after the last change. `key`: what is on the screen, null while there is
 * nothing to read. `settled`: the reading is of exactly that.
 */
/** Its own time to be read again when somebody comes back to the page: a preference may have been forgotten on another device. */
const AWAY_MS = 10_000;
export function useReadBack<T>(key: string | null, read: () => Promise<T>): { read: T | null; settled: boolean; error: unknown; again: () => void } {
  const [now, setNow] = useState<{ key: string; read: T } | null>(null);
  const [failed, setFailed] = useState<{ key: string; error: unknown } | null>(null);
  const [round, setRound] = useState(0);
  const latest = useRef(read);
  useEffect(() => { latest.current = read; });
  const first = useRef(true);
  useEffect(() => {
    if (!key) return undefined;
    let current = true;
    const timer = setTimeout(() => {
      first.current = false;
      latest.current().then((next) => { if (current) { setNow({ key, read: next }); setFailed(null); } }, (error) => { if (current) setFailed({ key, error }); });
    }, first.current ? 0 : PAUSE_MS);
    return () => { current = false; clearTimeout(timer); };
  }, [key, round]);
  const at = useRef(0);
  useEffect(() => { if (now) at.current = Date.now(); }, [now]);
  useEffect(() => {
    const back = () => { if (!document.hidden && at.current && Date.now() - at.current > AWAY_MS) setRound((n) => n + 1); };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    return () => { document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back); };
  }, []);
  // What was read before is about other terms: when these can't be read, that is what is said, not the older lists.
  const error = failed && failed.key === key ? failed.error : null;
  return { read: key && !error ? now?.read ?? null : null, settled: !!key && !error && now?.key === key, error, again: useCallback(() => { setFailed(null); setRound((n) => n + 1); }, []) };
}
