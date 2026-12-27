'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { ChevronRight, Clock, Lightbulb, Lock, type LucideIcon } from 'lucide-react';
import type { insights } from '@pantopus/api';

type Page = insights.InsightPage;
type Card = insights.InsightCard;
type Action = insights.InsightAction;

const ICONS: Record<string, LucideIcon> = { idea: Lightbulb, lock: Lock, clock: Clock };
const surface = 'rounded-xl border border-app-border bg-app-surface';
const button = 'inline-flex min-h-[44px] w-full items-center justify-center rounded-lg border border-app-border-strong bg-app-surface px-4 text-sm font-semibold '
  + 'text-app-text hover:bg-app-hover disabled:opacity-60';

export interface InsightControls {
  onAction: (action: Action) => void;
  /** The button waiting for the server, by its kind. */
  busy: string | null;
  /** Whether this app knows what the button does; one it doesn't know is left out. */
  knows: (action: Action) => boolean;
}

/** The periods, or "Tasks I posted | Tasks I did". */
export function InsightTabs({ tabs, onTab, label }: { tabs: insights.InsightTab[]; onTab: (tab: insights.InsightTab) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex rounded-xl bg-app-surface-muted p-[3px] ring-1 ring-inset ring-app-border" data-testid="insight-tabs">
      {tabs.map((tab) => (
        <button key={tab.key} type="button" aria-pressed={tab.selected} onClick={() => onTab(tab)} data-testid={`insight-tab-${tab.key}`}
          className={`min-h-[44px] min-w-0 flex-1 whitespace-nowrap rounded-[9px] px-2 text-[13px] font-semibold transition sm:px-4 ${tab.selected ? 'bg-app-surface text-app-text shadow-sm dark:bg-white/15' : 'text-app-text-strong hover:text-app-text'}`}>
          {tab.label}
        </button>
      ))}
    </div>
  );
}

/**
 * The cards of a person's own insights as the server wrote them (docs/product/insights-2026-12-25, part 3). On a wide
 * window the answer and what makes it up take the left, the rest the right; below it they follow one another.
 */
export function InsightCards({ page, controls, after }: { page: Page; controls: InsightControls; after?: ReactNode }) {
  const leading = page.cards.filter((card) => card.column !== 'trailing');
  const trailing = page.cards.filter((card) => card.column === 'trailing');
  // Two cards side by side under an answer that spans them (money); a page about one thing keeps one column.
  const pairs = leading.some((card) => card.wide) ? leading.filter((card) => !card.wide) : [];
  const spans = (card: Card) => card.wide || pairs.length < 2 || (pairs.length % 2 === 1 && card === pairs[pairs.length - 1]);
  const foot = <Footer lines={page.footer} />;
  return (
    <div className="space-y-3 lg:space-y-4" data-testid="insight-cards">
      <div className={`grid grid-cols-1 items-start gap-3 lg:gap-4 ${trailing.length ? 'lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]' : ''}`}>
        <div className={`grid min-w-0 grid-cols-1 items-start gap-3 lg:gap-4 ${pairs.length ? 'lg:grid-cols-2' : ''}`}>
          {leading.map((card) => <CardView key={card.key} card={card} controls={controls} className={pairs.length && spans(card) ? 'lg:col-span-2' : ''} />)}
        </div>
        {trailing.length ? <div className="min-w-0 space-y-3 lg:space-y-4">{trailing.map((card) => <CardView key={card.key} card={card} controls={controls} />)}</div> : null}
      </div>
      {after}
      {foot}
    </div>
  );
}

