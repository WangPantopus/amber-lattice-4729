'use client';

// How useful, safe and costly Pantopus AI is, by product and by week (V2.1 P33). Only Pantopus's admins open it. Counts only: no words, no
// names, and a small group says only that it is one.

import { useCallback, useEffect, useId, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ShieldAlert } from 'lucide-react';
import { admin, getAuthToken } from '@pantopus/api';

type Card = admin.AssistantScorecard;
type Cell = admin.AssistantCell;
type Counts = admin.AssistantCounts;

const PATH = '/app/admin/assistant';
const SELECT = 'h-11 w-full rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text sm:text-sm';
const num = (n: number) => n.toLocaleString('en-US');
const dollars = (n: number | null, digits = 2) => (n === null ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n));
const dayOf = (week: string, more = 0) => new Date(Date.parse(`${week}T12:00:00Z`) + more * 86400000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const weekText = (week: string) => `${dayOf(week)} to ${dayOf(week, 6)}`;
const failures = (c: Counts) => c.failed + c.timed_out + c.unreadable + c.not_done;
const stops = (c: Counts) => c.model_declined + c.paused + c.limit + c.halted;

/** Failures and safety stops, taken apart. */
const PARTS: { label: string; parts: [keyof Counts, string][] }[] = [
  { label: 'Failures', parts: [['failed', 'model errors'], ['timed_out', 'too late'], ['unreadable', 'couldn’t be read'], ['not_done', 'approved but not done']] },
  { label: 'Safety stops', parts: [['model_declined', 'the model declined'], ['limit', 'daily limit'], ['paused', 'switched off'], ['halted', 'a booking was stopped']] },
  { label: 'Complaints', parts: [['fewer', '“Fewer like this”'], ['cases', 'support cases']] },
];
const partsText = (c: Counts, parts: [keyof Counts, string][]) => parts.filter(([key]) => c[key]).map(([key, words]) => `${num(c[key] as number)} ${words}`).join(', ');

/** What a number is made of, in the order it is read. */
const COLUMNS: { label: string; means: string; cell: (c: Counts) => string }[] = [
  { label: 'People', means: 'Different people with an account in one week. Weeks can’t be added up: many of them are the same people.', cell: (c) => (c.people === null ? '—' : num(c.people)) },
  { label: 'Used', means: 'Chat turns, drafts, checks and briefs. A chat counts for Ask Pantopus, also when it led to a card of another product.', cell: (c) => num(c.uses) },
  { label: 'Suggested', means: 'Cards with a button that somebody was shown.', cell: (c) => num(c.proposals) },
  { label: 'Approved', means: 'Cards where a button that does something was pressed.', cell: (c) => num(c.approved) },
  { label: 'Replaced', means: 'A visit’s new time that a later suggestion replaced. For other cards a change isn’t kept.', cell: (c) => num(c.replaced) },
  { label: 'Refused', means: 'Cards somebody said no to.', cell: (c) => num(c.refused) },
  { label: 'No answer', means: 'Cards nobody pressed anything on before their time was over.', cell: (c) => num(c.unanswered) },
  { label: 'By itself', means: 'Done without asking again, because somebody had allowed it: reminders, repeated plans, offers, bookings and reservations.', cell: (c) => num(c.by_itself) },
  { label: 'Undone', means: 'Bookings and reservations it made by itself that were undone because they weren’t allowed.', cell: (c) => num(c.undone) },
  { label: 'Failures', means: 'Model errors, answers that came too late or couldn’t be read, and approved steps that didn’t work.', cell: (c) => num(failures(c)) },
  { label: 'Safety stops', means: 'The model declined, the daily limit or the off switch held a chat back, or a booking was stopped.', cell: (c) => num(stops(c)) },
  { label: 'Complaints', means: '“Fewer like this” on a suggestion, and support cases about tasks it booked by itself.', cell: (c) => num(c.fewer + c.cases) },
  { label: 'Model cost', means: 'What the AI models cost, worked out from list prices. A rough figure.', cell: (c) => (c.unpriced_tokens ? (c.dollars ? `${dollars(c.dollars)} and more` : 'No price known') : dollars(c.dollars)) },
  { label: 'Cost per approved action', means: 'Model cost divided by the buttons that were pressed and worked.', cell: (c) => dollars(c.dollars_per_action, c.dollars_per_action ? 3 : 2) },
];

function Table({ first, rows, least }: { first: string; rows: { key: string; label: string; cell: Cell; open?: () => void; strong?: boolean }[]; least: number }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-app-border bg-app-surface" tabIndex={0} role="region" aria-label="The numbers" data-testid="admin-assistant-table">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-app-border text-xs text-app-text-secondary">
            <th scope="col" className="sticky left-0 z-10 bg-app-surface px-3 py-2 text-left font-medium">{first}</th>
            {COLUMNS.map((one) => <th key={one.label} scope="col" className="px-3 py-2 text-right align-bottom font-medium">{one.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className={`border-b border-app-border-subtle last:border-b-0 ${row.strong ? 'font-semibold' : ''}`}>
              <th scope="row" className="sticky left-0 z-10 min-w-[9rem] max-w-[13rem] bg-app-surface px-3 py-1 text-left font-medium text-app-text">
                {row.open ? <button type="button" onClick={row.open} className="min-h-[44px] text-left text-violet-700 hover:underline dark:text-violet-300">{row.label}</button> : <span className="flex min-h-[44px] items-center">{row.label}</span>}
              </th>
              {row.cell.few ? <td colSpan={COLUMNS.length} className="px-3 py-2 text-app-text-secondary">{row.strong ? 'Too few people to show this.' : `Fewer than ${least} people in a week.`}</td>
                : row.cell.unread ? <td colSpan={COLUMNS.length} className="px-3 py-2 text-app-text-secondary">This week couldn’t be counted. Try again in a minute.</td>
                : row.cell.people === 0 ? <td colSpan={COLUMNS.length} className="px-3 py-2 text-app-text-secondary">Nobody used it.</td>
                  : COLUMNS.map((one) => <td key={one.label} className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-app-text">{one.cell(row.cell as Counts)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function AdminAssistantPage() {
  const router = useRouter();
  const ids = { product: useId(), week: useId() };
  const [card, setCard] = useState<Card | null>(null);
  const [denied, setDenied] = useState(false);
  const [problem, setProblem] = useState('');
  const [product, setProduct] = useState('');
  const [week, setWeek] = useState('');

  const load = useCallback(async () => {
    setProblem('');
    try { setCard(await admin.getAssistantScorecard()); } catch (err) {
      if ((err as { statusCode?: number } | null)?.statusCode === 403) setDenied(true);
      else setProblem(err instanceof Error && err.message ? err.message : 'We couldn’t read this right now. Please try again.');
    }
  }, []);
  useEffect(() => {
    if (!getAuthToken()) { router.push(`/login?redirectTo=${encodeURIComponent(PATH)}`); return; }
    void load();
  }, [router, load]);

  const at = card ? card.weeks.indexOf(week) : -1;
  const one = card?.products.find((each) => each.key === product);
  const pick = (of: { total: Cell; weeks: Cell[] }) => (at < 0 ? of.total : of.weeks[at]);
  const top = card ? (one ? one.total : pick(card.all)) : null;

  return (
    <div className="min-h-screen bg-app-surface-sunken">
      <div className="flex items-center gap-3 border-b border-app-border bg-app-surface px-4 py-3">
        <button type="button" onClick={() => router.back()} className="-my-2 -ml-2 inline-flex h-11 w-11 items-center justify-center rounded-lg transition hover:bg-app-hover" aria-label="Back"><ArrowLeft className="h-5 w-5 text-app-text" /></button>
        <h1 className="flex-1 text-xl font-bold text-app-text">How Pantopus AI does</h1>
      </div>
      <div className="mx-auto max-w-[96rem] space-y-6 p-4 pb-40">
        {denied ? (
          <div className="flex flex-col items-center justify-center py-24 text-center" data-testid="admin-assistant-denied">
            <ShieldAlert className="mb-4 h-14 w-14 text-app-text-muted" />
            <p className="text-lg font-semibold text-app-text">Admins only</p>
            <p className="mt-1 text-sm text-app-text-secondary">You do not have admin access.</p>
            <Link href="/app" className="mt-4 rounded-lg border border-app-border px-4 py-2 text-sm font-medium text-app-text transition hover:bg-app-hover">Back to Pantopus</Link>
          </div>
        ) : problem ? (
          <div role="alert" className="rounded-xl border border-app-border bg-app-surface p-4 text-sm text-app-text">
            {problem} <button type="button" onClick={() => void load()} className="font-semibold text-violet-700 hover:underline dark:text-violet-300">Try again</button>
          </div>
        ) : !card ? <div role="status" aria-label="Loading the numbers" className="h-64 animate-pulse rounded-xl bg-app-surface motion-reduce:animate-none" /> : (
          <>
            <p className="max-w-3xl text-sm text-app-text-secondary">The last {card.weeks.length} finished weeks, Monday to Sunday in Pacific time. Counts only: nobody’s words or names are read. A row that stands on fewer than {card.min_distinct_people} people isn’t shown, and a total leaves those weeks out. Each week was counted once, the first time this page was opened after it ended, and doesn’t change any more.</p>
            <div className="grid max-w-3xl gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor={ids.product} className="mb-1 block text-sm font-semibold text-app-text">Product</label>
                <select id={ids.product} value={product} onChange={(event) => setProduct(event.target.value)} className={SELECT}>
                  <option value="">All products</option>
                  {card.products.map((each) => <option key={each.key} value={each.key}>{each.label}</option>)}
                </select>
              </div>
              {one ? null : (
                <div>
                  <label htmlFor={ids.week} className="mb-1 block text-sm font-semibold text-app-text">Weeks</label>
                  <select id={ids.week} value={week} onChange={(event) => setWeek(event.target.value)} className={SELECT}>
                    <option value="">All {card.weeks.length} weeks</option>
                    {card.weeks.map((each) => <option key={each} value={each}>{weekText(each)}</option>)}
                  </select>
                </div>
              )}
            </div>
            {one ? (
              <Table first="Week" least={card.min_distinct_people} rows={[{ key: 'all', label: one.total_of === card.weeks.length ? `All ${card.weeks.length} weeks` : `${one.total_of} of ${card.weeks.length} weeks`, cell: one.total, strong: true }, ...card.weeks.map((each, i) => ({ key: each, label: weekText(each), cell: one.weeks[i] }))]} />
            ) : (
              <Table first="Product" least={card.min_distinct_people} rows={[{ key: 'all', label: at < 0 && card.all.total_of < card.weeks.length ? `All products, ${card.all.total_of} of ${card.weeks.length} weeks` : 'All products', cell: pick(card.all), strong: true }, ...card.products.map((each) => ({ key: each.key, label: at < 0 && !each.total.few && !each.total.unread && each.total_of < card.weeks.length ? `${each.label}, ${each.total_of} of ${card.weeks.length} weeks` : each.label, cell: pick(each), open: () => setProduct(each.key) }))]} />
            )}
            {top && !top.few && !top.unread && PARTS.some((each) => partsText(top, each.parts)) ? (
              <ul className="space-y-1 text-sm text-app-text" data-testid="admin-assistant-parts">
                {PARTS.map((each) => ({ label: each.label, text: partsText(top, each.parts) })).filter((each) => each.text).map((each) => <li key={each.label}><span className="font-medium">{each.label}, {one ? one.label : 'all products'}: </span>{each.text}</li>)}
              </ul>
            ) : null}
            <div className="grid gap-6 lg:grid-cols-2">
              <section>
                <h2 className="text-base font-semibold text-app-text">What the columns count</h2>
                <dl className="mt-2 space-y-2 text-sm">
                  {COLUMNS.map((each) => <div key={each.label}><dt className="inline font-medium text-app-text">{each.label}: </dt><dd className="inline text-app-text-secondary">{each.means}</dd></div>)}
                </dl>
                <p className="mt-3 text-sm text-app-text-secondary">A chat turn that led to a card is in the cost of that card’s product, and in the use of Ask Pantopus. A card is in the week it was shown. What became of it after the week was counted isn’t in it, and cards in a chat that was deleted before are gone.</p>
                <p className="mt-3 text-sm text-app-text-secondary">Model calls without an account aren’t counted: an address somebody looked up without signing in, or an account that was closed before its week was counted. So the whole cost is a little higher.</p>
              </section>
              <section data-testid="admin-assistant-unknown">
                <h2 className="text-base font-semibold text-app-text">What we can’t tell yet</h2>
                <dl className="mt-2 space-y-3 text-sm">
                  {card.not_measured.map((each) => <div key={each.what}><dt className="font-medium text-app-text">{each.what}</dt><dd className="text-app-text-secondary">{each.why}</dd></div>)}
                </dl>
              </section>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
