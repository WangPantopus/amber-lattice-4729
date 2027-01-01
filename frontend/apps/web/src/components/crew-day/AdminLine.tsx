'use client';

import { useState } from 'react';
import { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import { Busy, Card, Chip, Field, Problem, TextArea, quietButton, secondaryButton } from './parts';

type Line = crewDays.AdminCrewDayLine;
const moment = (at: string) => new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/**
 * A day's waiting line, for staff (D16). A place that opens goes to whoever stands first. A home may be put before the
 * others, for a reason that stays on record. It takes no place from anybody, and no home or crew reads of it.
 */
export default function AdminLine({ line, visits, onChange }: { line: Line; visits: crewDays.AdminCrewDayVisit[]; onChange: (line: Line) => void }) {
  // The home whose reason is being written.
  const [writing, setWriting] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  if (!line.homes.length && !line.record.length) return null;
  const nameOf = (bookingId: string) => {
    const visit = visits.find((one) => one.id === bookingId);
    return visit ? [visit.who.name || visit.who.email || 'A home', visit.address].filter(Boolean).join(', ') : 'A home';
  };
  const open = (bookingId: string) => { setWriting(bookingId); setNote(''); setProblem(''); };
  const act = async (bookingId: string, first: boolean) => {
    if (busy) return;
    if (first && note.trim().length < 5) { setProblem('Write down why, in a few words.'); return; }
    setBusy(bookingId);
    setProblem('');
    try {
      const answer = await crewDays.adminLine(bookingId, first, first ? note.trim() : '');
      open('');
      onChange(answer.line);
      toast.success(first ? 'Put first. It stays on record.' : 'Taken back. It stays on record.');
    } catch (error) { setProblem(apiError(error).message); }
    setBusy('');
  };
  return (
    <Card title="Waiting line" aside={line.homes.length ? <span className="text-sm text-app-text-secondary">{line.homes.length === 1 ? '1 home' : `${line.homes.length} homes`}</span> : null}>
      <p className="text-sm leading-5 text-app-text-strong">{line.text}</p>
      {line.homes.length > 0 && <ol className="mt-3 divide-y divide-app-border-subtle border-t border-app-border-subtle">{line.homes.map((home) => (
        <li key={home.booking_id} className="space-y-2 py-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <p className="min-w-0 flex-1 text-sm leading-5 text-app-text"><span className="font-semibold">{home.place}. </span><a href={`#visit-${home.booking_id}`} className="break-words font-semibold hover:underline">{nameOf(home.booking_id)}</a></p>
            {home.first && <Chip tone="info">Moved up</Chip>}
            {writing !== home.booking_id && <button type="button" className={quietButton} disabled={Boolean(busy)} aria-label={`${home.first ? 'Take back' : 'Put first'}: ${nameOf(home.booking_id)}`} onClick={() => (home.first ? void act(home.booking_id, false) : open(home.booking_id))}><Busy on={busy === home.booking_id && Boolean(home.first)}>{home.first ? 'Take back' : 'Put first'}</Busy></button>}
          </div>
          {home.first && <p className="break-words text-[0.8125rem] leading-5 text-app-text-secondary">{[home.first.by, moment(home.first.at)].filter(Boolean).join(', ')}{home.first.note ? `: “${home.first.note}”` : ''}</p>}
          {writing === home.booking_id && <div className="space-y-2">
            <Field label="Why this home comes first" hint="Staff read this. It stays on record, also if you take it back.">{(p) => <TextArea {...p} rows={2} maxLength={500} autoFocus value={note} disabled={Boolean(busy)} onChange={(e) => { setNote(e.target.value); setProblem(''); }} />}</Field>
            <Problem>{problem}</Problem>
            <div className="flex flex-wrap gap-2"><button type="button" className={`${secondaryButton} !w-auto`} disabled={Boolean(busy)} onClick={() => void act(home.booking_id, true)}><Busy on={Boolean(busy)}>Put first</Busy></button><button type="button" className={quietButton} disabled={Boolean(busy)} onClick={() => open('')}>Back</button></div>
          </div>}
        </li>))}</ol>}
      {!writing && <Problem>{problem}</Problem>}
      {line.record.length > 0 && <details className="mt-3"><summary className="min-h-11 cursor-pointer py-2.5 text-sm font-semibold leading-6 text-app-text">What was done to this line ({line.record.length})</summary>
        <ul className="space-y-1.5 text-[0.8125rem] leading-5 text-app-text-secondary">{line.record.map((one) => <li key={`${one.booking_id}${one.at}`} className="break-words">
          {moment(one.at)}: {one.asked ? `${nameOf(one.booking_id)} was asked for a place. It stands in line like any other now.` : `${one.by ?? 'Staff'} ${one.on ? 'put' : 'took back'} ${nameOf(one.booking_id)}${one.on ? ' first' : ''}${one.note ? `: “${one.note}”` : '.'}`}</li>)}</ul></details>}
    </Card>
  );
}
