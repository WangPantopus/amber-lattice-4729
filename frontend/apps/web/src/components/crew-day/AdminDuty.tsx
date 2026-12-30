'use client';

import { useState } from 'react';
import Link from 'next/link';
import { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import { useMe } from '@/lib/me';
import { Busy, Chip, Field, Problem, TextArea, inputClass, quietButton, secondaryButton } from './parts';

type Duty = crewDays.AdminCrewDayDuty;
const STATE: Record<Duty['state'], [string, crewDays.Tone]> = { withdrawn: ['Nobody on duty', 'warn'], wanted: ['Nobody on duty', 'warn'], asked: ['Not accepted yet', 'warn'], accepted: ['On duty', 'good'], called_off: ['Called off', 'neutral'] };
/** What has to be done first, first. The server sends them in this order. */
export const needsSomebody = (duty: Duty) => duty.state === 'withdrawn' || duty.state === 'wanted';

function DutyRow({ duty, staff, linked, onDuty }: { duty: Duty; staff: crewDays.AdminCrewDayPerson[]; linked: boolean; onDuty: (duty: Duty[]) => void }) {
  const me = String(useMe().data?.id ?? '');
  const [form, setForm] = useState<'name' | 'withdraw' | 'call_off' | null>(null);
  const [who, setWho] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const over = duty.state === 'called_off';
  const next = String(duty.next?.user_id ?? '') === me && Boolean(me);
  const mine = String(duty.user_id ?? '') === me && Boolean(me);
  const mayAccept = next || (mine && duty.state === 'asked');
  const act = async (action: 'name' | 'accept' | 'decline' | 'withdraw' | 'call_off') => {
    if (busy) return;
    if (action === 'name' && !who) { setProblem('Pick a person.'); return; }
    if (action === 'call_off' && !note.trim()) { setProblem('Say why, in a few words.'); return; }
    setBusy(action);
    setProblem('');
    try {
      const answer = await crewDays.adminDuty(duty.crew_day_id, { action, date: duty.date, ...(action === 'name' ? { user_id: who } : {}), ...((action === 'withdraw' || action === 'call_off') && note.trim() ? { note: note.trim() } : {}) });
      setForm(null);
      setWho('');
      setNote('');
      toast.success({ name: 'They were asked.', accept: 'You are on duty.', decline: 'Written down.', withdraw: 'Written down. Somebody else has to be named.', call_off: 'Called off. The crew and the homes hear it.' }[action]);
      onDuty(answer.duty);
    } catch (error) { setProblem(apiError(error).message); }
    setBusy('');
  };
  const open = (next2: typeof form) => { setProblem(''); setForm(next2); };
  const button = (key: 'accept' | 'decline', label: string) => <button type="button" className={`${secondaryButton} !w-auto`} disabled={Boolean(busy)} onClick={() => void act(key)}><Busy on={busy === key}>{label}</Busy></button>;
  return (
    <li className="space-y-2.5 rounded-2xl border border-app-border bg-app-surface p-4">
      <div className="flex flex-wrap items-center gap-2"><p className="font-semibold leading-6 text-app-text">{linked ? <Link href={`/app/admin/crew-days/d/${duty.crew_day_id}`} className="hover:underline">{duty.date_text}</Link> : duty.date_text}</p><Chip tone={STATE[duty.state]?.[1] ?? 'neutral'}>{STATE[duty.state]?.[0] ?? duty.state}</Chip></div>
      {linked && <p className="text-sm leading-5 text-app-text-secondary">{duty.title}</p>}
      <p className="text-sm leading-5 text-app-text-strong">{duty.text}</p>
      {duty.note && <p className="whitespace-pre-wrap break-words text-sm leading-5 text-app-text-secondary">“{duty.note}”</p>}
      {!form && <Problem>{problem}</Problem>}
      {!over && !form && <div className="flex flex-wrap gap-2">
        {mayAccept && <>{button('accept', 'I accept')}{button('decline', "I can't")}</>}
        <button type="button" className={`${secondaryButton} !w-auto`} disabled={Boolean(busy)} onClick={() => open('name')}>{needsSomebody(duty) ? 'Name somebody' : 'Name somebody else'}</button>
        {mine && duty.state === 'accepted' && <button type="button" className={quietButton} disabled={Boolean(busy)} onClick={() => open('withdraw')}>I can&apos;t be on duty</button>}
        <button type="button" className={quietButton} disabled={Boolean(busy)} onClick={() => open('call_off')}>Call off this Saturday</button></div>}
      {form === 'name' && <><Field label="Who is on duty?" hint="Until Monday noon at least. It counts once they accept.">{(p) => <select {...p} className={inputClass} value={who} disabled={Boolean(busy)} onChange={(e) => { setProblem(''); setWho(e.target.value); }}><option value="">Pick a person</option>{staff.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select>}</Field></>}
      {(form === 'withdraw' || form === 'call_off') && <Field label={form === 'withdraw' ? 'Why? (optional)' : 'Why?'} hint={form === 'withdraw' ? 'Staff read this. Nothing new is taken for that Saturday until somebody else accepts.' : 'Staff read this. Holds are let go, nobody pays, and the crew can offer each home another day.'}>{(p) => <TextArea {...p} rows={2} maxLength={300} value={note} disabled={Boolean(busy)} onChange={(e) => { setProblem(''); setNote(e.target.value); }} />}</Field>}
      {form && <><Problem>{problem}</Problem><div className="flex flex-wrap gap-2"><button type="button" className={`${secondaryButton} !w-auto`} disabled={Boolean(busy)} onClick={() => void act(form)}><Busy on={busy === form}>{{ name: 'Ask them', withdraw: "I can't be on duty", call_off: 'Call it off' }[form]}</Busy></button><button type="button" className={quietButton} disabled={Boolean(busy)} onClick={() => open(null)}>Back</button></div></>}
    </li>
  );
}

/** Saturdays of the pilot and who at Pantopus is on duty for them. Only the named person accepts, declines or withdraws. */
export default function DutyList({ duty, staff = [], linked = false, onDuty }: { duty: Duty[]; staff?: crewDays.AdminCrewDayPerson[]; /** In the list of all days: each leads to its own. */ linked?: boolean; onDuty: (duty: Duty[]) => void }) {
  if (!duty.length) return null;
  return <section className="space-y-2.5"><h3 className="text-base font-bold text-app-text">Saturdays: who is on duty</h3><ul className="space-y-2">{duty.map((one) => <DutyRow key={`${one.crew_day_id}${one.date}`} duty={one} staff={staff} linked={linked} onDuty={onDuty} />)}</ul></section>;
}