function Footer({ lines }: { lines: Page['footer'] }) {
  return (
    <div className="space-y-1.5 px-0.5">
      {lines.map((line) => {
        const Icon = ICONS[line.icon];
        return (
          <p key={line.text} className="flex items-start gap-2 text-[13px] leading-5 text-app-text-secondary">
            {Icon ? <Icon className="mt-[3px] h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : null}{line.text}
          </p>
        );
      })}
    </div>
  );
}

export function CardView({ card, controls, className = '' }: { card: Card; controls: InsightControls; className?: string }) {
  const [typing, setTyping] = useState(false);
  const Icon = card.icon ? ICONS[card.icon] : null;
  const labelId = `insight-${card.key}`;
  const items = card.rows.some((row) => row.kind === 'item');
  const choices = card.choices.filter(controls.knows);
  // Skip stands beside the note that says it can be skipped; anything else a card can do is a button under it.
  const quiet = card.actions.find((action) => action.kind === 'came_skip');
  const actions = card.actions.filter((action) => controls.knows(action) && action !== quiet);
  // "Other" opens the box to type a number in; it never leaves the card.
  const press = (action: Action) => (action.kind === 'came_other' ? setTyping(true) : controls.onAction(action));
  const quietButton = (action: Action) => (
    <button key={action.kind} type="button" disabled={controls.busy !== null} onClick={() => press(action)} data-testid={`insight-${action.kind}`}
      className="inline-flex min-h-[44px] items-center text-sm font-semibold text-app-link hover:underline disabled:opacity-60">{action.label}</button>
  );
  const other = [...card.choices, ...card.actions].find((action) => action.kind === 'came_other');
  return (
    <section className={`${surface} min-w-0 p-4 ${className}`} aria-labelledby={card.kicker ? labelId : undefined} data-testid={`insight-card-${card.key}`}>
      {card.kicker ? (
        <div className="flex items-baseline justify-between gap-3">
          <h2 id={labelId} className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.06em] text-app-text-secondary">
            {Icon ? <Icon className="h-4 w-4 text-app-link" aria-hidden="true" /> : null}{card.kicker}
          </h2>
          {card.total ? <p className={`text-xl font-bold tabular-nums ${card.total.tone === 'success' ? 'text-app-success' : 'text-app-text'}`}>{card.total.text}</p> : null}
        </div>
      ) : null}
      {card.title ? <p className={`mt-1.5 break-words text-app-text ${card.size === 'large' ? 'text-xl font-bold leading-snug lg:text-[1.375rem]' : 'text-[17px] font-semibold leading-snug'}`}>{card.title}</p> : null}
      {card.body ? <p className="mt-1.5 text-sm leading-6 text-app-text-secondary">{card.body}</p> : null}
      {card.tiles.length ? (
        <dl className="mt-3 grid grid-cols-3 gap-2">
          {card.tiles.map((tile) => (
            <div key={tile.label} className="min-w-0 rounded-lg bg-app-surface-sunken px-3 py-2">
              <dt className="truncate text-xs font-medium text-app-text-secondary">{tile.label}</dt>
              <dd className="text-xl font-bold tabular-nums text-app-text">{tile.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {card.rows.length ? (
        <ul className={items ? 'mt-2 divide-y divide-app-border-subtle border-t border-app-border-subtle' : 'mt-2 space-y-2.5'}>
          {card.rows.map((row, index) => <RowView key={index} row={row} onAction={controls.onAction} />)}
        </ul>
      ) : null}
      {choices.length && !typing ? (
        <div className="mt-3 flex gap-2">
          {choices.map((action) => (
            <button key={`${action.kind}-${action.label}`} type="button" disabled={controls.busy !== null} onClick={() => press(action)} className={`${button} flex-1 px-2`} data-testid={`insight-${action.kind}`}>{action.label}</button>
          ))}
        </div>
      ) : null}
      {typing && other ? <NumberBox busy={controls.busy !== null} onCancel={() => setTyping(false)} onSave={(count) => { controls.onAction({ ...other, kind: 'came', count }); setTyping(false); }} /> : null}
      {card.note ? <p className={`mt-3 text-[13px] leading-5 text-app-text-secondary ${quiet && !typing ? 'flex flex-wrap items-center justify-between gap-x-3' : ''}`}>{card.note}{quiet && !typing ? quietButton(quiet) : null}</p> : null}
      {actions.length && !typing ? (
        <div className="mt-3 space-y-2.5">
          {actions.map((action) => (action.kind === 'came_other' && !card.choices.length ? quietButton(action) : (
            <button key={action.kind} type="button" disabled={controls.busy !== null} onClick={() => press(action)} className={button} data-testid={`insight-${action.kind}`}>
              {controls.busy === action.kind ? 'One moment…' : action.label}
            </button>
          )))}
        </div>
      ) : null}
    </section>
  );
}

function RowView({ row, onAction }: { row: insights.InsightRow; onAction: (action: Action) => void }) {
  if (row.kind === 'rule') return <li aria-hidden="true" className="border-t border-app-border-subtle" />;
  const words = (
    <span className="min-w-0 flex-1">
      <span className={`block break-words text-sm text-app-text ${row.kind === 'item' ? 'font-semibold' : ''}`}>{row.label}</span>
      {row.sub ? <span className="block text-[13px] leading-5 text-app-text-secondary">{row.sub}</span> : null}
    </span>
  );
  const value = <span className="max-w-[60%] shrink-0 text-right text-sm font-bold tabular-nums text-app-text">{row.value}</span>;
  if (row.kind === 'line') return <li className="flex items-baseline gap-3">{words}{value}</li>;
  // A kind this app doesn't know yet.
  if (row.kind !== 'item') return null;
  return (
    <li>
      <button type="button" onClick={() => onAction(row.action)} className="flex min-h-[52px] w-full items-center gap-3 py-2 text-left hover:bg-app-hover">
        {words}{value}<ChevronRight className="h-4 w-4 shrink-0 text-app-text-secondary" aria-hidden="true" />
      </button>
    </li>
  );
}

/** "Other": a number from 0 to 500. */
function NumberBox({ busy, onSave, onCancel }: { busy: boolean; onSave: (count: number) => void; onCancel: () => void }) {
  const [text, setText] = useState('');
  const count = /^\d{1,3}$/.test(text) && Number(text) <= 500 ? Number(text) : null;
  const send = (event: FormEvent) => { event.preventDefault(); if (count !== null) onSave(count); };
  return (
    <form onSubmit={send} className="mt-3 flex flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor="insight-came-count">How many people came</label>
      <input id="insight-came-count" autoFocus inputMode="numeric" autoComplete="off" value={text} onChange={(event) => setText(event.target.value.replace(/\D/g, '').slice(0, 3))} placeholder="How many"
        className="min-h-[44px] w-28 rounded-lg border border-app-border-strong bg-app-surface px-3 text-base text-app-text" data-testid="insight-came-count" />
      <button type="submit" disabled={busy || count === null} className={`${button} !w-auto`} data-testid="insight-came-save">Save</button>
      <button type="button" onClick={onCancel} className="min-h-[44px] px-2 text-sm font-semibold text-app-link hover:underline">Cancel</button>
    </form>
  );
}

/** The page's own shape in gray, while it loads. */
export function InsightSkeleton({ cards = 3 }: { cards?: number }) {
  return (
    <div className="space-y-3 lg:space-y-4" role="status" aria-label="Loading">
      {Array.from({ length: cards }, (_, index) => (
        <div key={index} className={`${surface} animate-pulse space-y-3 p-4`}>
          <div className="h-3 w-28 rounded bg-app-surface-muted" />
          <div className="h-6 w-3/4 rounded bg-app-surface-muted" />
          {index > 0 ? [0, 1, 2].map((row) => <div key={row} className="flex justify-between"><div className="h-4 w-32 rounded bg-app-surface-muted" /><div className="h-4 w-14 rounded bg-app-surface-muted" /></div>) : null}
        </div>
      ))}
    </div>
  );
}
