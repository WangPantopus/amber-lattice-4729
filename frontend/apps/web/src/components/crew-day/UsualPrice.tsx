'use client';

import { useQuery } from '@tanstack/react-query';
import { crewDays } from '@pantopus/api';
import { Card } from './parts';

/**
 * "What it usually costs here" (D33), for one kind of work and what a home answered: the server's range in its words, or "Prices pending" and no reason.
 * Nothing while it is asked, where it can't be read (a server from before it) or without a home. The two numbers are never worked with, and no words
 * here say what stands behind a range.
 */
export default function UsualPrice({ service, homeId, fit }: { service: string; homeId: string; fit: crewDays.CrewDayFit }) {
  // The days a home prefers change no price.
  const answers = { ...fit };
  delete answers.days;
  const { data } = useQuery({
    queryKey: ['crew-days', 'usual-price', service, homeId, answers],
    queryFn: () => crewDays.usualPrice({ service, home_id: homeId, fit: answers }),
    enabled: !!homeId,
    retry: false,
  });
  const usual = data?.usual;
  if (!usual && !data?.pending) return null;
  return (
    <Card title="What it usually costs here">
      {usual ? (
        <>
          <p className="text-2xl font-bold tracking-tight text-app-text">{usual.text}</p>
          <p className="text-sm leading-5 text-app-text-secondary">{usual.for_text}</p>
          <p className="mt-2 text-[0.8125rem] leading-5 text-app-text-secondary">{usual.from_text}</p>
        </>
      ) : (
        <p className="text-sm font-semibold leading-5 text-app-text-strong">{data?.pending?.title}</p>
      )}
    </Card>
  );
}
