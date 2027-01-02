'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarDays } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { dollars, aboutPrice, isEstimate } from './parts';

type Day = Awaited<ReturnType<typeof crewDays.forBusiness>>['days'][number];
/** Until when a day may stand here, as the server said. An older server says nothing. */
const endOf = (day: Day) => (day.until ? Date.parse(day.until) : Infinity);

/** On a crew's page: the open days it chose to be found by, and asking it for one. `canAsk`: it does work for people. */
export default function BusinessCrewDays({ businessId, canAsk }: { businessId: string; canAsk: boolean }) {
  // With whose they are: another crew's days never stand under this one's name.
  const [shown, setShown] = useState<{ of: string; days: Day[] }>({ of: businessId, days: [] });
  const days = shown.of === businessId ? shown.days : [];
  useEffect(() => {
    let [live, newest, misses] = [true, 0, 0];
    let stands: Day[] = [];
    let [over, next]: (ReturnType<typeof setTimeout> | undefined)[] = [];
    const inView = () => document.visibilityState === 'visible';
    /** What may still stand of this list. The time itself takes a day away, whatever a reading does. */
    const stand = (list: Day[]) => {
      stands = list.filter((day) => endOf(day) > Date.now());
      setShown({ of: businessId, days: stands });
      clearTimeout(over);
      const end = Math.min(...stands.map(endOf));
      if (Number.isFinite(end)) over = setTimeout(() => { const before = stands.length; stand(stands); if (stands.length < before && inView()) load(); }, Math.min(2 ** 31 - 1, Math.max(0, end - Date.now())));
    };
    const loadIn = (ms: number) => { clearTimeout(next); next = setTimeout(() => { if (inView()) load(); }, ms); };
    const soon = () => loadIn(Math.min(60_000, 5_000 * 2 ** misses++));
    // Only the newest reading may write. One that fails or hangs leaves what stands, and another follows.
    function load() {
      const mine = ++newest;
      loadIn(60_000);
      crewDays.forBusiness(businessId).then((r) => {
        if (!live || mine !== newest) return;
        stand(r.days);
        if (stands.length < r.days.length) { soon(); return; }
        misses = 0;
        clearTimeout(next);
      }).catch(() => { if (live && mine === newest) soon(); });
    }
    const back = () => { if (inView()) { stand(stands); load(); } };
    load();
    document.addEventListener('visibilitychange', back);
    return () => { live = false; clearTimeout(over); clearTimeout(next); document.removeEventListener('visibilitychange', back); };
  }, [businessId]);
  if (!days.length && !canAsk) return null;
  return (
    <div className="mt-3 space-y-1.5" data-testid="business-crew-days">
      {days.map((day) => (
        <Link key={day.code} href={`/crew-day/${day.code}`} className="flex items-center gap-2 rounded-lg bg-app-surface-sunken px-3 py-2 text-sm text-app-text hover:bg-app-hover"><CalendarDays className="h-4 w-4 flex-none text-app-business" aria-hidden />
          <span className="min-w-0"><span className="font-semibold">{day.title}, {day.city}</span> <span className="text-app-text-secondary">{day.date_text}{day.price_from?.price_cents ? (isEstimate(day.price_from) ? `. ${aboutPrice(day.price_from.price_cents, true)}` : `, from ${dollars(day.price_from.price_cents)}`) : ''}</span></span></Link>
      ))}
      {canAsk && <Link href={`/app/crew-days/ask?crew=${businessId}`} className="inline-block text-sm font-semibold text-app-link">Ask for a Crew Day on your street</Link>}
    </div>
  );
}
