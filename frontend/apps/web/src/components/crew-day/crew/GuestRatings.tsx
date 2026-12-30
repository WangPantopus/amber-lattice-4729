'use client';

import { useEffect, useState } from 'react';
import { crewDays } from '@pantopus/api';
import { Card } from '../parts';

/** What guests without an account said of this crew: from three different ones on, in no order that says anything. Left out without an answer. */
export default function GuestRatings({ businessId }: { businessId: string }) {
  const [said, setSaid] = useState<crewDays.CrewDayGuestRatings | null>(null);
  useEffect(() => { let live = true; crewDays.guestRatings(businessId).then((r) => { if (live) setSaid(r); }).catch(() => {}); return () => { live = false; }; }, [businessId]);
  if (!said) return null;
  return (
    <Card title="Ratings from guests"><p className="text-sm leading-5 text-app-text-secondary">{said.ratings.length ? said.text : said.empty_text}</p>
      {said.ratings.length > 0 && <ul className="mt-3 divide-y divide-app-border">{said.ratings.map((one, i) => <li key={i} className="py-3 text-[0.9375rem] leading-6 text-app-text"><span aria-hidden>{'★'.repeat(one.stars)}{'☆'.repeat(5 - one.stars)}</span><span className="sr-only">{one.stars} of 5 stars</span>{one.changed && <span className="ml-2 text-sm text-app-text-secondary">Changed later</span>}{one.comment && <p className="whitespace-pre-wrap break-words text-sm leading-5 text-app-text-strong">“{one.comment}”</p>}</li>)}</ul>}
    </Card>
  );
}
