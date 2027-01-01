'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CalendarPlus, ChevronRight, Download, ExternalLink } from 'lucide-react';
import type { TaxAppealAction, TaxAppealCard as Card } from '@pantopus/api/endpoints/taxAppeal';
import Chip from '@/components/archetypes/primitives/Chip';
import { SourceNote } from '@/components/archetypes/place';

export interface CardHandlers {
  /** The action being done, by `kind:id`. */
  busy: string | null;
  onRemind: (action: TaxAppealAction) => void;
  onBuy: (action: TaxAppealAction) => void;
  onDownload: (action: TaxAppealAction) => void;
  onOwnDate: (date: string) => void;
}

const PRIMARY = 'inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 py-2.5 text-[15px] font-semibold text-white transition hover:bg-primary-700 disabled:opacity-60 sm:w-auto';
const PLAIN = 'inline-flex min-h-[44px] items-center gap-1.5 text-[14px] font-semibold text-app-link hover:underline disabled:opacity-60';
export const keyOf = (action: TaxAppealAction) => `${action.kind}:${action.value_year ?? action.id}`;

/** Where an action that opens one of our own pages goes; null for any other. */
function pageOf({ id: name, kind, screen, home_id: home }: TaxAppealAction): string | null {
  const id = home ? encodeURIComponent(home) : '';
  if (kind === 'add_home') return '/app/homes/new';
  if (kind === 'confirm_owner' && id) return `/app/homes/${id}/claim-owner/evidence`;
  // My Homes has a residency claim's checklist, the ID check included, as Place's own banner does; the waiting room shows none of it.
  if (name === 'residency_status') return '/app/homes';
  if (kind === 'claim_status' && id) return `/app/homes/${id}/waiting-room`;
  if (kind === 'open' && screen === 'money') return `/app/place/money${id ? `?home=${id}` : ''}`;
  if (kind === 'open' && screen === 'home_record' && id) return `/app/homes/${id}/record`;
  return null;
}

/** "My notice gives a later date": the date on it, which opens the packet when it is still ahead. */
function OwnDate({ action, onPick }: { action: TaxAppealAction; onPick: (date: string) => void }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  if (!open) return <button type="button" className={PLAIN} onClick={() => setOpen(true)} data-testid="tax-appeal-own-date">{action.label}<ChevronRight size={15} aria-hidden /></button>;
  const good = Boolean(date && (!action.min || date >= action.min) && (!action.max || date <= action.max));
  return (
    <form className="w-full" onSubmit={(event) => { event.preventDefault(); if (good) onPick(date); }}>
      <label htmlFor="tax-appeal-date" className="block text-[13.5px] font-semibold text-app-text">The date to file by, as printed on your notice</label>
      <div className="mt-1.5 flex flex-wrap gap-2">
        <input
          id="tax-appeal-date" type="date" value={date} min={action.min} max={action.max} onChange={(event) => setDate(event.target.value)}
          className="min-h-[44px] rounded-xl border border-app-border bg-app-surface px-3 text-[15px] text-app-text"
        />
        <button type="submit" disabled={!good} className="min-h-[44px] rounded-xl bg-primary-600 px-4 text-[15px] font-semibold text-white transition hover:bg-primary-700 disabled:opacity-60">Use this date</button>
      </div>
      {date && !good ? <p role="alert" className="mt-1.5 text-[13px] text-red-700 dark:text-red-300">{action.min && date < action.min ? 'That date has passed.' : 'That date is too far ahead for this value.'}</p> : null}
    </form>
  );
}

function Action({ action, busy, onRemind, onBuy, onDownload, onOwnDate }: { action: TaxAppealAction } & CardHandlers) {
  const look = action.style === 'primary' ? PRIMARY : PLAIN;
  const href = pageOf(action);
  if (href) return <Link href={href} className={look} data-testid={`tax-appeal-${action.id}`}>{action.label}{action.style === 'plain' ? <ChevronRight size={15} aria-hidden /> : null}</Link>;
  if (action.kind === 'link' && action.url?.startsWith('https://')) {
    return <a href={action.url} target="_blank" rel="noopener noreferrer" className={look} data-testid={`tax-appeal-${action.id}`}>{action.label}<ExternalLink size={14} aria-hidden /></a>;
  }
  if (action.kind === 'remind' && action.date) return <button type="button" className={look} onClick={() => onRemind(action)} data-testid="tax-appeal-remind"><CalendarPlus size={16} aria-hidden />{action.label}</button>;
  if (action.kind === 'own_date') return <OwnDate action={action} onPick={onOwnDate} />;
  if (action.kind === 'buy') {
    return <button type="button" className={look} disabled={busy !== null} onClick={() => onBuy(action)} data-testid="tax-appeal-buy">{busy === keyOf(action) ? 'Opening the payment page…' : action.label}</button>;
  }
  if (action.kind === 'download') {
    return <button type="button" className={look} disabled={busy !== null} onClick={() => onDownload(action)} data-testid="tax-appeal-download"><Download size={16} aria-hidden />{busy === keyOf(action) ? 'Preparing…' : action.label}</button>;
  }
  return null;
}

/** One card of Tax appeal, in the server's words. */
export default function TaxAppealCard({ card, ...handlers }: { card: Card } & CardHandlers) {
  return (
    <section aria-labelledby={`tax-${card.id}`} data-testid={`tax-appeal-card-${card.id}`} className="rounded-2xl border border-app-border bg-app-surface p-[18px] shadow-sm">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <h2 id={`tax-${card.id}`} className="text-[16.5px] font-semibold leading-[22px] -tracking-[0.01em] text-app-text">{card.title}</h2>
        {card.chip ? <Chip label={card.chip.text} variant={card.chip.tone} /> : null}
      </div>
      {card.lead ? <p className="mt-2 text-[14.5px] leading-[21px] text-app-text-strong">{card.lead}</p> : null}
      {card.points.length ? <ul className="mt-2 list-disc space-y-1 pl-5 text-[14px] leading-[20px] text-app-text">{card.points.map((point) => <li key={point}>{point}</li>)}</ul> : null}
      {card.rows.length ? (
        <dl className="mt-3 rounded-[11px] border border-app-border-subtle bg-app-surface-muted px-3.5 py-2">
          {card.rows.map((row) => (
            <div key={row.id} className="flex items-baseline justify-between gap-4 py-1">
              <dt className="text-[13.5px] text-app-text-secondary">{row.label}</dt>
              <dd className="text-right text-[13.5px] font-semibold tabular-nums text-app-text">{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {card.steps.length ? <ol className="mt-2.5 list-decimal space-y-1.5 pl-5 text-[14px] leading-[20px] text-app-text">{card.steps.map((step) => <li key={step}>{step}</li>)}</ol> : null}
      {card.notes.map((note) => <p key={note} className="mt-2.5 text-[13px] leading-[18px] text-app-text-secondary">{note}</p>)}
      {card.source ? <SourceNote name={card.source} /> : null}
      {card.actions.length ? <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5">{card.actions.map((action) => <Action key={keyOf(action)} action={action} {...handlers} />)}</div> : null}
    </section>
  );
}
