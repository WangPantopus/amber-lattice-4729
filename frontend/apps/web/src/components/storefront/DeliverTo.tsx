'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { CalendarClock, Clock, Truck } from 'lucide-react';
import type { DeliveryAddress, DeliverySlot } from '@pantopus/api/endpoints/storefrontOrders';
import { focused, useKeptFocus } from './HowYouGetIt';
import { isTyped, TYPED, type BagDelivery, type Typed } from './useBagDelivery';
import { normalizePhoneToE164, prettyPhone } from '@/lib/phoneNumber';

const FIELD = 'h-11 w-full rounded-xl border border-app-border bg-app px-3 text-base text-app-text sm:text-sm';
const LINK = 'min-h-11 shrink-0 text-sm font-semibold text-violet-700 hover:underline dark:text-violet-300';

/** One of their homes, as it is on Pantopus. */
export interface OwnHome { id: string; title: string; street: string; unit: string; city: string; state: string; zip: string }
const lineOf = (home: Pick<OwnHome, 'street' | 'unit' | 'city'>) => [home.street, home.unit, home.city].filter(Boolean).join(', ');

/** Who it is for and how to find the door. The street is the home's own and isn't typed. */
function Details({ delivery, name, disabled, onDone }: { delivery: BagDelivery; name: string; disabled: boolean; onDone: (typed: Typed) => void }) {
  const id = useId();
  const { typed, addressProblem, clearProblem } = delivery;
  const [draft, setDraft] = useState<Typed>({ ...typed, recipient: typed.recipient || name });
  const [own, setOwn] = useState<{ field: string; text: string } | null>(null);
  const wrong = own ?? addressProblem;
  const box = useRef<HTMLFormElement>(null);
  // Opened: the first field. Refused: that one. Put right, the focus stays where they are typing.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current && !wrong) return;
    opened.current = true;
    (box.current?.querySelector<HTMLElement>(`[data-field="${wrong?.field}"]`) ?? box.current?.querySelector('input'))?.focus();
  }, [wrong]);
  const labels: Record<(typeof TYPED)[number], string> = { recipient: 'Who it is for', phone: 'Phone', way_in: 'How to find you' };
  return (
    <form ref={box} className="space-y-3" data-testid="delivery-details"
      onSubmit={(event) => {
        event.preventDefault();
        if (!draft.recipient?.trim()) { setOwn({ field: 'recipient', text: 'Enter who it is for.' }); return; }
        onDone(draft);
      }}>
      {TYPED.map((field) => (
        <div key={field}>
          <label htmlFor={`${id}-${field}`} className="mb-1 block text-sm font-medium text-app-text">{labels[field]} {field !== 'recipient' && <span className="font-normal text-app-text-secondary">(optional)</span>}</label>
          <input id={`${id}-${field}`} data-field={field} value={draft[field] ?? ''} disabled={disabled} maxLength={field === 'way_in' ? 300 : field === 'phone' ? 20 : 80}
            type={field === 'phone' ? 'tel' : 'text'} autoComplete={field === 'phone' ? 'tel' : field === 'recipient' ? 'name' : 'off'} placeholder={field === 'way_in' ? 'Blue door, ring twice' : undefined}
            aria-invalid={wrong?.field === field || undefined} aria-describedby={wrong?.field === field ? `${id}-wrong` : undefined}
            onChange={(event) => { setOwn(null); if (addressProblem) clearProblem(); setDraft({ ...draft, [field]: event.target.value }); }} className={FIELD} />
          {wrong?.field === field && <p id={`${id}-wrong`} role="alert" className="mt-1 text-sm text-red-600 dark:text-red-400">{wrong.text}</p>}
        </div>
      ))}
      <button type="submit" disabled={disabled} data-testid="details-done" className="min-h-11 w-full rounded-xl border border-app-border px-4 text-sm font-bold text-app-text hover:bg-app-hover">Done</button>
    </form>
  );
}

