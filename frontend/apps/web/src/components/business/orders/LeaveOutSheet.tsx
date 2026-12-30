'use client';

import { useEffect, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { QueueOrder } from '@pantopus/api/endpoints/storefrontOrders';
import BottomSheet from '@/components/ui/BottomSheet';
import { orderProblem } from '@/components/storefront/storeWords';
import { leftOf } from './DeliverySteps';

/**
 * Something of a delivery isn't there: it is left out and its money goes back, the rest is still brought. Nothing else is put in its place. One
 * request for one choice, so a lost answer is finished and never paid twice.
 */
export default function LeaveOutSheet({ businessId, order, onDone, onClose, onStale }: {
  businessId: string;
  order: QueueOrder;
  onDone: (order: QueueOrder, words: string) => void;
  onClose: () => void;
  onStale: () => void;
}) {
  const [gone, setGone] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  /** Sent, and no answer came: exactly these are sent again, whatever the order says by now. */
  const [unsure, setUnsure] = useState<{ id: string; quantity: number }[] | null>(null);
  const request = useRef(crypto.randomUUID());
  // As it was when this opened: a line that went through meanwhile doesn't vanish from under the question.
  const [lines] = useState(() => order.items.map((line) => ({ ...line, left: leftOf(order, line.id) })).filter((line) => line.left > 0));
  const chosen = lines.filter((line) => gone[line.id] > 0);
  const customer = order.customer.first_name || 'Your customer';
  const set = (id: string, count: number) => { setGone({ ...gone, [id]: count }); setProblem(''); };
  const items = unsure ?? chosen.map((line) => ({ id: line.id, quantity: gone[line.id] }));
  // What it comes to, by the server: shown before anything goes back.
  const [amount, setAmount] = useState<string | null>(null);
  const asked = JSON.stringify(items);
  useEffect(() => {
    if (unsure) return undefined;
    setAmount(null);
    const want: { id: string; quantity: number }[] = JSON.parse(asked);
    if (!want.length) return undefined;
    let over = false;
    const timer = setTimeout(() => {
      storefrontOrders.previewLeftOut(businessId, order.id, { items: want, client_request_id: request.current })
        .then((answer) => { if (!over) setAmount(answer.refund.amount_text); }, (error) => { if (!over) setProblem(orderProblem(error).text); });
    }, 250);
    return () => { over = true; clearTimeout(timer); };
  }, [asked, unsure, businessId, order.id]);

  const send = async () => {
    setBusy(true);
    setProblem('');
    try {
      const { order: next, refund } = await storefrontOrders.leaveOutOfOrder(businessId, order.id, { items, client_request_id: request.current });
      onDone(next, !refund ? 'It stands on the order.' : refund.status === 'refused' ? `It stands on the order. Its money didn’t go back: ${refund.text}` : `${refund.amount_text} ${refund.status === 'pending' ? 'is on its way back' : 'went back'} to ${order.customer.first_name || 'your customer'}.`);
    } catch (error) {
      const said = orderProblem(error);
      const refused = said.status !== undefined && said.status >= 400 && said.status < 500 && said.status !== 408;
      // Refused: another choice is another request. No answer: only this very one is sent again.
      if (refused) request.current = crypto.randomUUID();
      setUnsure(refused ? null : items);
      setProblem(refused ? said.text : 'We couldn’t tell if that went through. Send it again: it only counts once.');
      onStale();
      setBusy(false);
    }
  };
  const round = 'flex h-11 w-11 items-center justify-center rounded-full border border-app-border text-app-text hover:bg-app-hover disabled:opacity-40';
  return (
    <BottomSheet open overTable onClose={() => { if (!busy) onClose(); }} title={`What isn’t in ${order.order_number}?`} subhead={`${customer} gets the money for it back. The delivery fee stays, and the rest is still delivered.`}
      footer={(
        <div className="flex gap-3">
          <button type="button" disabled={busy} onClick={onClose} className="h-11 flex-1 rounded-xl border border-app-border text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">{unsure ? 'Close' : 'It’s all there'}</button>
          <button type="button" disabled={busy || !items.length} onClick={() => void send()} data-testid="leave-out-send" className="min-h-11 flex-1 basis-40 rounded-xl bg-red-600 px-2 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50">{busy ? 'Sending…' : unsure ? 'Send it again' : amount ? `Leave out and refund ${amount}` : 'Leave out and refund'}</button>
        </div>
      )}>
      <ul className="divide-y divide-app-border-subtle">
        {lines.map((line) => {
          const count = gone[line.id] ?? 0;
          return (
            <li key={line.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0 text-sm text-app-text"><span className="font-semibold">{line.name}</span>{line.modifiers_summary && <span className="block text-xs text-app-text-secondary">{line.modifiers_summary}</span>}
                <span className="block text-xs text-app-text-secondary">{line.left} to deliver</span></span>
              <span className="flex shrink-0 items-center gap-2" role="group" aria-label={`${line.name} left out`}>
                <button type="button" className={round} disabled={busy || unsure !== null || count === 0} onClick={() => set(line.id, count - 1)} aria-label={`Leave out one ${line.name} less`}><Minus className="h-4 w-4" aria-hidden /></button>
                <span className="w-6 text-center text-sm font-bold tabular-nums text-app-text" aria-live="polite" data-testid={`gone-${line.name}`}>{count}</span>
                <button type="button" className={round} disabled={busy || unsure !== null || count >= line.left} onClick={() => set(line.id, count + 1)} aria-label={`Leave out one more ${line.name}`}><Plus className="h-4 w-4" aria-hidden /></button>
              </span>
            </li>
          );
        })}
      </ul>
      {problem && <p role="alert" className="mt-2 text-sm text-red-600">{problem}</p>}
    </BottomSheet>
  );
}
