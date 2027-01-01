'use client';

import { useState, type ReactNode } from 'react';
import type { PublicCatalogItem } from '@pantopus/api';
import type { ShopItem } from '@pantopus/api/endpoints/storefrontOrders';
import BottomSheet from '@/components/ui/BottomSheet';
import { formatCents } from '@/components/money/money';
import { optionsOk } from './bag';
import { batchOf, closedLine, orderLine, pickupLine, whyNot } from './batch';
import Elsewhere from './Elsewhere';
import HowToGetIt from './HowToGetIt';
import Stepper from './Stepper';
import WatchItem from './WatchItem';
import type { StorefrontValue } from './Storefront';

type Add = (quantity: number, optionIds: string[], note: string) => void;
/** What is in the bag already, for its options to be chosen again. */
type Before = { quantity: number; optionIds: string[]; note: string };

/** An item on its way into the bag: its options, how many, and a note for the counter. `body` scrolls; `button` stays in view. */
function useOptions(item: PublicCatalogItem, onAdd: Add, before?: Before): { choices: ReactNode; note: ReactNode; button: ReactNode; chosen: string[]; ready: boolean; showMissing: () => void } {
  const groups = item.modifiers ?? [];
  // A group that has to be chosen from, with only one way left to choose it, is chosen. So is what was chosen before and is still there.
  const [chosen, setChosen] = useState<string[]>(() => groups.flatMap((group) => {
    const left = group.options.filter((option) => !option.sold_out);
    const kept = left.filter((option) => before?.optionIds.includes(option.id)).slice(0, Math.max(1, group.max_select)).map((option) => option.id);
    return kept.length || !group.required || left.length !== 1 ? kept : [left[0].id];
  }));
  const [quantity, setQuantity] = useState(before?.quantity ?? 1);
  const [note, setNote] = useState(before?.note ?? '');
  const [tried, setTried] = useState(false);
  const missing = groups.filter((group) => group.required && !group.options.some((option) => chosen.includes(option.id)));
  const extra = groups.flatMap((group) => group.options).filter((option) => chosen.includes(option.id)).reduce((sum, option) => sum + option.price_delta_cents, 0);

  const pick = (group: (typeof groups)[number], optionId: string) => setChosen((now) => {
    const here = group.options.map((option) => option.id);
    const mine = now.filter((id) => here.includes(id));
    const rest = now.filter((id) => !here.includes(id));
    if (mine.includes(optionId)) return group.required && mine.length === 1 ? now : [...rest, ...mine.filter((id) => id !== optionId)];
    if (group.max_select <= 1) return [...rest, optionId];
    return mine.length >= group.max_select ? now : [...now, optionId];
  });

  const showMissing = () => { setTried(true); document.getElementById(`options-${missing[0]?.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
  const choices = (
    <>
      {groups.map((group) => {
        const many = group.max_select > 1;
        const unmet = tried && missing.includes(group);
        const full = many && group.options.filter((option) => chosen.includes(option.id)).length >= group.max_select;
        return (
          <fieldset key={group.id} id={`options-${group.id}`} role={many ? undefined : 'radiogroup'}>
            <legend className="mb-2 flex w-full items-center justify-between text-sm font-semibold text-app-text">
              <span>{group.name}</span>
              <span className={`text-xs font-medium ${unmet ? 'text-red-600' : 'text-app-text-secondary'}`}>
                {group.required ? 'Required' : many ? `Up to ${group.max_select}` : 'Optional'}
              </span>
            </legend>
            <div className="space-y-2">
              {group.options.map((option) => {
                const on = chosen.includes(option.id);
                return (
                  <button key={option.id} type="button" role={many ? 'checkbox' : 'radio'} aria-checked={on} disabled={option.sold_out || (!on && full)} onClick={() => pick(group, option.id)}
                    className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left text-sm disabled:opacity-50 ${
                      on ? 'border-violet-600 bg-violet-50 text-app-text' : 'border-app-border text-app-text hover:bg-app-hover'}`}>
                    <span className="flex items-center gap-2.5">
                      <span aria-hidden className={`flex h-4 w-4 shrink-0 items-center justify-center border-2 ${many ? 'rounded' : 'rounded-full'} ${on ? 'border-violet-600' : 'border-app-border-strong'}`}>
                        {on && <span className={`h-2 w-2 bg-violet-600 ${many ? 'rounded-sm' : 'rounded-full'}`} />}
                      </span>
                      {option.name}
                    </span>
                    <span className="shrink-0 text-app-text-secondary">{option.sold_out ? 'Sold out' : option.price_delta_cents ? `+${formatCents(option.price_delta_cents)}` : 'Included'}</span>
                  </button>
                );
              })}
            </div>
            {unmet && <p role="alert" className="mt-1 text-xs text-red-600">Choose one to go on.</p>}
          </fieldset>
        );
      })}
    </>
  );
  const noteField = (
    <div>
      <label htmlFor="bag-item-note" className="mb-1 block text-sm font-semibold text-app-text">Note <span className="font-normal text-app-text-secondary">(optional)</span></label>
      <input id="bag-item-note" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Light ice, please"
        className="h-11 w-full rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text sm:text-sm" />
    </div>
  );
  const button = (
    <div className="flex items-center gap-3">
      <Stepper value={quantity} onChange={setQuantity} label={item.name} />
      <button type="button" data-testid="add-to-bag"
        onClick={() => {
          if (!optionsOk(groups, chosen)) { showMissing(); return; }
          onAdd(quantity, chosen, note);
        }}
        className="h-12 flex-1 rounded-xl bg-violet-600 px-4 text-sm font-bold text-white hover:bg-violet-700">
        {before ? 'Update bag' : 'Add to bag'}{item.price_cents != null ? ` · ${formatCents((item.price_cents + extra) * quantity)}` : ''}
      </button>
    </div>
  );
  return { choices, note: noteField, button, chosen, ready: optionsOk(groups, chosen), showMissing };
}

