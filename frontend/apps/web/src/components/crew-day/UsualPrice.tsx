'use client';

import { useQuery } from '@tanstack/react-query';
import { crewDays } from '@pantopus/api';
import { Card } from './parts';

/**
 * "What it usually costs here" (D33), for one kind of work and what a home answered: the server's range in its words, or "Prices pending" and no reason.
 * Nothing while it is asked, where it can't be read (a server from before it) or without a home. The two numbers are never worked with, and no words
 * here say what stands behind a range.
 *
 * What it says depends on who asks and on what they are part of, and that can change while the form is open or before it is opened again. So nothing of it
 * is kept after the card goes, it is asked again on coming back to the tab and every half minute, and after a read that failed nothing is drawn.
 */
export default function UsualPrice({ service, homeId, fit }: { service: string; homeId: string; fit: crewDays.CrewDayFit }) {
  // The days a home prefers change no price.
  const answers = { ...fit };
  delete answers.days;
  const { data, isError } = useQuery({
    queryKey: ['crew-days', 'usual-price', service, homeId, answers],
    queryFn: () => crewDays.usualPrice({ service, home_id: homeId, fit: answers }),
    enabled: !!homeId,
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: 'always',
    refetchInterval: 30_000,
  });
  const read = isError ? undefined : data;
  const usual = read?.usual;
  if (!usual && !read?.pending) return null;
  return (
    <Card title="What it usually costs here">
      {usual ? (
        <>
          <p className="text-2xl font-bold tracking-tight text-app-text">{usual.text}</p>
          <p className="text-sm leading-5 text-app-text-secondary">{usual.for_text}</p>
          <p className="mt-2 text-[0.8125rem] leading-5 text-app-text-secondary">{usual.from_text}</p>
        </>
      ) : (
        <p className="text-sm font-semibold leading-5 text-app-text-strong">{read?.pending?.title}</p>
      )}
    </Card>
  );
}
