'use client';

import { useEffect, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { authSessionMarker, storefrontOrders } from '@pantopus/api';
import type { LeaveOut, QueueOrder } from '@pantopus/api/endpoints/storefrontOrders';
import BottomSheet from '@/components/ui/BottomSheet';
import { orderProblem } from '@/components/storefront/storeWords';
import { toast } from '@/components/ui/toast-store';
import { leftOf } from './DeliverySteps';

const UNSURE = 'We couldn’t tell if that went through. Send it again: it only counts once.';
/** Sent, and no answer came. `by`: the sign-in it was sent with. `text`: the amount that was shown with it. */
interface Sent extends LeaveOut { by: string; text: string | null }
/** By order, for as long as the page is open. What a closed page leaves behind, the server finishes. Nobody else's request is ever sent again. */
const unsettled = new Map<string, Sent>();
const unsettledOf = (orderId: string) => { const sent = unsettled.get(orderId); return sent && sent.by === authSessionMarker() ? sent : null; };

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
  /** Exactly this is sent again, whatever the order says by now. */
  const [unsure, setUnsure] = useState<Sent | null>(() => unsettledOf(order.id));
  const [gone, setGone] = useState<Record<string, number>>(() => Object.fromEntries((unsure?.items ?? []).map((item) => [item.id, item.quantity])));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(unsure ? UNSURE : '');
  const request = useRef(crypto.randomUUID());
  const leftOutNow = order.delivery?.left_out.length ?? 0;
  const [seen] = useState(leftOutNow);
  // As it was when this opened: a line that went through meanwhile doesn't vanish from under the question.
  const [lines] = useState(() => order.items.map((line) => ({ ...line, left: leftOf(order, line.id) })).filter((line) => line.left > 0 || gone[line.id] > 0));
  const chosen = lines.filter((line) => gone[line.id] > 0);
  const customer = order.customer.first_name || 'Your customer';
  const set = (id: string, count: number) => { setGone({ ...gone, [id]: count }); setProblem(''); };
  const items = unsure?.items ?? chosen.map((line) => ({ id: line.id, quantity: gone[line.id] }));
  // A colleague left something out meanwhile: this choice was made without knowing that.
  const behind = leftOutNow !== seen && !busy && !unsure;
  useEffect(() => {
    if (!behind) return;
    onClose();
    toast.info(`${order.order_number} just changed. Look at it again.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [behind]);
  // What it comes to, by the server: shown before anything goes back.
  const [amount, setAmount] = useState<{ cents: number; text: string } | null>(null);
  const [again, setAgain] = useState(0);
  const asked = JSON.stringify(items);
  useEffect(() => {
    if (unsure) return undefined;
    setAmount(null);
    const want: { id: string; quantity: number }[] = JSON.parse(asked);
    if (!want.length) return undefined;
    let over = false;
    const timer = setTimeout(() => {
      storefrontOrders.previewLeftOut(businessId, order.id, { items: want, client_request_id: crypto.randomUUID(), seen_left_out: seen })
        .then((answer) => { if (!over) setAmount({ cents: answer.refund.amount_cents, text: answer.refund.amount_text }); }, (error) => { if (!over) setProblem(orderProblem(error).text); });
    }, 250);
    return () => { over = true; clearTimeout(timer); };
  }, [asked, unsure, again, seen, businessId, order.id]);

  const send = async () => {
    const sent: Sent = unsure ?? { items, client_request_id: request.current, seen_left_out: seen, by: authSessionMarker(), text: amount && amount.cents > 0 ? amount.text : null };
    if (sent.by !== authSessionMarker()) return onClose();
    const { by: _by, text: _text, ...body } = sent;
    setBusy(true);
    setProblem('');
    try {
      const { order: next, refund } = await storefrontOrders.leaveOutOfOrder(businessId, order.id, body);
      unsettled.delete(order.id);
      onDone(next, !refund ? 'It stands on the order.' : refund.status === 'refused' ? `It stands on the order. Its money didn’t go back: ${refund.text}` : `${refund.amount_text} ${refund.status === 'pending' ? 'is being given back' : 'went back'} to ${order.customer.first_name || 'your customer'}.`);
    } catch (error) {
      const said = orderProblem(error);
      const refused = said.status !== undefined && said.status >= 400 && said.status < 500 && said.status !== 408;
      // Refused: another choice is another request. No answer: only this very one is sent again.
      if (refused) request.current = crypto.randomUUID();
      if (refused) unsettled.delete(order.id); else unsettled.set(order.id, sent);
      setUnsure(refused ? null : sent);
      setProblem(refused ? said.text : UNSURE);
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
          <button type="button" disabled={busy || !items.length || (!unsure && !amount && !problem)} onClick={() => { if (unsure || amount) void send(); else { setProblem(''); setAgain(again + 1); } }} data-testid="leave-out-send" className="min-h-11 flex-1 basis-40 rounded-xl bg-red-600 px-2 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50">{busy ? 'Sending…' : unsure ? `Send it again${unsure.text ? ` · refund ${unsure.text}` : ''}` : amount ? (amount.cents > 0 ? `Leave out and refund ${amount.text}` : 'Leave out') : problem ? 'Try again' : 'Leave out and refund'}</button>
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
