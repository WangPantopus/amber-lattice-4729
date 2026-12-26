'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { ArrowRightLeft, ChartColumn, ChevronDown, CircleDollarSign, Clock, Info, Lightbulb, Lock, Mail, Pointer, Users, type LucideIcon } from 'lucide-react';
import type { mailCampaignMoney } from '@pantopus/api';
import ComparePicker from './ComparePicker';
import MarginAsk from './MarginAsk';

type Page = mailCampaignMoney.CampaignResultsPage;
type Section = mailCampaignMoney.ResultsSection;
type Row = mailCampaignMoney.ResultsRow;
type Tile = mailCampaignMoney.ResultsTile;
type Tone = mailCampaignMoney.ResultsTone;

const ICONS: Record<string, LucideIcon> = { mail: Mail, tap: Pointer, dollar: CircleDollarSign, clock: Clock, compare: ArrowRightLeft, chart: ChartColumn, people: Users, lock: Lock, info: Info };

const PILLS: Record<string, string> = {
  success: 'bg-app-success-bg text-app-success', info: 'bg-app-info-bg text-app-info', warning: 'bg-app-warning-bg text-app-warning', error: 'bg-app-error-bg text-app-error',
};
const pillOf = (tone: Tone) => PILLS[tone] ?? 'bg-app-surface-sunken text-app-text-secondary';

/** Which of the three columns a section stands in on a wide screen; one this app doesn't know joins the first. */
const COLUMN: Record<string, number> = { mailbox: 0, interest: 1, compare: 1, people: 1, sales: 2, paid: 2, profit: 2 };

function inColumns(sections: Section[]): Section[][] {
  const columns: Section[][] = [[], [], []];
  // With nothing to compare and sales to show, the paid reads fill the middle column instead of lengthening the last.
  const paidInMiddle = !sections.some((section) => section.key === 'compare') && sections.some((section) => section.key === 'sales');
  for (const section of sections) columns[section.key === 'paid' && paidInMiddle ? 1 : COLUMN[section.key] ?? 0].push(section);
  return columns.filter((column) => column.length);
}

export const card = 'rounded-xl border border-app-border bg-app-surface';
export const quiet = 'inline-flex min-h-[44px] items-center justify-center rounded-lg border border-app-border-strong bg-app-surface px-4 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50';

/** Wide enough for the sections to stand side by side, all of them open. Below it, each is a row that opens in place, as in the apps. */
function useSideBySide(): boolean {
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches);
  useEffect(() => {
    const query = window.matchMedia('(min-width: 1024px)');
    const look = () => setWide(query.matches);
    look();
    query.addEventListener('change', look);
    return () => query.removeEventListener('change', look);
  }, []);
  return wide;
}

export interface ResultsControls {
  busy: 'pause' | 'resume' | 'end' | null;
  onPause: (() => void) | null;
  onResume: (() => void) | null;
  onEnd: (() => void) | null;
  /** "End and refund", or "End note" for a free one. */
  endLabel: string;
}

/**
 * A mail campaign's results as the server wrote them (docs/product/insights-2026-12-25, part 1): what happened, whether it
 * was worth it, what to try next, then the detail. Every number, sentence and "Kept private" is the server's, the same on
 * the web, iPhone and Android; nothing here is worked out.
 */
