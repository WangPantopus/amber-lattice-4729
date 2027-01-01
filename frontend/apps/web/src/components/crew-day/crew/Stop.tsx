'use client';

import { useEffect, useRef, useState } from 'react';
import { Phone, Siren } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import PhotoPicker, { type PickedPhoto } from '../PhotoPicker';
import { Busy, Card, Checks, Choice, Field, Photos, Problem, StateCard, TextArea, crewButton, quietButton, secondaryButton } from '../parts';

type Home = crewDays.CrewDayHomePage;
/** What was picked and typed and not sent yet, kept by whoever opened the form: a tap beside the sheet loses nothing. */
export interface StopTyped { reason?: crewDays.CrewDayStopReason | null; note?: string; done?: string[]; far?: string; photos?: PickedPhoto[] }
/** A form that takes another's place in the sheet takes the focus with it. */
const useArrival = () => { const box = useRef<HTMLDivElement>(null); useEffect(() => { box.current?.focus({ preventScroll: true }); }, []); return box; };
type Send = (call: () => Promise<{ home: Home }>, done: string) => void;
interface FormProps { home: Home; busy: boolean; problem: string; onSend: Send }

const REASONS: [crewDays.CrewDayStopReason, string, string, boolean][] = [
  ['hurt', 'Someone is hurt', 'Pantopus support hears at once', true],
  ['unsafe', "It isn't safe here", 'Support and your manager hear at once', true],
  ['we_broke', 'We broke something', 'Support and your manager hear at once', true],
  ['wrong_home', 'This is the wrong home', 'Support and your manager hear at once', true],
  ['time', 'We ran out of time', '', false],
  ['weather', 'The weather stopped us', '', false],
  ['other', "We can't finish for another reason", '', false],
];

/** Whom somebody who only works the route calls. Without a number it is said all the same; an older server says nothing of it. */
export function ManagerCall({ phone }: { phone: crewDays.CrewDayPhone | null | undefined }) {
  if (phone === undefined) return null;
  return phone ? <a href={`tel:${phone.number}`} className={secondaryButton}><Phone className="h-4 w-4 flex-none" aria-hidden />Call your manager, {phone.text}</a> : <p className="text-sm font-medium leading-5 text-app-text">Call your manager.</p>;
}

/**
 * Stopping at one home: a reason and one press. Nothing else is asked first, whatever the reason; words are welcome and
 * never needed. The press sits apart from the choice, so a thumb that slips tells nobody that somebody is hurt.
 */
