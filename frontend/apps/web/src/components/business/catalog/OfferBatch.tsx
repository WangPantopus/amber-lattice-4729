import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Package } from 'lucide-react';
import * as api from '@pantopus/api';
import type { BatchAnswer, BatchInput, TeamBatch } from '@pantopus/api/endpoints/storefrontOrders';
import { formatCents, requestId } from '@/components/money/money';
import Drawer from '@/components/storefront/Drawer';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { matchesTyped } from '@/lib/searchText';
import { catalogItemCopy, catalogItemFields, catalogItemForm, type CatalogItemForm } from '../shared/catalogItemForm';
import { placeName } from '../shared/placeNames';
import { useSellingLocations } from '../shared/SoldAt';
import { centsFromPriceInput } from '../shared/catalogPrice';
import { canBeBatch, clockAt, dayPlus, firstTimes, MOST_DAYS_AHEAD, nextTimes, onDay, timesOf, type BatchTimes } from './batchTimes';
import BatchResults from './BatchResults';
import type { ItemRow } from './ItemList';
import ItemShare from './ItemShare';

const FIELD = 'h-11 w-full rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text focus:ring-2 focus:ring-violet-500 sm:text-sm';
const LABEL = 'mb-1 block text-sm font-semibold text-app-text';
const MAIN = 'h-12 w-full rounded-xl bg-violet-600 px-4 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50';
const QUIET = 'h-11 w-full rounded-xl border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50';
const SEARCHED = 8;
// Said to every shop, whatever it does about them.
const TO_KNOW = new Set(['checkout', 'last_moment']);
// While one of these stands, nobody can order it.
const IN_THE_WAY = new Set(['unpublished', 'ordering_off', 'paused', 'stopped', 'hidden', 'uncounted', 'no_times']);
const blocked = (answer: BatchAnswer | null) => Boolean(answer?.notes?.some((note) => IN_THE_WAY.has(note.code)));
// A tap meant for "See it as customers do" that comes late never publishes.
const LOOK_FIRST_MS = 700;

type Step = 'what' | 'when' | 'look' | 'live';
const said = (error: unknown) => (error instanceof Error && error.message ? error.message : 'That didn’t go through. Please try again.');
const codeOf = (error: unknown) => (error as { code?: string } | null)?.code;
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
/** "Pacific Time". */
const zoneName = (zone: string) => new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longGeneric' }).formatToParts(new Date()).find((part) => part.type === 'timeZoneName')?.value ?? zone;

/** What stands in the way, or could surprise the shop. `hoursHref`: where the place's hours are changed, in a tab beside this one, so that nothing typed is lost. */
function Notes({ notes = [], hoursHref = null }: { notes?: BatchAnswer['notes']; hoursHref?: string | null }) {
  return <>{notes.filter((note) => !TO_KNOW.has(note.code)).map((note) => (
    <p key={note.code} role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900" data-testid={`batch-note-${note.code}`}>{note.text}
      {note.code === 'no_times' && hoursHref && <> <a href={hoursHref} target="_blank" rel="noreferrer" className="inline-block py-1 font-semibold underline">Change the hours</a></>}
    </p>
  ))}</>;
}

/** The two limits every batch has. */
function Limits({ notes = [] }: { notes?: BatchAnswer['notes'] }) {
  const limits = notes.filter((note) => TO_KNOW.has(note.code));
  return limits.length === 0 ? null : <div className="space-y-1 text-xs text-app-text-secondary" data-testid="batch-limits">{limits.map((note) => <p key={note.code}>{note.text}</p>)}</div>;
}

