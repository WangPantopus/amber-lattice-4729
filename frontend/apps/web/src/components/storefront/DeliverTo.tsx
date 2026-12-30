'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, Clock, Truck } from 'lucide-react';
import type { DeliveryAddress, DeliverySlot } from '@pantopus/api/endpoints/storefrontOrders';
import { US_STATES } from '@pantopus/utils';
import { myHomesQuery } from '@/lib/myHomes';
import { NO_ADDRESS, type BagDelivery } from './useBagDelivery';

const FIELD = 'h-11 w-full rounded-xl border border-app-border bg-app px-3 text-base text-app-text sm:text-sm';
const LINK = 'min-h-11 shrink-0 text-sm font-semibold text-violet-700 hover:underline dark:text-violet-300';
const lineOf = (at: Pick<DeliveryAddress, 'street' | 'unit' | 'city'>) => [at.street, at.unit, at.city].filter(Boolean).join(', ');

/** Who it is for and where it goes. Nothing is sent until "Deliver here". */
function AddressForm({ draft, onDraft, problem, disabled, onDone, onBack }: {
  draft: DeliveryAddress;
  onDraft: (next: DeliveryAddress) => void;
  problem: { field: string; text: string } | null;
  disabled: boolean;
  onDone: () => void;
  onBack: (() => void) | null;
}) {
  const id = useId();
  const box = useRef<HTMLFieldSetElement>(null);
  const [own, setOwn] = useState<{ field: string; text: string } | null>(null);
  const wrong = own ?? problem;
  useEffect(() => { if (wrong) box.current?.querySelector<HTMLElement>(`[data-field="${wrong.field}"]`)?.focus(); }, [wrong]);
  const set = (field: keyof DeliveryAddress, value: string) => { setOwn(null); onDraft({ ...draft, [field]: value }); };
  // The server decides; this only catches what was left out.
  const done = () => {
    const missing = ([['recipient', 'Enter who it is for.'], ['street', 'Enter the street and number.'], ['city', 'Enter the city.'], ['state', 'Choose the state.'], ['zip', 'Enter the ZIP code.']] as const)
      .find(([field]) => !draft[field].trim());
    const zip = !missing && !/^\d{5}(-\d{4})?$/.test(draft.zip.trim()) ? { field: 'zip', text: 'Enter a five-digit ZIP code.' } : null;
    if (missing || zip) { setOwn(zip ?? { field: missing![0], text: missing![1] }); return; }
    onDone();
  };
  const input = (field: keyof DeliveryAddress, label: string, more: React.InputHTMLAttributes<HTMLInputElement> & { optional?: boolean }) => {
    const { optional, ...rest } = more;
    return (
      <div className="min-w-0">
        <label htmlFor={`${id}-${field}`} className="mb-1 block text-sm font-medium text-app-text">{label} {optional && <span className="font-normal text-app-text-secondary">(optional)</span>}</label>
        <input id={`${id}-${field}`} data-field={field} value={draft[field] ?? ''} onChange={(event) => set(field, event.target.value)} className={FIELD}
          aria-invalid={wrong?.field === field || undefined} aria-describedby={wrong?.field === field ? `${id}-wrong` : undefined} {...rest} />
        {wrong?.field === field && <p id={`${id}-wrong`} role="alert" className="mt-1 text-sm text-red-600 dark:text-red-400">{wrong.text}</p>}
      </div>
    );
  };
  return (
    <fieldset ref={box} disabled={disabled} className="space-y-3" data-testid="delivery-address">
      <legend className="mb-2 font-bold text-app-text">Where to deliver</legend>
      {input('recipient', 'Name', { autoComplete: 'shipping name', maxLength: 80 })}
      {input('street', 'Street address', { autoComplete: 'shipping address-line1', maxLength: 120 })}
      {input('unit', 'Apartment', { autoComplete: 'shipping address-line2', maxLength: 40, optional: true })}
      {input('city', 'City', { autoComplete: 'shipping address-level2', maxLength: 80 })}
      <div className="grid grid-cols-2 gap-3">
        <div className="min-w-0">
          <label htmlFor={`${id}-state`} className="mb-1 block text-sm font-medium text-app-text">State</label>
          <select id={`${id}-state`} data-field="state" value={draft.state} autoComplete="shipping address-level1" onChange={(event) => set('state', event.target.value)} className={FIELD}
            aria-invalid={wrong?.field === 'state' || undefined} aria-describedby={wrong?.field === 'state' ? `${id}-wrong` : undefined}>
            <option value="">Choose</option>
            {US_STATES.map((state) => <option key={state.code} value={state.code}>{state.name}</option>)}
          </select>
          {wrong?.field === 'state' && <p id={`${id}-wrong`} role="alert" className="mt-1 text-sm text-red-600 dark:text-red-400">{wrong.text}</p>}
        </div>
        {input('zip', 'ZIP', { autoComplete: 'shipping postal-code', inputMode: 'numeric', maxLength: 10 })}
      </div>
      {input('phone', 'Phone', { autoComplete: 'shipping tel', type: 'tel', maxLength: 20, optional: true })}
      {input('way_in', 'How to find you', { autoComplete: 'off', maxLength: 300, placeholder: 'Blue door, ring twice', optional: true })}
      {wrong?.field === 'address' && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{wrong.text}</p>}
      <div className="flex items-center gap-4">
        <button type="button" onClick={done} data-testid="deliver-here" className="min-h-11 flex-1 rounded-xl bg-violet-600 px-4 text-sm font-bold text-white hover:bg-violet-700">Deliver here</button>
        {onBack && <button type="button" onClick={onBack} className={LINK}>Back</button>}
      </div>
    </fieldset>
  );
}

