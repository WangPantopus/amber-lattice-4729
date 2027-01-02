'use client';

import { useEffect, useRef, useState } from 'react';
import { storefrontOrders } from '@pantopus/api';
import type { QueueOrder } from '@pantopus/api/endpoints/storefrontOrders';
import BottomSheet from '@/components/ui/BottomSheet';
import { toast } from '@/components/ui/toast-store';
import { formatCents, parseDollars, requestId } from '@/components/money/money';
import { orderProblem } from '@/components/storefront/storeWords';
import { useSettling } from '@/components/takenCareOf/useSettling';
import { useSheetOrder } from './useSheetOrder';
import { forgetRefund, keepRefund, unsettledRefund, type SentRefund } from './unsettledRefunds';

/**
 * What a request is about, in cents, where that is less than what is left: they chose what was missing from a sealed order. The sheet starts
 * with it. Null for a request about the whole order, and for a refund by the shop itself.
 */
function askedPart(order: QueueOrder, askId: string | undefined): number | null {
  const cents = askId ? order.refund_ask?.actions.find(({ kind }) => kind === 'refund')?.amount_cents : null;
  return cents && order.delivery?.seal && cents < order.total_cents - (order.refunded_cents ?? 0) ? cents : null;
}
const inDollars = (cents: number | null | undefined) => (cents == null ? '' : (cents / 100).toFixed(2));

