'use client';

import { useEffect, useState } from 'react';
import { crewDays } from '@pantopus/api';
import { NearbyRow, VisitRow } from './MyCrewDays';
import { quietButton } from './parts';

/** On Today: a visit that needs this person or is close, else one day coming to their street, which they can wave away for good. */
export default function TodayCrewDays() {
  const [today, setToday] = useState<Awaited<ReturnType<typeof crewDays.today>> | null>(null);
  useEffect(() => { crewDays.today().then(setToday).catch(() => {}); }, []);
  if (!today || (!today.visits.length && !today.nearby.length)) return null;
  const [day] = today.nearby;
  return (
    <section aria-label="Crew Days" className="mb-4 space-y-2" data-testid="today-crew-days">
      {today.visits.map((visit) => <VisitRow key={visit.id} visit={visit} />)}
      {day && <div><p className="mb-1.5 px-1 text-sm font-semibold text-app-text-secondary">Coming to your street</p><NearbyRow day={day} />
        <button type="button" className={quietButton} onClick={() => { setToday({ ...today, nearby: [] }); void crewDays.dismiss(day.id).catch(() => {}); }}>Not for me</button></div>}
    </section>
  );
}