function Times({ times, delivery, disabled }: { times: DeliverySlot[]; delivery: BagDelivery; disabled: boolean }) {
  const { time, pickTime, timeProblem, full } = delivery;
  const [choosing, setChoosing] = useState(false);
  const [all, setAll] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const open = choosing || (!time && Boolean(timeProblem));
  const pressed = useRef(false);
  // The button that was pressed goes as the list opens or closes: the focus goes to what took its place.
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    box.current?.querySelector<HTMLElement>(open ? '[role="radio"][aria-checked="true"], [role="radio"]' : '[data-testid="delivery-time-chosen"]')?.focus();
  }, [open]);
  // The time went, and the button that was pressed is off now: the focus goes to the others.
  useEffect(() => { if (timeProblem && !focused()) box.current?.querySelector<HTMLElement>('[role="radio"]')?.focus(); }, [timeProblem, times]);
  const left = times.filter((one) => !full.includes(one.scheduled_for_at));
  const shown = all ? left : left.slice(0, 4);
  if (!open && !time) return <div className="h-11 animate-pulse rounded-xl bg-app-surface-sunken" aria-label="Looking for a time" />;
  return (
    <div ref={box} data-testid="delivery-time">
      {timeProblem && <p role="alert" className="mb-2 text-sm font-medium text-amber-700 dark:text-amber-400" data-testid="delivery-time-problem">{timeProblem}</p>}
      {!open && time ? (
        <>
          <button type="button" disabled={disabled} onClick={() => { pressed.current = true; setChoosing(true); }} data-testid="delivery-time-chosen" aria-label={`Delivery time: ${time.text}. Change`}
            className="flex min-h-11 w-full items-center gap-2.5 rounded-xl bg-violet-100 px-3 py-2 text-left text-sm font-bold text-app-text hover:bg-violet-200 dark:bg-violet-900/40 dark:hover:bg-violet-900/60">
            <CalendarClock className="h-4 w-4 shrink-0 text-violet-700 dark:text-violet-300" aria-hidden /><span className="flex-1">{time.text}</span><span className="text-violet-700 dark:text-violet-300">Change</span>
          </button>
          <p className="mt-2 flex items-start gap-2 text-sm text-app-text-secondary"><Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> Order by {time.order_by_text}.</p>
        </>
      ) : (
        <>
          <p className="mb-2 text-sm font-semibold text-app-text" id="bag-delivery-time">When</p>
          <div role="radiogroup" aria-labelledby="bag-delivery-time" className="space-y-2">
            {shown.map((one) => (
              <button key={one.scheduled_for_at} type="button" role="radio" aria-checked={time?.scheduled_for_at === one.scheduled_for_at} disabled={disabled} data-testid="delivery-slot"
                onClick={() => { pressed.current = true; pickTime(one); setChoosing(false); }}
                className={`block min-h-11 w-full rounded-xl border px-3 py-2 text-left text-sm ${time?.scheduled_for_at === one.scheduled_for_at ? 'border-violet-600 bg-violet-50 dark:bg-violet-900/30' : 'border-app-border hover:bg-app-hover'}`}>
                <span className="block font-semibold text-app-text">{one.text}</span>
                <span className="block text-xs text-app-text-secondary">Order by {one.order_by_text}</span>
              </button>
            ))}
          </div>
          {left.length > shown.length && <button type="button" disabled={disabled} onClick={() => setAll(true)} className={LINK}>More times</button>}
        </>
      )}
    </div>
  );
}

