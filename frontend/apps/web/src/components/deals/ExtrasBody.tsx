'use client';

// "Other paid extras": listed ones only, each a part of the total. The same for a bid and for an offer.

import { useState } from 'react';
import type { deals } from '@pantopus/api';
import { FILLED_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import type { BidDraft } from './bid';
import { FIELD, FIELDS, FieldRow, InfoCard, Note, SheetButtons, centsOf } from './parts';

export default function ExtrasBody({ id, list, value, total, poster = false, onSave, onBack }: { id: string; list: deals.JobExtra[]; value: BidDraft['extras']; total: number | null; /** The poster's own offer. */ poster?: boolean; onSave: (next: BidDraft['extras']) => void; onBack: () => void }) {
  const [now, setNow] = useState(value);
  const set = (key: string, part: Partial<{ quantity: string; amount: string }>) => setNow({ ...now, [key]: { ...(now[key] ?? { quantity: '1', amount: '' }), ...part } });
  const filled = Object.entries(now).filter(([, item]) => item.amount.trim());
  const wrong = filled.some(([key, item]) => centsOf(item.amount) === null || !Number.isInteger(Number(item.quantity || '1')) || Number(item.quantity || '1') < 1 || Number(item.quantity || '1') > (list.find((extra) => extra.key === key)?.max_quantity ?? 1));
  const sum = filled.reduce((all, [, item]) => all + (centsOf(item.amount) ?? 0), 0);
  const over = total !== null && sum >= total && sum > 0;
  return (
    <div className="space-y-3" data-testid="extras">
      <h2 id={id} tabIndex={-1} className="pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">Other paid extras</h2>
      <Note>{poster ? 'An extra is part of the total you’d pay.' : 'An extra is part of your total, so the poster always sees one price.'} Say what part of it is for what.</Note>
      <div className={FIELDS}>
        {list.map((extra) => (
          <FieldRow key={extra.key} label={extra.label}>
            {(field) => (
              <span className="flex items-center gap-2 text-[15px] text-app-text-secondary">
                {extra.max_quantity > 1 ? (
                  <><input aria-label={`${extra.label}: how many, up to ${extra.max_quantity}. The price beside it is for all of them`} inputMode="numeric" autoComplete="off" placeholder="1" value={now[extra.key]?.quantity ?? ''} onChange={(event) => set(extra.key, { quantity: event.target.value.replace(/\D/g, '').slice(0, 3) })} className={`w-16 text-right ${FIELD}`} data-testid={`extras.${extra.key}.quantity`} /><span aria-hidden>for</span></>
                ) : null}
                <span aria-hidden>$</span>
                <input id={field} inputMode="decimal" autoComplete="off" placeholder="None" value={now[extra.key]?.amount ?? ''} onChange={(event) => set(extra.key, { amount: event.target.value.replace(/[^\d.]/g, '').slice(0, 9) })} className={`w-24 text-right ${FIELD}`} data-testid={`extras.${extra.key}.amount`} />{extra.max_quantity > 1 ? <span aria-hidden>in all</span> : null}
              </span>
            )}
          </FieldRow>
        ))}
      </div>
      {wrong ? <InfoCard tone="warn" title="Check the number and the price." status /> : null}
      {over ? <InfoCard tone="warn" title="The extras are part of your total, so they have to be less than it." status /> : null}
      <SheetButtons>
        <button type="button" onClick={() => onSave(Object.fromEntries(filled))} disabled={wrong || over} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="extras.save">Save</button>
        <button type="button" onClick={onBack} className={`w-full justify-center ${TEXT_BUTTON}`}>Back</button>
      </SheetButtons>
    </div>
  );
}
