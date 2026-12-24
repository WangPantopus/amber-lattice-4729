'use client';

// One real component, or a page of them, against the made-up server of its screen.

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import GuestAnswer from '@/app/(site)/plans/[id]/GuestAnswer';
import TellGroup, { type Tell } from '@/components/planMessages/TellGroup';
import { FILLED_BUTTON, PageFrame } from '@/components/takenCareOf/parts';
import { TheList } from '@/components/takenCareOf/TakenCareOf';
import { pretend, type Pretend } from './pretend';
import { forecastRows, friendPlan, PLAN, tellServer } from './plans';

/** Every screen here, with what it shows. */
export const CONNECTED: [string, string][] = [
  ['tell', 'Telling the group, from the forecast'], ['tell-table', 'Telling the group: the table fell through'], ['tell-nobody', 'Telling the group: nobody is in yet'],
  ['tell-lost', 'Telling the group: the first two tries are lost'], ['tell-refused', 'Telling the group: the chat has just closed'], ['tell-closed', 'Telling the group: the plan is over'], ['tell-no-page', 'Telling the group: it couldn’t be read'],
  ['tell-then-over', 'Telling the group: over when it is opened again'], ['forecast', 'Taken care of, with forecast rows'], ['friend', 'A friend’s page after a change'], ['friend-email', 'A friend’s page: an email is needed first'],
];

/** Draws only once the made-up server answers, so nothing it should catch reaches a real one. */
function With({ server, children }: { server: Pretend; children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => { const back = pretend(server); setReady(true); return () => { back(); setReady(false); }; }, [server]);
  return ready ? children : null;
}

function TellScreen({ mode }: { mode: string }) {
  const [tell, setTell] = useState<Tell | null>(null);
  const server = useMemo(() => tellServer(mode), [mode]);
  return (
    <With server={server}>
      <PageFrame title="Saturday walk" back="/dev/day" testId="connected">
        <button type="button" className={FILLED_BUTTON} onClick={() => setTell({ planId: PLAN, about: mode === 'tell-table' ? 'table' : 'weather' })}>Tell the group</button>
        <TellGroup tell={tell} onClose={() => setTell(null)} />
      </PageFrame>
    </With>
  );
}

function Forecast() {
  const [tell, setTell] = useState<Tell | null>(null);
  const server = useMemo(() => tellServer('tell'), []);
  return (
    <With server={server}>
      <PageFrame title="Taken care of" back="/dev/day" testId="connected">
        <TheList page={forecastRows} openId={null} controls={{ busy: null, pauseAll: async () => {}, run: async () => {}, setTelling: setTell }} />
        <TellGroup tell={tell} onClose={() => setTell(null)} />
      </PageFrame>
    </With>
  );
}

function Friend({ needsEmail }: { needsEmail: boolean }) {
  const [state, setState] = useState<'asked' | 'in' | 'cant'>('asked');
  const server = useMemo<Pretend>(() => ({ method, path, body }) => {
    if (method !== 'PATCH' || !path.endsWith(`/api/public/plans/${PLAN}/answers/mine`)) return undefined;
    if (needsEmail && !body.email) return { status: 422, json: { error: 'validation', field: 'email', message: 'That email doesn’t look right.' } };
    // The real page is read again after this answer; here it changes by itself.
    setTimeout(() => setState(body.answer === 'cant' ? 'cant' : 'in'), 900);
    return { json: { state: body.answer, has_key: true } };
  }, [needsEmail]);
  return (
    <With server={server}>
      <main className="mx-auto max-w-[480px] px-4 py-8">
        <GuestAnswer planId={PLAN} plan={friendPlan(state)} hostFirst="Maya" hostShort="Maya C." hostAvatar={null} when="Saturday at 9:00 AM" area="Mill Road, Camas" open={null} invite={null} emailHint={null} storeHref={null} mapsBase="google" pageUrl="https://example.com/plans" />
      </main>
    </With>
  );
}

export default function Connected({ id }: { id: string }) {
  if (id.startsWith('tell')) return <TellScreen key={id} mode={id} />;
  if (id === 'forecast') return <Forecast />;
  if (id.startsWith('friend')) return <Friend needsEmail={id === 'friend-email'} />;
  return <main className="p-8"><ul className="space-y-2">{CONNECTED.map(([name, words]) => <li key={name}><Link href={`/dev/day/connected/${name}`} className="text-primary-600 hover:underline">{words}</Link></li>)}</ul></main>;
}
