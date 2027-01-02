'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { apiError, formatCents, parseDollars } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import { useMe } from '@/lib/me';
import { isServerBehind } from '@/lib/optionalRead';
import { day, dayOf, useKept } from './adminWords';
import { ON_CARDS, byKind, nameOfKind } from './moneyCheckWords';
import { Busy, Card, Chip, DollarInput, Field, Problem, Rows, StateCard, TextArea, primaryButton, quietButton, secondaryButton, toFirstMissing, whenIn } from './parts';

type Check = crewDays.AdminCrewDayMoneyCheck;
type Difference = crewDays.AdminCrewDayDifference;
type Written = Check['written'][number];
const ZONE = 'America/Los_Angeles';
const said = (error: unknown) => (isServerBehind(error) ? (error as Error).message : apiError(error).message);
/** An older server takes this address for a day it can't find. */
const notReady = (error: unknown) => (apiError(error).status === 404 ? "The money check isn't ready yet. Try again in an hour." : said(error));
const codeOf = (error: unknown) => String(apiError(error).code);
const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const BANK: Record<Check['bank'], string> = { compared: 'whole', not_connected: 'without the bank', unreadable: "the bank couldn't be read" };
/** They add up: what was charged, less what went back, is whose it is. `of`: a part of the line above it. */
const SUMS: { key: string; label: string; of?: boolean; less?: boolean }[] = [{ key: 'charged', label: 'Charged to homes' }, { key: 'back', label: 'Went back', less: true }, { key: 'lost_to_banks', label: 'Of it, taken by banks', of: true }, { key: 'back_beyond', label: 'Of it, more than the charge', of: true }, { key: 'crew', label: "The crews' part" }, { key: 'tax_crew', label: 'Of it, tax the crews report', of: true }, { key: 'tax_pantopus', label: 'Tax Pantopus reports' }, { key: 'commission', label: "Pantopus's commission" }, { key: 'card_crew', label: 'Card fees the crews bear' }];
const BESIDE: [string, string][] = [['card_pantopus', 'Card fees Pantopus bears'], ['credited', 'Credited to crews'], ['taken_back', 'Taken back from crews'], ['crew_owes', 'Crews still owe']];
const ACCOUNTS: [string, string][] = [['sent', 'Sent to their accounts'], ['paid_out', 'Paid out by the bank']];

/** From staff's page to the daily comparison of the money. */
export default function MoneyCheckLink() {
  return <Link href="/app/admin/crew-days/money-check" className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface p-4 hover:bg-app-hover"><span className="min-w-0 flex-1"><span className="block font-semibold leading-6 text-app-text">The money check</span><span className="block text-sm leading-5 text-app-text-secondary">Whether every charge is where it was agreed to be, to the cent</span></span><ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden /></Link>;
}

/** The two sums a person types. Nothing is filled in for them: typing them is what the check rests on. */
function Sums({ cents, lost, onCents, onLost, problem, busy }: { cents: number | null; lost: number | null; onCents: (cents: number | null) => void; onLost: (cents: number | null) => void; problem: { text: string; field?: string } | null; busy: boolean }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="The difference" error={problem?.field === 'cents' ? problem.text : null}>{(p) => <DollarInput {...p} cents={cents} parse={parseDollars} disabled={busy} onCents={onCents} />}</Field>
      <Field label="How much of it is gone for good?" hint="$0 if nothing is lost." error={problem?.field === 'lost_cents' ? problem.text : null}>{(p) => <DollarInput {...p} cents={lost} parse={parseDollars} disabled={busy} onCents={onLost} />}</Field>
    </div>
  );
}

