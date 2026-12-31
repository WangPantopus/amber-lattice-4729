'use client';

import { useEffect, useRef, useState } from 'react';
import { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import { isServerBehind } from '@/lib/optionalRead';
import { Busy, Field, Problem, Rows, StateCard, TextArea, quietButton, secondaryButton } from './parts';

type Proof = crewDays.AdminCrewDayProof;
const TONES: Record<string, crewDays.Tone> = { covers: 'good', check: 'warn', not_enough: 'warn' };
const said = (error: unknown) => (isServerBehind(error) ? (error as Error).message : apiError(error).message);

/**
 * Whether the hold on a home's card outlasts what still has to come, and whether the home knows that the work is done. The sum is the
 * server's: nobody decides here that a hold is long enough, and nothing here charges.
 */
export default function HoldProof({ visitId, given = null, auto = false, onChange }: { visitId: string; /** Read already, with the list. */ given?: Proof | null; /** Read at once: finished work, whose money still has to come. */ auto?: boolean; onChange?: () => void }) {
  const [proof, setProof] = useState<Proof | null>(given);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const [answer, setAnswer] = useState('');
  const [writing, setWriting] = useState(false);
  const [note, setNote] = useState('');
  const [wrong, setWrong] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (given) setProof(given); }, [given]);
  useEffect(() => {
    if (given || !auto) return;
    // A server from before this has no such page: the button stays, and says so when it is pressed.
    crewDays.adminProof(visitId).then((r) => setProof(r.proof)).catch(() => {});
  }, [auto, given, visitId]);
  const read = async () => {
    setBusy('read');
    setProblem('');
    try { setProof((await crewDays.adminProof(visitId)).proof); setTimeout(() => box.current?.focus({ preventScroll: true }), 0); } catch (error) { setProblem(said(error)); }
    setBusy('');
  };
  const step = async (key: 'tell' | 'reached') => {
    if (busy) return;
    if (key === 'reached' && !note.trim()) { setWrong('Say how you reached them.'); return; }
    setBusy(key);
    setProblem('');
    setAnswer('');
    try {
      if (key === 'tell') { const r = await crewDays.adminTellAgain(visitId); setProof(r.proof); setAnswer(r.text); } else {
        setProof((await crewDays.adminReached(visitId, note.trim())).proof);
        setWriting(false);
        setNote('');
        toast.success('Written down.');
      }
      onChange?.();
    } catch (error) {
      if (key === 'reached' && apiError(error).status === 422) setWrong(said(error)); else setProblem(said(error));
      // The home opened it, or a notice arrived meanwhile: what is so now is read again.
      if (['ALREADY_TOLD', 'CHANGED'].includes(String(apiError(error).code))) await crewDays.adminProof(visitId).then((r) => setProof(r.proof)).catch(() => {});
    }
    setBusy('');
  };
  if (!proof) return <div className="mt-3 space-y-2">{problem && <Problem>{problem}</Problem>}<button type="button" className={`${quietButton} -ml-3`} disabled={Boolean(busy)} onClick={() => void read()}><Busy on={busy === 'read'}>Hold and notice</Busy></button></div>;
  const { sum, steps, can, reached } = proof;
  return (
    <div ref={box} tabIndex={-1} className="mt-3 space-y-3 rounded-xl border border-app-border p-3 outline-none">
      <p className="text-sm font-bold leading-5 text-app-text">Hold and notice</p>
      {sum ? <><StateCard tone={TONES[sum.verdict] ?? 'neutral'} title={sum.text} body={`${sum.ends_text}.`} />
        {sum.parts.length > 0 && <div><p className="mb-1 text-sm font-semibold leading-5 text-app-text">Still to come before the money</p><Rows rows={sum.parts.map((part) => ({ label: part.text, value: `${part.hours} ${part.hours === 1 ? 'hour' : 'hours'}` }))} /></div>}</>
        : <p className="text-sm leading-5 text-app-text-secondary">Nothing is held that still has to be paid.</p>}
      <Rows rows={steps.map((one) => ({ label: one.label, value: one.text ?? 'Not yet' }))} />
      {reached && <p className="text-sm leading-5 text-app-text-strong">{reached.text}{reached.note && <span className="block whitespace-pre-wrap break-words">“{reached.note}”</span>}</p>}
      {answer && <p role="status" className="rounded-xl bg-app-surface-sunken p-3 text-sm leading-5 text-app-text">{answer}</p>}
      {problem && <Problem>{problem}</Problem>}
      {(can.tell || can.reached) && !writing && <div className="flex flex-wrap gap-2">{can.tell && <button type="button" className={`${secondaryButton} !w-auto`} disabled={Boolean(busy)} onClick={() => void step('tell')}><Busy on={busy === 'tell'}>Send the notice again</Busy></button>}
        {can.reached && <button type="button" className={`${secondaryButton} !w-auto`} disabled={Boolean(busy)} onClick={() => setWriting(true)}>I reached them</button>}</div>}
      {writing && <form noValidate className="space-y-2.5" onSubmit={(e) => { e.preventDefault(); void step('reached'); }}>
        <Field label="How did you reach them?" hint="Staff read this. It doesn't begin the home's 24 hours: only its own look or a notice that arrives does." error={wrong || null}>{(p) => <TextArea {...p} autoFocus rows={2} maxLength={300} value={note} disabled={Boolean(busy)} onChange={(e) => { setWrong(''); setNote(e.target.value); }} />}</Field>
        <div className="flex flex-wrap gap-2"><button type="submit" className={`${secondaryButton} !w-auto`} disabled={Boolean(busy)}><Busy on={busy === 'reached'}>Write it down</Busy></button><button type="button" className={quietButton} disabled={Boolean(busy)} onClick={() => { setWrong(''); setWriting(false); }}>Back</button></div></form>}
    </div>
  );
}
