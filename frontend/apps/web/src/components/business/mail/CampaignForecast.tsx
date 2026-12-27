'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Info } from 'lucide-react';
import { mailCampaigns } from '@pantopus/api';
import type { mailCampaigns as api } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import MarginAsk from './MarginAsk';
import { Over, RowView } from './CampaignResults';

/**
 * Before paying: what the mailing is likely to do and cost, how many extra sales would cover it, and what to know first.
 * Every word is the server's (GET …/forecast), about the draft as it was last saved. A check never stops anything.
 * `savedKey` changes when the draft was saved again.
 */
export default function CampaignForecast({ businessId, campaignId, savedKey, onOrderingSettings, onChangeDay }: {
  businessId: string;
  campaignId: string | null;
  savedKey: string;
  onOrderingSettings: (() => void) | null;
  onChangeDay: (date: string | null) => void;
}) {
  const [forecast, setForecast] = useState<api.CampaignForecast | null>(null);
  const [error, setError] = useState('');
  const turn = useRef(0);
  const load = useCallback(async () => {
    if (!campaignId) return;
    const mine = ++turn.current;
    try {
      const answer = await mailCampaigns.getCampaignForecast(businessId, campaignId);
      if (mine === turn.current) { setForecast(answer); setError(''); }
    } catch (e) {
      if (mine === turn.current) setError(apiError(e).message);
    }
  }, [businessId, campaignId]);
  useEffect(() => { void load(); }, [load, savedKey]);

  if (!forecast) {
    return error
      ? <p role="alert" className="text-sm text-app-text-secondary">{error} <button type="button" onClick={() => void load()} className="font-semibold text-violet-600 hover:underline">Try again</button></p>
      : <div className="h-40 animate-pulse rounded-xl bg-app-surface-sunken" role="status" aria-label="Working out what to expect" />;
  }
  const { expect, checks } = forecast;
  const acts: Record<string, ((change: string | null) => void) | null> = { ordering_settings: onOrderingSettings, change_day: onChangeDay };
  return (
    <div className="space-y-4" data-testid="campaign-forecast">
      {expect ? (
        <section className="space-y-3 rounded-xl border border-app-border p-4" aria-labelledby="forecast-expect">
          <Over id="forecast-expect">What to expect</Over>
          <div className="space-y-2.5">{expect.rows.map((row, index) => <RowView key={index} row={row} />)}</div>
          {expect.cover || expect.ask ? <hr className="border-app-border" /> : null}
          {expect.cover ? (
            <div data-testid="forecast-cover">
              <p className={`text-[15px] font-bold leading-snug ${expect.cover.tone === 'warning' ? 'text-app-warning' : 'text-app-success'}`}>{expect.cover.text}</p>
              <p className="mt-0.5 text-[13px] leading-5 text-app-text-secondary">{expect.cover.sub}</p>
            </div>
          ) : null}
          {expect.ask ? <MarginAsk businessId={businessId} ask={expect.ask} onSaved={() => void load()} /> : null}
        </section>
      ) : null}
      {checks.length ? (
        <section className="space-y-3 rounded-xl border border-app-border p-4" aria-labelledby="forecast-checks" data-testid="forecast-checks">
          <Over id="forecast-checks">Before you send</Over>
          <ul className="space-y-3">
            {checks.map((check) => {
              const act = check.action ? acts[check.action.kind] : null;
              return (
                <li key={check.title} className="flex items-start gap-2.5">
                  {check.ok ? <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-app-success" aria-hidden="true" /> : <Info className="mt-0.5 h-4 w-4 flex-shrink-0 text-app-warning" aria-hidden="true" />}
                  <div className="min-w-0">
                    <p className="text-sm font-semibold leading-5 text-app-text">{check.title}</p>
                    {check.body ? <p className="text-[13px] leading-5 text-app-text-secondary">{check.body}</p> : null}
                    {act && check.action ? <button type="button" onClick={() => act(check.action?.change ?? null)} className="mt-0.5 min-h-[32px] text-[13px] font-semibold text-app-business hover:underline">{check.action.label}</button> : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {error ? <p role="status" className="text-[13px] text-app-text-secondary">Couldn&apos;t refresh this. {error}</p> : null}
    </div>
  );
}
