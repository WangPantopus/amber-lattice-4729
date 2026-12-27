'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { mailCampaigns } from '@pantopus/api';
import type { mailCampaigns as api } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { Aside, Over, RowView, Tiles, card, quiet } from './CampaignResults';
import { BackButton } from './CampaignDashboard';

/** The card on top of Mail & Offers: the last 90 days in one sentence, as the server wrote it. */
export function NinetyDays({ summary, onOpen }: { summary: api.MailSummaryCard; onOpen: () => void }) {
  return (
    <section className={`${card} space-y-3 p-4 sm:p-5`} aria-labelledby="mail-ninety" data-testid="mail-ninety">
      <Over id="mail-ninety">{summary.label}</Over>
      <p className="max-w-3xl text-xl font-bold leading-snug text-app-text">{summary.text}</p>
      {summary.tiles.length ? <div className="max-w-2xl"><Tiles tiles={summary.tiles} /></div> : null}
      {summary.note ? <p className="text-[13px] leading-5 text-app-text-secondary">{summary.note}</p> : null}
      <button type="button" onClick={onOpen} className={`${quiet} w-full sm:w-auto`}>{summary.button}</button>
    </section>
  );
}

/**
 * 90-day and all-time totals (docs/product/insights-2026-12-25, part 2): who is new, who came back, one pattern, and when
 * people open. Every word and number is the server's; nothing is worked out here.
 */
export default function MailTotals({ businessId, onBack, onNewDraft }: {
  businessId: string;
  onBack: () => void;
  /** Starts a coupon of this kind; null for someone who can't write one. */
  onNewDraft: ((kind: string) => void) | null;
}) {
  const [period, setPeriod] = useState<'90' | 'all'>('90');
  const [pages, setPages] = useState<Partial<Record<'90' | 'all', api.MailTotalsPage>>>({});
  const [error, setError] = useState('');
  const turn = useRef(0);
  const load = useCallback(async (which: '90' | 'all') => {
    const mine = ++turn.current;
    setError('');
    try {
      const { page } = await mailCampaigns.getMailTotals(businessId, which);
      setPages((was) => ({ ...was, [which]: page }));
    } catch (e) {
      if (mine === turn.current) setError(apiError(e).message);
    }
  }, [businessId]);
  useEffect(() => { void load(period); }, [load, period]);
  const page = pages[period];

  return (
    <div className="space-y-4" data-testid="mail-totals">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-60 items-center gap-2"><BackButton onBack={onBack} /><h2 className="text-xl font-bold text-app-text">{period === 'all' ? 'All-time totals' : '90-day totals'}</h2></div>
        <div role="group" aria-label="Which days" className="flex w-full rounded-lg bg-app-surface-sunken p-1 sm:w-auto">
          {(['90', 'all'] as const).map((key) => (
            <button key={key} type="button" aria-pressed={period === key} onClick={() => setPeriod(key)}
              className={`min-h-[40px] flex-1 rounded-md px-5 text-sm font-semibold sm:flex-none ${period === key ? 'bg-app-surface text-app-text shadow-sm' : 'text-app-text-secondary hover:text-app-text'}`}>
              {key === 'all' ? 'All time' : '90 days'}
            </button>
          ))}
        </div>
      </div>

      {error ? <p role="alert" className="text-sm text-app-text-secondary">{error} <button type="button" onClick={() => void load(period)} className="font-semibold text-violet-600 hover:underline">Try again</button></p> : null}
      {!page ? (error ? null : (
        <div className="grid gap-4 lg:grid-cols-2" role="status" aria-label="Adding up your mail">{[1, 2, 3, 4].map((i) => <div key={i} className="h-40 animate-pulse rounded-xl bg-app-surface-sunken" />)}</div>
      )) : (
        <>
          <section className={`${card} space-y-2 p-4 sm:p-5`}>
            <p className="max-w-3xl text-xl font-bold leading-snug text-app-text">{page.happened.text}</p>
            {page.happened.note ? <p className="text-[13px] leading-5 text-app-text-secondary">{page.happened.note}</p> : null}
          </section>
          <div className="gap-4 lg:columns-2">
            {page.cards.map((item) => {
              const draft = item.action?.kind === 'new_draft' && item.action.change && onNewDraft ? item.action : null;
              return (
                <section key={item.key} className={`${card} mb-4 break-inside-avoid space-y-3 p-4 sm:p-5`} aria-labelledby={`totals-${item.key}`} data-testid={`totals-${item.key}`}>
                  <Over id={`totals-${item.key}`}>{item.title}</Over>
                  {item.text ? <p className="text-lg font-bold leading-snug text-app-text">{item.text}</p> : null}
                  {item.fraction !== null ? (
                    <div className="h-2 overflow-hidden rounded-full bg-app-surface-sunken" aria-hidden="true"><div className="h-full rounded-full bg-app-success" style={{ width: `${Math.min(1, Math.max(0, item.fraction)) * 100}%` }} /></div>
                  ) : null}
                  {item.tiles.length ? <Tiles tiles={item.tiles} /> : null}
                  {item.lines.map((text) => <p key={text} className="text-[13px] leading-5 text-app-text-secondary">{text}</p>)}
                  {item.rows.length ? <div className="space-y-3">{item.rows.map((row, index) => <RowView key={index} row={row} />)}</div> : null}
                  {item.note ? <Aside icon={item.note.icon}>{item.note.text}</Aside> : null}
                  {draft ? (
                    <button type="button" onClick={() => onNewDraft?.(String(draft.change))}
                      className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-app-business-bg px-4 text-sm font-semibold text-app-business hover:brightness-95 dark:hover:brightness-110">{draft.label}</button>
                  ) : null}
                </section>
              );
            })}
          </div>
          {page.footer ? <Aside icon={page.footer.icon}>{page.footer.text}</Aside> : null}
        </>
      )}
    </div>
  );
}
