'use client';

import { useState } from 'react';
import Link from 'next/link';
import { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import { useMe } from '@/lib/me';
import { Busy, Chip, Field, Problem, TextArea, inputClass, quietButton, secondaryButton } from './parts';

type Duty = crewDays.AdminCrewDayDuty;
type Role = crewDays.AdminCrewDayDutyRole;
const ROLES: Role[] = ['primary', 'backup'];
const STATE: Record<Duty['state'], [string, crewDays.Tone]> = { nobody: ['Nobody on duty', 'warn'], one: ['One is missing', 'warn'], wanted: ['Nobody named yet', 'warn'], asked: ['Not accepted yet', 'warn'], both: ['Both on duty', 'good'], called_off: ['Called off', 'neutral'] };
const PLACE: Record<Role, string> = { primary: 'First', backup: 'Backup' };
const ANSWER: Record<crewDays.AdminCrewDayOnDuty['state'], [string, crewDays.Tone]> = { asked: ['Asked', 'warn'], accepted: ['Accepted', 'good'], withdrawn: ["Can't", 'warn'] };
/** What has to be done first, first. The server sends them in this order. */
export const needsSomebody = (duty: Duty) => ['nobody', 'one', 'wanted'].includes(duty.state);

function DutyRow({ duty, staff, linked, onDuty }: { duty: Duty; staff: crewDays.AdminCrewDayPerson[]; linked: boolean; onDuty: (duty: Duty[]) => void }) {
  const me = String(useMe().data?.id ?? '');
  const [form, setForm] = useState<Role | 'withdraw' | 'call_off' | null>(null);
  const [who, setWho] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const isMe = (id?: string | null) => Boolean(me) && String(id ?? '') === me;
  const asked = ROLES.some((role) => isMe(duty[role]?.next?.user_id) || (isMe(duty[role]?.user_id) && duty[role]?.state === 'asked'));
  const stand = ROLES.some((role) => isMe(duty[role]?.user_id) && duty[role]?.state === 'accepted');
  // From noon of the day before the day goes ahead, also in the minutes before the server's clock has written it down.
  const decided = Boolean(duty.decided || (duty.stands && duty.decide_by && Date.parse(duty.decide_by) <= Date.now()));
  const act = async (action: 'name' | 'accept' | 'decline' | 'withdraw' | 'call_off', role?: Role) => {
    if (busy) return;
    if (action === 'name' && !who) { setProblem('Pick a person.'); return; }
    if ((action === 'call_off' || (action === 'withdraw' && decided)) && note.trim().length < 5) { setProblem('Say why, in a few words.'); return; }
    setBusy(action);
    setProblem('');
    try {
      const answer = await crewDays.adminDuty(duty.crew_day_id, { action, date: duty.date, ...(action === 'name' ? { user_id: who, role } : {}), ...((action === 'withdraw' || action === 'call_off') && note.trim() ? { note: note.trim() } : {}) });
      setForm(null);
      setWho('');
      setNote('');
      toast.success({ name: 'They were asked.', accept: 'You are on duty.', decline: 'Written down.', withdraw: decided ? 'Written down. Whoever is left goes on, and staff are called.' : 'Written down. Somebody else has to be named.', call_off: 'Called off. The crew and the homes hear it.' }[action]);
      onDuty(answer.duty);
    } catch (error) { setProblem(apiError(error).message); }
    setBusy('');
  };
  const open = (next: typeof form) => { setProblem(''); setWho(''); setForm(next); };
  const [label, tone] = STATE[duty.state] ?? [duty.state, 'neutral' as const];
  const href = duty.on_request ? `/app/admin/crew-days/requests/${duty.crew_day_id}` : `/app/admin/crew-days/d/${duty.crew_day_id}`;
  const naming = form === 'primary' || form === 'backup' ? form : null;
  return (
    <li className="space-y-3 rounded-2xl border border-app-border bg-app-surface p-4">
      <div className="flex flex-wrap items-center gap-2"><p className="font-semibold leading-6 text-app-text">{linked ? <Link href={href} className="hover:underline">{duty.date_text}</Link> : duty.date_text}</p><Chip tone={tone}>{label}</Chip></div>
      {linked && <p className="!mt-0 text-sm leading-5 text-app-text-secondary">{duty.title}{duty.on_request ? '. A street with an offer for this date' : ''}</p>}
      <p className="text-sm leading-5 text-app-text-strong">{duty.text}</p>
      {duty.state !== 'called_off' && <ul className="divide-y divide-app-border-subtle border-y border-app-border-subtle">{ROLES.map((role) => { const one = duty[role]; return (
        <li key={role} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2"><span className="w-16 flex-none text-sm font-semibold leading-5 text-app-text">{PLACE[role]}</span>
          <span className="min-w-0 flex-1 text-sm leading-5 text-app-text-strong">{one ? one.name : 'Nobody yet'}{one?.note && <span className="block break-words text-app-text-secondary">“{one.note}”</span>}</span>{one && <Chip tone={ANSWER[one.state]?.[1] ?? 'neutral'}>{ANSWER[one.state]?.[0] ?? one.state}</Chip>}
          {!form && <button type="button" className={quietButton} aria-label={`${one ? 'Name somebody else' : 'Name somebody'}: ${PLACE[role].toLowerCase()}, ${duty.date_text}`} disabled={Boolean(busy)} onClick={() => open(role)}>{one ? 'Change' : 'Name somebody'}</button>}</li>); })}</ul>}
      {!form && <Problem>{problem}</Problem>}
      {duty.state !== 'called_off' && !form && (asked || stand || !duty.on_request) && <div className="flex flex-wrap gap-2">
        {asked && <><button type="button" className={`${secondaryButton} !w-auto`} disabled={Boolean(busy)} onClick={() => void act('accept')}><Busy on={busy === 'accept'}>I accept</Busy></button><button type="button" className={`${secondaryButton} !w-auto`} disabled={Boolean(busy)} onClick={() => void act('decline')}><Busy on={busy === 'decline'}>I can&apos;t</Busy></button></>}
        {stand && !asked && <button type="button" className={quietButton} disabled={Boolean(busy)} onClick={() => open('withdraw')}>I can&apos;t be on duty</button>}
        {!duty.on_request && <button type="button" className={quietButton} disabled={Boolean(busy)} onClick={() => open('call_off')}>{decided ? 'Call off the rest' : 'Call off this date'}</button>}</div>}
      {naming && <Field label={naming === 'primary' ? 'Who is first?' : 'Who is the backup?'} hint={`${duty.least_until_text ? `Until ${duty.least_until_text} at least. ` : ''}It counts once they accept.`}>{(p) => <select {...p} className={inputClass} value={who} disabled={Boolean(busy)} onChange={(e) => { setProblem(''); setWho(e.target.value); }}><option value="">Pick a person</option>{staff.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select>}</Field>}
      {(form === 'withdraw' || form === 'call_off') && <Field label={form === 'withdraw' && !decided ? 'Why? (optional)' : 'Why?'} hint={form === 'withdraw' ? (decided ? 'Staff read this and are called right away. The day goes on with whoever is left. With nobody left, no further visit begins.' : 'Staff read this. Nothing new is taken for this date until somebody else accepts.') : 'Staff read this. Holds are let go, nobody pays, and the crew can offer each home another day.'}>{(p) => <TextArea {...p} rows={2} maxLength={300} value={note} disabled={Boolean(busy)} onChange={(e) => { setProblem(''); setNote(e.target.value); }} />}</Field>}
      {form && <><Problem>{problem}</Problem><div className="flex flex-wrap gap-2"><button type="button" className={`${secondaryButton} !w-auto`} disabled={Boolean(busy)} onClick={() => void (naming ? act('name', naming) : act(form as 'withdraw' | 'call_off'))}><Busy on={Boolean(busy)}>{naming ? 'Ask them' : form === 'withdraw' ? "I can't be on duty" : 'Call it off'}</Busy></button><button type="button" className={quietButton} disabled={Boolean(busy)} onClick={() => open(null)}>Back</button></div></>}
    </li>
  );
}

/** Paid days and the two people at Pantopus who are on duty for them. Only the named person accepts, declines or withdraws. */
export default function DutyList({ duty, staff = [], linked = false, onDuty }: { duty: Duty[]; staff?: crewDays.AdminCrewDayPerson[]; /** In the list of all days: each leads to its own. */ linked?: boolean; onDuty: (duty: Duty[]) => void }) {
  if (!duty.length) return null;
  return <section className="space-y-2.5"><h3 className="text-base font-bold text-app-text">Who is on duty</h3><ul className="space-y-2">{duty.map((one) => <DutyRow key={`${one.crew_day_id}${one.date}`} duty={one} staff={staff} linked={linked} onDuty={onDuty} />)}</ul></section>;
}
