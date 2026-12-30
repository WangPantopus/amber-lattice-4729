'use client';

import { useState } from 'react';
import { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { Busy, Card, Choice, Field, Problem, TextInput, secondaryButton } from '../parts';

/** Whether homes may join on the day itself, and how many minutes the crew keeps for itself after each. Off until the crew turns it on, for this date alone. */
export default function WalkUps({ day, onDay }: { day: crewDays.CrewDayDetail & { walk_ups: crewDays.CrewDayWalkUps }; onDay: (day: crewDays.CrewDayDetail) => void }) {
  const { on, spare_minutes: spare, title, text, why } = day.walk_ups;
  const [busy, setBusy] = useState<'' | 'switch' | 'spare'>('');
  const [problem, setProblem] = useState('');
  const [minutes, setMinutes] = useState(String(spare));
  const save = async (next: boolean, kept: number, what: 'switch' | 'spare') => {
    if (busy) return;
    setBusy(what);
    setProblem('');
    try {
      const { crew_day: saved } = await crewDays.setWalkUps(day.id, { on: next, spare_minutes: kept });
      setMinutes(String(saved.walk_ups?.spare_minutes ?? kept));
      onDay(saved);
    } catch (error) { setProblem(apiError(error).message); }
    setBusy('');
  };
  const typed = /^\d{1,3}$/.test(minutes.trim()) ? Number(minutes) : null;
  return (
    <Card title={title}>
      <div className="space-y-4">
        <Choice type="checkbox" checked={on} crew disabled={Boolean(busy) || Boolean(why && !on)} onChange={() => void save(!on, spare, 'switch')} title="Let homes join on the day" detail={text} />
        {why && <p className="text-sm font-medium leading-5 text-app-text">{why}{!day.minutes_per_home && ' It\'s under Edit.'}</p>}
        {on && !why && (
          <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (typed === null) setProblem('Enter minutes as a number, like 15.'); else void save(true, typed, 'spare'); }}>
            <Field label="Minutes to keep spare" hint={`Added to the ${day.minutes_per_home ?? ''} minutes a home takes, before one more can join.`}>{(p) => (
              <div className="flex gap-2"><TextInput {...p} inputMode="numeric" className="!w-24" maxLength={3} value={minutes} disabled={Boolean(busy)} onChange={(e) => setMinutes(e.target.value)} />
                <button type="submit" className={`${secondaryButton} !w-auto`} disabled={Boolean(busy) || typed === spare}><Busy on={busy === 'spare'}>Save</Busy></button></div>)}</Field>
          </form>
        )}
        <Problem>{problem}</Problem>
      </div>
    </Card>
  );
}