export function StopForm({ home, manager, typed, busy, problem, onSend, onDamage, onStuck }: Omit<FormProps, 'home'> & { home: crewDays.CrewDayHome; manager?: crewDays.CrewDayPhone | null; typed: StopTyped; onDamage: (() => void) | null; onStuck: (() => void) | null }) {
  const [reason, setReason] = useState<crewDays.CrewDayStopReason | null>(typed.reason ?? null);
  const [note, setNote] = useState(typed.note ?? '');
  const box = useArrival();
  const where = home.address?.line ?? home.label;
  const write = (text: string) => { typed.note = text; setNote(text); };
  // Words about somebody hurt are support's alone: another reason has other readers, so they don't go along.
  const pick = (next: crewDays.CrewDayStopReason) => { if (reason === 'hurt' && next !== 'hurt') write(''); typed.reason = next; setReason(next); };
  const started = Boolean(home.started_at);
  return (
    <div ref={box} tabIndex={-1} className="space-y-4 outline-none [&_textarea]:scroll-mb-32">
      <p className="flex items-start gap-2.5 rounded-xl bg-app-error-bg p-3 text-[0.9375rem] font-semibold leading-6 text-app-text"><Siren className="mt-0.5 h-5 w-5 flex-none text-app-error" aria-hidden />If anyone is hurt or in danger, call 911 first.</p>
      <ManagerCall phone={manager} />
      <p className="text-sm leading-5 text-app-text-strong">This stops <strong className="font-semibold text-app-text">{where}</strong> alone. The other homes go on.</p>
      <fieldset className="space-y-2"><legend className="sr-only">What is the problem at {where}?</legend>
        {REASONS.filter(([, , , early]) => started || early).map(([key, title, told]) => <Choice key={key} crew name="crew-day-stop" checked={reason === key} onChange={() => pick(key)} title={key === 'wrong_home' ? `We're not at ${where}` : title} detail={told || undefined} />)}</fieldset>
      {reason && <Field label="Anything they should know? (optional)" hint={reason === 'hurt' ? 'Only Pantopus support reads this.' : 'Your manager and Pantopus support read this.'}>{(p) => <TextArea {...p} rows={2} maxLength={1000} value={note} onChange={(e) => write(e.target.value)} />}</Field>}
      <div className="sticky bottom-0 z-10 -mx-4 space-y-2.5 bg-app-surface px-4 py-2.5"><Problem>{problem}</Problem>
        <button type="button" className={`${crewButton} min-h-14 !bg-app-error-solid`} disabled={busy || !reason} onClick={() => { if (reason) onSend(() => crewDays.stopWork(home.id, { reason, ...(note.trim() ? { note: note.trim() } : {}) }), started ? 'Stopped. Nothing is charged for now.' : 'Sent. Nothing starts at this home.'); }}><Busy on={busy}>{!reason ? 'Pick what happened' : started ? 'Stop work here' : "Don't start here"}</Busy></button></div>
      <div className="border-t border-app-border pt-2">
        {onDamage && <button type="button" className={`${quietButton} w-full`} onClick={onDamage}>Note damage that was already here</button>}
        {onStuck && <button type="button" className={`${quietButton} w-full`} onClick={onStuck}>We can&apos;t get in</button>}
      </div>
    </div>
  );
}

/** What was done before the stop, for whoever sets a price. The worker names no amount. */
export function StopReportForm({ home, typed, busy, problem, onSend }: FormProps & { typed: StopTyped }) {
  const before = home.stop?.report;
  // What the visit includes and every extra they took; two of one name are one line to tick.
  const lines = [...new Set([...home.included, ...(home.extras ?? []).filter((one) => one.state !== 'released').map((one) => one.label)])];
  const [done, setDone] = useState<string[]>(typed.done ?? before?.done ?? []);
  const [note, setNote] = useState(typed.far ?? before?.note ?? '');
  const [photos, setPhotos] = useState<PickedPhoto[]>(typed.photos ?? before?.photos ?? []);
  const box = useArrival();
  useEffect(() => { Object.assign(typed, { done, far: note, photos }); }, [typed, done, note, photos]);
  const [missing, setMissing] = useState('');
  const send = () => {
    if (!done.length && !note.trim() && !photos.length) { setMissing('Tick what was done, write a line, or add a photo.'); return; }
    onSend(() => crewDays.reportStopped(home.id, { done, ...(note.trim() ? { note: note.trim() } : {}), photo_paths: photos.map((p) => p.path) }), 'Sent. Your manager and the household can read it.');
  };
  return (
    <div ref={box} tabIndex={-1} className="space-y-4 outline-none">
      <fieldset className="space-y-2"><legend className="mb-1.5 text-sm font-semibold text-app-text">What is done?</legend>
        {lines.map((line) => <Choice key={line} crew type="checkbox" checked={done.includes(line)} onChange={() => { setMissing(''); setDone(done.includes(line) ? done.filter((one) => one !== line) : [...done, line]); }} title={line} />)}</fieldset>
      <Field label="How far did you get? (optional)" hint="The household reads this and sees the photos. Write nothing about anyone who is hurt.">{(p) => <TextArea {...p} rows={2} maxLength={500} value={note} placeholder="Front gutters are clear. The back isn't started." onChange={(e) => { setMissing(''); setNote(e.target.value); }} />}</Field>
      <Field label="Photos, only if it's safe">{() => <PhotoPicker label="Add photos" max={8} photos={photos} onPhotos={(next) => { setMissing(''); setPhotos(next); }} send={(file) => crewDays.uploadWorkPhoto(home.id, file, 'answer')} forget={(path) => crewDays.leaveOutWorkPhoto(home.id, path)} />}</Field>
      <p className="text-sm leading-5 text-app-text-secondary">You don&apos;t set a price here. A manager does, and the household decides.</p>
      <Problem>{missing || problem}</Problem>
      <button type="button" className={crewButton} disabled={busy} onClick={send}><Busy on={busy}>Send what was done</Busy></button>
    </div>
  );
}

