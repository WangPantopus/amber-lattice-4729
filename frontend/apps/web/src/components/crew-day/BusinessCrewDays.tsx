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
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Until when what stands here holds, as the server said.
    let holds = Infinity;
    const again = (at: number) => { clearTimeout(timer); timer = setTimeout(load, Math.min(2 ** 31 - 1, Math.max(5_000, at - Date.now()))); };
    // The new list takes the old one's place in one step. A reading that fails leaves what stands, unless its time is over: then nothing old does.
    function load() {
      crewDays.forBusiness(businessId).then((r) => {
        if (!live) return;
        setDays(r.days);
        holds = Math.min(...r.days.map((day) => (day.until ? Date.parse(day.until) : Infinity)));
        if (Number.isFinite(holds)) again(holds); else clearTimeout(timer);
      }).catch(() => { if (!live) return; if (Date.now() >= holds) setDays([]); if (Number.isFinite(holds)) again(Date.now() < holds ? holds : Date.now() + 60_000); });
    }
    const back = () => { if (document.visibilityState === 'visible') load(); };
    load();
    document.addEventListener('visibilitychange', back);
    return () => { live = false; clearTimeout(timer); document.removeEventListener('visibilitychange', back); };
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
