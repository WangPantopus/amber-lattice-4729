'use client';

import { useEffect, useState } from 'react';
import { Info } from 'lucide-react';
import type { mailCampaignMoney } from '@pantopus/api';
import SidePanel from '@/components/business/money/SidePanel';

/** "Choose campaigns to compare": the earlier coupons this one can stand beside, up to `most` of them (or none). */
export default function ComparePicker({ open, title, choices, most, busy, onClose, onChoose }: {
  open: boolean; title: string; choices: mailCampaignMoney.ResultsChoice[]; most: number; busy: boolean; onClose: () => void; onChoose: (ids: string[]) => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  // Opened again, it starts from what is on the page. (A refresh of the page while it is open keeps what was ticked.)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) setPicked(choices.filter((choice) => choice.chosen).map((choice) => choice.id)); }, [open]);
  const full = picked.length >= most;
  const flip = (id: string) => setPicked((was) => (was.includes(id) ? was.filter((other) => other !== id) : was.length < most ? [...was, id] : was));
  return (
    <SidePanel open={open} title="Compare" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); onChoose(picked); }} data-testid="compare-picker">
        <fieldset className="rounded-xl border border-app-border bg-app-surface px-4 pb-1 pt-4">
          <legend className="sr-only">Campaigns to compare</legend>
          <p className="pb-3 text-sm leading-6 text-app-text-secondary">{most === 1 ? 'Choose a campaign' : `Choose up to ${most}`} to put beside “{title}”.</p>
          {choices.map((choice) => {
            const on = picked.includes(choice.id);
            return (
              <label key={choice.id} className={`flex min-h-[56px] items-center gap-3.5 border-t border-app-border py-2 ${!on && full ? 'opacity-50' : 'cursor-pointer'}`}>
                <input type="checkbox" checked={on} disabled={!on && full} onChange={() => flip(choice.id)} className="h-5 w-5 flex-shrink-0 accent-violet-600" />
                <span className="min-w-0">
                  <span className="block text-[15px] font-semibold leading-snug text-app-text">{choice.name}</span>
                  <span className="block text-[13px] text-app-text-secondary">{choice.line}</span>
                </span>
              </label>
            );
          })}
        </fieldset>
        <button type="submit" disabled={busy} className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-primary-600 px-4 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">
          {busy ? 'Comparing…' : picked.length ? 'Compare these' : 'Compare with none'}
        </button>
        <p className="flex items-start gap-2 text-[13px] leading-5 text-app-text-secondary">
          <Info className="mt-[3px] h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
          Coupons compare with coupons. Postcards and notes have nothing to redeem.
        </p>
      </form>
    </SidePanel>
  );
}
