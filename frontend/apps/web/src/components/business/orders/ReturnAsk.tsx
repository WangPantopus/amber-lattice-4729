'use client';

// The shop's side of a return (docs/product/buying-journey/returns): what the customer wants to send back, yes or no, and once it is
// back, looked at and refunded. Only who may refund gets any of it from the server.

import { useId, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { QueueOrder, QueueReturn } from '@pantopus/api/endpoints/storefrontOrders';
import { formatCents, parseDollars, requestId } from '@/components/money/money';
import Pick, { Amount, QUESTION } from '@/components/orderHelp/Pick';
import ReturnPhoto from '@/components/orderHelp/ReturnPhoto';
import { orderProblem } from '@/components/storefront/storeWords';
import BottomSheet from '@/components/ui/BottomSheet';
import { toast } from '@/components/ui/toast-store';
import { Choose } from './DeliveryPhotoSheets';

const MOST = 200;
const AREA = 'mt-1.5 w-full resize-y rounded-xl border border-app-border bg-app-surface p-3 text-base font-normal text-app-text';
const GO = 'min-h-[48px] w-full rounded-xl bg-violet-600 px-4 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50';
const ENDED = new Set(['refunded', 'declined', 'timed_out', 'expired']);
const orderIn = (error: unknown) => (error as { data?: { order?: QueueOrder } } | null)?.data?.order;

interface Shared { businessId: string; order: QueueOrder; back: QueueReturn; name: string; onAnswered: (order: QueueOrder) => void; onStale: () => void; onClose: () => void }

/** It is back: how it is, whether it is sold again, and how much goes back for it. */
function CameBackSheet({ businessId, order, back, name, onAnswered, onStale, onClose }: Shared) {
  const id = useId();
  // One for as long as this is open: pressed again after a lost answer, it is the same refund.
  const [request] = useState(requestId);
  const [condition, setCondition] = useState<string | null>(null);
  const [restock, setRestock] = useState<boolean | null>(null);
  const [part, setPart] = useState(false);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [kept, setKept] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const most = back.max_refund_cents ?? back.refund_cents;
  const typed = part ? parseDollars(amount) : null;
  const cents = part ? typed : Math.min(most, back.refund_cents);
  const tooMuch = part && typed !== null && typed > most;
  const ready = condition !== null && (!back.can_restock || restock !== null) && cents !== null && cents > 0 && !tooMuch && (!part || note.trim() !== '');
  const send = async () => {
    if (busy || !ready) return;
    setBusy(true);
    setProblem('');
    try {
      if (part && photo && photo !== kept) { await storefrontOrders.sendReturnPhoto(businessId, order.id, photo, back.id); setKept(photo); }
      const { order: now } = await storefrontOrders.returnCameBack(businessId, order.id, { id: back.id, client_request_id: request, condition: condition!, restock: back.can_restock && restock === true, amount_cents: part ? cents : null, note: part ? note.trim() : null });
      const paid = now.order_return?.state === 'refunded';
      toast[paid ? 'success' : 'info'](paid ? `Refunded ${formatCents(cents)}. Their bank can take a few days.` : now.order_return?.line ?? 'Saved. The refund goes out as soon as it can.');
      onClose();
      onAnswered(now);
    } catch (error) {
      const why = orderProblem(error);
      const now = orderIn(error);
      if (why.status === 409 && now?.order_return?.state !== back.state) {
        // Somebody on the team was faster, or the customer kept it: the ticket as it is now.
        toast.info(why.text);
        onClose();
        if (now) onAnswered(now); else onStale();
        return;
      }
      setProblem(why.status && why.status < 500 && why.status !== 408 ? why.text : 'We couldn’t tell if that went through. Press it again: it is refunded once.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <BottomSheet open overTable tall onClose={() => { if (!busy) onClose(); }} title={`It came back · ${order.order_number}`}
      footer={(
        <div>
          {problem ? <p role="alert" className="mb-2 text-sm font-semibold text-app-text">{problem}</p> : null}
          <button type="button" disabled={busy || !ready} onClick={() => void send()} data-testid="return-refund" className={GO}>{busy ? 'Refunding…' : cents ? `Refund ${formatCents(cents)}` : 'Refund'}</button>
        </div>
      )}>
      <fieldset disabled={busy} className="space-y-5">
        <fieldset>
          <legend className={QUESTION}>How is it?</legend>
          <div className="space-y-2">{back.conditions.map(({ key, label }) => <Pick key={key} name={`${id}-is`} label={label} checked={condition === key} onChange={() => setCondition(key)} testId={`return-is-${key}`} />)}</div>
        </fieldset>
        {back.can_restock ? (
          <fieldset>
            <legend className={QUESTION}>Put it back on sale?</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              <Pick name={`${id}-sale`} label={back.restock_text ?? 'Yes'} checked={restock === true} onChange={() => setRestock(true)} testId="return-restock" />
              <Pick name={`${id}-sale`} label="No" checked={restock === false} onChange={() => setRestock(false)} testId="return-no-restock" />
            </div>
          </fieldset>
        ) : null}
        <fieldset>
          <legend className={QUESTION}>Refund</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            <Pick name={`${id}-much`} label="All of it" checked={!part} onChange={() => setPart(false)} testId="return-all" />
            <Pick name={`${id}-much`} label="Part of it" checked={part} onChange={() => setPart(true)} testId="return-part" />
          </div>
          {part ? (
            <div className="mt-3 space-y-3">
              <label className="block text-sm font-semibold text-app-text">How much? <span className="font-normal text-app-text-secondary">Up to {back.max_refund_text ?? formatCents(most)}</span>
                <input inputMode="decimal" placeholder="$0.00" value={amount} onChange={(event) => setAmount(event.target.value)} aria-invalid={tooMuch || undefined} data-testid="return-amount" className="mt-1.5 h-11 w-full rounded-xl border border-app-border bg-app-surface px-3 text-base font-normal text-app-text" /></label>
              {tooMuch ? <p role="alert" className="text-sm text-red-600">It can be up to {back.max_refund_text ?? formatCents(most)}.</p> : null}
              <label className="block text-sm font-semibold text-app-text">Why isn’t it all of it?
                <textarea rows={2} maxLength={MOST} value={note} onChange={(event) => setNote(event.target.value)} data-testid="return-note" className={AREA} /></label>
              <p className="text-sm text-app-text-secondary">{name} reads this{photo ? ' and sees the photo' : ''}.</p>
              <Choose file={photo} busy={busy} label="Add a photo (optional)" onFile={setPhoto} />
            </div>
          ) : null}
        </fieldset>
        <dl className="space-y-1.5 border-t border-app-border-subtle pt-4">
          {part ? <Amount label={back.tax_text ? 'Paid for it, with tax' : 'Paid for it'} value={back.refund_text} /> : back.items.map((item, index) => <Amount key={index} label={item.quantity > 1 ? `${item.quantity} × ${item.name}` : item.name} value={item.goods_text} />)}
          {back.tax_text && !part ? <Amount label="Its tax" value={back.tax_text} /> : null}
          <Amount strong label={`${name} gets`} value={cents !== null && !tooMuch ? formatCents(cents) : '–'} />
          {back.refund_note ? <p className="text-sm text-app-text-secondary">{back.refund_note}</p> : null}
        </dl>
      </fieldset>
    </BottomSheet>
  );
}

function NoSheet({ businessId, order, back, name, label, onAnswered, onStale, onClose }: Shared & { label: string }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const send = async () => {
    if (busy || !note.trim()) return;
    setBusy(true);
    setProblem('');
    try {
      const { order: now } = await storefrontOrders.answerReturn(businessId, order.id, { id: back.id, yes: false, note: note.trim() });
      toast.success(`${name} was told no.`);
      onClose();
      onAnswered(now);
    } catch (error) {
      const why = orderProblem(error);
      if (why.status === 409) {
        toast.info(why.text);
        onClose();
        const now = orderIn(error);
        if (now) onAnswered(now); else onStale();
        return;
      }
      setProblem(why.status && why.status < 500 ? why.text : 'We couldn’t tell if that went through. Try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <BottomSheet open overTable onClose={() => { if (!busy) onClose(); }} title={label} subhead={`Order ${order.order_number}`}
      footer={<button type="button" disabled={busy || !note.trim()} onClick={() => void send()} data-testid="return-send-no" className={GO}>{busy ? 'Sending…' : `Tell ${name}`}</button>}>
      <label className="block text-sm font-semibold text-app-text">Why not?
        <textarea rows={3} maxLength={MOST} value={note} onChange={(event) => { setNote(event.target.value); setProblem(''); }} data-testid="return-no-words" className={AREA} /></label>
      <p className="mt-1 text-xs text-app-text-secondary">{name} reads this.</p>
      {problem ? <p role="alert" className="mt-2 text-sm text-red-600">{problem}</p> : null}
    </BottomSheet>
  );
}

export default function ReturnAsk({ businessId, order, onAnswered, onStale }: { businessId: string; order: QueueOrder; onAnswered: (order: QueueOrder) => void; onStale: () => void }) {
  const [sheet, setSheet] = useState<'no' | 'back' | null>(null);
  const [busy, setBusy] = useState(false);
  const back = order.order_return;
  if (!back) return null;
  const name = order.customer.first_name || 'Your customer';
  const can = (kind: string) => back.actions.find((action) => action.kind === kind);
  const [yes, no, came] = [can('accept_return'), can('decline_return'), can('came_back')];
  const sayYes = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { order: now } = await storefrontOrders.answerReturn(businessId, order.id, { id: back.id, yes: true });
      toast.success(`${name} can see where to send it.`);
      onAnswered(now);
    } catch (error) {
      const why = orderProblem(error);
      const now = orderIn(error);
      if (why.status === 409) toast.info(why.text); else toast.error(why.text);
      if (now) onAnswered(now); else onStale();
    } finally {
      setBusy(false);
    }
  };
  const shared = { businessId, order, back, name, onAnswered, onStale, onClose: () => setSheet(null) };
  const main = 'min-h-[44px] flex-1 basis-32 rounded-xl bg-violet-600 px-4 py-2 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50';
  return (
    <div className={`mt-3 rounded-xl border p-3 text-sm ${ENDED.has(back.state) ? 'border-app-border' : 'border-amber-300 bg-amber-50'}`} data-testid="order-return" data-state={back.state}>
      <p className="font-bold text-app-text">{back.title}</p>
      {back.line ? <p className="mt-0.5 text-app-text-secondary">{back.line}</p> : null}
      <ul className="mt-2 space-y-0.5 text-app-text">{back.items.map((item, index) => <li key={index} className="flex justify-between gap-3"><span className="min-w-0 break-words"><span className="font-bold">{item.quantity}×</span> {item.name}</span><span className="shrink-0 tabular-nums">{item.goods_text}</span></li>)}
        {back.state === 'asked' && back.tax_text ? <li className="flex justify-between gap-3"><span>Its tax</span><span className="shrink-0 tabular-nums">{back.tax_text}</span></li> : null}</ul>
      {back.words ? <p className="mt-1.5 break-words text-app-text">“{back.words}”</p> : null}
      {back.state === 'asked' ? <p className="mt-2 flex justify-between gap-3 font-bold text-app-text"><span>If you say yes, you refund</span><span className="shrink-0 tabular-nums">{back.refund_text}</span></p> : null}
      {back.facts.length ? <ul className="mt-2 space-y-1 text-app-text-secondary">{back.facts.map((fact) => <li key={fact}>{fact}</li>)}</ul> : null}
      {back.sent?.number ? (
        <p className="mt-2 break-all text-app-text">{back.sent.carrier_name ? `${back.sent.carrier_name} ` : ''}<span className="font-semibold tabular-nums">{back.sent.number}</span>
          {back.sent.tracking_url ? <a href={back.sent.tracking_url} target="_blank" rel="noopener noreferrer" className="ml-2 inline-flex min-h-11 items-center gap-1 font-semibold text-violet-700 hover:underline"><ExternalLink className="h-3.5 w-3.5" aria-hidden /> Track it<span className="sr-only"> (opens a new tab)</span></a> : null}</p>
      ) : null}
      {back.refund_words ? <p className="mt-2 break-words text-app-text">You wrote: “{back.refund_words}”</p> : null}
      {back.has_photo ? <ReturnPhoto label="Your photo" load={() => storefrontOrders.getReturnPhoto(businessId, order.id)} /> : null}
      {yes || no || came ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {yes ? <button type="button" disabled={busy} onClick={() => void sayYes()} data-testid="return-yes" className={main}>{busy ? 'One moment…' : yes.label}</button> : null}
          {came ? <button type="button" disabled={busy} onClick={() => setSheet('back')} data-testid="return-came-back" className={came.style === 'filled' ? main : 'min-h-[44px] flex-1 basis-32 rounded-xl border border-app-border bg-app-surface px-4 py-2 text-sm font-semibold text-app-text hover:bg-app-hover'}>{came.label}</button> : null}
          {no ? <button type="button" disabled={busy} onClick={() => setSheet('no')} data-testid="return-no" className="min-h-[44px] flex-1 basis-32 rounded-xl border border-app-border bg-app-surface px-4 py-2 text-sm font-semibold text-red-600 hover:bg-app-hover disabled:opacity-50 dark:text-red-400">{no.label}</button> : null}
        </div>
      ) : null}
      {sheet === 'no' && no ? <NoSheet {...shared} label={no.label} /> : null}
      {sheet === 'back' && came ? <CameBackSheet {...shared} /> : null}
    </div>
  );
}
