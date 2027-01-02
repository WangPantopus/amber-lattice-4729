'use client';

import { useState } from 'react';
import { storefrontOrders } from '@pantopus/api';
import type { DeclineReason, QueueOrder } from '@pantopus/api/endpoints/storefrontOrders';
import { formatCents } from '@/components/money/money';
import BottomSheet from '@/components/ui/BottomSheet';
import { orderProblem } from '@/components/storefront/storeWords';
import { useSheetOrder } from './useSheetOrder';

const REASONS: { key: DeclineReason; label: string }[] = [
  { key: 'sold_out', label: 'Sold out' },
  { key: 'too_busy', label: 'Too busy right now' },
  { key: 'closing_soon', label: 'Closing soon' },
  { key: 'other', label: 'Something else' },
];

/** Where the money of an order paid ahead goes: each part to where it came from. What a card paid is less than the total where a gift card paid all of it or a part. */
function moneyWords({ total_cents: total, total_text: text, amount_due_cents: byCard = total, payment_state: state, refunded_cents: back, delivery, shipping, gift_card: giftCard }: QueueOrder, accepted: boolean): string {
  if (!total) return 'Nothing was charged.';
  // With a gift card in it, the server knows which part of it went back already.
  if (accepted && state === 'partially_refunded') return (delivery || shipping) && !giftCard ? `The rest, ${formatCents(total - (back ?? 0))}, goes back to their card.` : 'The rest of the money goes back to them.';
  if (byCard === total) return accepted ? `${text} goes back to their card.` : 'The hold on their card is released.';
  if (!byCard) return accepted ? `${text} goes back to their gift card.` : 'Nothing is taken from their gift card.';
  return accepted ? `${formatCents(total - byCard)} goes back to their gift card and ${formatCents(byCard)} to their card.` : 'The hold on their card is released, and nothing is taken from their gift card.';
}

/** Turning an order down, or cancelling one already accepted: why, in a word the customer reads. */
export default function DeclineSheet({ businessId, order: opened, onClose, onDone, onStale }: {
  businessId: string;
  order: QueueOrder;
  onClose: () => void;
  onDone: (order: QueueOrder) => void;
  onStale: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const order = useSheetOrder(businessId, opened, busy, onClose);
  const accepted = order.status !== 'placed';
  const items = [...new Map(order.items.filter((line) => line.catalog_item_id).map((line) => [line.catalog_item_id as string, line.name])).entries()];
  const [reason, setReason] = useState<DeclineReason>(accepted ? 'other' : 'sold_out');
  const [gone, setGone] = useState<string[]>(() => (items.length === 1 ? [items[0][0]] : []));
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const money = order.payment_mode !== 'prepaid' ? 'Nothing was charged.' : moneyWords(order, accepted);

  const send = async () => {
    setBusy(true);
    setProblem('');
    try {
      const answer = await storefrontOrders.declineOrder(businessId, order.id, {
        reason,
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(reason === 'sold_out' && gone.length ? { sold_out_item_ids: gone } : {}),
      });
      onDone(answer.order);
    } catch (error) {
      const refused = orderProblem(error);
      if (refused.code === 'ORDER_ALREADY_CLOSED') { onStale(); onClose(); return; }
      setProblem(refused.status === 403 && accepted ? 'Cancelling a paid order sends a refund: ask someone who handles the business’s money.' : refused.text);
      setBusy(false);
    }
  };

  // Somebody is on the way with it: they hear so at once.
  const onTheWay = order.delivery?.state === 'out' && !order.delivery.is_called_off ? ` ${order.delivery.by?.first_name ?? 'Whoever has it'} is told to bring it back.` : '';
  return (
    <BottomSheet open overTable onClose={() => { if (!busy) onClose(); }} title={accepted ? `Cancel order ${order.order_number}?` : `Can’t take ${order.order_number}?`} subhead={`${order.customer.first_name || 'Your customer'} is told why. ${money}${onTheWay}`}
      footer={(
        <div className="flex gap-3">
          <button type="button" disabled={busy} onClick={onClose} className="h-11 flex-1 rounded-xl border border-app-border text-sm font-semibold text-app-text hover:bg-app-hover">Keep it</button>
          <button type="button" disabled={busy || (reason === 'other' && !note.trim())} onClick={() => void send()} data-testid="decline-send"
            className="h-11 flex-1 rounded-xl bg-red-600 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50">{busy ? 'Sending…' : accepted ? 'Cancel order' : 'Decline order'}</button>
        </div>
      )}>
      <div className="space-y-3">
        <div role="radiogroup" aria-label="Why" className="grid grid-cols-2 gap-2">
          {REASONS.map((row) => (
            <button key={row.key} type="button" role="radio" aria-checked={reason === row.key} onClick={() => setReason(row.key)}
              className={`min-h-[44px] rounded-xl border px-3 text-sm font-semibold ${reason === row.key ? 'border-violet-600 bg-violet-50 text-violet-700' : 'border-app-border text-app-text hover:bg-app-hover'}`}>{row.label}</button>
          ))}
        </div>
        {reason === 'sold_out' && items.length > 0 && (
          <fieldset>
            <legend className="mb-1 text-sm font-semibold text-app-text">Mark as sold out on your page</legend>
            {items.map(([itemId, name]) => (
              <label key={itemId} className="flex min-h-[40px] items-center gap-2 text-sm text-app-text">
                <input type="checkbox" className="h-4 w-4" checked={gone.includes(itemId)} onChange={(e) => setGone(e.target.checked ? [...gone, itemId] : gone.filter((id) => id !== itemId))} />
                {name}
              </label>
            ))}
          </fieldset>
        )}
        <div>
          <label htmlFor="decline-note" className="mb-1 block text-sm font-semibold text-app-text">{reason === 'other' ? 'Why?' : 'Add a note'} {reason !== 'other' && <span className="font-normal text-app-text-secondary">(optional)</span>}</label>
          <input id="decline-note" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} className="h-11 w-full rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text sm:text-sm" />
        </div>
        {problem && <p role="alert" className="text-sm text-red-600">{problem}</p>}
      </div>
    </BottomSheet>
  );
}
