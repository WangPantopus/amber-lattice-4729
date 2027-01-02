'use client';

// Sending something back to a shop (docs/product/buying-journey/returns): what goes back and what comes back for it, where to
// send it, and how it stands. Words and amounts are the server's; nothing is added up here but what it says for each count.

import { useId, useState } from 'react';
import { Copy, ExternalLink } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { BuyerOrder, OrderReturn as Mine } from '@pantopus/api/endpoints/storefrontOrders';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { formatCents } from '@/components/money/money';
import Stepper from '@/components/storefront/Stepper';
import { orderProblem } from '@/components/storefront/storeWords';
import { SOFT_BUTTON } from '@/components/takenCareOf/parts';
import BottomSheet from '@/components/ui/BottomSheet';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import Pick, { Amount, QUESTION } from './Pick';
import ReturnPhoto from './ReturnPhoto';

const QUIET = new Set(['rule', 'can_ask']);
const HEADING = 'order-return';
const MOST = 200;
const FIELD = 'mt-1.5 w-full rounded-xl border border-app-border bg-app-surface px-3 py-2 text-base font-normal text-app-text';
const GO = 'min-h-[48px] w-full rounded-xl bg-violet-600 px-4 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50';
const OFFLINE = 'You’re offline. Nothing is sent, now or later, until you press the button again.';

/** Nothing is on its way back: a line and a button among the order's other ones, and no card of its own. */
export const isQuietReturn = (mine: Mine) => QUIET.has(mine.state);

type Run = (name: string, act: () => Promise<{ order: BuyerOrder }>, went: (now: Mine | undefined) => boolean) => Promise<boolean>;

function AskSheet({ order, choose, button, busy, problem, offline, onAsk, onClose }: {
  order: BuyerOrder;
  choose: NonNullable<Mine['choose']>;
  button: string;
  busy: boolean;
  problem: string | null;
  offline: boolean;
  onAsk: (data: Parameters<typeof storefrontOrders.askReturn>[1]) => void;
  onClose: () => void;
}) {
  const id = useId();
  const only = choose.items.length === 1 ? choose.items[0] : null;
  const [counts, setCounts] = useState<Record<string, number>>(() => (only ? { [only.id]: 1 } : {}));
  const [reason, setReason] = useState<string | null>(null);
  const [words, setWords] = useState('');
  const [way, setWay] = useState<string | null>(choose.ways.length === 1 ? choose.ways[0].key : null);
  const chosen = choose.items.flatMap((item) => { const n = Math.min(counts[item.id] ?? 0, item.quantity); return n > 0 && item.back[n - 1] ? [{ item, n, back: item.back[n - 1] }] : []; });
  const tax = chosen.reduce((sum, { back }) => sum + back.tax_cents, 0);
  const ready = chosen.length > 0 && reason !== null && way !== null && (reason !== 'other' || words.trim() !== '');
  return (
    <BottomSheet open overTable tall onClose={() => { if (!busy) onClose(); }} title="Send something back" subhead={`Order ${order.order_number} · ${choose.until_text}`}
      footer={(
        <div>
          {offline || problem ? <p role="alert" className="mb-2 text-sm font-semibold text-app-text">{offline ? OFFLINE : problem}</p> : null}
          <button type="button" disabled={busy || offline || !ready} onClick={() => onAsk({ items: chosen.map(({ item, n }) => ({ id: item.id, quantity: n })), reason: reason!, words: words.trim() || null, way: way! })} data-testid="return-ask" className={GO}>{busy ? 'Sending…' : button}</button>
        </div>
      )}>
      <fieldset disabled={busy} className="space-y-5">
        <fieldset>
          <legend className={QUESTION}>What goes back?</legend>
          <div className="space-y-2">
            {choose.items.map((item) => {
              const n = counts[item.id] ?? 0;
              return (
                <Pick key={item.id} type="checkbox" label={item.name} line={item.back[Math.max(n, 1) - 1] ? formatCents(item.back[Math.max(n, 1) - 1].goods_cents) : null} checked={n > 0} onChange={(on) => setCounts({ ...counts, [item.id]: on ? 1 : 0 })} testId="return-item">
                  {n > 0 && item.quantity > 1 ? <Stepper value={n} max={item.quantity} label={item.name} disabled={busy} onChange={(next) => setCounts({ ...counts, [item.id]: next })} /> : null}
                </Pick>
              );
            })}
          </div>
        </fieldset>
        <fieldset>
          <legend className={QUESTION}>Why?</legend>
          <div className="space-y-2">{choose.reasons.map(({ key, label }) => <Pick key={key} name={`${id}-why`} label={label} checked={reason === key} onChange={() => setReason(key)} testId={`return-why-${key}`} />)}</div>
          {reason ? (
            <label className="mt-3 block text-sm font-semibold text-app-text">{reason === 'other' ? 'What is it?' : <>Anything else? <span className="font-normal text-app-text-secondary">(optional)</span></>}
              <textarea rows={2} maxLength={MOST} value={words} onChange={(event) => setWords(event.target.value)} data-testid="return-words" className={`${FIELD} resize-y`} />
            </label>
          ) : null}
        </fieldset>
        <fieldset>
          <legend className={QUESTION}>How?</legend>
          <div className="space-y-2">{choose.ways.map(({ key, label, line }) => <Pick key={key} name={`${id}-how`} label={label} line={line} checked={way === key} onChange={() => setWay(key)} testId={`return-way-${key}`} />)}</div>
        </fieldset>
        {chosen.length ? (
          <dl className="space-y-1.5 border-t border-app-border-subtle pt-4" data-testid="return-back">
            {chosen.map(({ item, n, back }) => <Amount key={item.id} label={n > 1 ? `${n} × ${item.name}` : item.name} value={formatCents(back.goods_cents)} />)}
            {tax > 0 ? <Amount label="Its tax" value={formatCents(tax)} /> : null}
            <Amount strong label="You get back" value={formatCents(chosen.reduce((sum, { back }) => sum + back.cents, 0))} />
            {choose.not_refunded ? <p className="text-sm text-app-text-secondary">{choose.not_refunded}</p> : null}
          </dl>
        ) : null}
      </fieldset>
    </BottomSheet>
  );
}

