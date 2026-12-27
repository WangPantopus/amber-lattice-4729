'use client';

// How an item changes hands (drawing 28; contract 07, section 4): when it can be picked up, whether the seller brings it, how
// far and for how much, and who loads. The exact address is never asked for here.

import { Caption, Choice, FIELD, FIELDS, FieldRow, Note, OneOf } from '../parts';
import WindowFields, { windowsProblem } from '../WindowFields';
import { ANOTHER, milesProblem, priceProblem, type ItemDraft } from './draft';

const LOADS = [{ value: 'buyer', label: 'The buyer' }, { value: 'seller', label: 'I help' }, { value: 'open', label: 'Leave open' }];
const WRONG = 'px-1 text-[14px] font-semibold leading-5 text-app-warning';

export default function HandoffFields({ draft, onChange, big, free, shown = false }: { /** The seller shows the exact place to everybody. */ shown?: boolean;  draft: ItemDraft; onChange: (part: Partial<ItemDraft>) => void; /** It is something that has to be loaded. */ big: boolean; free: boolean }) {
  const [pickupWrong, deliveryWrong] = [windowsProblem(draft.pickupTimes, 'Say when it can be picked up.'), windowsProblem(draft.deliveryTimes, 'Say when you can bring it.')];
  return (
    <section aria-label="Pickup and delivery" className="space-y-2.5" data-testid="handoff">
      <Caption>Pickup and delivery</Caption>
      <Choice on={draft.pickup} title="Pickup" line={draft.pickup ? undefined : 'Say when, and buyers can offer a day and an hour.'} onChange={(pickup) => onChange({ pickup })} testId="handoff.pickup" />
      {draft.pickup ? (
        <div className="space-y-2.5">
          <WindowFields windows={draft.pickupTimes} onChange={(pickupTimes) => onChange({ pickupTimes })} added={ANOTHER} testId="handoff.pickup" />
          {pickupWrong ? <p className={WRONG}>{pickupWrong}</p> : null}
        </div>
      ) : null}
      <Choice on={draft.delivery} title="You deliver" line={draft.delivery ? undefined : 'You bring it yourself, as far as you say.'} onChange={(delivery) => onChange({ delivery })} testId="handoff.delivery" />
      {draft.delivery ? (
        <div className="space-y-2.5">
          <WindowFields windows={draft.deliveryTimes} onChange={(deliveryTimes) => onChange({ deliveryTimes })} added={ANOTHER} testId="handoff.delivery" />
          {deliveryWrong ? <p className={WRONG}>{deliveryWrong}</p> : null}
          <div className={FIELDS}>
            <FieldRow label="Up to" hint={milesProblem(draft)}>
              {(id) => <span className="flex items-center gap-1.5 text-[15px] text-app-text-secondary"><input id={id} inputMode="numeric" autoComplete="off" value={draft.miles} aria-describedby={`${id}-unit`} onChange={(event) => onChange({ miles: event.target.value.replace(/\D/g, '').slice(0, 2) })} className={`w-20 text-right ${FIELD}`} data-testid="handoff.miles" /><span id={`${id}-unit`}>miles</span></span>}
            </FieldRow>
            {free ? null : (
              <FieldRow label="Price for delivery" note="Comes on top of the price of the item." hint={priceProblem(draft, free)}>
                {(id) => <span className="flex items-center gap-1.5"><span aria-hidden className="text-[16px] font-semibold text-app-text-secondary">$</span><input id={id} inputMode="decimal" autoComplete="off" placeholder="Free" value={draft.price} onChange={(event) => onChange({ price: event.target.value.replace(/[^\d.]/g, '').slice(0, 7) })} className={`w-24 text-right ${FIELD}`} data-testid="handoff.price" /></span>}
              </FieldRow>
            )}
          </div>
        </div>
      ) : null}
      {draft.pickup && big ? <div className={FIELDS}><OneOf label="Who loads it at pickup?" options={LOADS} value={draft.loading ?? 'open'} onChange={(value) => onChange({ loading: value === 'open' ? null : value as 'buyer' | 'seller' })} testId="handoff.loading" /></div> : null}
      {draft.pickup || draft.delivery ? <Note testId="handoff.address">{shown ? 'You chose to show the exact place on this listing.' : 'Your exact address isn’t shown here. You share it yourself, after you say yes to an offer.'}</Note> : null}
    </section>
  );
}
