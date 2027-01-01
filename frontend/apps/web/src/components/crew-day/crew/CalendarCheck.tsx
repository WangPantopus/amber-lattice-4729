'use client';

import { useEffect, useRef, useState } from 'react';
import type { crewDays } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { apiError } from '@/components/money/money';
import { isPerson, personOf } from '../lostTap';
import { Choice, crewButton, secondaryButton } from '../parts';

type Review = {
  subject: string;
  text: string;
  tick: string;
  calendars: { id: string; name: string; read_text: string }[];
};

function Question({ review, answer }: { review: Review; answer: (yes: boolean) => void }) {
  const [checked, setChecked] = useState(false);
  return <BottomSheet open title="Check your calendar" onClose={() => answer(false)} overTable>
    <div className="space-y-4 pb-4">
      <p className="text-sm leading-5 text-app-text">{review.text}</p>
      <ul className="space-y-2 text-sm text-app-text-secondary">
        {review.calendars.map((one) => <li key={one.id}>{one.name} · {one.read_text}</li>)}
      </ul>
      <Choice crew type="checkbox" title={review.tick} checked={checked} onChange={() => setChecked(!checked)} />
      <button type="button" className={crewButton} disabled={!checked} onClick={() => answer(true)}>Continue</button>
      <button type="button" className={secondaryButton} onClick={() => answer(false)}>Go back</button>
    </div>
  </BottomSheet>;
}

/** One confirmation belongs to one refused request. It never lives on a draft or a later date. */
export function useCalendarCheck(subject: string) {
  const [review, setReview] = useState<Review | null>(null);
  const pending = useRef<((yes: boolean) => void) | null>(null);
  const current = useRef<AbortController | null>(null);
  useEffect(() => {
    const scope = new AbortController();
    current.current = scope;
    return () => {
      scope.abort();
      pending.current?.(false);
      pending.current = null;
    };
  }, [subject]);
  const answer = (yes: boolean) => {
    pending.current?.(yes);
    pending.current = null;
    setReview(null);
  };
  const check = async <T,>(write: (checked: crewDays.CrewCalendarCheck) => Promise<T>): Promise<T> => {
    const scope = current.current;
    const person = personOf(null);
    // A saved form cannot supply an acknowledgement. Absent checks are omitted in JSON.
    try { return await write({ calendar_checked: undefined }); }
    catch (error) {
      const { code, message } = apiError(error);
      const data = (error as { data?: { tick_text?: string; calendars?: Review['calendars'] } })?.data;
      if ((code !== 'CALENDAR_STALE' && code !== 'CALENDAR_SAME') || !data?.tick_text || !Array.isArray(data.calendars)
        || !data.calendars.length || !scope || scope.signal.aborted || pending.current || !isPerson(null, person)) throw error;
      setReview({ subject, text: message, tick: data.tick_text, calendars: data.calendars });
      const agreed = await new Promise<boolean>((resolve) => { pending.current = resolve; });
      if (!agreed || scope.signal.aborted || !isPerson(null, person)) throw error;
      return write({ calendar_checked: true });
    }
  };
  return { check, prompt: review?.subject === subject ? <Question review={review} answer={answer} /> : null };
}
