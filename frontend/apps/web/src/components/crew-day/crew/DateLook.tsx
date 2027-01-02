'use client';

import { useEffect, useState } from 'react';
import { Sun, Users, type LucideIcon } from 'lucide-react';
import { crewDays } from '@pantopus/api';

type Said = Pick<Awaited<ReturnType<typeof crewDays.crewJobs>>, 'daylight' | 'team'>;

function Line({ icon: Icon, caution, text }: { icon: LucideIcon; caution: boolean; text: string }) {
  return <p role="status" className={`flex gap-2 rounded-xl p-3 text-sm leading-5 text-app-text ${caution ? 'bg-app-warning-bg' : 'bg-app-surface-sunken'}`}><Icon className={`mt-0.5 h-4 w-4 flex-none ${caution ? 'text-app-warning' : 'text-app-text-secondary'}`} aria-hidden />{text}</p>;
}

/**
 * Daylight and the day's people for this date and these hours, in the server's words. It only tells: nothing is held or refused.
 * An answer shows only while the form still says what was asked about.
 */
export default function DateLook({ businessId, date, from, to, day = null, query }: { query?: crewDays.CrewJobQuery; businessId: string; date: string; from: string; to: string; /** The saved day being edited: its street, and who is on it. */ day?: string | null }) {
  const [start, end] = [from.slice(0, 5), to.slice(0, 5)];
  const key = JSON.stringify([businessId, date, start, end, day, query]);
  const [said, setSaid] = useState<(Said & { key: string }) | null>(null);
  useEffect(() => {
    if (!businessId || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !start || !end || start >= end) return undefined;
    let live = true;
    // Without an answer nothing is said here.
    crewDays.crewJobs(businessId, date, { ...query, day, start, end }).then((r) => { if (live) setSaid({ key, daylight: r.daylight, team: r.team }); }).catch(() => {});
    return () => { live = false; };
  }, [businessId, date, start, end, day, query, key]);
  if (said?.key !== key) return null;
  return (
    <>
      {said.daylight?.text && <Line icon={Sun} caution={said.daylight.fits === false} text={said.daylight.text} />}
      {said.team?.text && <Line icon={Users} caution={!said.team.free} text={said.team.text} />}
    </>
  );
}
