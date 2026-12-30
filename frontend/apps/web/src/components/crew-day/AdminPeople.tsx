'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import { isServerBehind } from '@/lib/optionalRead';
import { Busy, Card, Chip, Field, Problem, StateCard, TextArea, TextInput, primaryButton, quietButton, secondaryButton } from './parts';

const said = (error: unknown) => (isServerBehind(error) ? (error as Error).message : apiError(error).message);

/** A guest on the phone who can't reach their visit. Staff read the same answer whether there is a visit or not: somebody may be standing beside the phone. */
export function LinkAgainCard() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [sent, setSent] = useState<{ title: string; text: string } | null>(null);
  const send = async () => {
    if (busy) return;
    if (!/^\S+@\S+\.\S{2,}$/.test(email.trim())) { setProblem('Enter the email they booked with.'); return; }
    setBusy(true);
    setProblem('');
    try { setSent(await crewDays.adminLinkAgain(email.trim())); setEmail(''); } catch (error) { setSent(null); setProblem(said(error)); }
    setBusy(false);
  };
  return (
    <Card title="A guest can't reach their visit">
      <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <Field label="The email they booked with" error={problem || null}>{(p) => <TextInput {...p} type="email" inputMode="email" autoComplete="off" maxLength={320} value={email} disabled={busy} onChange={(e) => { setProblem(''); setSent(null); setEmail(e.target.value); }} />}</Field>
        {sent && <div role="status"><StateCard tone="info" heading="h2" title="Read this to them" body={sent.text} /></div>}
        <button type="submit" className={secondaryButton} disabled={busy}><Busy on={busy}>Send their link again</Busy></button>
        <p className="text-sm leading-5 text-app-text-secondary">It goes to that email and nowhere else. Don&apos;t say whether a visit exists.</p>
      </form>
    </Card>
  );
}

function Lines({ rows, empty }: { rows: { key: string; title: string; line: string; chip?: string }[]; empty: string }) {
  if (!rows.length) return <p className="text-sm leading-5 text-app-text-secondary">{empty}</p>;
  return <ul className="divide-y divide-app-border-subtle">{rows.map((row) => <li key={row.key} className="py-3 first:pt-0 last:pb-0"><p className="flex flex-wrap items-center gap-2 text-[0.9375rem] font-semibold leading-6 text-app-text">{row.title}{row.chip && <Chip>{row.chip}</Chip>}</p><p className="break-words text-sm leading-5 text-app-text-secondary">{row.line}</p></li>)}</ul>;
}

/** One visit: who was given its address, whether somebody else wanted the home, its private link, and who is on the route. No address, no price and no name of the second person. */
export function PeoplePage({ visitId, dayId }: { visitId: string; dayId: string | null }) {
  const [now, setNow] = useState<crewDays.AdminCrewDayPeople | null>(null);
  const [problem, setProblem] = useState('');
  const [writing, setWriting] = useState(false);
  const [why, setWhy] = useState('');
  const [wrong, setWrong] = useState('');
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLFormElement>(null);
  const load = useCallback(() => { crewDays.adminPeople(visitId).then((r) => { setNow(r); setProblem(''); }).catch((error) => setProblem(said(error))); }, [visitId]);
  useEffect(() => {
    load();
    const again = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [load]);
  useEffect(() => { if (writing) field.current?.querySelector('textarea')?.focus(); }, [writing]);
  const off = async () => {
    if (busy) return;
    setBusy(true);
    setWrong('');
    try {
      setNow(await crewDays.adminLinksOff(visitId, why.trim()));
      setWriting(false);
      setWhy('');
      toast.success('The old link is off. A new one is on its way to the guest.');
      setTimeout(() => document.getElementById('crew-day-link')?.focus(), 0);
    } catch (error) { setWrong(said(error)); }
    setBusy(false);
  };
  const back = <Link href={dayId ? `/app/admin/crew-days/d/${dayId}#visit-${visitId}` : '/app/admin/crew-days'} className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />{dayId ? 'The visit' : 'Street days'}</Link>;
  if (!now) return <div className="mx-auto max-w-5xl space-y-4 px-4 py-4">{back}{problem ? <><Problem>{problem}</Problem><button type="button" className={`${secondaryButton} !w-auto`} onClick={load}>Try again</button></> : <p role="status" className="text-sm text-app-text-secondary">Reading who opened it…</p>}</div>;
  const { links } = now;
  return (
    <div className="mx-auto max-w-5xl px-4 py-4">
      {back}
      <h1 className="mt-1 text-2xl font-bold tracking-tight text-app-text">People and access</h1>
      <p className="mb-5 mt-1 text-sm leading-5 text-app-text-secondary">Visit {now.case_no}</p>
      {problem && <div className="mb-5"><Problem>{problem} What you see may be old.</Problem></div>}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-start lg:gap-8">
        <div className="space-y-5">
          <Card title="Who was given the address">
            <Lines empty="Nobody has opened it yet." rows={now.reads.map((one, i) => ({ key: `${one.at}${i}`, title: one.who, line: `${one.what}, ${one.at_text}` }))} />
            <p className="mt-3 text-sm leading-5 text-app-text-secondary">{now.note}</p>
          </Card>
          <Card title="The route's people"><Lines empty="Nobody was put on this route." rows={now.team.map((one, i) => ({ key: `${one.who}${i}`, title: one.who, line: one.text, chip: one.on ? undefined : 'Off the route' }))} /></Card>
        </div>
        <div className="space-y-5">
          <Card title="Somebody else for this home">
            <Lines empty="Nobody else has tried." rows={now.tries.map((one, i) => ({ key: `${one.at}${i}`, title: one.at_text, line: one.text }))} />
            {now.tries.length > 0 && <p className="mt-3 text-sm font-medium leading-5 text-app-text">The first visit stands. Never tell either of them about the other.</p>}
          </Card>
          <div id="crew-day-link" tabIndex={-1} className="scroll-mt-20 outline-none"><Card title="Private link"><div className="space-y-4">
            {!links.guest ? <p className="text-sm leading-5 text-app-text-secondary">This visit is in an account, so it has no private link.</p> : <>
              <Lines empty="Nothing has happened to it since it was sent." rows={links.events.map((one, i) => ({ key: `${one.at}${i}`, title: one.at_text, line: one.text }))} />
              {!links.can_turn_off ? <p className="text-sm leading-5 text-app-text-secondary">The guest hasn&apos;t confirmed their email yet, so there is no link to turn off.</p> : writing ? (
                <form ref={field} noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); void off(); }}>
                  <Field label="Why turn it off?" hint="Staff read this. Leave out names and addresses." error={wrong || null}>{(p) => <TextArea {...p} rows={2} maxLength={1000} value={why} disabled={busy} onChange={(e) => { setWrong(''); setWhy(e.target.value); }} />}</Field>
                  <button type="submit" className={primaryButton} disabled={busy}><Busy on={busy}>Turn it off and send a new one</Busy></button>
                  <button type="button" className={`${quietButton} w-full`} disabled={busy} onClick={() => { setWriting(false); setTimeout(() => document.getElementById('crew-day-link')?.focus(), 0); }}>Leave it on</button>
                </form>
              ) : <button type="button" className={secondaryButton} onClick={() => setWriting(true)}>Turn off this link</button>}
              {links.can_turn_off && <p className="text-sm leading-5 text-app-text-secondary">It stops working at once for everybody who has it. A new one goes to the email on the visit, and to no other.</p>}
            </>}
          </div></Card></div>
        </div>
      </div>
    </div>
  );
}
