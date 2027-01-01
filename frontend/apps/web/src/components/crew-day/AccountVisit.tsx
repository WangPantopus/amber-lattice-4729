'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import VisitPage from './Visit';
import { quietButton, secondaryButton } from './parts';

/** Another visit is another page: nothing of the one before stays while it is read, and a late answer for that one finds nobody. */
export default function AccountVisit({ id }: { id: string }) {
  return <OneVisit key={id} id={id} />;
}

/** A signed-in household's visit. */
function OneVisit({ id }: { id: string }) {
  const [visit, setVisit] = useState<crewDays.CrewDayVisit | null>(null);
  const [problem, setProblem] = useState('');
  const load = useCallback(() => { setProblem(''); crewDays.readVisit(id).then((r) => setVisit(r.booking)).catch((error) => setProblem(apiError(error).message)); }, [id]);
  useEffect(load, [load]);
  return (
    <div>
      <div className="mx-auto max-w-5xl px-4 pt-4"><Link href="/app/crew-days" className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Your Crew Days</Link></div>
      {visit ? <VisitPage first={visit} who={null} /> : <div className="mx-auto max-w-sm space-y-4 px-4 py-16 text-center">{problem ? <><p role="alert" className="text-sm text-app-text">{problem}</p><button type="button" className={secondaryButton} onClick={load}>Try again</button></> : <p role="status" className="text-sm text-app-text-secondary">Opening your visit…</p>}</div>}
    </div>
  );
}