/** Damage that was there before the crew touched anything. It stops nothing. */
export function DamageForm({ home, busy, problem, onSend }: FormProps) {
  const [note, setNote] = useState(home.existing_damage?.note ?? '');
  const [photos, setPhotos] = useState<PickedPhoto[]>(home.existing_damage?.photos ?? []);
  const [missing, setMissing] = useState(false);
  const box = useArrival();
  return (
    <div ref={box} tabIndex={-1} className="space-y-4 outline-none">
      <Field label="What was already damaged?" error={missing && !note.trim() ? 'Write what was damaged before you started.' : null} hint="The household reads this too. It stops nothing.">{(p) => <TextArea {...p} rows={3} maxLength={500} value={note} placeholder="The downspout by the garage was already bent." onChange={(e) => setNote(e.target.value)} />}</Field>
      <Field label="Photos (optional)">{() => <PhotoPicker label="Add photos" max={8} photos={photos} onPhotos={setPhotos} send={(file) => crewDays.uploadWorkPhoto(home.id, file, 'answer')} forget={(path) => crewDays.leaveOutWorkPhoto(home.id, path)} />}</Field>
      <Problem>{problem}</Problem>
      <button type="button" className={crewButton} disabled={busy} onClick={() => { if (!note.trim()) { setMissing(true); return; } onSend(() => crewDays.noteDamage(home.id, { note: note.trim(), photo_paths: photos.map((p) => p.path) }), 'Noted. The household sees it too.'); }}><Busy on={busy}>Save this note</Busy></button>
    </div>
  );
}

/** Where a stop stands, in the server's words: why, who was told, until when the card is held, and what was done. */
export function Stopped({ stop }: { stop: crewDays.CrewDayStop }) {
  return (
    <div className="space-y-4">
      <StateCard tone="warn" title={`Stopped: ${stop.reason_text}`} body={stop.told_text}>
        <div className="space-y-1 text-sm leading-5 text-app-text-strong">
          <p>{stop.at_text}. The full price can&apos;t be charged while it is stopped.</p>
          {stop.urgent && <p className="font-semibold text-app-text">{stop.cleared ? 'Pantopus support says that work may go on.' : 'Work goes on here only after Pantopus support says so.'}</p>}
          {stop.hold_text && <p>{stop.hold_text}</p>}
        </div>
      </StateCard>
      {stop.note && <Card title="What was written"><p className="whitespace-pre-wrap break-words text-sm leading-5 text-app-text-strong">{stop.note}</p>{stop.photos && stop.photos.length > 0 && <div className="mt-3"><Photos photos={stop.photos} label="Photo from the stop" /></div>}</Card>}
      {stop.report && <StopReport report={stop.report} />}
    </div>
  );
}

export function StopReport({ report }: { report: NonNullable<crewDays.CrewDayStop['report']> }) {
  return (
    <Card title="What was done"><div className="space-y-3">
      {report.done.length > 0 ? <Checks items={report.done} /> : <p className="text-sm leading-5 text-app-text-strong">Nothing from the list was ticked.</p>}
      {report.note && <p className="whitespace-pre-wrap break-words text-sm leading-5 text-app-text-strong">{report.note}</p>}
      <Photos photos={report.photos} label="Photo of what was done" />
      <p className="text-[0.8125rem] leading-5 text-app-text-secondary">{report.at_text}</p>
    </div></Card>
  );
}
