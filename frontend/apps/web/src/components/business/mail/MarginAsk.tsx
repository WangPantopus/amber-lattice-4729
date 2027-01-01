'use client';

import { useId, useState } from 'react';
import { mailCampaigns } from '@pantopus/api';
import type { mailCampaignMoney } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';

/**
 * What the business keeps of a full-price sale, before ads: asked once, and changeable where it is used. `onSaved` reads the
 * page again, since every number under it is the server's.
 */
export default function MarginAsk({ businessId, ask, onSaved }: { businessId: string; ask: mailCampaignMoney.ResultsAsk; onSaved: () => void }) {
  const id = useId();
  const [typed, setTyped] = useState(ask.value ? String(ask.value) : '');
  const [busy, setBusy] = useState(false);
  const pct = Number(typed);
  const good = /^\d{1,3}$/.test(typed) && pct >= 1 && pct <= 100;
  const save = async () => {
    if (busy || (typed && !good) || (ask.value ?? null) === (typed ? pct : null)) return;
    setBusy(true);
    try {
      await mailCampaigns.saveMailMargin(businessId, typed ? pct : null);
      onSaved();
    } catch (e) {
      toast.error(apiError(e).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="space-y-1.5" onSubmit={(e) => { e.preventDefault(); void save(); }} data-testid="margin-ask">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="min-w-0 text-sm leading-5 text-app-text">{ask.label}</label>
        <span className="flex flex-shrink-0 items-center gap-2">
          <span className="flex h-11 w-[92px] items-center rounded-lg border border-app-border-strong bg-app-surface px-3 focus-within:border-primary-600">
            {ask.value ? null : <span className="text-sm font-semibold text-app-text-secondary" aria-hidden="true">$</span>}
            <input id={id} inputMode="numeric" autoComplete="off" value={typed} maxLength={3} disabled={busy} onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))}
              onBlur={() => { if (ask.value) void save(); }} aria-invalid={Boolean(typed) && !good}
              className="w-full min-w-0 bg-transparent text-right text-sm font-semibold tabular-nums text-app-text outline-none" />
            {ask.value ? <span className="pl-0.5 text-sm font-semibold text-app-text-secondary" aria-hidden="true">%</span> : null}
          </span>
          {ask.value ? null : <button type="submit" disabled={busy || !good} className="inline-flex min-h-[44px] items-center rounded-lg border border-app-border-strong px-3 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>}
        </span>
      </div>
      {typed && !good ? <p role="alert" className="text-[12.5px] text-app-error">A number from 1 to 100.</p> : ask.sub ? <p className="text-[12.5px] leading-[18px] text-app-text-secondary">{ask.sub}</p> : null}
    </form>
  );
}
