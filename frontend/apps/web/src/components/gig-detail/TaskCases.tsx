import { useId, useRef, useState } from 'react';
import * as api from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';

const LEGS = [['', 'The whole task'], ['pickup', 'The pickup'], ['dropoff', 'The drop-off']] as const;
type Leg = (typeof LEGS)[number][0];

/** "Something went wrong": a quiet row that opens a small form. Support then has a case with a number and a time. */
function OpenCase({ gigId, delivery, onChanged }: { gigId: string; delivery: boolean; onChanged?: () => void }) {
  const field = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [leg, setLeg] = useState<Leg>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The same words sent again, after an answer that was lost, are the same case.
  const press = useRef<{ said: string; leg: Leg; id: string } | null>(null);
  const sending = useRef(false);

  async function send() {
    const said = text.trim();
    if (sending.current) return;
    if (said.length < 5) { setError('Tell us in a few words what went wrong.'); return; }
    if (press.current?.said !== said || press.current.leg !== leg) press.current = { said, leg, id: crypto.randomUUID() };
    sending.current = true; setBusy(true); setError('');
    try {
      const { case: now } = await api.gigs.openTaskCase(gigId, { message: said, ...(leg ? { leg } : {}), request_id: press.current.id });
      if (now && now.said !== said) toast.info(`Case ${now.case_no} is open already, and what you wrote now isn’t in it. Tell support when they write to you.`);
      else toast.success(now ? `We have it. Your case is ${now.case_no}.` : 'We have it.');
      press.current = null; setOpen(false); setText(''); setLeg('');
      onChanged?.();
    } catch (cause) {
      const status = (cause as { statusCode?: number } | null)?.statusCode;
      setError(status && status < 500 && cause instanceof Error && cause.message ? cause.message : 'We couldn’t tell if that arrived. Send it again: it stays one case.');
    } finally { sending.current = false; setBusy(false); }
  }

  if (!open) return <button type="button" onClick={() => setOpen(true)} className="block min-h-[44px] text-left text-sm font-medium text-app-text-secondary hover:text-app-text hover:underline" data-testid="task-case-open">Something went wrong</button>;
  return (
    <form className="space-y-3 rounded-xl border border-app-border bg-app-surface p-5" data-testid="task-case-form" onSubmit={(event) => { event.preventDefault(); void send(); }}>
      <h3 className="font-semibold text-app-text">Something went wrong</h3>
      <p className="text-sm text-app-text-secondary">A person at Pantopus reads this and answers. The other side doesn’t see what you write.</p>
      {delivery && (
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium text-app-text">What is it about?</legend>
          {LEGS.map(([key, label]) => (
            <label key={key} className="flex min-h-[36px] items-center gap-2 text-sm text-app-text">
              <input type="radio" name={`${field}-leg`} checked={leg === key} disabled={busy} onChange={() => { setLeg(key); setError(''); }} /> {label}
            </label>
          ))}
        </fieldset>
      )}
      <div>
        <label htmlFor={field} className="block text-sm font-medium text-app-text">What went wrong?</label>
        <textarea id={field} value={text} onChange={(event) => { setText(event.target.value); setError(''); }} rows={3} maxLength={3000} disabled={busy} autoFocus
          className="mt-1 block w-full rounded-lg border border-app-border bg-app-surface p-2 text-sm text-app-text" />
      </div>
      {error && <p role="alert" className="text-sm text-app-error">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className="rounded-lg bg-primary-600 hover:bg-primary-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">{busy ? 'Sending…' : 'Send to support'}</button>
        <button type="button" disabled={busy} onClick={() => { setOpen(false); setError(''); }} className="rounded-lg border border-app-border px-3 py-2 text-sm font-medium text-app-text hover:bg-app-hover disabled:opacity-50">Never mind</button>
      </div>
    </form>
  );
}

/**
 * The support cases of a task, as one of its two people may read them: the number, how it stands, by when support answers, and how it ended.
 * The words come from the server (backend/services/gigCases.js), for both sides. Without an open one of their own they can open one.
 * @param canOpen false where the page offers "Report a problem" for the same moment
 */
export default function TaskCases({ gigId, cases, delivery, canOpen, onChanged }: { gigId: string; cases: api.gigs.TaskCases; delivery: boolean; canOpen: boolean; onChanged?: () => void }) {
  return (
    <>
      {cases.items.map((one) => {
        const open = one.state === 'open';
        return (
          <section key={one.id} aria-label={`Support case ${one.case_no}`} data-testid="task-case" data-state={one.state}
            className={`rounded-xl border p-5 space-y-2 ${open ? 'border-amber-200 bg-amber-50' : 'border-app-border bg-app-surface'}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h3 className={`font-semibold ${open ? 'text-amber-900' : 'text-app-text'}`}>Support case {one.case_no}</h3>
              <p className={`text-sm font-medium ${open ? 'text-amber-900' : 'text-app-text-secondary'}`}>{one.leg_text ? `${one.leg_text} · ` : ''}{one.state_text}</p>
            </div>
            <p className={`break-words text-sm ${open ? 'text-amber-900' : 'text-app-text'}`}>{one.line}</p>
            {one.mine && one.said ? <p className={`break-words text-sm ${open ? 'text-amber-900' : 'text-app-text-secondary'}`}>You wrote: “{one.said}”</p> : null}
          </section>
        );
      })}
      {canOpen && cases.can_open && !cases.items.some((one) => one.mine && one.state === 'open') ? <OpenCase gigId={gigId} delivery={delivery} onChanged={onChanged} /> : null}
    </>
  );
}
