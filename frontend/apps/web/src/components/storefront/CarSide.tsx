'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Car } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { BuyerOrder } from '@pantopus/api/endpoints/storefrontOrders';
import { asMyself } from './asMyself';
import { orderProblem } from './storeWords';

/** In the bag: the shop brings it out. `parkAt`: where to park, in the shop's words. */
export function CarSideChoice({ parkAt, chosen, onChange, disabled }: { parkAt: string; chosen: boolean; onChange: (chosen: boolean) => void; disabled?: boolean }) {
  return (
    <div data-testid="car-side-choice">
      <label className={`flex min-h-[44px] items-center gap-3 rounded-xl border p-3 text-sm ${chosen ? 'border-violet-600 bg-violet-50' : 'border-app-border'} ${disabled ? 'opacity-60' : 'cursor-pointer'}`}>
        <Car className="h-5 w-5 shrink-0 text-violet-700" aria-hidden />
        <span className="min-w-0 flex-1 font-semibold text-app-text">Bring it to my car</span>
        <input type="checkbox" checked={chosen} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5 shrink-0 accent-violet-600" />
      </label>
      {chosen && <p className="mt-2 text-sm text-app-text-secondary" data-testid="car-side-how"><span className="font-semibold text-app-text">Where to park:</span> {parkAt}<br />Once it’s ready, tap “I’m here” on your order’s page.</p>}
    </div>
  );
}

const FIELD = 'h-11 w-full min-w-0 rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text sm:text-sm';

/**
 * On the order's page: where to park, and "I'm here" once it is ready, on its day. What they should look for is typed by the customer and
 * seen by the shop's own team alone; nobody's location is asked for.
 */
export default function CarSide({ order, guest, onOrder, onStale }: {
  order: BuyerOrder;
  guest: { token: string; proof?: string } | null;
  onOrder: (order: BuyerOrder) => void;
  /** It moved on meanwhile: the order is read again. */
  onStale: () => void;
}) {
  const id = useId();
  const side = order.car_side;
  const [word, setWord] = useState('');
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const pressed = useRef(false);
  const here = side ? side.here_at !== null : false;
  // The button that was pressed goes with what it did: the focus goes to the field that took its place, or to the heading, which says what is so now.
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    (changing ? field.current : title.current)?.focus();
  }, [here, changing]);
  // Only the answer got lost: the next read says that the shop has it, so what went wrong isn't said any more.
  const sent = useRef<string | null>(null);
  useEffect(() => {
    setProblem(null);
    if (side?.word && side.word === sent.current) setChanging(false);
  }, [side?.here_at, side?.word]);
  if (!side) return null;
  const shop = order.business.name;

  const run = async (work: () => ReturnType<typeof storefrontOrders.sayHere>) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const { order: now } = await asMyself(work);
      pressed.current = true;
      setChanging(false);
      onOrder(now);
    } catch (error) {
      setProblem(orderProblem(error).text);
      field.current?.focus();
      onStale();
    } finally {
      setBusy(false);
    }
  };
  const say = () => {
    if (word.trim().length < 2) { setProblem('Say what they should look for, like “Blue Subaru, by the door”.'); field.current?.focus(); return; }
    sent.current = word.trim().replace(/\s+/g, ' ');
    void run(() => storefrontOrders.sayHere(order.id, word.trim(), guest?.token, guest?.proof));
  };

  return (
    <section className={`rounded-2xl border p-5 ${here ? 'border-green-200 bg-green-50' : 'border-app-border bg-app-surface'}`} data-testid="car-side" data-here={here}>
      <h2 ref={title} tabIndex={-1} className="flex items-center gap-2 text-base font-semibold text-app-text outline-none"><Car className="h-5 w-5 shrink-0 text-violet-700" aria-hidden /> {here ? `${shop} knows you’re here` : 'Pickup at your car'}</h2>
      {side.instructions && <p className="mt-1 break-words text-sm text-app-text"><span className="font-semibold">Where to park:</span> {side.instructions}</p>}
      {here && !changing ? (
        <div>
          <p className="mt-2 break-words text-sm text-app-text">They’re looking for: <span className="font-semibold">{side.word}</span></p>
          <p className="mt-1 text-sm text-app-text-secondary">Stay with your car. {order.pickup_code_required ? 'They’ll ask for your pickup code.' : `Show them order ${order.order_number}.`}{order.payment_mode === 'pay_at_pickup' ? ` You pay ${order.total_text} when they bring it.` : ''}</p>
          <div className="mt-1 flex flex-wrap gap-x-5">
            <button type="button" disabled={busy} onClick={() => { pressed.current = true; setWord(side.word ?? ''); setProblem(null); setChanging(true); }} className="min-h-11 text-sm font-semibold text-violet-700 hover:underline disabled:opacity-50">Change it</button>
            <button type="button" disabled={busy} onClick={() => void run(() => storefrontOrders.takeBackHere(order.id, guest?.token, guest?.proof))} className="min-h-11 text-sm font-semibold text-violet-700 hover:underline disabled:opacity-50" data-testid="car-side-not-here">I’m not there yet</button>
          </div>
        </div>
      ) : side.can_say_here ? (
        <form className="mt-3" onSubmit={(e) => { e.preventDefault(); say(); }}>
          <label htmlFor={`${id}-word`} className="mb-1 block text-sm font-semibold text-app-text">What should they look for?</label>
          <div className="flex flex-wrap gap-2">
            <div className="min-w-0 flex-1 basis-48">
              <input id={`${id}-word`} ref={field} value={word} maxLength={60} autoComplete="off" disabled={busy} onChange={(e) => { setWord(e.target.value); setProblem(null); }} placeholder="Blue Subaru, by the door" aria-invalid={problem ? true : undefined}
                aria-describedby={problem ? `${id}-problem ${id}-who` : `${id}-who`} className={FIELD} />
            </div>
            <button type="submit" disabled={busy} data-testid="car-side-here" className="h-11 rounded-xl bg-violet-600 px-5 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50">{busy ? 'One moment…' : changing ? 'Save' : 'I’m here'}</button>
            {changing && <button type="button" disabled={busy} onClick={() => { pressed.current = true; setProblem(null); setChanging(false); }} className="h-11 rounded-xl border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">Keep it</button>}
          </div>
          <p id={`${id}-who`} className="mt-2 text-xs text-app-text-secondary">Only the people at {shop} who handle orders see this. It’s erased once the order is closed.</p>
        </form>
      ) : (
        <p className="mt-1 text-sm text-app-text-secondary">{order.status === 'ready' ? 'From your pickup day, tap “I’m here” on this page.' : 'Once it’s ready, tap “I’m here” on this page.'}</p>
      )}
      {problem && <p role="alert" id={`${id}-problem`} className="mt-2 text-sm text-red-600">{problem}</p>}
    </section>
  );
}