/** Giving money back on a paid order (finance.manage): all that is left, or a part. The money engine says what is possible. */
export default function RefundSheet({ businessId, order: opened, askId, onClose, onDone, onStale }: { businessId: string; order: QueueOrder; /** The request it answers. */ askId?: string; onClose: () => void; onDone: (order: QueueOrder) => void; onStale: () => void }) {
  /** The order as it is shown here: what somebody else refunded meanwhile comes with the refusal. */
  const [order, setOrder] = useState(opened);
  /** Sent, and its answer never came: nothing else is refunded here before it is known what became of it. */
  const [unsettled, setUnsettled] = useState<SentRefund | null>(() => unsettledRefund(order.id));
  const [asked, setAsked] = useState(() => askedPart(opened, askId));
  const starts = unsettled ? unsettled.amount_cents : asked;
  const [part, setPart] = useState(starts != null);
  const [amount, setAmount] = useState(inDollars(starts));
  const [note, setNote] = useState(unsettled?.note ?? '');
  /** Whether the punch-card reward they used comes back too. */
  const [rewardToo, setRewardToo] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  /** The request this refund names; null once the shop refunds by itself. */
  const [answers, setAnswers] = useState(askId ?? null);
  /** The request is gone: the server's question, asked before anything goes back. */
  const [gone, setGone] = useState<{ title: string; line: string | null; yes: string; no: string } | null>(null);
  /** Something else was refunded meanwhile: said before anything can be sent again. */
  const [changed, setChanged] = useState<string | null>(null);
  /** Refused, and nothing is left to refund here: what the server said of it, which may be that the money did go back. */
  const [said, setSaid] = useState<string | null>(null);
  /** Nothing more is done from this sheet. */
  const [over, setOver] = useState(false);
  // Somebody else can deliver it, or leave something out, while this is open. What is sent, lost or changed already is told apart below.
  const { delivery, shipping, status: statusNow } = useSheetOrder(businessId, opened, busy || Boolean(unsettled || gone || changed || said) || order !== opened, onClose);
  const cents = part ? parseDollars(amount) : null;
  const tip = order.tip_cents || 0;
  /** The most a part can be: what is left without the tip, which goes back only with all of it. A refund that was sent already keeps its own amount: it is sent again as it was. */
  const most = Math.max(0, order.total_cents - (order.refunded_cents ?? 0) - tip);
  const tooMuch = part && cents !== null && cents > most;
  const canPart = most >= 50 || asked !== null;
  const ok = !part || (cents !== null && (cents >= 50 || cents === asked) && !tooMuch);
  const before = (order.refunded_cents ?? 0) > 0;
  const all = before ? 'All that is left' : 'All of it';
  /** Asked only of a refund that brings back all there is. */
  const reward = order.reward_back && (!part || (cents !== null && cents >= order.reward_back.all_back_cents)) ? order.reward_back : null;
  /** Refunded meanwhile, by somebody else or by this very refund, so that nothing more can go back here. */
  const nothingLeft = order !== opened && !order.can_refund;
  const allBack = (order.refunded_cents ?? 0) >= order.total_cents;
  /** A part of this refund may have reached the gift card before it was refused: the server's sentence says it. */
  const onGiftCard = (order.gift_card?.refunded_cents ?? 0) > (opened.gift_card?.refunded_cents ?? 0);

  // The question comes where the button was, and the sheet itself under the finger that opened it: a double click answers neither.
  const shown = unsettled ? 'unsettled' : gone ? 'gone' : said ? 'said' : changed ? 'changed' : 'form';
  const acted = useRef(true);
  const settling = useSettling(`${shown}:${order.refunded_cents ?? 0}`, acted);
  const question = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (shown !== 'form') question.current?.focus(); }, [shown]);

  const send = async () => {
    if (busy) return;
    const again = unsettled !== null;
    const { id, ...body } = unsettled ?? { id: requestId(), amount_cents: part ? cents : null, note: note.trim() || null, ...(answers ? { ask_id: answers } : {}),
      // Never on top of a refund that isn't on the screen.
      ...(typeof order.refunded_cents === 'number' ? { expected_refunded_cents: order.refunded_cents } : {}),
      ...(reward?.can_give ? { give_reward_back: rewardToo } : {}) };
    acted.current = true;
    keepRefund(order.id, { id, ...body });
    setBusy(true);
    setProblem('');
    try {
      const answer = await storefrontOrders.refundOrder(businessId, order.id, { ...body, client_request_id: id });
      forgetRefund(order.id);
      const back = answer.refund.gift_card;
      const whole = Boolean(back) && back!.credited_cents >= answer.refund.amount_cents;
      toast.success(`Refunded ${answer.refund.amount_text}${whole ? ' to the gift card.' : `.${back?.credited_cents ? ` ${back.credited_text} of it went back to the gift card.` : ''} Their bank can take a few days.`}`);
      onDone(answer.order);
    } catch (error) {
      const refused = orderProblem(error);
      const status = refused.status ?? 0;
      // A refusal means nothing went back, so another try is another refund. For one that may have gone through already, being
      // signed out or too fast is no answer about it.
      const clear = status >= 400 && status < 500 && status !== 408 && refused.code !== 'refund_reconciliation_required' && !(again && [401, 403, 429].includes(status));
      if (!clear) {
        setUnsettled({ id, ...body });
        if (again) setProblem('Still no answer. Try again in a moment.');
        onStale();
      } else {
        forgetRefund(order.id);
        setUnsettled(null);
        const { confirm, order: now, refunded_since: since } = ((error as { data?: { confirm?: typeof gone; order?: QueueOrder; refunded_since?: storefrontOrders.RefundedSince | null } } | null)?.data ?? {});
        // A colleague was faster, with a refund or with an answer to the request. That answer may be a refund on its way right now, so
        // from there nothing starts again: the order is opened anew once it is known.
        const answered = refused.code === 'ALREADY_ANSWERED';
        if ((answered || refused.code === 'REFUND_STATE_CHANGED') && now) { setOrder(now); setChanged(since?.line || refused.text); setOver(answered); }
        const asks = refused.code === 'ASK_GONE' && confirm ? confirm : null;
        setGone(asks);
        if (asks) setAnswers(null); else setProblem(refused.text);
        // Any other no: once nothing is left to refund, the button goes and the server's sentence stays. Where a part still can go back, both stay.
        if (!asks && !now && [409, 422].includes(status)) {
          const stands = await storefrontOrders.getQueueOrder(businessId, order.id).then((answer) => answer.order, () => null);
          // What somebody else refunded meanwhile isn't slipped in here: the next try asks about it first.
          if (stands && (!stands.can_refund || stands.refunded_cents === order.refunded_cents)) setOrder(stands);
          if (stands && !stands.can_refund) setSaid(refused.text);
        }
        // The order as it stands, for the lists behind this sheet.
        if (status === 409) onStale();
      }
      setBusy(false);
    }
  };

  const plain = 'min-h-[44px] flex-1 basis-32 rounded-xl border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50';
  const filled = 'min-h-[44px] flex-1 basis-32 rounded-xl bg-red-600 px-4 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50';
  if (unsettled || gone) {
    const howMuch = part && cents !== null ? formatCents(cents) : null;
    return (
      <BottomSheet open overTable onClose={() => { if (!busy) onClose(); }} title={`Refund ${order.order_number}`}
        footer={(
          <div {...settling} className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={onClose} className={plain}>{unsettled || !gone ? 'Close' : gone.no}</button>
            <button type="button" disabled={busy} onClick={() => void send()} data-testid={unsettled ? 'refund-check' : 'refund-anyway'} className={filled}>{busy ? (unsettled ? 'Checking…' : 'Refunding…') : unsettled || !gone ? 'Check and finish' : gone.yes}</button>
          </div>
        )}>
        <p ref={question} tabIndex={-1} role="alert" className="text-[15px] font-semibold leading-6 text-app-text outline-none" data-testid={unsettled ? 'refund-unsettled' : 'refund-ask-gone'}>
          {unsettled ? `We couldn’t tell if the refund${howMuch ? ` of ${howMuch}` : ''} went through.` : gone?.title}
          {unsettled ? <span className="mt-1 block font-normal">“Check and finish” makes sure it goes back, once. Nothing else can be refunded here before that.</span>
            : gone?.line || howMuch ? <span className="mt-1 block font-normal">{[howMuch ? `This refunds ${howMuch}.` : '', gone?.line].filter(Boolean).join(' ')}</span> : null}
        </p>
        {problem && <p role="alert" className="mt-2 text-sm text-red-600">{problem}</p>}
      </BottomSheet>
    );
  }
  /** A tip stays with the business, and a gift card can have ended: with either, what is left isn't simply the difference. */
  const left = order.tip_cents || order.gift_card ? null : order.total_cents - (order.refunded_cents ?? 0);
  if (changed && !nothingLeft) {
    return (
      <BottomSheet open overTable onClose={onClose} title={`Refund ${order.order_number}`}
        footer={(
          <div {...settling} className="flex flex-wrap gap-2">
            <button type="button" onClick={onClose} className={plain}>Close</button>
            {over ? null : <button type="button" onClick={() => { acted.current = true; const next = askedPart(order, answers ?? undefined); setAsked(next); setChanged(null); setProblem(''); setPart(next !== null); setAmount(inDollars(next)); setRewardToo(true); }} data-testid="refund-start-again" className={plain}>Start again</button>}
          </div>
        )}>
        <p ref={question} tabIndex={-1} role="alert" className="text-[15px] font-semibold leading-6 text-app-text outline-none" data-testid="refund-changed">{changed}
          <span className="mt-1 block font-normal">{[!over && left !== null && left > 0 ? `${formatCents(left)} is left.` : null, 'Nothing went back this time.'].filter(Boolean).join(' ')}</span></p>
      </BottomSheet>
    );
  }
  if (nothingLeft) {
    return (
      <BottomSheet open overTable onClose={onClose} title={`Refund ${order.order_number}`} footer={<button {...settling} type="button" onClick={onClose} className={`${plain} w-full`}>Close</button>}>
        <p role="alert" className="text-[15px] font-semibold leading-6 text-app-text" data-testid="refund-all-back">{allBack ? 'All of it is refunded now.' : 'Nothing more can be refunded here now.'}<span className="mt-1 block font-normal">{said ?? (onGiftCard && !changed ? problem : `${changed ?? 'Somebody refunded it meanwhile.'} Nothing went back this time.`)}</span></p>
      </BottomSheet>
    );
  }
  return (
    <BottomSheet open overTable onClose={() => { if (!busy) onClose(); }} title={`Refund ${order.order_number}`} subhead={`${order.customer.first_name || 'Your customer'} paid ${order.total_text}${before && order.refunded_text ? ` · ${order.refunded_text} refunded already` : ''}.`}
      footer={(
        <button {...settling} type="button" disabled={busy || !ok} onClick={() => void send()} data-testid="refund-send" className="h-11 w-full rounded-xl bg-red-600 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50">
          {busy ? 'Refunding…' : part ? (asked !== null && cents === asked ? `Refund ${formatCents(asked)}` : 'Refund this amount') : before ? 'Refund the rest' : `Refund ${order.total_text}`}
        </button>
      )}>
      <div className="space-y-3">
        {order.returned_note && <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm font-semibold text-app-text" data-testid="refund-returned-note">{order.returned_note}</p>}
        <div role="radiogroup" aria-label="How much to refund" className="grid grid-cols-2 gap-2">
          {[false, true].map((isPart) => (
            <button key={String(isPart)} type="button" role="radio" aria-checked={part === isPart} disabled={isPart && !canPart && !part} onClick={() => setPart(isPart)}
              className={`h-11 rounded-xl border text-sm font-semibold disabled:opacity-50 ${part === isPart ? 'border-violet-600 bg-violet-50 text-violet-700' : 'border-app-border text-app-text hover:bg-app-hover'}`}>{isPart ? 'A part' : all}</button>
          ))}
        </div>
        {order.gift_card && <p className="text-sm text-app-text-secondary">A gift card paid {order.gift_card.applied_text} of this. {order.gift_card.refund_text ?? `That goes back to the gift card first${order.amount_due_cents ? ', then to their card' : ''}.`}</p>}
        {!part && order.refund_ask?.refund_note && <p className="text-sm font-semibold text-app-text" data-testid="refund-ends-order">{order.refund_ask.refund_note}</p>}
        {(delivery || shipping) && !tooMuch && ['accepted', 'preparing', 'ready'].includes(statusNow) && (!part || (cents !== null && (Boolean(order.gift_card) || cents >= order.total_cents - (order.refunded_cents ?? 0)))) && (
          <p className="text-sm font-semibold text-app-text" data-testid="refund-ends-delivery">{part && order.gift_card && cents! < order.total_cents - (order.refunded_cents ?? 0) ? 'If nothing more can go back after this, it cancels the order.' : 'This cancels the order.'}{delivery?.state === 'out' ? ` ${delivery.by?.first_name ?? 'Whoever has it'} is told to bring it back.` : ''}</p>
        )}
        {!part && tip > 0 && <p className="text-sm text-app-text-secondary" data-testid="refund-tip">{canPart ? `The ${order.tip_text} tip goes back too.` : `Only the ${order.tip_text} tip is left to go back${most > 0 ? `, and ${formatCents(most)}` : ''}.`}</p>}
        {part && (
          <div>
            <label htmlFor="order-refund" className="mb-1 block text-xs text-app-text-secondary">Amount, up to {formatCents(most)}.{tip > 0 ? ` The ${order.tip_text} tip stays with the business.` : ''}</label>
            <input id="order-refund" inputMode="decimal" placeholder="$0.00" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={tooMuch || undefined} aria-describedby={tooMuch ? 'order-refund-most' : undefined} className="h-11 w-full rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text sm:text-sm" />
            {tooMuch && <p id="order-refund-most" role="alert" className="mt-1 text-sm text-red-600" data-testid="refund-too-much">{tip > 0 ? `A part can be up to ${formatCents(most)}. To give the tip back too, choose “${all}”.` : `Only ${formatCents(most)} is left to refund.`}</p>}
          </div>
        )}
        {reward && (
          <label className={`flex min-h-[44px] items-start gap-3 rounded-xl border border-app-border p-3 ${reward.can_give ? 'cursor-pointer hover:bg-app-hover' : ''}`} data-testid="refund-reward">
            <input type="checkbox" checked={reward.can_give && rewardToo} disabled={busy || !reward.can_give} onChange={(e) => setRewardToo(e.target.checked)} aria-describedby="order-refund-reward" className="mt-0.5 h-5 w-5 shrink-0 accent-violet-600" />
            <span className="min-w-0">
              <span className={`block text-sm font-semibold ${reward.can_give ? 'text-app-text' : 'text-app-text-secondary'}`}>{reward.title}</span>
              <span id="order-refund-reward" className="mt-0.5 block text-sm text-app-text-secondary">{reward.text}</span>
            </span>
          </label>
        )}
        <input aria-label="Note (optional)" placeholder="Note (optional, for your records)" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className="h-11 w-full rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text sm:text-sm" />
        {problem && <p role="alert" className="text-sm text-red-600">{problem}</p>}
      </div>
    </BottomSheet>
  );
}
