'use client';

import { useId, useState } from 'react';
import * as api from '@pantopus/api';

/**
 * The way to support from a task's payment, for whoever paid. The message goes out with the task, the payment and the
 * amount in it, so nobody has to look them up; the answer comes by email. For work marked done (`problem`) it also stops
 * the clock: nothing is confirmed or charged by itself from then on.
 */
export default function AskSupportAboutTask({ gigId, paymentId, charged, amount, problem = false, again = false, onSent }: {
  gigId: string; paymentId?: string; charged?: boolean; amount?: string; problem?: boolean; again?: boolean; onSent?: () => void;
}) {
  const field = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState('');

  if (state === 'sent') return <p role="status" className="text-sm text-app-text">{problem ? 'We have your message and answer by email. Nothing happens by itself until it’s settled.' : 'We have your message and answer by email.'}</p>;
  if (!open) return (
    <button type="button" onClick={() => setOpen(true)} className="block text-sm font-medium text-primary-600">{problem && !again ? 'Report a problem' : 'Write to support about this task'}</button>
  );

  async function send() {
    const said = text.trim();
    if (said.length < 5) { setError('Tell us in a few words what went wrong.'); return; }
    setState('sending');
    setError('');
    try {
      if (problem) {
        await api.gigs.reportProblem(gigId, said);
        setState('sent');
        onSent?.();
        return;
      }
      const about = [charged ? 'A refund for a task' : 'A task whose payment is still held', `Task: ${window.location.origin}/gigs/${gigId}`,
        `Payment: ${paymentId ?? 'none'}`, `Amount: ${amount ?? 'none'}`];
      await api.support.sendFeedback(`${about.join('\n')}\n\n${said}`, 'problem');
      setState('sent');
    } catch (cause) {
      setState('idle');
      // The server says what holds: that it is confirmed already, or that the clock stopped and the message has to go again.
      setError(problem && cause instanceof Error && cause.message ? cause.message : 'Your message didn’t go out. Please try again.');
      if (problem) onSent?.();
    }
  }

  return (
    <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void send(); }}>
      <label htmlFor={field} className="block text-sm">What went wrong?</label>
      <textarea id={field} value={text} onChange={(event) => { setText(event.target.value); setError(''); }} rows={3} maxLength={3000} disabled={state === 'sending'} autoFocus
        className="block w-full rounded-lg border border-app-border bg-app-surface p-2 text-sm" />
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <button type="submit" disabled={state === 'sending'} className="rounded-lg bg-primary-600 hover:bg-primary-700 px-3 py-2 text-sm text-white disabled:opacity-50">
        {state === 'sending' ? 'Sending…' : 'Send to support'}
      </button>
      <button type="button" disabled={state === 'sending'} onClick={() => setOpen(false)} className="ml-3 text-sm">Cancel</button>
    </form>
  );
}
