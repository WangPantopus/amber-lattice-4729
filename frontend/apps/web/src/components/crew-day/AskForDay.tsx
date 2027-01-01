'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { crewDays, businesses } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { myHomesQuery } from '@/lib/myHomes';
import HomeFit from './HomeFit';
import Months from './Months';
import UsualPrice from './UsualPrice';
import { Busy, Card, Choice, Field, Problem, TextArea, aboveFoot, besidePlus, footBar, primaryButton } from './parts';

const SERVICES = [['gutter_cleaning', 'Gutter cleaning'], ['leaf_cleanup', 'Leaf cleanup'], ['roof_moss', 'Roof moss'], ['window_washing', 'Window washing'], ['pressure_washing', 'Pressure washing'], ['holiday_lights', 'Holiday lights'], ['other', 'Something else']] as const;

/** "Ask for a day": of one crew (from its page, ?crew=<business id>), or of any. Nobody else hears who asked. */
export default function AskForDay() {
  const router = useRouter();
  const crewId = useSearchParams().get('crew');
  const [crewName, setCrewName] = useState<string | null>(null);
  const [service, setService] = useState<string>('gutter_cleaning');
  const [months, setMonths] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [fit, setFit] = useState<crewDays.CrewDayFit>({});
  const [neighbors, setNeighbors] = useState(false);
  const [only, setOnly] = useState(true);
  const [homeId, setHomeId] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const { data: homes, isLoading } = useQuery(myHomesQuery());
  const list = homes?.homes ?? [];
  const chosen = homeId || list[0]?.id || '';
  useEffect(() => { if (crewId) businesses.getBusiness(crewId).then((r) => setCrewName(r.business?.name ?? null)).catch(() => {}); }, [crewId]);
  const mustSay = service === 'other';
  /** Asked by name, unless its household lets any crew answer. */
  const named = crewId && only ? crewId : null;
  const send = async () => {
    setBusy(true);
    setProblem('');
    try {
      const { id } = await crewDays.askForDay({ service, ...(named ? { business_id: named } : {}), home_id: chosen, months: months.length ? months : ['any'], fit: { days: 'any', ...fit }, ...(!named && !mustSay ? { neighbors } : {}), ...(note.trim() ? { note: note.trim() } : {}) });
      // A server from before requests had a page of their own: the list says where it stands.
      const made = await crewDays.mine().then((now) => now.requests.find((one) => one.id === id)).catch(() => undefined);
      router.push(made && !made.steps ? '/app/crew-days' : `/app/crew-days?request=${id}`);
    } catch (error) { setProblem(apiError(error).message); setBusy(false); }
  };
  const who = named ? crewName ?? 'this crew' : 'a local crew';
  return (
    <div className="mx-auto max-w-xl space-y-5 px-4 py-6">
      <div><h1 className="text-2xl font-bold tracking-tight text-app-text">Ask {who} for a day</h1>
        <p className="mt-1 text-sm leading-5 text-app-text-secondary">One crew does several homes on one trip. If they say yes, you get an invitation to share. You don&apos;t chase replies or collect money, and nothing is booked until you accept a price.{!named && ' Local crews that do this work hear about your street and send offers you can compare.'}</p></div>
      {!isLoading && list.length === 0 ? (
        <Card><p className="text-sm leading-5 text-app-text-strong">Add your home first, so the crew knows which street.</p><Link href="/app/homes" className={`${primaryButton} mt-3`}>Add my home</Link></Card>
      ) : (
        <form className={`space-y-5 ${aboveFoot}`} onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <fieldset className="grid gap-2 sm:grid-cols-2"><legend className="mb-1.5 text-sm font-semibold text-app-text">What kind of work?</legend>{SERVICES.map(([key, label]) => <Choice key={key} name="crew-day-service" checked={service === key} onChange={() => { setService(key); setFit({ days: fit.days }); }} title={label} />)}</fieldset>
          {list.length > 1 && <fieldset className="space-y-2"><legend className="mb-1.5 text-sm font-semibold text-app-text">Which street?</legend>{list.map((home) => <Choice key={home.id} name="crew-day-ask-home" checked={chosen === home.id} onChange={() => setHomeId(home.id)} title={home.address} />)}</fieldset>}
          <HomeFit service={service} fit={fit} onFit={setFit} />
          {/* Under the home's questions: it is asked again with each answer, and would move the choices above it. */}
          <UsualPrice service={service} homeId={chosen} fit={fit} />
          <Months months={months} onMonths={setMonths} />
          {crewId && <fieldset className="space-y-2"><legend className="mb-1.5 text-sm font-semibold text-app-text">Who may answer?</legend>
            <Choice name="crew-day-who" checked={only} onChange={() => setOnly(true)} title={`Only ${crewName ?? 'this crew'}`} detail="They have 48 hours. After that you can ask other local crews too." />
            <Choice name="crew-day-who" checked={!only} onChange={() => setOnly(false)} title="Any local crew" detail="You compare what they offer." /></fieldset>}
          <Field label={mustSay ? 'What work do you need?' : 'Anything they should know? (optional)'} hint="They see your street and this note, not your name or house.">{(p) => <TextArea {...p} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          {!named && !mustSay && <Choice type="checkbox" checked={neighbors} onChange={() => setNeighbors(!neighbors)} title="Let neighbors see that a home nearby is interested" detail="Never your name, address or number. Several homes make a crew's trip worth it." />}
          <div className={`${footBar} ${besidePlus} space-y-2`}>
            <Problem>{problem}</Problem>
            <button type="submit" className={primaryButton} disabled={busy || !chosen || (mustSay && !note.trim())}><Busy on={busy}>Ask for a day</Busy></button>
            <p className="text-center text-[0.8125rem] leading-5 text-app-text-secondary">No card, no booking, no fee.</p>
          </div>
        </form>
      )}
    </div>
  );
}