export default function CampaignResults({ businessId, page, title, back, controls, onAction, actionBusy, canAct, onCompare, comparing, onMargin }: {
  businessId: string;
  page: Page;
  /** What a phone's bar says: "Campaign", or "Note". */
  title: string;
  /** The way back to the list. */
  back: ReactNode;
  controls: ResultsControls;
  onAction: (action: mailCampaignMoney.ResultsAction) => void;
  actionBusy: boolean;
  /** Whether this person can do what the suggestion's button does; the button is left out when they can't. */
  canAct: (action: mailCampaignMoney.ResultsAction) => boolean;
  /** Puts these earlier campaigns beside this one. Answers whether it worked. */
  onCompare: (ids: string[]) => Promise<boolean>;
  comparing: boolean;
  /** What the business keeps of a sale was saved: read the page again. Null for someone who can't say. */
  onMargin: (() => void) | null;
}) {
  const wide = useSideBySide();
  const [picking, setPicking] = useState(false);
  const { head, happened, worth, next } = page;
  const action = next?.action && canAct(next.action) ? next.action : null;
  const compare = page.sections.find((section) => section.choices?.length);
  // A page with one section (a note's, or one that hasn't arrived) keeps it beside the answer, not in a column of its own.
  const only = page.sections.length === 1 && !head.meter ? page.sections[0] : null;
  const draw = (section: Section) => (
    <SectionCard key={section.key} section={section} wide={wide} beside={section === only} onChoose={() => setPicking(true)}
      ask={section.ask?.kind === 'margin' && onMargin ? <MarginAsk key={section.ask.value ?? 'none'} businessId={businessId} ask={section.ask} onSaved={onMargin} /> : null}
      button={section.action && canAct(section.action) ? <button type="button" onClick={() => onAction(section.action!)} className={`${quiet} w-full`}>{section.action.label}</button> : null} />
  );

  const answers = [
    happened ? (
      <section key="happened" className={`${card} space-y-2.5 p-4`} aria-labelledby="results-happened" data-testid="results-happened">
        <Over id="results-happened">What happened</Over>
        <p className="text-xl font-bold leading-snug text-app-text">{happened.text}</p>
        {happened.note ? <Aside icon="info">{happened.note}</Aside> : null}
        {happened.tiles.length ? <Tiles tiles={happened.tiles} /> : null}
      </section>
    ) : null,
    worth ? (
      <section key="worth" className={`${card} space-y-2.5 p-4`} aria-labelledby="results-worth" data-testid="results-worth">
        <Over id="results-worth">Was it worth it?</Over>
        <Tiles tiles={worth.tiles} />
        {worth.note ? <p className="text-[13px] leading-5 text-app-text-secondary">{worth.note}</p> : null}
      </section>
    ) : null,
    next ? (
      <section key="next" className={`${card} space-y-2.5 p-4`} aria-labelledby="results-next" data-testid="results-next">
        <div className="flex items-center gap-2"><Lightbulb className="h-4 w-4 text-app-business" aria-hidden="true" /><Over id="results-next">What to try next</Over></div>
        <p className="text-base font-semibold leading-snug text-app-text">{next.title}</p>
        <p className="text-sm leading-6 text-app-text-secondary">{next.body}</p>
        {action ? (
          <button type="button" onClick={() => onAction(action)} disabled={actionBusy} data-testid="results-action"
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-app-business-bg px-4 text-sm font-semibold text-app-business hover:brightness-95 disabled:opacity-60 dark:hover:brightness-110">
            {actionBusy ? 'Opening…' : action.label}
          </button>
        ) : null}
      </section>
    ) : null,
    only && wide ? draw(only) : null,
  ].filter(Boolean);
  const across = answers.length >= 3 ? 'lg:grid-cols-2 xl:grid-cols-3 lg:[&>:nth-child(3)]:col-span-2 xl:[&>:nth-child(3)]:col-span-1' : answers.length === 2 ? 'lg:grid-cols-2' : 'max-w-2xl';

  const shown = inColumns(page.sections);

  return (
    <div className="space-y-3 lg:space-y-4" data-testid="campaign-results">
      {wide ? (
        <header className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <div className="flex min-w-0 flex-1 basis-72 items-center gap-2">
            {back}
            <div className="min-w-0">
              <h2 className="text-xl font-bold leading-snug text-app-text">{head.title}</h2>
              <p className="text-[13px] text-app-text-secondary">{head.sub}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Pill status={head.status} />
            <Controls {...controls} />
          </div>
        </header>
      ) : (
        <>
          <div className="flex items-center gap-1">{back}<h2 className="text-base font-bold text-app-text">{title}</h2></div>
          <section className={`${card} space-y-2.5 p-4`} aria-label={head.title}>
            <div>
              <h3 className="text-lg font-bold leading-snug text-app-text">{head.title}</h3>
              <p className="mt-0.5 text-[13px] text-app-text-secondary">{head.sub}</p>
            </div>
            <Pill status={head.status} />
            {head.state ? <State state={head.state} /> : null}
            {head.meter ? <Meter meter={head.meter} /> : null}
            <Controls {...controls} stretched />
          </section>
        </>
      )}

      {wide && head.state ? <section className={`${card} p-4`} aria-label="Status" data-testid="results-state"><State state={head.state} /></section> : null}

      {answers.length ? <div className={`grid grid-cols-1 items-start gap-3 lg:gap-4 ${across}`}>{answers}</div> : null}

      {wide && head.meter ? <section className={`${card} p-4`} aria-label="Budget"><Meter meter={head.meter} /></section> : null}

      {wide ? (only ? null : (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 xl:grid-cols-3">
          {shown.map((column, index) => (
            // With room for two columns only, the third goes under them with its own cards side by side.
            <div key={column[0].key} className={index === 2 ? 'grid grid-cols-1 items-start gap-4 lg:col-span-2 lg:grid-cols-2 xl:col-span-1 xl:grid-cols-1' : 'space-y-4'}>
              {column.map(draw)}
            </div>
          ))}
        </div>
      )) : page.sections.map(draw)}

      <Aside icon={page.footer.icon}>{page.footer.text}</Aside>

      {compare ? (
        <ComparePicker open={picking} title={head.title} choices={compare.choices ?? []} most={compare.most ?? 2} busy={comparing}
          onClose={() => setPicking(false)} onChoose={async (ids) => { if (await onCompare(ids)) setPicking(false); }} />
      ) : null}
    </div>
  );
}

