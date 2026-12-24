'use client';

// The shop's side (contract 14, section 8): on the order's ticket, what the customer asks for, in their words, and two
// answers. Paying back is today's own refund sheet; "We can't" is a word to the customer, never money.

import { useState } from 'react';
import { storefrontOrders } from '@pantopus/api';
import type { QueueOrder } from '@pantopus/api/endpoints/storefrontOrders';
import BottomSheet from '@/components/ui/BottomSheet';
import { toast } from '@/components/ui/toast-store';
import { orderProblem } from '@/components/storefront/storeWords';

const MOST = 200;
/** Before it is picked up, paying all of it back ends the order. */
export const endsTheOrder = (order: QueueOrder) => !!order.refund_ask && ['accepted', 'preparing', 'ready'].includes(order.status);

export default function RefundAsk({ businessId, order, onRefund, onAnswered, onStale }: {
  businessId: string; order: QueueOrder; onRefund: () => void; onAnswered: (order: QueueOrder) => void; onStale: () => void;
}) {
  const [saying, setSaying] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const ask = order.refund_ask;
  if (!ask) return null;
  const name = order.customer.first_name || 'Your customer';
  const sayNo = async () => {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      const answer = await storefrontOrders.declineRefundAsk(businessId, order.id, note.trim() || null);
      setSaying(false);
      toast.success(`${name} knows you can’t.`);
      onAnswered(answer.order);
    } catch (error) {
      const now = (error as { data?: { order?: QueueOrder } } | null)?.data?.order;
      const why = orderProblem(error);
      if (now || why.status === 409) {
        // Someone on the team was faster, or it ended meanwhile: the ticket as it is now.
        setSaying(false);
        toast.info(why.text);
        if (now) onAnswered(now); else onStale();
      } else setProblem(why.status && why.status < 500 ? why.text : 'That didn’t send. Try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3" data-testid="refund-ask">
      <p className="text-sm font-bold text-app-text">{ask.title}</p>
      {ask.words ? <p className="mt-0.5 break-words text-sm text-app-text">“{ask.words}”</p> : null}
      {ask.line ? <p className="mt-0.5 text-sm text-app-text-secondary">{ask.line}</p> : null}
      {ask.note_only ? null : (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={onRefund} data-testid="refund-ask-yes" className="min-h-[44px] flex-1 basis-32 rounded-xl bg-violet-600 px-4 py-2 text-sm font-bold text-white hover:bg-violet-700">Refund {order.total_text}</button>
          <button type="button" onClick={() => setSaying(true)} data-testid="refund-ask-no" className="min-h-[44px] flex-1 basis-32 rounded-xl border border-app-border bg-app-surface px-4 py-2 text-sm font-semibold text-app-text hover:bg-app-hover">We can’t refund this</button>
        </div>
      )}
      <BottomSheet open={saying} overTable onClose={() => { if (!busy) setSaying(false); }} title="We can’t refund this" subhead={`Order ${order.order_number}`}
        footer={<button type="button" disabled={busy} onClick={() => { void sayNo(); }} data-testid="refund-ask-send-no" className="min-h-[48px] w-full rounded-xl bg-violet-600 px-4 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50">{busy ? 'Sending…' : `Tell ${name}`}</button>}>
        <label className="block text-sm font-semibold text-app-text">Why not? (optional)
          <textarea rows={3} maxLength={MOST} value={note} onChange={(event) => { setNote(event.target.value); setProblem(''); }} className="mt-1.5 w-full resize-y rounded-xl border border-app-border bg-app-surface p-3 text-base font-normal text-app-text" /></label>
        <p className="mt-1 text-xs text-app-text-secondary">{name} reads this.</p>
        {problem ? <p role="alert" className="mt-2 text-sm text-red-600">{problem}</p> : null}
      </BottomSheet>
    </div>
  );
}