/** Finance: why two records will never agree, and what proves it. It settles nothing by itself. */
function CauseForm({ one, onWritten, onClose }: { one: Difference; onWritten: () => void; onClose: () => void }) {
  const [words, setWords, forget] = useKept(`crew-day-money-${one.mark}`);
  const [cents, setCents] = useState<number | null>(null);
  const [lost, setLost] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; field?: string } | null>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { form.current?.querySelector('textarea')?.focus(); }, []);
  const send = async () => {
    if (busy || !one.mark) return;
    const stop = (field: string, text: string) => { setProblem({ field, text }); toFirstMissing(form.current); };
    if ((words.cause ?? '').trim().length < 20) { stop('cause', 'Write what happened, and why the records will never agree.'); return; }
    if ((words.proof ?? '').trim().length < 10) { stop('proof', 'Write what proves it.'); return; }
    if (cents === null) { stop('cents', 'Type the difference as it stands above.'); return; }
    if (lost === null) { stop('lost_cents', 'Type a sum, or 0.'); return; }
    setBusy(true);
    setProblem(null);
    try {
      await crewDays.adminMoneyCause({ mark: one.mark, cents, lost_cents: lost, cause: words.cause.trim(), proof: words.proof.trim() });
      forget();
      toast.success('Written down. The founder confirms it, and until then it stays open.');
      onWritten();
    } catch (error) {
      const field = (error as { data?: { field?: string } })?.data?.field;
      setProblem({ text: said(error), field });
      if (field) toFirstMissing(form.current);
      setBusy(false);
    }
  };
  const area = (key: 'cause' | 'proof', label: string, hint: string) => <Field label={label} hint={hint} error={problem?.field === key ? problem.text : null}>{(p) => <TextArea {...p} rows={3} maxLength={2000} value={words[key] ?? ''} disabled={busy} onChange={(e) => { setProblem(null); setWords({ ...words, [key]: e.target.value }); }} />}</Field>;
  return (
    <form ref={form} noValidate className="mt-3 space-y-4 rounded-xl bg-app-surface-sunken p-4" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {area('cause', 'What happened, and why will the records never agree?', 'Leave out names and addresses.')}
      {area('proof', 'What proves it?', "Such as the bank's number of the payment.")}
      <Sums cents={cents} lost={lost} onCents={(v) => { setProblem(null); setCents(v); }} onLost={(v) => { setProblem(null); setLost(v); }} problem={problem} busy={busy} />
      <p className="text-sm leading-5 text-app-text-secondary">Every word stays on record. If something is wrong, write it anew: the newest one counts. The difference stays open until the founder confirms it.</p>
      {problem && !['cause', 'proof', 'cents', 'lost_cents'].includes(problem.field ?? '') && <Problem>{problem.text}</Problem>}
      <button type="submit" className={primaryButton} disabled={busy}><Busy on={busy}>Write it down</Busy></button>
      <button type="button" className={`${quietButton} w-full`} disabled={busy} onClick={onClose}>Later</button>
    </form>
  );
}

/** The founder: reads what somebody else wrote and types both sums again. */
function Waiting({ one, heading, text, gone, name, mine, onSettled, onChanged }: { one: Written; heading: string; /** The sentence, where the heading only names the kind. */ text?: string | null; /** It isn't what it was any more: there is nothing to confirm. */ gone: boolean; name: string; mine: boolean; onSettled: () => void; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [cents, setCents] = useState<number | null>(null);
  const [lost, setLost] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; field?: string } | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const title = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (open) form.current?.querySelector('input')?.focus(); }, [open]);
  const send = async () => {
    if (busy) return;
    if (cents === null || lost === null) { setProblem({ field: cents === null ? 'cents' : 'lost_cents', text: 'Type the sum.' }); toFirstMissing(form.current); return; }
    setBusy(true);
    setProblem(null);
    try {
      await crewDays.adminMoneyConfirm({ cause_id: one.cause_id, cents, lost_cents: lost });
      toast.success('Settled by two people. No money moved.');
      onSettled();
    } catch (error) {
      const field = (error as { data?: { field?: string } })?.data?.field;
      setProblem({ text: said(error), field });
      if (field) toFirstMissing(form.current);
      if (codeOf(error) === 'CHANGED') onChanged();
      setBusy(false);
    }
  };
  return (
    <li className="space-y-3 py-4 first:pt-0 last:pb-0">
      <div className="flex items-baseline justify-between gap-3"><p ref={title} tabIndex={-1} className="min-w-0 text-[0.9375rem] font-semibold leading-6 text-app-text">{heading}</p><span className="flex-none text-sm font-semibold tabular-nums text-app-text">{formatCents(one.cents)}</span></div>
      {text && <p className="text-sm leading-5 text-app-text-strong">{text}</p>}
      <dl className="space-y-2 text-sm leading-5"><div><dt className="font-semibold text-app-text">What happened</dt><dd className="whitespace-pre-wrap break-words text-app-text-strong">{one.cause}</dd></div><div><dt className="font-semibold text-app-text">What proves it</dt><dd className="whitespace-pre-wrap break-words text-app-text-strong">{one.proof}</dd></div><div><dt className="font-semibold text-app-text">Gone for good</dt><dd className="text-app-text-strong">{formatCents(one.lost_cents)}</dd></div></dl>
      <p className="text-sm leading-5 text-app-text-secondary">Written by {name}, {dayOf(one.written_at)}.</p>
      {gone ? <p className="text-sm leading-5 text-app-text-secondary">This difference isn&apos;t what it was, so there is nothing to confirm. If it is still open below, somebody writes it anew.</p> : mine ? <p className="text-sm leading-5 text-app-text-secondary">You wrote this, so the founder confirms it. Whoever writes can&apos;t confirm.</p> : !open ? <button type="button" className={`${secondaryButton} !w-auto`} onClick={() => setOpen(true)}>Confirm it</button> : (
        <form ref={form} noValidate className="space-y-4 rounded-xl bg-app-surface-sunken p-4" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <p className="text-sm leading-5 text-app-text-strong">Only the founder can. Check the proof yourself, then type both sums again. What is gone for good counts as a loss of the pilot.</p>
          <Sums cents={cents} lost={lost} onCents={(v) => { setProblem(null); setCents(v); }} onLost={(v) => { setProblem(null); setLost(v); }} problem={problem} busy={busy} />
          {problem && !['cents', 'lost_cents'].includes(problem.field ?? '') && <Problem>{problem.text}</Problem>}
          <button type="submit" className={primaryButton} disabled={busy}><Busy on={busy}>Confirm and settle</Busy></button>
          <button type="button" className={`${quietButton} w-full`} disabled={busy} onClick={() => { setProblem(null); setOpen(false); requestAnimationFrame(() => title.current?.focus()); }}>Not now</button>
        </form>)}
    </li>
  );
}