/** When a batch is picked up, and until when it can be ordered; nothing for an item without one. */
function BatchTimes({ item }: { item: PublicCatalogItem }) {
  const batch = batchOf(item);
  if (!batch) return null;
  return (
    <div className="rounded-xl bg-app-surface-sunken p-3 text-sm text-app-text" data-testid="item-batch">
      <p className="font-semibold">{pickupLine(batch)}</p>
      <p>{orderLine(batch)}</p>
    </div>
  );
}

/**
 * On a business's page: in a sheet of its own. What has sold out, a batch whose last moment to order has passed and one that was taken back
 * say so, by name, with the way to the rest of the shop. `preview`:
 * the business's own team sees what a customer does, and can't order. `before`: over the bag it is in, for its options to be chosen again.
 */
export default function OptionsSheet({ item, store, before, pickupFromSearch, preview = false, onClose, onAdd }: {
  item: PublicCatalogItem;
  store: Pick<StorefrontValue, 'businessId' | 'businessName' | 'commerce' | 'places' | 'place' | 'catalog' | 'signedIn'>;
  before?: Before;
  pickupFromSearch?: boolean;
  preview?: boolean;
  onClose: () => void;
  onAdd: Add;
}) {
  const { choices, note, button, chosen, ready, showMissing } = useOptions(item, onAdd, before);
  const body = <div className="space-y-5">{choices}{note}</div>;
  const why = whyNot(item);
  const batch = batchOf(item);
  const others = store.catalog.some((one) => one.id !== item.id && one.is_orderable && !whyNot(one));
  const unsure = !why && (item as ShopItem).stock_unsure === true;
  return (
    <BottomSheet open overTable={Boolean(before)} onClose={onClose} title={item.name} subhead={item.description || undefined}
      footer={why ? (
        <button type="button" onClick={onClose} className="h-12 w-full rounded-xl bg-violet-600 px-4 text-sm font-bold text-white hover:bg-violet-700">{before ? 'Back to your bag' : others ? `See what else ${store.businessName} has` : 'Close'}</button>
      ) : preview ? (
        <p className="text-center text-sm text-app-text-secondary" data-testid="item-preview">
          This is what a customer sees, with “Add to bag{item.price_cents != null ? ` · ${formatCents(item.price_cents)}` : ''}” here. You can’t order from your own business.
        </p>
      ) : button}>
      {why ? (
        // What happened first, then the next step.
        <div className="space-y-5" data-testid={`item-${why}`}>
          <div className="space-y-2 text-sm text-app-text-secondary">
            <p role="status" className="text-base font-semibold text-app-text">{why === 'closed' && batch ? closedLine(batch) : why === 'off' ? `${store.businessName} isn’t offering this right now` : batch ? 'Sold out' : 'Sold out right now'}{item.price_cents != null ? <span className="font-normal text-app-text-secondary"> · {formatCents(item.price_cents)}</span> : null}</p>
            {batch && why !== 'off' && <p>It was for {pickupLine(batch).replace(/^Pickup/, 'pickup')}.</p>}
            <p>{before ? `${why === 'sold_out' ? 'It sold out' : 'Orders for it closed'} while it was in your bag. Take it out to go on.` : `Keep the link: when ${store.businessName} ${batch ? 'offers' : 'has'} it again, it opens here.`}</p>
          </div>
          {!before && !preview && <Elsewhere businessId={store.businessId} itemId={item.id} placeId={store.place?.id} shopName={store.businessName} />}
          {!before && !preview && <WatchItem item={item} store={store} soldOut optionIds={chosen} ready={ready} choices={choices} onMissing={showMissing} />}
        </div>
      ) : (
        <div className="space-y-5">
          <BatchTimes item={item} />
          {unsure && <p className="rounded-xl bg-app-surface-sunken p-3 text-sm text-app-text" data-testid="item-unsure">{store.businessName} counted this a while ago, so it may have run out since.</p>}
          {preview ? <fieldset disabled className="contents">{body}</fieldset> : body}
          {/* The bag says where and when. */}
          {!before && <HowToGetIt item={item} store={store} pickupFromSearch={pickupFromSearch} />}
          {!before && !preview && <WatchItem item={item} store={store} soldOut={false} optionIds={chosen} ready={ready} onMissing={showMissing} />}
        </div>
      )}
    </BottomSheet>
  );
}

/** Inside something that is a sheet already (a Moment's viewer). */
export function OptionsForm({ item, onAdd }: { item: PublicCatalogItem; onAdd: Add }) {
  const { choices, note, button } = useOptions(item, onAdd);
  return <div className="space-y-5"><BatchTimes item={item} />{choices}{note}{button}</div>;
}
