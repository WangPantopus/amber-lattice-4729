'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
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
  const [sent, setSent] = useState<{ text: string; to: string } | null>(null);
  const send = async () => {
    if (busy) return;
    if (!/^\S+@\S+\.\S{2,}$/.test(email.trim())) { setProblem('Enter the email they booked with.'); return; }
    setBusy(true);
    setProblem('');
    try { setSent({ text: (await crewDays.adminLinkAgain(email.trim())).text, to: email.trim() }); setEmail(''); } catch (error) { setSent(null); setProblem(said(error)); }
    setBusy(false);
  };
  return (
    <Card title="A guest can't reach their visit">
      <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <Field label="The email they booked with" error={problem || null}>{(p) => <TextInput {...p} type="email" inputMode="email" autoComplete="off" maxLength={320} value={email} disabled={busy} onChange={(e) => { setProblem(''); setSent(null); setEmail(e.target.value); }} />}</Field>
        {sent && <div role="status"><StateCard tone="info" heading="h2" title="Read this to them" body={`${sent.text} If nothing comes, check the spelling. If you booked with an account, sign in to it.`}><p className="mt-2 break-words text-sm leading-5 text-app-text-secondary">You typed: {sent.to}</p></StateCard></div>}
        <button type="submit" className={secondaryButton} disabled={busy}><Busy on={busy}>Send their link again</Busy></button>
        <p className="text-sm leading-5 text-app-text-secondary">It goes to that email and nowhere else. Don&apos;t say whether a visit exists.</p>
      </form>
    </Card>
  );
}

function Lines({ rows, empty }: { rows: { key: string; title: string; line: string; chip?: string; more?: ReactNode }[]; empty: string }) {
  if (!rows.length) return <p className="text-sm leading-5 text-app-text-secondary">{empty}</p>;
  return <ul className="divide-y divide-app-border-subtle">{rows.map((row) => <li key={row.key} className="py-3 first:pt-0 last:pb-0"><p className="flex flex-wrap items-center gap-2 text-[0.9375rem] font-semibold leading-6 text-app-text">{row.title}{row.chip && <Chip>{row.chip}</Chip>}</p><p className="break-words text-sm leading-5 text-app-text-secondary">{row.line}</p>{row.more}</li>)}</ul>;
}

/** A reason, then one tap. What is typed stays when it is refused. */
function WithReason({ start, label, hint, send, keep, run, primary = false }: { start: string; label: string; hint: string; send: string; keep: string; run: (why: string) => Promise<void>; primary?: boolean }) {
  const [on, setOn] = useState(false);
  const [why, setWhy] = useState('');
  const [wrong, setWrong] = useState('');
  const [busy, setBusy] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const press = async () => {
    if (busy) return;
    setBusy(true);
    setWrong('');
    try { await run(why.trim()); setOn(false); setWhy(''); } catch (error) { setWrong(said(error)); }
    setBusy(false);
  };
  if (!on) return <button ref={opener} type="button" className={secondaryButton} onClick={() => setOn(true)}>{start}</button>;
  return (
    <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); void press(); }}>
      <Field label={label} hint={hint} error={wrong || null}>{(p) => <TextArea {...p} autoFocus rows={2} maxLength={1000} value={why} disabled={busy} onChange={(e) => { setWrong(''); setWhy(e.target.value); }} />}</Field>
      <button type="submit" className={primary ? primaryButton : secondaryButton} disabled={busy}><Busy on={busy}>{send}</Busy></button>
      <button type="button" className={`${quietButton} w-full`} disabled={busy} onClick={() => { setWrong(''); setOn(false); setTimeout(() => opener.current?.focus(), 0); }}>{keep}</button>
    </form>
  );
}

/** Ends every private link of a visit. A new one goes to the email on the visit alone. */
function LinkOff({ visitId, onDone }: { visitId: string; onDone: () => void }) {
  const [unsent, setUnsent] = useState('');
  return <div className="space-y-3">{unsent && <Problem>{unsent}</Problem>}<WithReason primary start="Turn off this link" label="Why turn it off?" hint="Staff read this. Leave out names and addresses." send="Turn it off and send a new one" keep="Leave it on" run={async (why) => { const { sent, text } = await crewDays.adminLinksOff(visitId, why); const words = text ?? 'The old link is off. A new one goes to the email on the visit.'; setUnsent(sent === false ? words : ''); if (sent !== false) toast.success(words); onDone(); }} />
    <p className="text-sm leading-5 text-app-text-secondary">It stops working at once for everybody who has it. A new one goes to the email on the visit, and to no other.</p></div>;
}

/** Somebody else who wanted the same home. Their name stays hidden until it is needed, and whoever reads it is written down with the reason. */
function Reveal({ visitId, tryId }: { visitId: string; tryId: string }) {
  const [told, setTold] = useState<{ who: { name: string | null; email: string | null } | null; text: string } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (told) box.current?.focus(); }, [told]);
  if (told) return <div ref={box} tabIndex={-1} role="status" className="mt-3 rounded-xl border border-app-border p-3 outline-none">{told.who && <p className="break-words text-[0.9375rem] font-semibold leading-6 text-app-text">{[told.who.name, told.who.email].filter(Boolean).join(', ') || 'No name'}</p>}<p className="text-sm leading-5 text-app-text-strong">{told.text}</p><button type="button" className={`${quietButton} -ml-3`} onClick={() => setTold(null)}>Hide the name</button></div>;
  return <div className="mt-3"><WithReason start="Show who it was" label="Why do you need to know?" hint="Written down with your name. Only for a conflict between the two." send="Show the name" keep="Keep it hidden" run={async (why) => { setTold(await crewDays.adminReveal(visitId, tryId, why)); }} /></div>;
}

