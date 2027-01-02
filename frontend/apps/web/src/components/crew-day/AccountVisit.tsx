'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import VisitPage from './Visit';
import { personOf } from './lostTap';
import { quietButton, secondaryButton } from './parts';

/** Another visit is another page: nothing of the one before stays while it is read, and a late answer for that one finds nobody. */
export default function AccountVisit({ id }: { id: string }) {
  const [session, setSession] = useState(() => personOf(null));
  const changed = useCallback(() => setSession(personOf(null)), []);
  useEffect(() => {
    window.addEventListener('storage', changed);
    window.addEventListener('focus', changed);
    document.addEventListener('visibilitychange', changed);
    return () => {
      window.removeEventListener('storage', changed);
      window.removeEventListener('focus', changed);
      document.removeEventListener('visibilitychange', changed);
    };
  }, [changed]);
  return <OneVisit key={`${id}:${session}`} id={id} onChanged={changed} />;
}

/** A signed-in household's visit. */
function OneVisit({ id, onChanged }: { id: string; onChanged: () => void }) {
  const [message, setMessage] = useState('');
  const [visit, setVisit] = useState<crewDays.CrewDayVisit | null>(null);
  const [problem, setProblem] = useState('');
  const [round, setRound] = useState(0);
  const load = () => {
    setVisit(null);
    setProblem('');
    setRound((value) => value + 1);
  };
  useEffect(() => {
    let live = true;
    const actor = personOf(null);
    crewDays.readVisit(id).then(({ booking }) => {
      if (!live) return;
      if (actor === personOf(null)) setVisit(booking);
      else onChanged();
    }).catch((error) => {
      if (!live) return;
      if (actor === personOf(null)) setProblem(apiError(error).message);
      else onChanged();
    });
    return () => { live = false; };
  }, [id, round, onChanged]);
  return (
    <div>
      <div className="mx-auto max-w-5xl px-4 pt-4"><Link href="/app/crew-days" className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Your Crew Days</Link></div>
      {visit && message && <p role="alert" className="mx-auto max-w-5xl px-4 text-sm text-app-text">{message}</p>}
      {visit ? <VisitPage first={visit} who={null} onReload={(why) => { onChanged(); setMessage(why); load(); }} /> : <div className="mx-auto max-w-sm space-y-4 px-4 py-16 text-center">{problem ? <><p role="alert" className="text-sm text-app-text">{problem}</p><button type="button" className={secondaryButton} onClick={load}>Try again</button></> : <p role="status" className="text-sm text-app-text-secondary">Opening your visit…</p>}</div>}
    </div>
  );
}