const PART = 20;
/** Differences of one kind together: its name and sum, and each of them below it, with its own sentence where the name doesn't say it all. */
function Group({ heading, named, list, written, onWritten }: { heading: string; named: boolean; list: Difference[]; /** Marks that somebody wrote about. */ written?: Set<string>; onWritten?: () => void }) {
  const [many, setMany] = useState(PART);
  const [at, setAt] = useState<string | null>(null);
  const cents = list.reduce((sum, one) => sum + one.cents, 0);
  const backTo = (one: Difference) => {
    const there = () => document.getElementById(`crew-day-why-${one.mark}`)?.focus();
    requestAnimationFrame(there);
    // The list is read again after a cause was written, and the button may be a new one by then. Only when the keyboard has gone nowhere else.
    for (const wait of [500, 1500]) setTimeout(() => { if (document.activeElement === document.body) there(); }, wait);
  };
  const late = list.filter((one) => one.late).length;
  return (
    <li className="py-3 first:pt-0 last:pb-0"><details className="group" open={list.length === 1 || undefined}>
      <summary className="flex min-h-11 cursor-pointer list-none items-start gap-2 text-sm leading-5 [&::-webkit-details-marker]:hidden"><ChevronRight className="h-5 w-5 flex-none text-app-text-muted transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden /><span className="min-w-0 flex-1"><span className="font-semibold text-app-text">{heading}</span>{list.length > 1 && <span className="text-app-text-secondary">{named ? `, ${list.length} times` : ` ${list.length} times.`}</span>}{late > 0 && <span className="ml-2 inline-block"><Chip tone="warn">{list.length === 1 ? 'Late' : `${late} late`}</Chip></span>}</span><span className="flex-none font-semibold tabular-nums text-app-text">{formatCents(cents)}</span></summary>
      <ul className="mt-2 divide-y divide-app-border-subtle border-t border-app-border-subtle">{list.slice(0, many).map((one) => (
        <li key={one.key} className="py-2.5"><div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm leading-5"><span className="text-app-text-strong"><span className="tabular-nums">{formatCents(one.cents)}</span>{one.since ? `, since ${dayOf(one.since)}` : ''}{one.late && list.length > 1 ? ', late' : ''}{one.seen_at ? `. In the bank's record of ${whenIn(one.seen_at, ZONE)}` : ''}</span>
          <span className="flex flex-wrap items-center gap-1">{one.day_id && <Link href={`/app/admin/crew-days/d/${one.day_id}${one.booking_id ? `#visit-${one.booking_id}` : ''}`} className="inline-flex min-h-11 items-center px-2 font-semibold text-app-link hover:underline">Look at it</Link>}
            {onWritten && one.mark && at !== one.key && <>{written?.has(one.mark) && <span className="px-2 text-app-text-secondary">Waits for the founder</span>}<button type="button" id={`crew-day-why-${one.mark}`} className={quietButton} aria-label={`${written?.has(one.mark) ? 'Write it anew' : 'Write why'}: ${formatCents(one.cents)}${one.since ? `, since ${dayOf(one.since)}` : ''}`} onClick={() => setAt(one.key)}>{written?.has(one.mark) ? 'Write it anew' : 'Write why'}</button></>}</span></div>
          {named && <p className="mt-0.5 text-sm leading-5 text-app-text-secondary">{one.text}</p>}
          {onWritten && at === one.key && <CauseForm one={one} onClose={() => { setAt(null); backTo(one); }} onWritten={() => { setAt(null); backTo(one); onWritten(); }} />}</li>))}</ul>
      {list.length > many && <button type="button" className={`${quietButton} mt-1`} onClick={() => setMany(many + 50)}>Show more, {list.length - many} left</button>}
    </details></li>
  );
}
function Differences({ title, note, all, written, onWritten }: { title: string; note: string; all: crewDays.AdminCrewDayDifferences; written?: Set<string>; onWritten?: () => void }) {
  if (!all.total) return null;
  return (
    <Card title={title}><p className="mb-3 text-sm leading-5 text-app-text-secondary">{note}</p>
      <ul className="divide-y divide-app-border-subtle">{byKind(all.shown).map((group) => <Group key={group.heading} {...group} written={written} onWritten={onWritten} />)}</ul>
      {all.total > all.shown.length && <p className="mt-3 text-sm leading-5 text-app-text-secondary">{all.shown.length} of {all.total} are listed. The counts above are of those.</p>}</Card>
  );
}

/** The daily comparison of the money, for staff. It reads and reports. What it can't explain keeps anything new from being paid, and holds up no refund, no help and no visit. */
export function MoneyCheckPage() {
  const me = String(useMe().data?.id ?? '');
  const [now, setNow] = useState<Check | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(true);
  const [names, setNames] = useState<Record<string, string>>({});
  const load = useCallback(async () => {
    setBusy(true);
    try { setNow(await crewDays.adminMoneyCheck()); setProblem(''); } catch (error) { setProblem(notReady(error)); }
    setBusy(false);
  }, []);
  useEffect(() => { void load(); }, [load]);
  // An older server sends no names: then they are looked up in staff's own list.
  const toName = Boolean(now && !now.people && (now.written.length || now.settled.total));
  useEffect(() => { if (toName) crewDays.adminList('payments').then((r) => setNames(Object.fromEntries((r.staff ?? []).map((one) => [one.id, one.name])))).catch(() => {}); }, [toName]);
  const nameOf = (id: string) => (id === me ? 'you' : now?.people?.[id] ?? names[id] ?? 'somebody on staff');
  const head = <div><Link href="/app/admin/crew-days" className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Street days</Link><h1 className="mt-1 text-2xl font-bold tracking-tight text-app-text">The money check</h1>
    <p className="mt-1 text-sm leading-5 text-app-text-secondary">Every charge beside what was agreed and what the bank has. It never holds up a refund, help or a visit.</p></div>;
  if (!now) return <div className="mx-auto max-w-5xl space-y-5 px-4 py-4">{head}{problem ? <><Problem>{problem}</Problem><button type="button" className={`${secondaryButton} !w-auto`} disabled={busy} onClick={() => void load()}><Busy on={busy}>Try again</Busy></button></> : <p role="status" className="text-sm text-app-text-secondary">Comparing…</p>}</div>;
  const { pause, days } = now;
  const last = days[0];
  const open = now.unexplained.total + now.uncompared.total;
  const textOf = new Map([...now.unexplained.shown, ...now.uncompared.shown].map((one) => [one.mark, one.text]));
  const marks = new Set(now.written.map((one) => one.mark));
  // What only the bank's record showed at the last run stands until a later one, and isn't among the lists read now.
  const byBank = open === 0 && pause.reasons.some((one) => one.key === 'difference' || one.key === 'uncompared');
  const listed = [now.unexplained, now.uncompared].every((all) => all.total <= all.shown.length);
  const goneOf = (one: Written) => (one.stands === undefined ? !textOf.has(one.mark) && listed && !one.what.startsWith('bank_') : !one.stands);
  const waiting = now.written.filter((one) => !goneOf(one));
  const past = now.written.filter(goneOf);
  const again = () => { void load(); };
  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-4">
      {head}
      {problem && <Problem>{problem} What you see may be old.</Problem>}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start lg:gap-8">
        <div className="space-y-5">
          <StateCard tone={pause.pause ? 'warn' : 'good'} title={`${now.charges_compared} of ${n(now.charges_known_of, 'charge')} compared`} body={`Read ${whenIn(now.checked_at, ZONE)}. ${now.bank_text}`}>
            {pause.reasons.length > 0 && <><p className="mt-2 text-sm font-semibold leading-5 text-app-text">It asks that nothing new is paid:</p><ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-5 text-app-text">{pause.reasons.map((one) => <li key={one.key}>{one.text}</li>)}</ul></>}
            {pause.cents > 0 && <p className="mt-2 text-sm leading-5 text-app-text">{formatCents(pause.cents)} in all, each charge once.</p>}
            <button type="button" className={`${secondaryButton} mt-3 !w-auto`} disabled={busy} onClick={again}><Busy on={busy}>Compare again</Busy></button></StateCard>
          {waiting.length > 0 && <Card title="Waits for the founder"><ul className="divide-y divide-app-border-subtle">{waiting.map((one) => <Waiting key={one.cause_id} one={one} heading={nameOfKind(one.what) ?? textOf.get(one.mark) ?? "A difference that isn't listed below"} text={nameOfKind(one.what) ? textOf.get(one.mark) ?? "It isn't listed below." : null} gone={false} name={nameOf(one.written_by)} mine={one.written_by === me} onSettled={again} onChanged={again} />)}</ul></Card>}
          <Differences title={`Nobody can explain: ${now.unexplained.total}`} note="Any cent of it keeps new payments waiting. Look at the visit first. When the records will never agree, two people settle it in writing." all={now.unexplained} written={marks} onWritten={again} />
          <Differences title={`Couldn't be compared: ${now.uncompared.total}`} note="Something is missing on one side, so the whole charge counts as unexplained." all={now.uncompared} written={marks} onWritten={again} />
          {byBank ? <StateCard tone="warn" title="Only the bank's record shows it" body="The last run with the bank found something that our own records don't show, so it can't be listed or settled here yet. It stands until a later run finds it gone." /> : open === 0 && <StateCard tone="good" title="Nothing unexplained in our own records" body={now.charges_known_of ? 'Every charge was compared, or two people settled it.' : 'No charge yet.'} />}
          <Differences title={`Still on the way: ${now.waits.total}`} note="A bank, a transfer or a job of ours comes next. It asks for nothing, also when it is late." all={now.waits} />
          <Differences title={`Stays, and the reason is known: ${now.known.total}`} note="A lost dispute, an estimated fee, money a crew owes." all={now.known} />
          {now.settled.total > 0 && <Card title={`Settled by two people: ${now.settled.total}`}><ul className="divide-y divide-app-border-subtle">{now.settled.shown.map((one) => (
            <li key={one.key} className="py-3 text-sm leading-5 first:pt-0 last:pb-0"><div className="flex items-baseline justify-between gap-3"><p className="min-w-0 font-semibold text-app-text">{nameOfKind(one.what) ?? one.text}</p><span className="flex-none font-semibold tabular-nums text-app-text">{formatCents(one.cents)}</span></div>
              {nameOfKind(one.what) && <p className="mt-1 text-app-text-secondary">{one.text}</p>}
              {one.settled && <><p className="mt-1 whitespace-pre-wrap break-words text-app-text-strong">{one.settled.cause}</p><p className="whitespace-pre-wrap break-words text-app-text-strong">{one.settled.proof}</p><p className="mt-1 text-app-text-secondary">{one.settled.lost_cents ? `${formatCents(one.settled.lost_cents)} is gone for good. ` : 'Nothing was lost. '}Written by {nameOf(one.settled.written_by)}, confirmed by {nameOf(one.settled.confirmed_by)}, {dayOf(one.settled.confirmed_at)}.</p></>}</li>))}</ul></Card>}
          {past.length > 0 && <Card title={`Written, and no longer stands: ${past.length}`}><ul className="divide-y divide-app-border-subtle">{past.map((one) => <Waiting key={one.cause_id} one={one} heading="A difference that has changed since" gone name={nameOf(one.written_by)} mine={one.written_by === me} onSettled={again} onChanged={again} />)}</ul></Card>}
        </div>
        <div className="space-y-5">
          <Card title="The daily run">{last ? <p className="text-sm leading-5 text-app-text"><span className="font-semibold">Last {whenIn(last.at, ZONE)},</span> {BANK[last.bank] ?? last.bank}.{pause.overdue ? ' Not enough to rely on.' : ''}</p> : <p className="text-sm leading-5 text-app-text">It hasn&apos;t run yet.</p>}
            {days.length > 1 && <ul className="mt-3 divide-y divide-app-border-subtle border-t border-app-border-subtle">{days.map((one) => <li key={one.at} className="flex items-baseline justify-between gap-3 py-2 text-sm leading-5"><span className="text-app-text-strong">{day(one.date)}, {BANK[one.bank] ?? one.bank}</span><span className="flex-none text-right text-app-text-secondary">{one.compared === null ? n(one.charges, 'charge') : `${one.compared} of ${one.charges}`}{one.unexplained ? `, ${one.unexplained} open` : ''}</span></li>)}</ul>}
            <p className="mt-3 text-sm leading-5 text-app-text-secondary">The gates go by this run, with the bank&apos;s side, not older than 36 hours.</p></Card>
          {now.holds && <Card title="On homes' cards">{now.holds.open || now.holds.taken_early ? <><Rows rows={[...ON_CARDS.filter(({ key }) => key === 'held' || now.holds?.[key]).map(({ key, label }) => ({ label, value: formatCents(now.holds?.[key] ?? 0), wide: true })), { label: 'In no charge yet', value: formatCents(now.holds.open), strong: true, wide: true }]} />
            {now.holds.said !== now.holds.held && <p className="mt-3 text-sm leading-5 text-app-text">The visits say that {formatCents(now.holds.said)} is held for them.</p>}
            {now.holds.taken_early > 0 && <p className="mt-3 text-sm leading-5 text-app-text">{formatCents(now.holds.taken_early)} was taken before the work was done.</p>}</> : <p className="text-sm leading-5 text-app-text">Nothing is held.</p>}
            <p className="mt-3 text-sm leading-5 text-app-text-secondary">{n(now.holds.visits, 'visit')} looked at, {now.bank === 'compared' ? "with the bank's word" : 'by our own records alone'}. What is in no charge yet isn&apos;t in the sums below.</p></Card>}
          <Card title="The sums"><Rows rows={SUMS.filter(({ key, of }) => now.sums[key] || !of).map(({ key, label, of, less }) => ({ label: of ? <span className="block pl-4">{label}</span> : label, value: <span className={of ? 'font-normal text-app-text-secondary' : undefined}>{less && now.sums[key] ? '−' : ''}{formatCents(now.sums[key] ?? 0)}</span> }))} /><p className="mt-3 text-sm leading-5 text-app-text-secondary">What was charged, less what went back, is the crews&apos; part, the tax Pantopus reports, the commission and the card fees the crews bear.</p>
            {BESIDE.some(([key]) => now.sums[key]) && <><h3 className="mb-1.5 mt-5 text-sm font-bold leading-5 text-app-text">Beside it</h3><Rows rows={BESIDE.filter(([key]) => now.sums[key]).map(([key, label]) => ({ label, value: formatCents(now.sums[key]) }))} /></>}
            {ACCOUNTS.some(([key]) => now.sums[key]) && <><h3 className="mb-1.5 mt-5 text-sm font-bold leading-5 text-app-text">The crews&apos; accounts</h3><Rows rows={ACCOUNTS.map(([key, label]) => ({ label, value: formatCents(now.sums[key] ?? 0) }))} /><p className="mt-3 text-sm leading-5 text-app-text-secondary">Everything these businesses earn on Pantopus, not Crew Days alone.</p></>}</Card>
        </div>
      </div>
    </div>
  );
}