/** A day, with its weekday beside it: a batch is for a Saturday, not for a 2. */
function DayField({ label, value, min, max, onChange }: { label: string; value: string; min?: string; max?: string; onChange: (day: string) => void }) {
  // Typed digit by digit a year goes through 0002: a day out of reach stays in the field, and isn't taken.
  const [typing, setTyping] = useState<string | null>(null);
  const take = (day: string) => {
    const fits = day !== '' && (!min || day >= min) && (!max || day <= max);
    setTyping(fits ? null : day);
    if (fits) onChange(day);
  };
  return (
    <div className="flex items-center gap-3">
      <input type="date" aria-label={label} value={typing ?? value} min={min} max={max} onChange={(e) => take(e.target.value)} onBlur={() => setTyping(null)} className={`${FIELD} max-w-[11rem]`} />
      <span className="text-sm text-app-text">{new Date(`${value}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })}</span>
    </div>
  );
}
const TimeField = ({ label, value, onChange }: { label: string; value: string; onChange: (time: string) => void }) => (
  <input type="time" aria-label={label} value={value} onChange={(e) => { if (e.target.value) onChange(e.target.value); }} className={`${FIELD} min-w-0 max-w-[11rem]`} />
);

/** The item as its customers read it: its name, its price, until when, and the times they choose from. */
function AsCustomersSee({ item, answer, at }: { item: ItemRow; answer: BatchAnswer; at: string | null }) {
  const see = answer.customers_see;
  return (
    <div className="overflow-hidden rounded-2xl border border-app-border" data-testid="batch-preview">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {item.image_url && <img src={item.image_url} alt="" className="h-40 w-full object-cover" />}
      <div className="space-y-2 p-4">
        <p className="flex items-baseline justify-between gap-3 text-base font-bold text-app-text"><span className="min-w-0 break-words">{see.name}</span>{see.price_cents != null && <span className="shrink-0">{formatCents(see.price_cents)}</span>}</p>
        {item.description && <p className="text-sm text-app-text-secondary">{item.description}</p>}
        <p className="text-sm font-semibold text-app-text">{see.pickup_line}</p>
        <p className="text-sm text-app-text">{see.order_line}</p>
        {at && <p className="text-sm text-app-text">{at}</p>}
        {see.low_stock && <p className="text-xs font-semibold text-amber-700">Few left</p>}
        {answer.pickup_times.length > 0 && (
          <div>
            <p className="mb-1.5 text-xs text-app-text-secondary">Pickup times they can choose</p>
            <ul className="flex flex-wrap gap-1.5">
              {answer.pickup_times.map((time) => <li key={time.start_at} className="rounded-lg bg-app-surface-sunken px-2.5 py-1 text-xs text-app-text">{time.label}</li>)}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * "Offer a batch": so many of one thing, for one pickup window, until a last moment to order. Choose it, say when, look at it as a customer, put it on the
 * page. Opened on an item that has one: how it stands, to change it, take it back or offer it again. Nothing opens by itself.
 */
export default function OfferBatch({ businessId, items, start, firstKind, pageHref, ordering, onChanged, onClose }: {
  businessId: string;
  items: ItemRow[];
  /** Null: the item is chosen first. */
  start: ItemRow | null;
  /** What a new item of this business is taken to be. */
  firstKind: string;
  pageHref: string | null;
  ordering: boolean;
  onChanged: () => void;
  onClose: () => void;
}) {
  const id = useId();
  const [item, setItem] = useState<ItemRow | null>(start);
  const [step, setStep] = useState<Step>(start ? 'live' : 'what');
  const [now, setNow] = useState<BatchAnswer | null>(null);
  const [look, setLook] = useState<BatchAnswer | null>(null);
  const [unread, setUnread] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);

  // What: an item there is, or a name and a price.
  const [words, setWords] = useState('');
  const [fresh, setFresh] = useState({ name: '', price: '' });
  // An item that is sold every day: only as this batch, or a copy of it beside the everyday one.
  const [copyName, setCopyName] = useState<string | null>(null);
  const pending = useRef<{ draft: string; id: string } | null>(null);

  // When, how many and where.
  const places = useSellingLocations(businessId);
  // The same read, for whether it failed.
  const placesRead = useQuery({ queryKey: ['business-other-locations', businessId], queryFn: async () => (await api.businesses.getLocations(businessId)).locations || [], enabled: false, retry: false });
  const [placeId, setPlaceId] = useState<string | null>(null);
  const [times, setTimes] = useState<BatchTimes | null>(null);
  const [count, setCount] = useState('');
  // What was just read counts, also when it says that there is no batch any more.
  const batch: TeamBatch | null = (now ? now.batch : item?.batch) ?? null;
  const goesOn = batch?.state === 'open';
  const sending = useRef<{ sent: string; id: string } | null>(null);

  const own = places?.filter((place) => item?.available_at_location_ids?.includes(place.id)) ?? [];
  const place = places?.find((row) => row.id === placeId) ?? places?.find((row) => row.id === batch?.place_id) ?? own[0] ?? places?.[0] ?? null;
  const zone = (place?.id === batch?.place_id && batch?.timezone) || place?.timezone || batch?.timezone || browserZone();

  // The dashboard can show an item before the full catalog arrives. Only the item read
  // can distinguish an existing batch from a first offer. Back invalidates that read.
  const readVersion = useRef(0);
  const read = useCallback(async (itemId: string) => {
    const version = ++readVersion.current;
    setNow(null);
    setUnread(null);
    try {
      const answer = await api.storefrontOrders.getItemBatch(businessId, itemId);
      if (version !== readVersion.current) return;
      setNow(answer);
      setItem((before) => (before?.id === itemId ? { ...before, ...answer.item, batch: answer.batch ?? undefined } : before));
      // It has none any more: a first one can be offered.
      if (!answer.batch) setStep('when');
    } catch (error) {
      if (version === readVersion.current) setUnread(said(error));
    }
  }, [businessId]);
  const startId = start?.id;
  useEffect(() => { if (startId) void read(startId); }, [startId, read]);

  /** The form as it opens: a first batch, the one that is open, or the same again a week on. */
  const fill = (of: TeamBatch | null) => {
    setTimes(!of ? null : of.state === 'open' ? timesOf(of) : nextTimes(of));
    setCount(of?.state === 'open' && now?.left != null ? String(now.left) : '');
    setProblem(null);
    setStep('when');
  };
  // Until something is typed, the suggestion follows the place's clock.
  const shown = times ?? firstTimes(zone);
  const today = clockAt(Date.now(), zone).day;
  const lastDay = dayPlus(today, MOST_DAYS_AHEAD);
  const set = (change: Partial<BatchTimes>) => { setTimes((before) => ({ ...(before ?? firstTimes(zone)), ...change })); setProblem(null); };
  const setDay = (day: string) => { setTimes((before) => onDay(before ?? firstTimes(zone), day, today)); setProblem(null); };

  // Each step is read from its top, by eye and by a screen reader.
  const top = useRef<HTMLHeadingElement>(null);
  const [lookedAt, setLookedAt] = useState(0);
  const firstStep = useRef(true);
  useLayoutEffect(() => {
    if (firstStep.current) { firstStep.current = false; return; }
    top.current?.focus();
    top.current?.scrollIntoView({ block: 'nearest' });
  }, [step]);

  /** A new item for the batch: a draft, so nobody sees it before it is put on the page. */
  const newItem = async (form: CatalogItemForm) => {
    const checked = catalogItemFields({ ...form, status: 'draft' }, true);
    if (!checked.fields) throw new Error(checked.error);
    if (checked.fields.price_cents == null || checked.fields.price_cents < 50) throw new Error('Enter its price, at least $0.50.');
    const draft = JSON.stringify(checked.fields);
    if (pending.current?.draft !== draft) pending.current = { draft, id: crypto.randomUUID() };
    const filled = Object.fromEntries(Object.entries(checked.fields).filter(([, value]) => value !== null && value !== ''));
    const last = Math.max(0, ...items.map((row) => row.sort_order || 0));
    const { item: made } = await api.businesses.createCatalogItem(businessId, { ...filled, name: checked.fields.name, sort_order: last + 1, client_request_id: pending.current.id });
    onChanged();
    return made as ItemRow;
  };

  const everyday = Boolean(item && !batch && item.status === 'active' && item.is_orderable);
  // Said again in the preview: that item is then sold only so.
  const solo = everyday && copyName === null;
  const inputOf = (): BatchInput | string => {
    const typed = count.trim();
    if (typed && !/^\d{1,6}$/.test(typed)) return 'Enter how many as a whole number.';
    const least = goesOn ? 0 : 1;
    if (!typed ? !goesOn : Number(typed) < least) return 'Enter how many you have.';
    const changed = typed !== '' && (!goesOn || Number(typed) !== now?.left);
    // `left_was` also without a new count: a batch that closed meanwhile is told apart from one that is offered again.
    return { ...shown, location_id: place?.id ?? null, prompted: 'none', ...(changed ? { count: Number(typed) } : {}), ...(goesOn && now?.left != null ? { left_was: now.left } : {}) };
  };

  const lookAtIt = async () => {
    const input = inputOf();
    if (typeof input === 'string') { setProblem(input); return; }
    setBusy(true);
    setProblem(null);
    try {
      let subject = item;
      if (!subject) subject = await newItem({ ...catalogItemForm({ kind: firstKind === 'menu_item' ? 'menu_item' : 'product' }), name: fresh.name, price: fresh.price });
      else if (everyday && copyName !== null) subject = await newItem({ ...catalogItemCopy(subject), name: copyName });
      setItem(subject);
      setCopyName(null);
      setLook(await api.storefrontOrders.offerItemBatch(businessId, subject.id, { ...input, preview: true }));
      setLookedAt(Date.now());
      setStep('look');
    } catch (error) { await failed(error); } finally { setBusy(false); }
  };

  /** It changed under the form: back to how it stands, instead of the same refusal again. */
  const failed = async (error: unknown) => {
    if (item && ['BATCH_OVER', 'ITEM_CHANGED', 'NO_BATCH'].includes(codeOf(error) ?? '')) {
      toast.error(said(error));
      setStep('live');
      onChanged();
      await read(item.id);
      return;
    }
    setProblem(said(error));
    setStep((at) => (at === 'look' ? 'when' : at));
  };

  const offer = async () => {
    const input = inputOf();
    if (!item || typeof input === 'string' || Date.now() - lookedAt < LOOK_FIRST_MS) return;
    setBusy(true);
    setProblem(null);
    const sent = JSON.stringify([item.id, input]);
    if (sending.current?.sent !== sent) sending.current = { sent, id: requestId() };
    try {
      const answer = await api.storefrontOrders.offerItemBatch(businessId, item.id, { ...input, request_id: sending.current.id });
      sending.current = null;
      setItem({ ...item, ...answer.item });
      setNow(answer);
      setStep('live');
      onChanged();
      if (answer.partial) await read(item.id);
    } catch (error) { await failed(error); } finally { setBusy(false); }
  };

  const takeBack = async (ordinary: boolean) => {
    if (!item || busy) return;
    const orders = now?.orders ?? 0;
    const stay = orders ? ` The ${orders === 1 ? 'order' : `${orders} orders`} you have for it ${orders === 1 ? 'stays' : 'stay'}.` : '';
    const left = now?.left ?? 0;
    if (!(await confirmStore.open(ordinary
      ? { title: `Sell ${item.name} without a batch?`, description: `People can order it for any of your pickup times. ${left ? `${left} are left.` : 'It shows as sold out until you enter how many there are.'}${stay}`, confirmLabel: 'Sell it without a batch' }
      : { title: `Stop orders for ${item.name}?`, description: `Nobody new can order it, and its link says so.${stay}`, confirmLabel: 'Stop orders', variant: 'destructive' }))) return;
    setBusy(true);
    try {
      const answer = await api.storefrontOrders.takeBackItemBatch(businessId, item.id, ordinary);
      onChanged();
      if (ordinary) { toast.success(`${item.name} is sold without a batch again.`); onClose(); return; }
      setItem({ ...item, ...answer.item });
      setNow(answer);
      if (answer.partial) await read(item.id);
    } catch (error) {
      toast.error(said(error));
      if (['NO_BATCH', 'ITEM_CHANGED'].includes(codeOf(error) ?? '')) { onChanged(); await read(item.id); }
    } finally { setBusy(false); }
  };

  const goOnWithNew = () => {
    const cents = centsFromPriceInput(fresh.price);
    if (typeof cents !== 'number' || cents < 50) { setProblem('Enter its price in dollars, at least $0.50.'); return; }
    fill(null);
  };

  if (sharing && item) return <ItemShare item={item} pageHref={pageHref} ordering={ordering} onClose={() => setSharing(false)} />;

  const offered = items.filter((row) => canBeBatch(row));
  const matching = offered.filter((row) => matchesTyped(words, row.name));
  const noTimes = look?.notes.some((note) => note.code === 'no_times') ?? false;
  const title = step === 'look' ? 'This is what customers see' : step === 'live' ? 'Batch' : goesOn ? 'Change the batch' : batch ? 'Offer it again' : 'Offer a batch';
  const toList = start ? undefined : () => {
    readVersion.current += 1;
    setItem(null);
    setNow(null);
    setTimes(null);
    setCount('');
    setPlaceId(null);
    setCopyName(null);
    setProblem(null);
    setStep('what');
  };
  const back = step === 'look' ? () => setStep('when') : step === 'when' ? (batch ? () => setStep('live') : toList) : step === 'live' ? toList : undefined;
  const hoursHref = place ? `/app/business/${businessId}/locations/${place.id}/hours` : null;
  const at = place && places && places.length > 1 ? `Pickup at ${placeName(place)}` : null;
  const cantOrder = blocked(now);

  const wrong = problem && <p role="alert" className="mb-3 text-sm text-red-600" data-testid="batch-problem">{problem}</p>;
  const footer = step === 'when' ? (
    <>{wrong}<button type="button" onClick={() => void lookAtIt()} disabled={busy} className={MAIN} data-testid="batch-look">{busy ? 'One moment…' : 'See it as customers do'}</button></>
  ) : step === 'look' ? (
    noTimes ? <button type="button" onClick={() => setStep('when')} className={MAIN}>Change the times</button>
      : <button type="button" onClick={() => void offer()} disabled={busy} className={MAIN} data-testid="batch-offer">{busy ? 'One moment…' : goesOn ? 'Save the change' : 'Put it on the page'}</button>
  ) : step === 'what' ? (
    <>{wrong}<button type="button" className={MAIN} disabled={!fresh.name.trim() || !fresh.price.trim()} onClick={goOnWithNew} data-testid="batch-new-item">Next</button></>
  ) : now?.batch && !unread ? (
    goesOn ? <button type="button" onClick={() => setSharing(true)} className={MAIN}>Link and code</button>
      : <button type="button" onClick={() => fill(batch)} disabled={busy} className={MAIN} data-testid="batch-again">Offer it again</button>
  ) : undefined;

  return (
    <Drawer title={title} onClose={onClose} onBack={back} locked={busy} footer={footer}>
      {step === 'what' && (
        <div className="space-y-5" data-testid="batch-what">
          <h3 ref={top} tabIndex={-1} className="text-sm font-normal text-app-text-secondary outline-none">For example: 24 loaves, pickup Saturday 9 to 12, order until Friday noon.</h3>
          {offered.length > 0 && (
            <section aria-labelledby={`${id}-have`} className="space-y-2">
              <h3 id={`${id}-have`} className="text-sm font-semibold text-app-text">From your catalog</h3>
              {offered.length > SEARCHED && <input type="search" value={words} onChange={(e) => setWords(e.target.value)} placeholder="Search your items" aria-label="Search your items" className={FIELD} />}
              <ul className="max-h-72 divide-y divide-app-border-subtle overflow-y-auto rounded-xl border border-app-border">
                {matching.map((row) => (
                  <li key={row.id}>
                    <button type="button" className="flex min-h-[48px] w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm text-app-text hover:bg-app-hover"
                      onClick={() => { setItem(row); setProblem(null); setStep('live'); void read(row.id); }}>
                      <span className="min-w-0"><span className="block truncate font-medium">{row.name}</span>{row.batch?.state === 'open' && <span className="block text-xs text-app-text-secondary">{row.batch.pickup_line}</span>}</span>
                      <span className="shrink-0 text-app-text-secondary">{formatCents(row.price_cents)}</span>
                    </button>
                  </li>
                ))}
                {matching.length === 0 && <li className="px-3 py-3 text-sm text-app-text-secondary">No items match.</li>}
              </ul>
            </section>
          )}
          <section aria-labelledby={`${id}-new`} className="space-y-3">
            <h3 id={`${id}-new`} className="text-sm font-semibold text-app-text">{offered.length ? 'Something new' : 'What is it?'}</h3>
            <div><label htmlFor={`${id}-name`} className={LABEL}>Name</label><input id={`${id}-name`} value={fresh.name} maxLength={200} onChange={(e) => setFresh({ ...fresh, name: e.target.value })} placeholder="Country loaf" className={FIELD} /></div>
            <div><label htmlFor={`${id}-price`} className={LABEL}>Price for one</label><input id={`${id}-price`} value={fresh.price} inputMode="decimal" onChange={(e) => { setFresh({ ...fresh, price: e.target.value }); setProblem(null); }} placeholder="$9" className={`${FIELD} max-w-[10rem]`} /></div>
          </section>
        </div>
      )}

      {step === 'when' && (
        <form className="space-y-5" data-testid="batch-when" onSubmit={(e) => { e.preventDefault(); void lookAtIt(); }}>
          <h3 ref={top} tabIndex={-1} className="flex items-baseline justify-between gap-3 text-base font-semibold text-app-text outline-none"><span className="min-w-0 break-words">{item?.name ?? fresh.name}</span><span className="shrink-0">{item ? formatCents(item.price_cents) : fresh.price.startsWith('$') ? fresh.price : `$${fresh.price}`}</span></h3>
          {everyday && item && (
            <fieldset className="space-y-2">
              <legend className={LABEL}>People can order this any day now</legend>
              <label className="flex items-start gap-2.5 text-sm text-app-text"><input type="radio" name={`${id}-as`} className="mt-0.5 h-4 w-4" checked={copyName === null} onChange={() => setCopyName(null)} />Stop that, and sell only this batch for now</label>
              <label className="flex items-start gap-2.5 text-sm text-app-text"><input type="radio" name={`${id}-as`} className="mt-0.5 h-4 w-4" checked={copyName !== null} onChange={() => setCopyName(`${item.name} batch`)} />Keep that, and add a second item for the batch</label>
              {copyName !== null && <input value={copyName} maxLength={200} onChange={(e) => setCopyName(e.target.value)} aria-label="Name of the second item" className={FIELD} />}
            </fieldset>
          )}
          <div>
            <label htmlFor={`${id}-count`} className={LABEL}>{goesOn ? 'How many are left' : 'How many people can order'}</label>
            <input id={`${id}-count`} value={count} inputMode="numeric" onChange={(e) => { setCount(e.target.value); setProblem(null); }} placeholder={goesOn ? '' : '24'} className={`${FIELD} max-w-[10rem]`} />
            {goesOn && <p className="mt-1 text-xs text-app-text-secondary">Orders that come in while you change this still count.</p>}
          </div>
          {places && places.length > 1 && (
            <div>
              <label htmlFor={`${id}-place`} className={LABEL}>Where people pick it up</label>
              <select id={`${id}-place`} value={place?.id ?? ''} onChange={(e) => { setPlaceId(e.target.value); setProblem(null); }} className={FIELD}>
                {places.map((row) => <option key={row.id} value={row.id}>{placeName(row)}</option>)}
              </select>
            </div>
          )}
          {placesRead.isError && <p role="alert" className="text-sm text-app-text">Your locations didn’t load. <button type="button" onClick={() => void placesRead.refetch()} className="font-semibold underline">Try again</button></p>}
          <fieldset className="space-y-2">
            <legend className={LABEL}>Pickup</legend>
            <DayField label="Pickup day" value={shown.pickup_day} min={today} max={lastDay} onChange={setDay} />
            <div className="flex items-center gap-2">
              <TimeField label="Pickup from" value={shown.pickup_from} onChange={(time) => set({ pickup_from: time })} />
              <span className="text-sm text-app-text-secondary">to</span>
              <TimeField label="Pickup until" value={shown.pickup_until} onChange={(time) => set({ pickup_until: time })} />
            </div>
          </fieldset>
          <fieldset className="space-y-2">
            <legend className={LABEL}>Order until</legend>
            <DayField label="Last day to order" value={shown.order_until_day} min={today} max={shown.pickup_day} onChange={(day) => set({ order_until_day: day })} />
            <TimeField label="Last time to order" value={shown.order_until_time} onChange={(time) => set({ order_until_time: time })} />
          </fieldset>
          <p className="text-xs text-app-text-secondary">
            {zone !== browserZone() && <>These are the shop’s local times ({zoneName(zone)}). </>}
            {!goesOn && 'It’s offered this once. Nothing repeats by itself.'}
          </p>
          <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
        </form>
      )}

      {step === 'look' && look && item && (
        <div className="space-y-4">
          <h3 ref={top} tabIndex={-1} className="text-sm font-normal text-app-text-secondary outline-none">
            {goesOn ? 'The change isn’t saved yet.' : 'Nobody sees this yet.'} Only you see how many are left: {look.left}.
            {goesOn && now?.left != null && look.left !== null && count.trim() !== '' && Number(count) !== look.left ? ' Orders came in meanwhile, and they count.' : ''}
            {solo ? ` ${item.name} can then only be ordered for this pickup.` : ''}
          </h3>
          <Notes notes={look.notes} hoursHref={hoursHref} />
          <AsCustomersSee item={item} answer={look} at={at} />
          <Limits notes={look.notes} />
        </div>
      )}

      {step === 'live' && item && (
        <div className="space-y-4" data-testid="batch-live">
          <h3 ref={top} tabIndex={-1} className="text-base font-semibold text-app-text outline-none">{item.name}</h3>
          {unread ? (
            <div role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{unread} <button type="button" onClick={() => void read(item.id)} className="font-semibold underline">Try again</button></div>
          ) : !now ? <p role="status" className="text-sm text-app-text-secondary">Loading…</p> : batch && (
            <>
              <p className="flex items-center gap-2 text-sm font-semibold text-app-text" data-testid="batch-state"><span aria-hidden className={`h-2 w-2 rounded-full ${!goesOn || now.left === 0 ? 'bg-app-text-muted' : cantOrder ? 'bg-amber-500' : 'bg-green-600'}`} />
                {!goesOn ? (batch.state === 'off' ? 'You stopped orders' : 'Orders are closed') : cantOrder ? 'Nobody can order this yet' : now.left === 0 ? 'All ordered' : 'People can order this'}</p>
              <Notes notes={now.notes} hoursHref={hoursHref} />
              {!now.partial && (
                <dl className="grid grid-cols-2 gap-3">
                  <div className="rounded-xl bg-app-surface-sunken p-3"><dt className="text-xs text-app-text-secondary">Ordered</dt><dd className="text-xl font-bold text-app-text" data-testid="batch-ordered">{now.ordered}</dd></div>
                  <div className="rounded-xl bg-app-surface-sunken p-3"><dt className="text-xs text-app-text-secondary">Left</dt><dd className="text-xl font-bold text-app-text" data-testid="batch-left">{now.left ?? '–'}</dd></div>
                </dl>
              )}
              <p className="flex items-start gap-2 text-sm text-app-text"><Package className="mt-0.5 h-4 w-4 shrink-0 text-app-text-secondary" aria-hidden /><span>{batch.pickup_line}<br />{batch.order_line}{at && <><br />{at}</>}</span></p>
              {!now.partial && (now.ordered > 0 || batch.round > 1) && <BatchResults businessId={businessId} itemId={item.id} round={batch.round} />}
              <div className="space-y-2 pt-1">
                {goesOn && <button type="button" onClick={() => fill(batch)} disabled={busy} className={QUIET}>Change it</button>}
                {goesOn && <button type="button" onClick={() => void takeBack(false)} disabled={busy} className={`${QUIET} text-red-600`} data-testid="batch-take-back">Stop orders</button>}
                {!goesOn && <button type="button" onClick={() => void takeBack(true)} disabled={busy} className={QUIET}>Sell it without a batch</button>}
              </div>
            </>
          )}
        </div>
      )}
    </Drawer>
  );
}
