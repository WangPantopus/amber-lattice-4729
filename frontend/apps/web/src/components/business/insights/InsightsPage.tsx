'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import type { InsightsAction, InsightsBlock, InsightsCard, InsightsPage as Page, InsightsRow, InsightsTile } from '@pantopus/api';
import InsightsBars from './InsightsBars';
import { SectionUnavailable } from './InsightsParts';

/**
 * A business's Insights as the server wrote them (docs/product/insights-2026-12-25, part 4): every card, number, sentence and
 * "Kept private" is the server's, the same on the web, iPhone and Android. Nothing here is worked out. Two pieces are the
 * website's own: the page views by day, and the verified homes nearby.
 */
export default function InsightsPageView({ page, act, can, views, homes, onRetry, retrying }: {
  page: Page;
  act: (action: InsightsAction, itemId?: string) => void;
  /** Whether this window can do what a button does; one it can't isn't shown. */
  can: (action: InsightsAction) => boolean;
  views: ReactNode;
  homes: ReactNode;
  onRetry: () => void;
  retrying: boolean;
}) {
  const columns = useColumns();
  const draw = (card: InsightsCard) => <Card key={card.key} card={card} act={act} can={can} views={views} homes={homes} onRetry={onRetry} retrying={retrying} />;
  const tiles = page.tiles.length ? (
    <div className={`grid grid-cols-2 gap-3 ${columns === 2 ? 'lg:grid-cols-4' : ''}`} data-testid="insights-tiles">
      {page.tiles.map((tile) => <Tile key={tile.key} tile={tile} onOpen={tile.opens && can(tile.opens) ? () => act(tile.opens!) : null} />)}
    </div>
  ) : null;
  const intro = page.intro ? <p className="text-[13px] text-app-text-secondary">{page.intro}</p> : null;
  const foot = page.foot ? <p className="text-[13px] text-app-text-secondary">{page.foot}</p> : null;
  if (columns === 1) return <div className="space-y-3" data-testid="insights-page">{intro}{tiles}{page.cards.map(draw)}{foot}</div>;
  const placed = Array.from({ length: columns }, (_, i) => page.cards.filter((c) => (columns === 3 ? Math.min(3, Math.max(1, c.wide)) - 1 === i : (c.side === 'trailing' ? 1 : 0) === i)));
  return (
    <div className="space-y-4" data-testid="insights-page">
      {intro}
      {columns === 2 ? tiles : null}
      <div className={`grid items-start gap-4 ${columns === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
        {placed.map((cards, i) => <div key={i} className="min-w-0 space-y-4">{columns === 3 && i === 0 ? tiles : null}{cards.map(draw)}</div>)}
      </div>
      {foot}
    </div>
  );
}

/** One column on a phone, two from 1,024 px and three from 1,440. */
function useColumns(): 1 | 2 | 3 {
  const read = () => (typeof window === 'undefined' || window.matchMedia('(min-width: 1440px)').matches ? 3 : window.matchMedia('(min-width: 1024px)').matches ? 2 : 1);
  const [columns, setColumns] = useState<1 | 2 | 3>(read);
  useEffect(() => {
    const queries = ['(min-width: 1440px)', '(min-width: 1024px)'].map((q) => window.matchMedia(q));
    const look = () => setColumns(read());
    look();
    queries.forEach((q) => q.addEventListener('change', look));
    return () => queries.forEach((q) => q.removeEventListener('change', look));
  }, []);
  return columns;
}

const box = 'rounded-xl border border-app-border bg-app-surface';

function Trend({ trend }: { trend: InsightsTile['trend'] }) {
  if (!trend) return null;
  return <span className={trend.tone === 'success' ? 'font-medium text-app-success' : 'text-app-text-secondary'}>{trend.text}</span>;
}

function Tile({ tile, onOpen }: { tile: InsightsTile; onOpen: (() => void) | null }) {
  const body = (
    <>
      <span className="flex items-center justify-between gap-2 text-[13px] font-medium text-app-text-secondary">{tile.label}{onOpen ? <ChevronRight className="h-4 w-4 shrink-0 text-app-text-muted" aria-hidden /> : null}</span>
      <span className="mt-0.5 block text-[22px] font-extrabold leading-tight tabular-nums text-app-text">{tile.value}</span>
      <span className="mt-0.5 block min-h-[1.25rem] text-[13px] leading-5 text-app-text-secondary"><Trend trend={tile.trend} />{tile.trend && tile.sub ? ' · ' : ''}{tile.sub}</span>
    </>
  );
  const cls = `${box} flex h-full w-full flex-col justify-start px-4 py-3.5 text-left`;
  return onOpen
    ? <button type="button" onClick={onOpen} data-testid={`insights-tile-${tile.key}`} className={`${cls} hover:bg-app-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500`}>{body}</button>
    : <div data-testid={`insights-tile-${tile.key}`} className={cls}>{body}</div>;
}

function Card({ card, act, can, views, homes, onRetry, retrying }: {
  card: InsightsCard; act: (action: InsightsAction, itemId?: string) => void; can: (action: InsightsAction) => boolean;
  views: ReactNode; homes: ReactNode; onRetry: () => void; retrying: boolean;
}) {
  const id = `insights-${card.key}`;
  return (
    <section className={`${box} space-y-3 p-4 ${card.key === 'empty' ? 'bg-app-business-bg' : ''}`} aria-labelledby={id} data-testid={`insights-card-${card.key}`}>
      {card.key === 'empty' ? <h3 id={id} className="text-lg font-bold leading-snug text-app-text">{card.title}</h3>
        : <h3 id={id} className="text-[11px] font-bold uppercase tracking-[0.06em] text-app-text-secondary">{card.title}</h3>}
      {card.unavailable ? <SectionUnavailable what="this part" onRetry={onRetry} retrying={retrying} />
        : card.blocks.map((block, i) => <Block key={i} block={block} title={card.title} act={act} can={can} views={views} homes={homes} />)}
    </section>
  );
}

function Block({ block, title, act, can, views, homes }: {
  block: InsightsBlock; title: string; act: (action: InsightsAction, itemId?: string) => void; can: (action: InsightsAction) => boolean; views: ReactNode; homes: ReactNode;
}) {
  switch (block.kind) {
    case 'rows': return <dl className="space-y-3">{block.rows.map((row) => <Row key={row.label} row={row} />)}</dl>;
    case 'table': return <Table block={block} title={title} />;
    case 'chips': return (
      <div className="border-t border-app-border-subtle pt-3">
        <h4 className="text-[13px] font-semibold text-app-text">{block.title}</h4>
        <ul className="mt-2 flex flex-wrap gap-2">
          {block.chips.map((chip) => <li key={chip.label} className="rounded-full bg-app-surface-sunken px-2.5 py-1 text-[13px] font-semibold tabular-nums text-app-text">{chip.label} {chip.value}</li>)}
        </ul>
      </div>
    );
    case 'bars': return (
      <InsightsBars tone={block.tone === 'primary' ? 'primary' : 'business'} top={block.top} from={block.from} to={block.to} hint="Tap a bar for its exact amount"
        summary={`${title}, ${block.from} to ${block.to}: ${block.points.map((p) => `${p.label}, ${p.text}`).join('; ')}.`}
        bars={block.points.map((p) => ({ key: p.label, ...p }))} />
    );
    case 'grid': return <Grid block={block} />;
    case 'quote': return (
      <div className="rounded-lg bg-app-surface-sunken px-3 py-2.5">
        <p className="text-[12px] font-semibold text-app-text-secondary">{block.title}</p>
        <p className="mt-0.5 line-clamp-2 text-sm text-app-text">“{block.text}”</p>
        <p className="mt-0.5 text-[13px] text-app-text-secondary">{block.sub}</p>
      </div>
    );
    case 'say': return <p className="text-[15px] font-semibold leading-snug text-app-text">{block.text}</p>;
    case 'note': return <p className="text-[13px] leading-5 text-app-text-secondary">{block.text}</p>;
    case 'heading': return <h4 className="text-[11px] font-bold uppercase tracking-[0.06em] text-app-text-secondary">{block.text}</h4>;
    case 'rule': return <hr className="border-app-border-subtle" />;
    case 'button': return can(block.action) ? (
      <button type="button" onClick={() => act(block.action, block.item_id)} data-testid={`insights-act-${block.action}`}
        className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-app-business-bg px-4 text-sm font-semibold text-app-business hover:brightness-95 dark:hover:brightness-110">
        {block.label}
      </button>
    ) : null;
    case 'link': return can(block.action) ? (
      <button type="button" onClick={() => act(block.action, block.item_id)} data-testid={`insights-act-${block.action}`}
        className="-my-1.5 flex min-h-[44px] items-center text-left text-sm font-semibold text-app-business hover:underline">
        {block.label}
      </button>
    ) : null;
    case 'views': return <>{views}</>;
    case 'homes': return <>{homes}</>;
    default: return null;
  }
}

function Row({ row }: { row: InsightsRow }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="min-w-0 text-sm text-app-text">
        {row.label}
        {row.sub ? <span className="block text-[13px] leading-5 text-app-text-secondary">{row.sub}</span> : null}
      </dt>
      <dd className={`flex-shrink-0 text-right ${row.private ? 'text-[13px] font-medium text-app-text-secondary' : 'text-[15px] font-bold tabular-nums text-app-text'}`}>
        {row.value}
        {row.trend ? <span className="block text-[13px] font-normal"><Trend trend={row.trend} /></span> : null}
      </dd>
    </div>
  );
}

function Table({ block, title }: { block: Extract<InsightsBlock, { kind: 'table' }>; title: string }) {
  return (
    <table className="w-full border-collapse text-sm">
      <caption className="sr-only">{title}</caption>
      <thead>
        <tr>
          <th scope="col" className="pb-2 text-left"><span className="sr-only">{block.wide ? 'Item' : 'Where from'}</span></th>
          {block.columns.map((c) => <th key={c} scope="col" className="pb-2 pl-2 text-right text-[12px] font-semibold text-app-text-secondary">{c}</th>)}
        </tr>
      </thead>
      <tbody>
        {block.rows.map((row) => (
          <tr key={row.label}>
            <th scope="row" className="py-1.5 text-left align-baseline font-medium leading-5 text-app-text">{row.label}</th>
            {row.values.map((v, i) => (
              <td key={block.columns[i]} className={`py-1.5 pl-2 text-right align-baseline ${v.private ? 'text-[12px] leading-4 text-app-text-secondary' : 'font-bold tabular-nums text-app-text'}`}>{v.private ? <span className={`inline-block align-top ${i === row.values.length - 1 && row.values.length > 3 ? 'whitespace-nowrap' : 'max-[1023px]:w-10 min-[1440px]:w-10'}`}>{v.text}</span> : v.text}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// Quiet to busy: light to deep on a light page, and dark to bright on a dark one.
const LEVELS = [
  'bg-violet-50 border-violet-200 dark:bg-violet-950/60 dark:border-violet-900', 'bg-violet-200 border-violet-300 dark:bg-violet-900 dark:border-violet-800',
  'bg-violet-300 border-violet-400 dark:bg-violet-700 dark:border-violet-600', 'bg-violet-500 border-violet-600 dark:bg-violet-500 dark:border-violet-400', 'bg-violet-800 border-violet-900 dark:bg-violet-300 dark:border-violet-200',
];

function Grid({ block }: { block: Extract<InsightsBlock, { kind: 'grid' }> }) {
  return (
    <div>
      <div className="grid items-center gap-1" style={{ gridTemplateColumns: `2.25rem repeat(${block.columns.length}, minmax(0, 1fr))` }} role="list" aria-label="How busy each part of the day is">
        <span aria-hidden="true" />
        {block.columns.map((c) => <span key={c} aria-hidden="true" className="text-center text-[11px] font-semibold tabular-nums text-app-text-secondary">{c}</span>)}
        {block.rows.map((row) => (
          <div key={row.label} role="listitem" aria-label={row.spoken} className="contents">
            <span aria-hidden="true" className="text-[12px] font-medium text-app-text-secondary">{row.label}</span>
            {row.levels.map((n, i) => <span key={i} aria-hidden="true" className={`h-6 rounded-md border ${n === null ? 'border-dashed border-app-border' : LEVELS[Math.min(4, Math.max(0, n))]}`} />)}
          </div>
        ))}
      </div>
      <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-app-text-secondary" aria-hidden="true">
        <span>{block.legend[0]}</span>
        {LEVELS.map((level) => <span key={level} className={`h-3 w-5 rounded border ${level}`} />)}
        <span>{block.legend[1]}</span>
      </div>
    </div>
  );
}
