'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { Busy, Card, Field, Problem, TextInput, secondaryButton } from '../parts';

const homes = (n: number) => `${n} ${n === 1 ? 'home' : 'homes'}`;

/**
 * A crew's yes given before the homes are there, on one of its offers to a street's pool. What it means is in the server's words.
 * `onSay` and `onBack` ask the server and show its answer; what it refuses comes back here, beside the button that was pressed.
 */
export default function YesAhead({ businessId, ahead, busy, onSay, onBack }: { businessId: string; ahead: crewDays.CrewDayYesAhead; busy: string; onSay: (most: number, refused: (error: unknown) => void) => void; onBack: (refused: (error: unknown) => void) => void }) {
  const { least_homes: least, most_homes: most, given, can } = ahead;
  // What was typed belongs to the offer as it stood: another version starts at its own number again.
  const [typed, setTyped] = useState<{ version: string; value: string } | null>(null);
  const [wrong, setWrong] = useState('');
  const [problem, setProblem] = useState<{ text: string; calendar: boolean } | null>(null);
  const value = typed?.version === ahead.version ? typed.value : String(most);
  const clear = () => { setWrong(''); setProblem(null); };
  const refused = (error: unknown) => {
    const { code, message } = apiError(error);
    if (code === 'VALIDATION') setWrong(message);
    else setProblem({ text: message, calendar: code === 'NEEDS_CALENDAR' });
  };
  const say = () => {
    clear();
    const count = /^\d+$/.test(value.trim()) ? Number(value) : NaN;
    if (!(count >= least && count <= most)) { setWrong(least === most ? `Enter ${most}.` : `Enter ${least} to ${homes(most)}.`); return; }
    onSay(count, refused);
  };
  return (
    <Card title="Say yes now">
      {given && <p className="text-sm font-semibold leading-5 text-app-text">{given.by_name} said yes on {given.at_text}, for up to {homes(given.most_homes)}.</p>}
      <p className={`text-sm leading-5 ${given ? `mt-1 ${given.stands ? 'text-app-text-secondary' : 'font-medium text-app-text'}` : 'text-app-text-secondary'}`}>{ahead.text}</p>
      {can.say && (
        <form noValidate className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); say(); }}>
          <Field label="Up to how many homes?" error={wrong}>{(p) => <TextInput {...p} inputMode="numeric" autoComplete="off" maxLength={3} className="!w-24" value={value} disabled={Boolean(busy)} onChange={(e) => { setTyped({ version: ahead.version, value: e.target.value }); setWrong(''); }} />}</Field>
          <button type="submit" className={secondaryButton} disabled={Boolean(busy)}><Busy on={busy === 'ahead'}>Say yes now</Busy></button>
        </form>
      )}
      {can.take_back && <button type="button" className={`${secondaryButton} mt-4`} disabled={Boolean(busy)} onClick={() => { clear(); onBack(refused); }}><Busy on={busy === 'ahead-back'}>Take my yes back</Busy></button>}
      {problem && <div className="mt-3 space-y-2"><Problem>{problem.text}</Problem>{problem.calendar && <Link href={`/app/businesses/${businessId}/crew-days/calendar`} className={secondaryButton}>Your calendar</Link>}</div>}
    </Card>
  );
}
