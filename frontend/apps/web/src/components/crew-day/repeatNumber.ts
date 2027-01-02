import { useCallback, useEffect, useRef, useState } from 'react';
import { personOf } from './lostTap';
import { noAnswer } from './PayAgain';
import { apiError } from '@/components/money/money';

/** One press that tells homes something, as it is kept in this tab: its number, what it was about, whose it was, and how the day stood before it. */
interface Press<B> { id: string; about: string; at: number; person: string; /** No answer came. Not so after a CHANGED, which is one. */ unheard: boolean; before: B | null }
const KEY = 'pantopus.crew-day-press.';

/** Words as a short mark, so that what was written to the homes isn't kept in the browser. */
export function markOf(text: string) {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < text.length; i += 1) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  return `${text.length}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

/**
 * A number for a press that tells every home something. The server does a number only once, so a press whose answer got lost is pressed again with the same one.
 * It stays while the answer is missing, also over a reload, for this `place` (the press and its day) and this person only, and after a CHANGED. A success, any other refusal, other words or
 * minutes (`about`), `end`, and `minutes` after the last press without an answer end it: later the same can be meant to go out a second time.
 */
export function useRepeatNumber<B = null>(place: string, minutes: number) {
  const at = KEY + place;
  // Also here, where the browser keeps nothing.
  const kept = useRef<Press<B> | null>(null);
  const [shown, setShown] = useState<Press<B> | null>(null);
  const stands = useCallback((press: Press<B> | null) => (press && press.person === personOf(null) && Date.now() - press.at < minutes * 60_000 ? press : null), [minutes]);
  const read = useCallback((): Press<B> | null => {
    try {
      const press = JSON.parse(window.sessionStorage.getItem(at) ?? 'null') as Press<B> | null;
      if (press && typeof press.id === 'string' && typeof press.about === 'string' && typeof press.at === 'number' && typeof press.person === 'string') return stands(press);
    } catch { /* Nothing is kept there, or nobody can read it. */ }
    return stands(kept.current);
  }, [at, stands]);
  const keep = useCallback((press: Press<B> | null) => {
    kept.current = press;
    setShown(press);
    try { if (press) window.sessionStorage.setItem(at, JSON.stringify(press)); else window.sessionStorage.removeItem(at); } catch { /* This page still knows it. */ }
  }, [at]);
  useEffect(() => { kept.current = null; setShown(read()); }, [read]);
  const send = useCallback(async <T,>(about: string, call: (id: string) => Promise<T>, before: B | null = null): Promise<T> => {
    const was = read();
    // Written down before it goes out: a page that is loaded again meanwhile never hears the answer. How the day stood is from before the first press.
    const mine: Press<B> = was?.about === about ? { ...was, at: Date.now() } : { id: crypto.randomUUID(), about, at: Date.now(), person: personOf(null) ?? '', unheard: true, before };
    keep(mine);
    const still = () => read()?.id === mine.id;
    try {
      const answer = await call(mine.id);
      if (still()) keep(null);
      return answer;
    } catch (error) {
      if (still()) keep(noAnswer(error) ? { ...mine, at: Date.now(), unheard: true } : apiError(error).code === 'CHANGED' ? { ...mine, unheard: false } : null);
      throw error;
    }
  }, [read, keep]);
  const end = useCallback(() => keep(null), [keep]);
  return { send, end, /** The press that still has no answer. */ unheard: shown?.unheard ? stands(shown) : null };
}
