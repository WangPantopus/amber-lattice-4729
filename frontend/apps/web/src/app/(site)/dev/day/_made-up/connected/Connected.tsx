'use client';

// One real component, or a page of them, against the made-up server of its screen.

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import GuestAnswer from '@/app/(site)/plans/[id]/GuestAnswer';
import AwayPage from '@/components/homeAway/AwayPage';
import AskForTable from '@/components/tableRequests/AskForTable';
import CafeTables from '@/components/tableRequests/CafeTables';
import TablePage from '@/components/tableRequests/TablePage';
import TellGroup, { type Tell } from '@/components/planMessages/TellGroup';
import { FILLED_BUTTON, PageFrame } from '@/components/takenCareOf/parts';
import { TheList } from '@/components/takenCareOf/TakenCareOf';
import { pretend, type Pretend } from './pretend';
import { awayServer } from './away';
import { CAFE, TABLE, tableServer } from './tables';
import { forecastRows, friendPlan, PLAN, tellServer } from './plans';

/** Every screen here, with what it shows. */
export const CONNECTED: [string, string][] = [
  ['tell', 'Telling the group, from the forecast'], ['tell-table', 'Telling the group: the table fell through'], ['tell-nobody', 'Telling the group: nobody is in yet'],
  ['tell-lost', 'Telling the group: the first two tries are lost'], ['tell-refused', 'Telling the group: the chat has just closed'], ['tell-closed', 'Telling the group: the plan is over'], ['tell-no-page', 'Telling the group: it couldn’t be read'],
  ['tell-then-over', 'Telling the group: over when it is opened again'], ['forecast', 'Taken care of, with forecast rows'], ['friend', 'A friend’s page after a change'], ['friend-email', 'A friend’s page: an email is needed first'],
  ['ask-table', 'Asking a café for a table, for a plan'], ['ask-table-no-plan', 'Asking a café for a table, without a plan'], ['ask-table-cant', 'Asking a café: it’s too soon'], ['ask-table-lost', 'Asking a café: the first try is lost'],
  ...['asked', 'held', 'other_time', 'taken', 'said_no', 'no_answer', 'let_go', 'withdrawn', 'fell_through', 'gone'].map((state): [string, string] => [`table-${state}`, `Your table: ${state}`]),
  ['table-moved', 'Your table: the café was faster'], ['table-lost-held', 'Your table: the first try is lost'], ['table-arrived-held', 'Your table: only the answer is lost'], ['table-soon-held', 'Your table: the hold ends while they look'], ['ask-table-limit', 'Asking a café: too many today'], ['cafe-one-arrived-asked', 'The café: only the answer is lost'],
  ['away', 'Home while you’re away'], ['away-empty', 'Away: nothing on the list'], ['away-alone', 'Away: living alone'], ['away-part', 'Away: a part couldn’t be read'], ['away-failed', 'Away: it couldn’t be read'],
  ['away-lost', 'Away: the first tap is lost'], ['away-changed', 'Away: something changed meanwhile'], ['away-none', 'Away: no dates'], ['away-down', 'Away: a tap is lost, and the page can’t be read'], ['away-taken', 'Away: someone takes a job while its sheet is open'], ['away-back', 'Away: turn these back on'], ['away-none-back', 'Away: turn these back on, without dates'],
  ['cafe-list', 'The café: its list'], ['cafe-empty', 'The café: nothing asked'], ['cafe-refused', 'The café: a role that may not'],
  ...['asked', 'held', 'other_time', 'taken', 'let_go', 'fell_through'].map((state): [string, string] => [`cafe-one-${state}`, `The café: ${state}`]), ['cafe-one-moved', 'The café: a colleague was faster'],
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

function Tables({ mode }: { mode: string }) {
  const server = useMemo(() => tableServer(mode), [mode]);
  return (
    <With server={server}>
      {mode.startsWith('table') ? <TablePage id={TABLE} /> : mode.startsWith('cafe') ? <CafeTables businessId={CAFE} requestId={mode.startsWith('cafe-one') ? TABLE : null} />
        : <PageFrame title="Alder Cup" back="/dev/day" testId="connected"><AskForTable businessId={CAFE} name="Alder Cup" className={FILLED_BUTTON} places={[{ id: CAFE, name: 'Alder Cup', time_zone: 'America/Los_Angeles' }]} /></PageFrame>}
    </With>
  );
}

function Away({ mode }: { mode: string }) {
  const server = useMemo(() => awayServer(mode), [mode]);
  return <With server={server}><AwayPage /></With>;
}

export default function Connected({ id }: { id: string }) {
  if (id.startsWith('tell')) return <TellScreen key={id} mode={id} />;
  if (/^(ask-table|table|cafe)/.test(id)) return <Tables key={id} mode={id} />;
  if (id.startsWith('away')) return <Away key={id} mode={id} />;
  if (id === 'forecast') return <Forecast />;
  if (id.startsWith('friend')) return <Friend needsEmail={id === 'friend-email'} />;
  return <main className="p-8"><ul className="space-y-2">{CONNECTED.map(([name, words]) => <li key={name}><Link href={`/dev/day/connected/${name}`} className="text-primary-600 hover:underline">{words}</Link></li>)}</ul></main>;
}