function SentSheet({ mine, busy, problem, offline, onSent, onClose }: { mine: Mine; busy: boolean; problem: string | null; offline: boolean; onSent: (data: { carrier: string | null; number: string | null }) => void; onClose: () => void }) {
  const [carrier, setCarrier] = useState(mine.sent?.carrier ?? '');
  const [number, setNumber] = useState(mine.sent?.number ?? '');
  const half = Boolean(carrier && carrier !== 'other') !== Boolean(number.trim()) && !(carrier === 'other' && number.trim());
  return (
    <BottomSheet open overTable onClose={() => { if (!busy) onClose(); }} title="Your tracking number" subhead="With it, both of you can see it arrive."
      footer={(
        <div>
          {offline ? <p role="alert" className="mb-2 text-sm font-semibold text-app-text">{OFFLINE}</p> : null}
          <button type="button" disabled={busy || offline || (half && Boolean(number.trim()))} onClick={() => onSent(number.trim() ? { carrier: carrier || null, number: number.trim() } : { carrier: null, number: null })} data-testid="return-sent-send" className={GO}>{busy ? 'Saving…' : number.trim() ? (mine.state === 'sent' ? 'Save' : 'I sent it') : 'I sent it, without a number'}</button>
        </div>
      )}>
      <label className="block text-sm font-semibold text-app-text">Carrier
        <select value={carrier} disabled={busy} onChange={(event) => setCarrier(event.target.value)} data-testid="return-carrier" className={`${FIELD} h-11`}>
          <option value="">Choose one</option>
          {(mine.carriers ?? []).map(({ key, name }) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>
      <label className="mt-4 block text-sm font-semibold text-app-text">Number <span className="font-normal text-app-text-secondary">(optional)</span>
        <input value={number} disabled={busy} aria-invalid={Boolean(problem) || undefined} maxLength={60} autoComplete="off" autoCapitalize="characters" onChange={(event) => setNumber(event.target.value)} data-testid="return-number" className={`${FIELD} h-11`} />
      </label>
      {problem && !offline ? <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">{problem}</p> : null}
      {half && number.trim() ? <p className="mt-2 text-sm text-app-text-secondary">Choose who carries it.</p> : null}
    </BottomSheet>
  );
}

export default function OrderReturn({ order, mine, onOrder, onAgain, onWrite }: {
  order: BuyerOrder;
  mine: Mine;
  onOrder: (order: BuyerOrder) => void;
  onAgain: () => Promise<BuyerOrder | undefined>;
  /** Opens the letter to Pantopus. */
  onWrite?: (about?: string) => void;
}) {
  const { isOnline } = useOnlineStatus();
  const [sheet, setSheet] = useState<'ask' | 'sent' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const can = (kind: string) => mine.actions.find((action) => action.kind === kind);
  const [start, sent, keep, letter] = [can('start_return'), can('sent'), can('keep_it'), can('write_to_pantopus')];
  const shop = order.business.name;

  /** A lost answer isn't a no: the order as it is now says whether it went through. */
  const run: Run = async (name, act, went) => {
    if (busy || !isOnline) return false;
    setBusy(name);
    setProblem(null);
    try {
      onOrder((await act()).order);
    } catch (error) {
      const why = orderProblem(error);
      const refused = Boolean(why.status && why.status >= 400 && why.status < 500 && why.status !== 408);
      const now = (error as { data?: { order?: BuyerOrder } } | null)?.data?.order ?? (refused && why.status !== 409 ? undefined : await onAgain().catch(() => undefined));
      if (now) onOrder(now);
      // A plain no stays a no, also where the return ended another way.
      if (refused || !now || !went(now.returns)) {
        setProblem(refused ? why.text : now ? 'That didn’t send. Try again.' : 'We couldn’t tell if that went through.');
        return false;
      }
    } finally {
      setBusy(null);
    }
    setSheet(null);
    setTimeout(() => document.getElementById(HEADING)?.focus({ preventScroll: true }), 60);
    return true;
  };
  const end = async () => {
    if (!(await confirmStore.open({ title: 'Keep it?', description: mine.state === 'sent' ? 'You said you sent it. If you end the return, nothing is refunded.' : 'Your return ends, and nothing is refunded.', confirmLabel: 'I’m keeping it', cancelLabel: 'Back' }))) return;
    void run('keep', () => storefrontOrders.endReturn(order.id), (now) => !['asked', 'accepted', 'sent'].includes(now?.state ?? ''));
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(mine.send_to!.text!);
      toast.success('Address copied.');
    } catch {
      toast.error('Your browser didn’t copy it. Select the address and copy it.');
    }
  };
  // What a sheet was about is over, and the order says so now: it goes, and why stays on the page.
  if (!busy && ((sheet === 'ask' && !mine.choose) || (sheet === 'sent' && !sent))) setSheet(null);
  const said = problem && !sheet ? <p role="alert" className="mt-3 text-[15px] font-semibold text-app-text">{problem}</p> : null;
  const open = (which: 'ask' | 'sent') => { setProblem(null); setSheet(which); };

  const sheets = (
    <>
      {sheet === 'ask' && mine.choose ? (
        <AskSheet order={order} choose={mine.choose} button={mine.button_text ?? `Ask ${shop}`} busy={busy !== null} problem={problem} offline={!isOnline} onClose={() => setSheet(null)}
          onAsk={(data) => { void run('ask', () => storefrontOrders.askReturn(order.id, data), (now) => now?.state === 'asked'); }} />
      ) : null}
      {sheet === 'sent' && sent ? (
        <SentSheet mine={mine} busy={busy !== null} problem={problem} offline={!isOnline} onClose={() => setSheet(null)}
          onSent={(data) => { void run('sent', () => storefrontOrders.sayReturnSent(order.id, data), (now) => now?.state === 'sent' && (now.sent?.number ?? null) === (data.number?.replace(/[\s-]/g, '').toUpperCase() ?? now.sent?.number ?? null)); }} />
      ) : null}
    </>
  );
  const startButton = start && mine.choose ? (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <button type="button" onClick={() => open('ask')} className={SOFT_BUTTON} data-testid="return-open">{start.label}</button>
      {start.line ? <p className="text-sm text-app-text-secondary">{start.line}</p> : null}
    </div>
  ) : null;

  if (isQuietReturn(mine)) {
    return (
      <div data-testid={`orderReturn.${mine.state}`}>
        {startButton}
        {mine.rule ? (
          <p className={`text-sm text-app-text-secondary ${startButton ? 'mt-2' : ''}`} data-testid="return-rule"><span className="font-semibold text-app-text">{mine.rule.title}.</span> {[mine.rule.line, mine.rule.cant_line && `${mine.rule.cant_line}.`, mine.line].filter(Boolean).join(' ')}</p>
        ) : null}
        {said}
        {sheets}
      </div>
    );
  }
  const done = mine.progress.filter((step) => step.done).length;
  return (
    <section aria-labelledby={HEADING} className="rounded-2xl border border-app-border bg-app-surface p-5" data-testid={`orderReturn.${mine.state}`}>
      <p className="text-xs font-semibold text-app-text-secondary">Your return</p>
      <div role="status">
        <h2 id={HEADING} tabIndex={-1} className="break-words text-[19px] font-bold leading-6 text-app-text outline-none">{mine.title}</h2>
        {mine.line ? <p className="mt-0.5 break-words text-[15px] leading-6 text-app-text-secondary">{mine.line}</p> : null}
      </div>
      {mine.progress.length ? (
        <ol className="mt-4 grid grid-cols-4 gap-1.5" aria-label="Where your return is">
          {mine.progress.map(({ label }, index) => (
            <li key={label} aria-current={index === done - 1 ? 'step' : undefined} className={`text-center text-xs font-semibold ${index < done ? 'text-app-text' : 'text-app-text-muted'}`}>
              <span className={`mb-1.5 block h-1.5 rounded-full ${index < done - 1 || (index < done && done === mine.progress.length) ? 'bg-green-600' : index === done - 1 ? 'bg-violet-600' : 'bg-app-border'}`} aria-hidden />{label}
            </li>
          ))}
        </ol>
      ) : null}
      {mine.items.length ? <ul className="mt-4 text-[15px] text-app-text">{mine.items.map((item, index) => <li key={index} className="break-words"><span className="font-semibold">{item.quantity}×</span> {item.name}</li>)}</ul> : null}
      {mine.send_to ? (
        <div className="mt-4 border-t border-app-border-subtle pt-4" data-testid="return-send-to">
          <h3 className="font-semibold text-app-text">{mine.way === 'in_person' ? 'Bring it to' : mine.state === 'sent' ? 'Sent to' : 'Send it to'}</h3>
          {mine.send_to.name ? <p className="mt-1 break-words text-[15px] leading-6 text-app-text">{mine.send_to.name}<br />{mine.send_to.line1}<br />{mine.send_to.line2}</p> : null}
          {mine.send_to.words ? <p className="mt-1 break-words text-[15px] leading-6 text-app-text">{mine.send_to.words}</p> : null}
          {mine.send_to.text && mine.state !== 'sent' ? <button type="button" onClick={() => void copy()} className={`${SOFT_BUTTON} mt-2 gap-2`} data-testid="return-copy"><Copy className="h-4 w-4" aria-hidden /> Copy address</button> : null}
        </div>
      ) : null}
      {mine.sent?.number ? (
        <div className="mt-4 border-t border-app-border-subtle pt-4">
          <h3 className="text-xs font-semibold text-app-text-secondary">{mine.sent.carrier_name ? `${mine.sent.carrier_name} tracking number` : 'Tracking number'}</h3>
          <p className="break-all font-semibold tabular-nums text-app-text" data-testid="return-tracking">{mine.sent.number}</p>
          {mine.sent.tracking_url ? <a href={mine.sent.tracking_url} target="_blank" rel="noopener noreferrer" className={`${SOFT_BUTTON} mt-2 gap-2`}><ExternalLink className="h-4 w-4" aria-hidden /> Track it<span className="sr-only"> (opens a new tab)</span></a> : null}
        </div>
      ) : null}
      {mine.refund?.words ? (
        <div className="mt-4 border-t border-app-border-subtle pt-4" data-testid="return-why">
          <h3 className="font-semibold text-app-text">{mine.state === 'declined' ? `Why ${shop} said no` : 'Why not all of it'}</h3>
          <p className="mt-1 break-words text-[15px] leading-6 text-app-text">“{mine.refund.words}”</p>
        </div>
      ) : null}
      {mine.has_photo ? <ReturnPhoto label={`Photo from ${shop}`} load={() => storefrontOrders.getOwnReturnPhoto(order.id)} /> : null}
      {mine.facts.length ? <ul className="mt-4 space-y-1 text-sm leading-5 text-app-text-secondary">{mine.facts.map((fact) => <li key={fact} className="break-words">{fact}</li>)}</ul> : null}
      {!isOnline && (sent || keep) ? <p className="mt-3 text-sm text-app-text-secondary">You’re offline.</p> : null}
      {said}
      {sent || keep || (letter && onWrite) ? (
        <div className="mt-4 flex flex-wrap gap-2.5">
          {sent ? <button type="button" disabled={busy !== null || !isOnline} onClick={() => open('sent')} data-testid="return-sent" className={sent.style === 'filled' ? 'min-h-[44px] flex-1 basis-40 rounded-xl bg-violet-600 px-4 text-[15px] font-bold text-white hover:bg-violet-700 disabled:opacity-60' : `${SOFT_BUTTON} flex-1 basis-40`}>{sent.label}</button> : null}
          {keep ? <button type="button" disabled={busy !== null || !isOnline} onClick={() => void end()} data-testid="return-keep" className={`${SOFT_BUTTON} flex-1 basis-40`}>{busy === 'keep' ? 'Saving…' : keep.label}</button> : null}
          {letter && onWrite ? <button type="button" disabled={busy !== null} onClick={() => onWrite(letter.about)} data-testid="return-write" className={`${SOFT_BUTTON} flex-1 basis-40`}>{letter.label}</button> : null}
        </div>
      ) : null}
      {letter?.line && onWrite ? <p className="mt-2 text-sm text-app-text-secondary">{letter.line}</p> : null}
      {startButton ? <div className="mt-4 border-t border-app-border-subtle pt-4">{startButton}</div> : null}
      {sheets}
    </section>
  );
}
