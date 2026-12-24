'use client';

import { useRef, useState } from 'react';
import { storefrontOrders } from '@pantopus/api';
import type { QueueOrder } from '@pantopus/api/endpoints/storefrontOrders';
import BottomSheet from '@/components/ui/BottomSheet';
import { toast } from '@/components/ui/toast-store';
import { parseDollars, requestId } from '@/components/money/money';
import { orderProblem } from '@/components/storefront/storeWords';

/** Giving money back on a paid order (finance.manage): all that is left, or a part. The money engine says what is possible. */
export default function RefundSheet({ businessId, order, askId, onClose, onDone, onStale }: { businessId: string; order: QueueOrder; /** The request it answers. */ askId?: string; onClose: () => void; onDone: (order: QueueOrder) => void; onStale: () => void }) {
  const [part, setPart] = useState(false);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  /** The request is gone: the server's question, asked before anything goes back. */
  const [gone, setGone] = useState<{ title: string; line: string | null; yes: string; no: string } | null>(null);
  // One id for each refund, kept for its retries: money never goes back twice.
  const pending = useRef<{ draft: string; id: string } | null>(null);
  const cents = part ? parseDollars(amount) : null;
  const ok = !part || (cents !== null && cents >= 50 && cents <= order.total_cents);
  const before = (order.refunded_cents ?? 0) > 0;

  /** `answers`: the request it answers; null once the shop refunds by itself. */
  const send = async (answers: string | null = askId ?? null) => {
    const body = { amount_cents: part ? cents : null, note: note.trim() || null };
    const draft = JSON.stringify(body);
    if (pending.current?.draft !== draft) pending.current = { draft, id: requestId() };
    setBusy(true);
    setProblem('');
    try {
      const answer = await storefrontOrders.refundOrder(businessId, order.id, { ...body, client_request_id: pending.current.id, ...(answers ? { ask_id: answers } : {}) });
      const back = answer.refund.gift_card;
      const whole = Boolean(back) && back!.credited_cents >= answer.refund.amount_cents;
      toast.success(`Refunded ${answer.refund.amount_text}${whole ? ' to the gift card.' : `.${back?.credited_cents ? ` ${back.credited_text} of it went back to the gift card.` : ''} Their bank can take a few days.`}`);
      onDone(answer.order);
    } catch (error) {
      const refused = orderProblem(error);
      const { confirm } = ((error as { data?: { confirm?: typeof gone } } | null)?.data ?? {});
      if (refused.code === 'ASK_GONE' && confirm) setGone(confirm); else setProblem(refused.text);
      // The order as it stands, for the lists behind this sheet.
      if (refused.status === 409) onStale();
      // A refusal means nothing went back, so another try is another refund. Anything else may have gone through: the next
      // tap asks about this same one.
      if (refused.status && refused.status >= 400 && refused.status < 500) pending.current = null;
      setBusy(false);
    }
  };

  if (gone) {
    return (
      <BottomSheet open overTable onClose={() => { if (!busy) onClose(); }} title={`Refund ${order.order_number}`}
        footer={(
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={onClose} className="min-h-[44px] flex-1 basis-32 rounded-xl border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">{gone.no}</button>
            <button type="button" disabled={busy} onClick={() => void send(null)} data-testid="refund-anyway" className="min-h-[44px] flex-1 basis-32 rounded-xl bg-red-600 px-4 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50">{busy ? 'Refunding…' : gone.yes}</button>
          </div>
        )}>
        <p role="alert" className="text-[15px] font-semibold leading-6 text-app-text" data-testid="refund-ask-gone">{gone.title}{gone.line ? <span className="mt-1 block font-normal">{gone.line}</span> : null}</p>
        {problem && <p role="alert" className="mt-2 text-sm text-red-600">{problem}</p>}
      </BottomSheet>
    );
  }
  return (
    <BottomSheet open overTable onClose={() => { if (!busy) onClose(); }} title={`Refund ${order.order_number}`} subhead={`${order.customer.first_name || 'Your customer'} paid ${order.total_text}${before && order.refunded_text ? ` · ${order.refunded_text} refunded already` : ''}.`}
      footer={(
        <button type="button" disabled={busy || !ok} onClick={() => void send()} data-testid="refund-send" className="h-11 w-full rounded-xl bg-red-600 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50">
          {busy ? 'Refunding…' : part ? 'Refund this amount' : before ? 'Refund the rest' : `Refund ${order.total_text}`}
        </button>
      )}>
      <div className="space-y-3">
        {order.returned_note && <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm font-semibold text-app-text" data-testid="refund-returned-note">{order.returned_note}</p>}
        <div role="radiogroup" aria-label="How much to refund" className="grid grid-cols-2 gap-2">
          {[false, true].map((isPart) => (
            <button key={String(isPart)} type="button" role="radio" aria-checked={part === isPart} onClick={() => setPart(isPart)}
              className={`h-11 rounded-xl border text-sm font-semibold ${part === isPart ? 'border-violet-600 bg-violet-50 text-violet-700' : 'border-app-border text-app-text hover:bg-app-hover'}`}>{isPart ? 'A part' : before ? 'All that is left' : 'All of it'}</button>
          ))}
        </div>
        {order.gift_card && <p className="text-sm text-app-text-secondary">A gift card paid {order.gift_card.applied_text} of this. That goes back to the gift card first{order.amount_due_cents ? ', then to their card' : ''}.</p>}
        {!part && order.refund_ask?.refund_note && <p className="text-sm font-semibold text-app-text" data-testid="refund-ends-order">{order.refund_ask.refund_note}</p>}
        {part && (
          <div>
            <label htmlFor="order-refund" className="mb-1 block text-xs text-app-text-secondary">Amount. A tip stays with the business.</label>
            <input id="order-refund" inputMode="decimal" placeholder="$0.00" value={amount} onChange={(e) => setAmount(e.target.value)} className="h-11 w-full rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text sm:text-sm" />
          </div>
        )}
        <input aria-label="Note (optional)" placeholder="Note (optional, for your records)" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className="h-11 w-full rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text sm:text-sm" />
        {problem && <p role="alert" className="text-sm text-red-600">{problem}</p>}
      </div>
    </BottomSheet>
  );
}
