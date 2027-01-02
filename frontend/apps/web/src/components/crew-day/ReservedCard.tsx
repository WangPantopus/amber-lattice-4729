'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Star } from 'lucide-react';
import type { crewDays } from '@pantopus/api';
import { Includes, type Scope } from './Reserve';
import BottomSheet from '@/components/ui/BottomSheet';
import { Busy, Card, Chip, Problem, StateCard, When, dollars, primaryButton, quietButton, secondaryButton } from './parts';

/** What this home reserved before a crew said yes, in every state. Every sentence about where it stands is the server's. */
export default function ReservedCard({ mine, homeLabel, scopes, waits = false, busy, problem, onChange, onLeave }: { mine: crewDays.CrewDayReserved; homeLabel: string | null; /** What each offer includes, from the street's own page. */ scopes: Scope[]; /** A change whose answer got lost: it is cleared up first. */ waits?: boolean; busy: boolean; problem: string; onChange: () => void; onLeave: () => Promise<boolean> }) {
  const [leaving, setLeaving] = useState(false);
  const waiting = mine.status === 'open' || mine.status === 'assigned';
  return (
    <section className="space-y-4" aria-label="Your reservation">
      {mine.last_text && <p className="rounded-xl bg-app-surface-sunken p-3 text-sm leading-5 text-app-text">{mine.last_text}</p>}
      <StateCard tone={mine.tone ?? 'info'} title={mine.title} body={mine.text} deadline={mine.answer_by_text ?? null}>
        {mine.booking_id && <Link href={`/app/crew-days/bookings/${mine.booking_id}`} className={`${primaryButton} mt-2`}>{mine.tone === 'warn' ? 'Fix my card' : 'Open my visit'}</Link>}</StateCard>
      {mine.alternatives.length > 0 && mine.status !== 'visit' && (
        <Card title="What you agreed to">{homeLabel && <p className="mb-3 text-sm leading-5 text-app-text-secondary">For {homeLabel}</p>}<ul className="divide-y divide-app-border-subtle">{mine.alternatives.map((one) => (
          <li key={one.offer_id} className={`space-y-1 py-3 first:pt-0 last:pb-0 ${one.state === 'over' ? 'text-app-text-secondary' : ''}`}>
            <div className="flex items-baseline justify-between gap-3"><p className="min-w-0 font-semibold leading-6 text-app-text">{one.crew_name}{one.first && mine.alternatives.length > 1 && <Star className="ml-1.5 inline h-4 w-4 fill-current align-[-2px] text-app-link" aria-label="My first choice" />}</p><span className="flex-none text-sm font-semibold tabular-nums text-app-text">{dollars(one.price_cents)}</span></div>
            <When>{one.when_text}</When>
            {one.work_text && <p className="text-sm leading-5 text-app-text-secondary">{one.work_text}{one.price_convention !== 'tax_added' && (one.tax_cents ?? 0) > 0 ? ', including tax' : ''}</p>}
            {one.state_text && <Chip tone={one.state === 'chosen' ? 'info' : 'neutral'}>{one.state_text}</Chip>}
            <details className="text-sm leading-5"><summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-app-link">The work and the words you agreed to</summary><div className="space-y-3 pt-1"><Includes scope={scopes.find((scope) => scope.id === one.offer_id)} rain={one.rain_text} /><p className="text-app-text-strong">{one.consent_text}</p></div></details>
          </li>))}</ul></Card>
      )}
      {waiting && <div className="space-y-1 px-1 text-sm leading-5 text-app-text-strong">{mine.card && <p>Card: {mine.card.label}.{!waits && ' Nothing is held yet.'}</p>}{mine.ends_text && <p>{mine.ends_text}</p>}</div>}
      {!waits && (mine.can.change || mine.can.leave) && <div className="space-y-2">{mine.can.change && <button type="button" className={secondaryButton} disabled={busy} onClick={onChange}>{mine.can.renew ? 'Keep or change my reservation' : 'Change my reservation'}</button>}{mine.can.leave && <button type="button" className={`${quietButton} w-full`} disabled={busy} onClick={() => setLeaving(true)}>Leave</button>}</div>}
      <BottomSheet open={leaving} onClose={() => setLeaving(false)} title="Leave your reservation?">
        <div className="space-y-4 pb-4"><p className="text-sm leading-5 text-app-text-strong">{mine.leave_text ?? 'Leaving is free.'}</p><Problem>{problem}</Problem>
          <button type="button" className={primaryButton} disabled={busy} onClick={() => { void onLeave().then((left) => { if (left) setLeaving(false); }); }}><Busy on={busy}>Yes, leave</Busy></button>
          <button type="button" className={secondaryButton} disabled={busy} onClick={() => setLeaving(false)}>Stay</button></div>
      </BottomSheet>
    </section>
  );
}
