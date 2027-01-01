'use client';

import { useState } from 'react';
import type { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { Choice, Problem } from './parts';

/** "Remind me next season", and when. One reminder for this visit, off until the home turns it on; nothing is ever booked. */
export default function SeasonReminder({ reminder, onChange }: { reminder: crewDays.CrewDayReminder; /** Saves it; the page shows what the server then says. */ onChange: (on: boolean, months: number) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const save = async (on: boolean, months: number) => {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try { await onChange(on, months); } catch (error) { setProblem(`${on ? "This wasn't kept." : "The reminder isn't stopped yet."} ${apiError(error).message}`); }
    setBusy(false);
  };
  return (
    <div className="space-y-2">
      <Choice type="checkbox" checked={reminder.on} onChange={() => void save(!reminder.on, reminder.months)} title="Remind me next season" detail={reminder.text} />
      {reminder.on && (
        <fieldset className="space-y-2 pl-4"><legend className="sr-only">When should we remind you?</legend>
          {reminder.choices.map((choice) => <Choice key={choice.months} name="crew-day-remind-in" checked={reminder.months === choice.months} onChange={() => void save(true, choice.months)} title={choice.label} detail={choice.text} />)}
        </fieldset>
      )}
      <Problem>{problem}</Problem>
    </div>
  );
}