function Times({ times, delivery, disabled }: { times: DeliverySlot[]; delivery: BagDelivery; disabled: boolean }) {
  const { time, pickTime, timeProblem, full } = delivery;
  const [choosing, setChoosing] = useState(false);
  const [all, setAll] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const open = choosing || !time;
  const pressed = useRef(false);
  // The button that was pressed goes as the list opens or closes: the focus goes to what took its place.
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    box.current?.querySelector<HTMLElement>(open ? '[role="radio"][aria-checked="true"], [role="radio"]' : '[data-testid="delivery-time-chosen"]')?.focus();
  }, [open]);
  const left = times.filter((one) => !full.includes(one.scheduled_for_at));
  const shown = all ? left : left.slice(0, 4);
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

/** Where it goes and when. What is typed here goes to the server with this bag, and is gone when the bag closes. */
export default function DeliverTo({ delivery, times, signedIn, name, disabled }: {
  delivery: BagDelivery;
  times: DeliverySlot[];
  signedIn: boolean;
  /** Theirs, for whoever has an account. */
  name: string;
  disabled: boolean;
}) {
  const { address, setAddress, draft, setDraft, addressProblem } = delivery;
  const [typing, setTyping] = useState(false);
  const read = useQuery({ ...myHomesQuery(), enabled: signedIn });
  const homes = (signedIn ? read.data?.homes ?? [] : []).flatMap((home) => (home.address && home.city && home.state && home.zipcode && home.access_kind !== 'verification'
    ? [{ id: home.id, title: home.name || 'Home', at: { ...NO_ADDRESS, recipient: name, street: home.address, unit: home.address2 ?? '', city: home.city, state: home.state, zip: home.zipcode } }] : []));
  const mine = address && homes.find(({ at }) => at.street === address.street && at.zip === address.zip && (at.unit || '') === (address.unit || ''));
  const form = !address && (typing || Boolean(addressProblem) || !signedIn || (!read.isPending && homes.length === 0));
  // The first time they type, their name is there already.
  const type = () => { if (!draft.recipient && name) setDraft({ ...draft, recipient: name }); setTyping(true); };
  return (
    <section aria-label="Delivery" className="space-y-3 rounded-2xl border border-app-border p-4" data-testid="deliver-to">
      {address ? (
        <div className="flex items-start gap-3">
          <Truck className="mt-0.5 h-5 w-5 shrink-0 text-violet-700 dark:text-violet-300" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="break-words font-bold text-app-text">Deliver to {mine ? mine.title : address.recipient}</p>
            <p className="break-words text-sm text-app-text-secondary">{lineOf(address)}</p>
            {address.way_in && <p className="break-words text-sm text-app-text-secondary">{address.way_in}</p>}
          </div>
          <button type="button" disabled={disabled} onClick={() => { setAddress(null); setTyping(homes.length === 0); }} data-testid="change-address" className={LINK}>Change</button>
        </div>
      ) : form ? (
        <AddressForm draft={draft} onDraft={setDraft} problem={addressProblem} disabled={disabled} onBack={homes.length > 0 && !addressProblem ? () => setTyping(false) : null}
          onDone={() => { setTyping(false); setAddress(Object.fromEntries(Object.entries(draft).map(([key, value]) => [key, String(value ?? '').trim()])) as unknown as DeliveryAddress); }} />
      ) : read.isPending ? <div className="h-24 animate-pulse rounded-xl bg-app-surface-sunken" aria-label="Loading your home" />
        : (
          <div>
            <p className="mb-2 font-bold text-app-text">Where to deliver</p>
            <div className="space-y-2">
              {homes.map((home) => (
                <button key={home.id} type="button" disabled={disabled} onClick={() => (home.at.recipient ? setAddress(home.at) : (setDraft(home.at), setTyping(true)))} data-testid="deliver-home"
                  className="block min-h-11 w-full rounded-xl border border-app-border px-4 py-2 text-left hover:bg-app-hover">
                  <span className="block text-sm font-bold text-app-text">{home.title}</span>
                  <span className="block break-words text-sm text-app-text-secondary">{lineOf(home.at)}</span>
                </button>
              ))}
              <button type="button" disabled={disabled} onClick={type} data-testid="deliver-elsewhere" className="block min-h-11 w-full rounded-xl border border-app-border px-4 py-2 text-left text-sm font-bold text-app-text hover:bg-app-hover">Another address</button>
            </div>
          </div>
        )}
      {!form && <Times times={times} delivery={delivery} disabled={disabled} />}
      <p className="text-sm text-app-text-secondary">Only staff filling this order see the address. It’s erased 30 days after delivery.</p>
    </section>
  );
}
