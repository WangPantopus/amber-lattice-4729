'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { CommerceSettings, ReturnSettings as Returns } from '@pantopus/api/endpoints/storefrontOrders';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { apiError } from '@/components/money/money';
import Pick from '@/components/orderHelp/Pick';
import Drawer from '@/components/storefront/Drawer';
import { toast } from '@/components/ui/toast-store';
import { CARD, FIELD, LABEL } from './DeliverySettings';

const DAYS: { days: 0 | 14 | 30; label: string; line?: string }[] = [
  { days: 0, label: 'No returns', line: 'Broken or wrong orders still count' }, { days: 14, label: 'Within 14 days' }, { days: 30, label: 'Within 30 days' },
];

/** Which items can go back. Only what was changed here is sent: a colleague's choice isn't put back. */
function ReturnableItems({ businessId, items, onClose, onSaved }: { businessId: string; items: Returns['items']; onClose: () => void; onSaved: (now: Returns) => void }) {
  const [tapped, setTapped] = useState<Map<string, boolean>>(new Map());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const changed = items.filter((item) => tapped.has(item.id) && tapped.get(item.id) !== item.returnable);
  const save = async () => {
    setBusy(true);
    setProblem('');
    try {
      const { returns } = await storefrontOrders.chooseReturnableItems(businessId, { add: changed.filter((item) => tapped.get(item.id)).map(({ id }) => id), remove: changed.filter((item) => !tapped.get(item.id)).map(({ id }) => id) });
      toast.success('Saved.');
      onSaved(returns);
    } catch (error) {
      setProblem(apiError(error).message);
      setBusy(false);
    }
  };
  return (
    <Drawer title="What can go back" onClose={onClose} locked={busy} footer={(
      <div>
        {problem && <p role="alert" className="mb-2 text-sm text-red-600">{problem}</p>}
        <button type="button" disabled={busy || changed.length === 0} onClick={() => void save()} data-testid="save-returnable" className="h-12 w-full rounded-xl bg-violet-600 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>
      </div>
    )}>
      <p className="mb-3 text-sm text-app-text-secondary">Tick what people may send back. Food can’t be returned unless you allow it.</p>
      <div className="space-y-2">
        {items.map((item) => (
          <Pick key={item.id} type="checkbox" label={item.name} line={item.can_change ? null : 'Sold in batches, so it can’t be returned'} disabled={busy || !item.can_change} checked={tapped.get(item.id) ?? item.returnable} testId="returnable-item"
            onChange={(on) => setTapped((now) => new Map(now).set(item.id, on))} />
        ))}
      </div>
    </Drawer>
  );
}

