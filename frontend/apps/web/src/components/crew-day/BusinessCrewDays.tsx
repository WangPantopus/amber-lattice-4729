'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarDays } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { dollars } from './parts';

/** On a crew's page: the open days it chose to be found by, and asking it for one. `canAsk`: it does work for people. */
export default function BusinessCrewDays({ businessId, canAsk }: { businessId: string; canAsk: boolean }) {
  const [days, setDays] = useState<Awaited<ReturnType<typeof crewDays.forBusiness>>['days']>([]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // What the server says holds until a time it names: by then it is read again, and until that answers nothing old stands here.
    const load = () => { clearTimeout(timer); crewDays.forBusiness(businessId).then((r) => { setDays(r.days); const ends = r.days.flatMap((day) => (day.until ? [Date.parse(day.until)] : [])); if (ends.length) timer = setTimeout(() => { setDays([]); load(); }, Math.max(60_000, Math.min(...ends) - Date.now())); }).catch(() => setDays([])); };
    const back = () => { if (document.visibilityState === 'visible') load(); };
    load();
    document.addEventListener('visibilitychange', back);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', back); };
  }, [businessId]);
  if (!days.length && !canAsk) return null;
  return (
    <div className="mt-3 space-y-1.5" data-testid="business-crew-days">
      {days.map((day) => (
        <Link key={day.code} href={`/crew-day/${day.code}`} className="flex items-center gap-2 rounded-lg bg-app-surface-sunken px-3 py-2 text-sm text-app-text hover:bg-app-hover"><CalendarDays className="h-4 w-4 flex-none text-app-business" aria-hidden />
          <span className="min-w-0"><span className="font-semibold">{day.title}, {day.city}</span> <span className="text-app-text-secondary">{day.date_text}{day.price_from?.price_cents ? `, from ${dollars(day.price_from.price_cents)}` : ''}</span></span></Link>
      ))}
      {canAsk && <Link href={`/app/crew-days/ask?crew=${businessId}`} className="inline-block text-sm font-semibold text-app-link">Ask for a Crew Day on your street</Link>}
    </div>
  );
}