export function Over({ id, children }: { id?: string; children: ReactNode }) {
  return <h3 id={id} className="text-[11px] font-bold uppercase tracking-[0.06em] text-app-text-secondary">{children}</h3>;
}

function Pill({ status }: { status: Page['head']['status'] }) {
  return <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${pillOf(status.tone)}`} data-testid="campaign-status">{status.text}</span>;
}

function State({ state }: { state: { title: string; body: string } }) {
  return (
    <div className="space-y-1">
      <p className="text-base font-semibold leading-snug text-app-text">{state.title}</p>
      <p className="text-sm leading-6 text-app-text-secondary">{state.body}</p>
    </div>
  );
}

function Meter({ meter }: { meter: NonNullable<Page['head']['meter']> }) {
  const percent = Math.round(Math.min(1, Math.max(0, meter.fraction)) * 100);
  return (
    <div className="space-y-1.5" data-testid="budget-meter">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="text-[15px] font-bold tabular-nums text-app-text">{meter.text}</span>
        <span className="text-[13px] tabular-nums text-app-text-secondary">{meter.reads_text}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-app-surface-sunken" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={meter.text} aria-label="Budget spent">
        <div className="h-full rounded-full bg-primary-600" style={{ width: `${meter.fraction * 100}%` }} />
      </div>
      <p className="text-[13px] leading-5 text-app-text-secondary">{meter.foot}{meter.fee ? <> {meter.fee}.</> : null}</p>
    </div>
  );
}

function Controls({ busy, onPause, onResume, onEnd, endLabel, stretched = false }: ResultsControls & { stretched?: boolean }) {
  if (!onPause && !onResume && !onEnd) return null;
  const wide = stretched ? 'flex-1 ' : '';
  return (
    <div className={`flex gap-2 ${stretched ? 'pt-1' : ''}`}>
      {onPause ? <button type="button" onClick={onPause} disabled={busy !== null} className={`${wide}${quiet}`}>{busy === 'pause' ? 'Pausing…' : 'Pause'}</button> : null}
      {onResume ? (
        <button type="button" onClick={onResume} disabled={busy !== null}
          className={`${wide}inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary-600 px-4 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50`}>
          {busy === 'resume' ? 'Resuming…' : 'Resume'}
        </button>
      ) : null}
      {onEnd ? (
        <button type="button" onClick={onEnd} disabled={busy !== null}
          className={`${wide}inline-flex min-h-[44px] items-center justify-center rounded-lg px-4 text-sm font-semibold text-app-error hover:bg-app-error-bg disabled:opacity-50`}>
          {busy === 'end' ? 'Ending…' : endLabel}
        </button>
      ) : null}
    </div>
  );
}

export function Tiles({ tiles }: { tiles: Tile[] }) {
  return (
    <dl className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(3, tiles.length)}, minmax(0, 1fr))` }}>
      {tiles.map((tile) => (
        <div key={tile.label} className="flex flex-col gap-0.5 rounded-lg bg-app-surface-sunken px-3 py-2.5">
          <dt className="text-[11.5px] font-semibold leading-tight text-app-text-secondary">{tile.label}</dt>
          <dd className={tile.private ? 'text-sm font-semibold text-app-text-muted' : `text-[19px] font-extrabold leading-tight tabular-nums ${tile.tone === 'success' ? 'text-app-success' : tile.tone === 'error' ? 'text-app-error' : tile.tone === 'warning' ? 'text-app-warning' : 'text-app-text'}`}>{tile.value}</dd>
          {tile.sub ? <dd className="text-xs leading-4 text-app-text-secondary">{tile.sub}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

export function Aside({ icon, children }: { icon: string; children: ReactNode }) {
  const Icon = ICONS[icon];
  return (
    <p className="flex items-start gap-2 text-[13px] leading-5 text-app-text-secondary">
      {Icon ? <Icon className="mt-[3px] h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" /> : null}
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/** One section: a card that is always open on a wide screen, and a row that opens in place on a phone. */
function SectionCard({ section, wide, beside, onChoose, ask, button }: {
  section: Section; wide: boolean;
  /** Among the answers, with their margins. */
  beside: boolean;
  onChoose: () => void;
  ask: ReactNode;
  button: ReactNode;
}) {
  const [open, setOpen] = useState(section.open === true);
  const Icon = ICONS[section.icon];
  const id = `results-${section.key}`;
  if (wide || section.key === 'expect') {
    return (
      <section className={`${card} space-y-3 ${beside ? 'p-4' : 'p-5'}`} aria-labelledby={id} data-testid={`results-section-${section.key}`}>
        <Over id={id}>{section.title}</Over>
        <SectionBody section={section} wide onChoose={onChoose} ask={ask} button={button} />
      </section>
    );
  }
  return (
    <section className={card} aria-labelledby={id} data-testid={`results-section-${section.key}`}>
      <h3>
        <button type="button" onClick={() => setOpen((was) => !was)} aria-expanded={open} aria-controls={`${id}-body`} className="flex min-h-[68px] w-full items-center gap-3 px-3.5 py-3 text-left">
          {Icon ? <Icon className="h-[18px] w-[18px] flex-shrink-0 text-app-business" aria-hidden="true" /> : null}
          <span className="min-w-0 flex-1">
            <span id={id} className="block text-[15px] font-semibold leading-snug text-app-text">{section.title}</span>
            <span className="block text-[13px] text-app-text-secondary">{section.summary}</span>
          </span>
          <ChevronDown className={`h-4 w-4 flex-shrink-0 text-app-text-secondary transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
      </h3>
      {open ? <div id={`${id}-body`} className="space-y-3 px-4 pb-4 pt-0.5"><SectionBody section={section} onChoose={onChoose} ask={ask} button={button} /></div> : null}
    </section>
  );
}

function SectionBody({ section, wide = false, onChoose, ask, button }: { section: Section; wide?: boolean; onChoose: () => void; ask: ReactNode; button: ReactNode }) {
  return (
    <>
      {section.intro ? <p className="text-[13px] leading-5 text-app-text-secondary">{section.intro}</p> : null}
      {ask}
      {ask && section.rows.length ? <hr className="border-app-border" /> : null}
      {section.rows.length ? <div className="space-y-3">{section.rows.map((row, index) => <RowView key={index} row={row} />)}</div> : null}
      {section.table ? <CompareTable table={section.table} /> : null}
      {wide && !section.table && section.choices?.length ? <p className="text-sm text-app-text-secondary">{section.summary}</p> : null}
      {section.callout ? (
        <div className="rounded-lg border border-app-success-light bg-app-success-bg p-3">
          <p className="text-[15px] font-bold text-app-success">{section.callout.title}</p>
          <p className="mt-0.5 text-[13px] leading-5 text-app-text">{section.callout.body}</p>
        </div>
      ) : null}
      {section.note ? (section.table ? <p className="text-[13px] leading-5 text-app-text-secondary">{section.note.text}</p> : <Aside icon={section.note.icon}>{section.note.text}</Aside>) : null}
      {section.choices?.length ? <button type="button" onClick={onChoose} className={`${quiet} w-full`} data-testid="choose-campaigns">Choose campaigns</button> : null}
      {button}
    </>
  );
}

export function RowView({ row }: { row: Row }) {
  if (row.kind === 'rule') return <hr className="border-app-border" />;
  if (row.kind === 'heading') return <p className="text-[13px] font-bold text-app-text">{row.label}</p>;
  if (row.kind !== 'line' && row.kind !== 'bar') return null;
  return (
    <div>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={`text-sm leading-5 text-app-text ${row.strong ? 'font-semibold' : ''}`}>{row.label}</p>
          {row.sub ? <p className="text-[12.5px] leading-[18px] text-app-text-secondary">{row.sub}</p> : null}
        </div>
        <p className={`flex-shrink-0 whitespace-nowrap text-[15px] leading-5 tabular-nums ${row.private ? 'font-medium text-app-text-muted' : `${row.strong ? 'font-bold' : 'font-semibold'} ${row.kind === 'line' && row.tone === 'success' ? 'text-app-success' : row.kind === 'line' && row.tone === 'error' ? 'text-app-error' : 'text-app-text'}`}`}>{row.value}</p>
      </div>
      {row.kind === 'bar' && !row.private ? (
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-app-surface-sunken" aria-hidden="true">
          <div className={`h-full rounded-full ${row.tone === 'accent' ? 'bg-app-business' : 'bg-primary-600'}`} style={{ width: `${Math.min(1, Math.max(0, row.fraction ?? 0)) * 100}%` }} />
        </div>
      ) : null}
    </div>
  );
}

function CompareTable({ table }: { table: NonNullable<Section['table']> }) {
  return (
    <table className="w-full table-fixed text-right text-[13px] tabular-nums" data-testid="results-compare">
      <colgroup><col className={table.columns.length > 2 ? 'w-[31%]' : 'w-[40%]'} />{table.columns.map((name, index) => <col key={`${index}-${name}`} />)}</colgroup>
      <thead>
        <tr className="align-bottom text-xs font-semibold text-app-text-secondary">
          <th scope="col" className="pb-1.5 text-left font-semibold">{table.heading}</th>
          {table.columns.map((name, index) => <th key={`${index}-${name}`} scope="col" className="pb-1.5 pl-2 font-semibold"><span className="line-clamp-3 break-words">{name}</span></th>)}
        </tr>
      </thead>
      <tbody>
        {table.rows.map((row) => (
          <tr key={row.label} className="align-top">
            <th scope="row" className="py-1.5 text-left text-sm font-normal text-app-text">{row.label}</th>
            {row.values.map((cell, index) => <td key={index} className={`py-1.5 pl-2 ${cell.private ? 'text-xs font-medium leading-5 text-app-text-muted' : 'text-sm font-semibold text-app-text'}`}>{cell.value}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
