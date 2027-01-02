'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { crewDays } from '@pantopus/api';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { isPerson, personOf } from '@/components/crew-day/lostTap';
import { apiError } from '@/components/money/money';
import { Card, secondaryButton } from '@/components/crew-day/parts';

/** The service verifies the initiating person and the single-use authorization. Never keep the response in a link. */
export default function CalendarConnected() {
  const [outcome, setOutcome] = useState<{ text: string; href?: string } | null>(null);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const query = new URLSearchParams(window.location.search);
    window.history.replaceState(window.history.state, '', window.location.pathname);
    const state = query.get('state');
    const code = query.get('code');
    const person = personOf(null);
    if (!person || !state || !code || query.has('error')) {
      queueMicrotask(() => setOutcome({ text: 'Nothing was connected.' }));
      return;
    }
    crewDays.finishCrewCalendar({ state, code }).then((result) => {
      if (!isPerson(null, person) || !result.on || !result.business_id) { setOutcome({ text: 'Nothing was connected.' }); return; }
      setOutcome({
        text: result.return_to === 'app' ? 'Calendar connected. Return to Pantopus to see its status.' : 'Calendar connected.',
        href: result.can_edit ? `/app/businesses/${result.business_id}/crew-days/calendar` : businessTabHref(result.business_id, 'crew-days'),
      });
    }).catch((error) => {
      const { code: reason } = apiError(error);
      setOutcome({ text: reason === 'NOT_YOURS' ? 'Nothing was connected. Start again with the account that requested access.'
        : reason === 'EXPIRED' ? 'That request expired. Start again in Crew Days.' : 'We couldn’t confirm the connection. Check Crew Days before trying again.' });
    });
  }, []);
  return <div className="mx-auto max-w-lg p-4"><Card title="Crew Day calendar">
    <p role="status" className="text-sm text-app-text-secondary">{outcome?.text ?? 'Checking your calendar connection…'}</p>
    {outcome?.href && <Link className={secondaryButton + ' mt-4'} href={outcome.href}>Back to Crew Days</Link>}
  </Card></div>;
}
