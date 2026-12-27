'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { crewDays, businesses } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { myHomesQuery } from '@/lib/myHomes';
import { Busy, Card, Choice, Field, Problem, TextArea, primaryButton, secondaryButton } from './parts';

const SERVICES = [['gutter_cleaning', 'Gutter cleaning'], ['leaf_cleanup', 'Leaf cleanup'], ['roof_moss', 'Roof moss'], ['window_washing', 'Window washing'], ['pressure_washing', 'Pressure washing'], ['holiday_lights', 'Holiday lights'], ['other', 'Something else']] as const;

/** "Ask for a day": of one crew (from its page, ?crew=<business id>), or of any. Nobody else hears who asked. */
export default function AskForDay() {
  const router = useRouter();
  const crewId = useSearchParams().get('crew');
  const [crewName, setCrewName] = useState<string | null>(null);
  const [service, setService] = useState<string>('gutter_cleaning');
  const [months, setMonths] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [homeId, setHomeId] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const { data: homes, isLoading } = useQuery(myHomesQuery());
  const list = homes?.homes ?? [];
  const chosen = homeId || list[0]?.id || '';
  useEffect(() => { if (crewId) businesses.getBusiness(crewId).then((r) => setCrewName(r.business?.name ?? null)).catch(() => {}); }, [crewId]);
  const choices = useMemo(() => Array.from({ length: 6 }, (_, i) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + i); return { key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, label: d.toLocaleString('en-US', { month: 'long' }) }; }), []);
  const send = async () => {
    setBusy(true);
    setProblem('');
    try {
      await crewDays.askForDay({ service, ...(crewId ? { business_id: crewId } : {}), home_id: chosen, months: months.length ? months : ['any'], ...(note.trim() ? { note: note.trim() } : {}) });
      router.push('/app/crew-days');
    } catch (error) { setProblem(apiError(error).message); setBusy(false); }
  };
  const mustSay = service === 'other';
  const who = crewId ? crewName ?? 'this crew' : 'a local crew';
  return (
    <div className="mx-auto max-w-xl space-y-5 px-4 py-6">
      <div><h1 className="text-2xl font-bold tracking-tight text-app-text">Ask {who} for a day</h1>
        <p className="mt-1 text-sm leading-5 text-app-text-secondary">One crew does several homes on one trip. If they say yes, you get an invitation to share. You don&apos;t chase replies or collect money, and nothing is booked until you accept a price.{!crewId && ' Local crews that do this work hear about your street, and the first to open a day answers you.'}</p></div>
      {!isLoading && list.length === 0 ? (
        <Card><p className="text-sm leading-5 text-app-text-strong">Add your home first, so the crew knows which street.</p><Link href="/app/homes" className={`${primaryButton} mt-3`}>Add my home</Link></Card>
      ) : (
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <fieldset className="grid gap-2 sm:grid-cols-2"><legend className="mb-1.5 text-sm font-semibold text-app-text">What kind of work?</legend>{SERVICES.map(([key, label]) => <Choice key={key} name="crew-day-service" checked={service === key} onChange={() => setService(key)} title={label} />)}</fieldset>
          {list.length > 1 && <fieldset className="space-y-2"><legend className="mb-1.5 text-sm font-semibold text-app-text">Which street?</legend>{list.map((home) => <Choice key={home.id} name="crew-day-ask-home" checked={chosen === home.id} onChange={() => setHomeId(home.id)} title={home.address} />)}</fieldset>}
          <fieldset><legend className="mb-1.5 text-sm font-semibold text-app-text">When? <span className="font-normal text-app-text-secondary">Leave empty for any time</span></legend><div className="flex flex-wrap gap-2">{choices.map((month) => {
            const on = months.includes(month.key);
            return <button key={month.key} type="button" aria-pressed={on} onClick={() => setMonths(on ? months.filter((k) => k !== month.key) : [...months, month.key])} className={`min-h-11 rounded-full border px-4 text-sm font-semibold ${on ? 'border-primary-600 bg-primary-600 text-white' : 'border-app-border-strong bg-app-surface text-app-text hover:bg-app-hover'}`}>{month.label}</button>;
          })}</div></fieldset>
          <Field label={mustSay ? 'What work do you need?' : 'Anything they should know? (optional)'} hint="They see your street and this note, not your name or house.">{(p) => <TextArea {...p} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          <Problem>{problem}</Problem>
          <button type="submit" className={primaryButton} disabled={busy || !chosen || (mustSay && !note.trim())}><Busy on={busy}>Ask for a day</Busy></button>
          <Link href="/app/crew-days" className={secondaryButton}>Not now</Link>
        </form>
      )}
    </div>
  );
}