/** Which of their homes it goes to, and when. Who it is for and how to find the door go to the server with this bag, and are gone when it closes. */
export default function DeliverTo({ delivery, ships, times, homes, waitingHome, name, disabled }: {
  delivery: BagDelivery;
  /** Sent by a carrier: when it leaves, and no time to choose. Null for one the shop brings. */
  ships: { leaves: string } | null;
  times: DeliverySlot[];
  homes: OwnHome[];
  waitingHome: boolean;
  /** Theirs, as on their account. */
  name: string;
  disabled: boolean;
}) {
  const { address, setAddress, typed, setTyped, typing, setTyping, addressProblem } = delivery;
  const details = Boolean(address) && typing;
  const box = useKeptFocus<HTMLElement>(`${address ? 'there' : 'homes'}|${details}`);
  const to = (home: OwnHome, also: Typed): DeliveryAddress => {
    const words = Object.fromEntries(Object.entries({ ...also, recipient: also.recipient?.trim() || name }).map(([key, value]) => [key, value.trim()]).filter(([, value]) => value));
    return { recipient: '', street: home.street, city: home.city, state: home.state, zip: home.zip, ...(home.unit ? { unit: home.unit } : {}), ...words };
  };
  const mine = address ? homes.find((home) => home.street === address.street && home.zip === address.zip && home.unit === (address.unit ?? '')) : undefined;
  const pick = (home: OwnHome) => { setAddress(to(home, typed)); if (!(typed.recipient?.trim() || name)) setTyping(true); };
  return (
    <section ref={box} tabIndex={-1} aria-label={ships ? 'Shipping' : 'Delivery'} className="space-y-3 rounded-2xl border border-app-border p-4 outline-none focus-visible:ring-2 focus-visible:ring-violet-600" data-testid="deliver-to">
      {address ? (
        <>
          <div className="flex items-start gap-3">
            <Truck className="mt-0.5 h-5 w-5 shrink-0 text-violet-700 dark:text-violet-300" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="break-words font-bold text-app-text">{ships ? 'Ship' : 'Deliver'} to {mine?.title ?? 'your home'}</p>
              <p className="break-words text-sm text-app-text-secondary">{lineOf({ street: address.street, unit: address.unit ?? '', city: address.city })}</p>
              {!details && <p className="break-words text-sm text-app-text-secondary">For {[address.recipient, prettyPhone(normalizePhoneToE164(address.phone ?? ''))].filter(Boolean).join(', ')}{address.way_in ? `. ${address.way_in}` : ''}</p>}
              {addressProblem && !isTyped(addressProblem.field) && <p role="alert" className="mt-1 text-sm text-red-600 dark:text-red-400" data-testid="home-refused">{addressProblem.text}</p>}
            </div>
            {homes.length > 1 && !details && <button type="button" disabled={disabled} onClick={() => setAddress(null)} data-testid="change-home" className={LINK}>Change</button>}
          </div>
          {details && mine ? (
            <Details delivery={delivery} name={name} disabled={disabled} onDone={(next) => { setTyped(next); setTyping(false); setAddress(to(mine, next)); }} />
          ) : <button type="button" disabled={disabled} onClick={() => setTyping(true)} data-testid="add-details" className={LINK}>{address.way_in || address.phone ? 'Change who it’s for or how to find you' : 'Add how to find you'}</button>}
        </>
      ) : (
        <div>
          <p className="mb-2 font-bold text-app-text">{ships ? 'Where to ship' : 'Where to deliver'}</p>
          <div className="space-y-2">
            {homes.map((home) => (
              <button key={home.id} type="button" disabled={disabled} onClick={() => pick(home)} data-testid="deliver-home" className="block min-h-11 w-full rounded-xl border border-app-border px-4 py-2 text-left hover:bg-app-hover">
                <span className="block text-sm font-bold text-app-text">{home.title}</span>
                <span className="block break-words text-sm text-app-text-secondary">{lineOf(home)}</span>
              </button>
            ))}
          </div>
          <p className="mt-2 text-sm text-app-text-secondary">They {ships ? 'ship' : 'bring'} orders to homes you’ve added in Pantopus.{waitingHome ? ' One of yours isn’t confirmed yet.' : ''}</p>
        </div>
      )}
      {!details && !ships && <Times times={times} delivery={delivery} disabled={disabled} />}
      {ships && <p className="flex items-start gap-2 text-sm text-app-text" data-testid="ships-leaves"><Clock className="mt-0.5 h-4 w-4 shrink-0 text-violet-700 dark:text-violet-300" aria-hidden /><span>{ships.leaves && <span className="font-semibold">{ships.leaves}. </span>}You’ll get tracking if the shop adds it.</span></p>}
      <p className="text-sm text-app-text-secondary">Only staff filling this order see the address. It’s erased 30 days after delivery.</p>
    </section>
  );
}