/** One visit: who was given its address and why, whether somebody else wanted the home, its private link, who is on the route, and which staff looked. */
export function PeoplePage({ visitId, dayId }: { visitId: string; dayId: string | null }) {
  const [now, setNow] = useState<crewDays.AdminCrewDayPeople | null>(null);
  const [problem, setProblem] = useState('');
  // Not one of the people the founder named: nothing of it is shown, and a link can still be ended.
  const [closed, setClosed] = useState(false);
  // Read once, and again only after a step here: each reading is written down as somebody looking.
  const load = useCallback(() => { crewDays.adminPeople(visitId).then((r) => { setNow(r); setProblem(''); }).catch((error) => { setClosed(apiError(error).code === 'NOT_INVESTIGATOR'); setProblem(said(error)); }); }, [visitId]);
  const begun = useRef('');
  useEffect(() => { if (begun.current !== visitId) { begun.current = visitId; load(); } }, [load, visitId]);
  const after = () => { if (!closed) load(); setTimeout(() => document.getElementById('crew-day-link')?.focus(), 0); };
  const back = <Link href={dayId ? `/app/admin/crew-days/d/${dayId}#visit-${visitId}` : '/app/admin/crew-days'} className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />{dayId ? 'The visit' : 'Street days'}</Link>;
  const top = <>{back}<h1 className="mt-1 text-2xl font-bold tracking-tight text-app-text">People and access</h1></>;
  if (closed) return <div className="mx-auto max-w-xl space-y-5 px-4 py-4"><div>{top}</div><StateCard tone="neutral" title="Not open to you" body={problem} /><div id="crew-day-link" tabIndex={-1} className="outline-none"><Card title="A guest's private link"><LinkOff visitId={visitId} onDone={after} /></Card></div></div>;
  if (!now) return <div className="mx-auto max-w-5xl space-y-4 px-4 py-4">{back}{problem ? <><Problem>{problem}</Problem><button type="button" className={`${secondaryButton} !w-auto`} onClick={load}>Try again</button></> : <p role="status" className="text-sm text-app-text-secondary">Reading who was given it…</p>}</div>;
  const { links } = now;
  return (
    <div className="mx-auto max-w-5xl px-4 py-4">
      {top}
      <p className="mt-1 break-words text-sm leading-5 text-app-text-strong">{[now.who_text, now.day_text, `visit ${now.case_no}`].filter(Boolean).join(', ').replace(/^v/, 'V')}</p>
      <p className="mb-5 text-sm leading-5 text-app-text-secondary">That you opened this is written down too.</p>
      {problem && <div className="mb-5"><Problem>{problem} What you see may be old.</Problem></div>}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-start lg:gap-8">
        <div className="space-y-5">
          <Card title="Address given, on record">
            <Lines empty="Nothing is on record. That doesn't prove that nobody got it." rows={now.reads.map((one, i) => ({ key: `${one.at}${i}`, title: one.who, line: `${one.what}, ${one.at_text}${one.why ? `. Why: ${one.why}` : ''}` }))} />
            <p className="mt-3 text-sm leading-5 text-app-text-secondary">{[now.note, now.kept_text].filter(Boolean).join(' ')}</p>
          </Card>
          <Card title="The route's people, on record"><Lines empty="Nobody is on record for this route." rows={now.team.map((one, i) => ({ key: `${one.who}${i}`, title: one.who, line: one.text, chip: one.on ? undefined : 'Off the route' }))} /></Card>
          {now.staff && now.staff.length > 0 && <Card title="Staff who looked, on record"><Lines empty="" rows={now.staff.map((one, i) => ({ key: `${one.at}${i}`, title: one.at_text, line: one.text }))} /></Card>}
        </div>
        <div className="space-y-5">
          <Card title="Other tries for this home, on record">
            <Lines empty="No other try is on record." rows={now.tries.map((one, i) => ({ key: one.id ?? `${one.at}${i}`, title: one.at_text, line: one.text, more: one.can_reveal && one.id ? <Reveal visitId={visitId} tryId={one.id} /> : undefined }))} />
            {now.tries.length > 0 && <p className="mt-3 text-sm font-medium leading-5 text-app-text">The first visit stands. Never tell either about the other.</p>}
          </Card>
          <div id="crew-day-link" tabIndex={-1} className="scroll-mt-20 outline-none"><Card title="Private link"><div className="space-y-4">
            {!links.guest ? <p className="text-sm leading-5 text-app-text-secondary">This visit is in an account, so it has no private link.</p> : <>
              {(links.can_turn_off || links.events.length > 0) && <Lines empty="Nothing is on record since it was sent." rows={links.events.map((one, i) => ({ key: `${one.at}${i}`, title: one.at_text, line: one.text }))} />}
              {links.email_changed_text && <p className="rounded-xl bg-app-warning-bg p-3 text-sm leading-5 text-app-text">{links.email_changed_text}</p>}
              {now.email_masked && links.can_turn_off && <p className="break-words text-sm leading-5 text-app-text">The email on the visit: {now.email_masked}</p>}
              {links.can_turn_off ? <LinkOff visitId={visitId} onDone={after} /> : <p className="text-sm leading-5 text-app-text-secondary">The guest hasn&apos;t confirmed their email yet, so there is no link to turn off.</p>}
            </>}
          </div></Card></div>
        </div>
      </div>
    </div>
  );
}
