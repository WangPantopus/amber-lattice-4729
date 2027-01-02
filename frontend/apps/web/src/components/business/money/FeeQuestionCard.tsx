'use client';

import { useId, useState, type FormEvent } from 'react';
import { businessMoney } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';

/**
 * "This was already my customer", under the fee of a payment: the business says why, a person at Pantopus answers by a day, and the answer stands here.
 * The server says whether it can be asked (backend/services/businessMoney/feeCases.js) and has every word of its state.
 */
export default function FeeQuestionCard({ businessId, paymentId, fee, onPayment }: {
  businessId: string;
  paymentId: string;
  fee: businessMoney.FeeQuestion;
  onPayment: (payment: businessMoney.PaymentDetail) => void;
}) {
  const id = useId();
  const [writing, setWriting] = useState(false);
  const [way, setWay] = useState<businessMoney.FeeQuestionWay | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const { question } = fee;
  const ready = way !== null && reason.trim().length >= 5;

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy || !way) return;
    setBusy(true); setMessage('');
    try {
      const r = await businessMoney.askAboutFee(businessId, paymentId, { reason: reason.trim(), way });
      setWriting(false); setReason(''); setWay(null);
      toast.success('Sent. Pantopus support looks at it.');
      onPayment(r.payment);
    } catch (e) {
      const problem = apiError(e);
      setMessage(problem.message);
      // Something changed meanwhile: the payment as it is now. What was typed stays while it can still be sent.
      if (problem.status === 409) businessMoney.getPayment(businessId, paymentId).then((r) => onPayment(r.payment)).catch(() => undefined);
    } finally { setBusy(false); }
  };

  return (
    <section className="space-y-3 rounded-xl border border-app-border p-4" data-testid="fee-question">
      {question && (
        <div className="space-y-1 text-sm" aria-live="polite">
          <p className="font-semibold text-app-text">{question.state === 'open' ? 'You asked about this fee' : question.state === 'yes' ? 'Fee corrected' : 'The fee stays as it is'} <span className="font-normal text-app-text-secondary">{question.number}</span></p>
          {question.state !== 'no' && <p className="text-app-text">{question.text}</p>}
          {question.answer && <p className="break-words text-app-text">Pantopus support says: “{question.answer.note}”</p>}
          <p className="break-words text-app-text-secondary">You wrote: “{question.reason}”</p>
          {question.before && <p className="break-words text-app-text-secondary">The answer before was no: “{question.before.note}”</p>}
        </div>
      )}
      {fee.can_ask && !writing && (
        <div className="space-y-1">
          <button type="button" onClick={() => setWriting(true)} data-testid="fee-question-open"
            className="min-h-[44px] w-full rounded-lg border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover">
            {fee.again ? 'Ask once more' : 'This was already my customer'}
          </button>
          {!fee.again && <p className="text-xs text-app-text-secondary">If it was, the fee is lower: about {fee.cents_text} comes back to you.</p>}
        </div>
      )}
      {fee.can_ask && writing && (
        <form onSubmit={(event) => void send(event)} className="space-y-3">
          <fieldset className="space-y-1">
            <legend className="mb-1 text-sm font-semibold text-app-text">How did you know them?</legend>
            {fee.ways.map((one) => (
              <label key={one.key} className="flex min-h-[40px] cursor-pointer items-center gap-2 text-sm text-app-text">
                <input type="radio" name={`${id}-way`} value={one.key} checked={way === one.key} onChange={() => setWay(one.key)} className="h-4 w-4 accent-violet-600" />
                {one.text}
              </label>
            ))}
          </fieldset>
          <div>
            <label htmlFor={`${id}-reason`} className="mb-1 block text-sm font-semibold text-app-text">{fee.again ? 'What is new?' : 'Tell us more'}</label>
            <textarea id={`${id}-reason`} rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="fee-question-reason"
              placeholder="For example, when they first bought from you" className="w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text sm:text-sm" />
            <p className="text-xs text-app-text-secondary">Pantopus support reads this. Your customer isn’t told.</p>
          </div>
          <div className="flex gap-2">
            <button type="submit" disabled={busy || !ready} data-testid="fee-question-send" className="min-h-[44px] flex-1 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">{busy ? 'Sending…' : 'Send'}</button>
            <button type="button" disabled={busy} onClick={() => { setWriting(false); setMessage(''); }} className="min-h-[44px] rounded-lg px-4 text-sm font-medium text-app-text-secondary hover:bg-app-hover">Not now</button>
          </div>
        </form>
      )}
      {message && <p role="alert" className="text-sm text-red-600">{message}</p>}
    </section>
  );
}