function Form({ businessId, settings, returns }: { businessId: string; settings: CommerceSettings; returns: Returns }) {
  const id = useId();
  const queryClient = useQueryClient();
  const [before, setBefore] = useState(returns);
  const draftOf = (from: Returns) => ({ days: from.days, postage: from.postage, by_mail: from.by_mail, in_person: from.in_person, location_id: from.location_id ?? (from.places.length === 1 ? from.places[0].id : null) });
  const [draft, setDraft] = useState(() => draftOf(returns));
  const [items, setItems] = useState(returns.items);
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ field: string; text: string } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const may = settings.can_edit && settings.can_edit_money;
  const set = (change: Partial<typeof draft>) => { setDraft((now) => ({ ...now, ...change })); setProblem(null); };
  const show = (field: string, text: string) => { setProblem({ field, text }); requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-field="${field}"]`)?.scrollIntoView({ block: 'center' })); };
  const save = async () => {
    const { days, location_id: place } = draft;
    if (days === null) { show('days', 'Choose one.'); return; }
    if (days && !draft.by_mail && !draft.in_person) { show('by_mail', 'Choose at least one way.'); return; }
    if (days && !place) { show('location_id', before.places.length ? 'Choose where it goes back to.' : 'Add a place with an address first.'); return; }
    setBusy(true);
    try {
      await storefrontOrders.updateCommerceSettings(businessId, { returns: days ? { days, postage: draft.postage, by_mail: draft.by_mail, in_person: draft.in_person, location_id: place } : { days: 0 } });
      // What customers read now, in the server's words.
      const now = (await storefrontOrders.getCommerceSettings(businessId).catch(() => null))?.commerce_settings;
      if (now?.returns) { queryClient.setQueryData(['return-settings', businessId], now); setBefore(now.returns); setDraft(draftOf(now.returns)); setItems(now.returns.items); }
      setProblem(null);
      toast.success('Saved.');
    } catch (error) {
      const field = (error as { data?: { field?: string } } | null)?.data?.field?.replace(/^returns\./, '') ?? 'save';
      show(['days', 'postage', 'by_mail', 'in_person', 'location_id'].includes(field) ? field : 'save', apiError(error).message);
    } finally {
      setBusy(false);
    }
  };
  const wrong = (...fields: string[]) => (problem && fields.includes(problem.field) ? <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">{problem.text}</p> : null);
  const cant = items.filter((item) => !item.returnable);
  const reads = draft.days === null ? null : before.customers_read_if[draft.days ? `${draft.days}.${draft.by_mail ? draft.postage : 'none'}` : '0'];
  const heading = 'mb-3 font-bold text-app-text';
  return (
    <div ref={root}>
      {choosing && <ReturnableItems businessId={businessId} items={items} onClose={() => setChoosing(false)} onSaved={(now) => { setItems(now.items); setChoosing(false); }} />}
      {!may && <p className="mb-4 text-sm text-app-text-secondary" data-testid="returns-no-money">{settings.can_edit ? 'Only someone who manages the money can change these. You can choose which items can go back.' : 'Your role can see these. Ask the owner or an admin to change them.'}</p>}
      <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-6">
        <div className="space-y-4">
          <fieldset disabled={busy || !may} className={CARD} data-field="days">
            <legend className="float-left mb-3 w-full font-bold text-app-text">Can people change their mind?</legend>
            <div className="clear-both space-y-2">{DAYS.map(({ days, label, line }) => <Pick key={days} name={`${id}-days`} label={label} line={line} disabled={!may} checked={draft.days === days} onChange={() => set({ days })} testId={`returns-${days}`} />)}</div>
            {wrong('days')}
          </fieldset>
          {reads && (
            <section aria-labelledby={`${id}-read`} className={CARD} data-testid="customers-read">
              <h3 id={`${id}-read`} className="text-sm font-semibold text-app-text-secondary">Customers read</h3>
              <p className="mt-1 font-semibold text-app-text">{reads.title}</p>
              <p className="text-sm text-app-text-secondary">{reads.line}</p>
            </section>
          )}
        </div>
        {draft.days ? (
          <div className="space-y-4">
            <fieldset disabled={busy || !may} className={CARD}>
              <legend className="float-left mb-3 w-full font-bold text-app-text">Who pays the postage?</legend>
              <div className="clear-both grid gap-2 sm:grid-cols-2">
                <Pick name={`${id}-post`} label="The customer" disabled={!may} checked={draft.postage === 'customer'} onChange={() => set({ postage: 'customer' })} testId="postage-customer" />
                <Pick name={`${id}-post`} label="We do" line="You send a label by message" disabled={!may} checked={draft.postage === 'shop'} onChange={() => set({ postage: 'shop' })} testId="postage-shop" />
              </div>
              {wrong('postage')}
            </fieldset>
            <fieldset disabled={busy || !may} className={CARD} data-field="by_mail">
              <legend className="float-left mb-3 w-full font-bold text-app-text">How it comes back</legend>
              <div className="clear-both space-y-2">
                <Pick type="checkbox" label="By mail" disabled={!may} checked={draft.by_mail} onChange={(on) => set({ by_mail: on })} testId="returns-by-mail" />
                <Pick type="checkbox" label="Brought to the shop" disabled={!may} checked={draft.in_person} onChange={(on) => set({ in_person: on })} testId="returns-in-person" />
              </div>
              {wrong('by_mail', 'in_person')}
              <div className="mt-4" data-field="location_id">
                <label htmlFor={`${id}-place`} className={LABEL}>Return address</label>
                {before.places.length ? (
                  <select id={`${id}-place`} value={draft.location_id ?? ''} onChange={(event) => set({ location_id: event.target.value || null })} data-testid="returns-place" className={FIELD}>
                    {!draft.location_id && <option value="">Choose one</option>}
                    {before.places.map((place) => <option key={place.id} value={place.id}>{[place.name, place.address].filter(Boolean).join(', ')}</option>)}
                  </select>
                ) : <p className="text-sm text-app-text-secondary">Add a place with an address first.</p>}
                <p className="mt-1.5 text-sm text-app-text-secondary">A customer sees it once you say yes.</p>
              </div>
              {wrong('location_id')}
            </fieldset>
            <section aria-labelledby={`${id}-cant`} className={CARD}>
              <h3 id={`${id}-cant`} className={heading}>Can’t be returned</h3>
              <p className="break-words text-[15px] text-app-text" data-testid="cant-return">{cant.length ? `${cant.slice(0, 5).map(({ name }) => name).join(', ')}${cant.length > 5 ? ` and ${cant.length - 5} more` : ''}` : 'Everything can be returned.'}</p>
              <p className="mt-1 text-sm text-app-text-secondary">Food can’t be returned unless you allow it.</p>
              {settings.can_edit && items.length > 0 && <button type="button" onClick={() => setChoosing(true)} data-testid="choose-returnable" className="mt-3 min-h-11 rounded-xl border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover">Choose items</button>}
            </section>
          </div>
        ) : null}
      </div>
      {may && (
        <div className="mt-4 max-lg:pr-16 lg:ml-auto lg:w-[calc(50%-0.75rem)]">
          {wrong('save')}
          <p className="mb-2 text-sm text-app-text-secondary">Orders you already have keep their old rules.</p>
          <button type="button" disabled={busy} onClick={() => void save()} data-testid="save-returns" className="h-12 w-full rounded-xl bg-violet-600 text-base font-bold text-white hover:bg-violet-700 disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>
        </div>
      )}
    </div>
  );
}

/** Whether a customer who changed their mind may send something back, until when, and where to. */
export default function ReturnSettings({ businessId }: { businessId: string }) {
  const read = useQuery({
    queryKey: ['return-settings', businessId],
    queryFn: async () => (await storefrontOrders.getCommerceSettings(businessId)).commerce_settings,
    // What is being chosen is never replaced by a second read.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
  });
  useEffect(() => { window.scrollTo({ top: 0 }); }, []);
  return (
    <div className="mx-auto max-w-[62rem]" data-testid="return-settings">
      <Link href={businessTabHref(businessId, 'orders')} className="mb-2 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-violet-700 hover:underline dark:text-violet-300"><ArrowLeft className="h-4 w-4" aria-hidden /> Orders</Link>
      <h2 className="mb-4 text-2xl font-bold text-app-text">Returns</h2>
      {read.isPending ? <div className="grid gap-4 lg:grid-cols-2 lg:gap-6" aria-busy="true" aria-label="Loading your return settings">{[0, 1].map((n) => <div key={n} className="h-72 animate-pulse rounded-2xl bg-app-surface-sunken" />)}</div>
        : read.isError || !read.data.returns ? (
          <div role="alert" className={`${CARD} text-sm text-app-text-secondary`}>
            {read.isError ? apiError(read.error).message : 'We couldn’t load your return settings.'}{' '}
            <button type="button" onClick={() => void read.refetch()} className="font-semibold text-violet-700 hover:underline dark:text-violet-300">Try again</button>
          </div>
        ) : <Form businessId={businessId} settings={read.data} returns={read.data.returns} />}
    </div>
  );
}
