import { useCallback, useRef } from 'react';
import { noAnswer } from './PayAgain';
import { apiError } from '@/components/money/money';

/**
 * A number for a press that tells every home something. The server does a number only once, so a press whose answer got lost is pressed again with the same one.
 * It stays while the answer is missing, and after a CHANGED. A success, any other refusal and other words or minutes (`about`) end it. Gone with the page.
 * `minutes`: after so long without an answer the number ends by itself, where the same words can be meant to go out a second time.
 */
export function useRepeatNumber(minutes?: number) {
  const kept = useRef<{ id: string; about: string; at: number } | null>(null);
  return useCallback(async <T,>(about: string, send: (id: string) => Promise<T>): Promise<T> => {
    const was = kept.current;
    const mine = was && was.about === about && (minutes === undefined || Date.now() - was.at < minutes * 60_000) ? was : { id: crypto.randomUUID(), about, at: Date.now() };
    kept.current = mine;
    try {
      const answer = await send(mine.id);
      if (kept.current === mine) kept.current = null;
      return answer;
    } catch (error) {
      if (kept.current === mine) {
        if (noAnswer(error)) mine.at = Date.now();
        else if (apiError(error).code !== 'CHANGED') kept.current = null;
      }
      throw error;
    }
  }, [minutes]);
}
