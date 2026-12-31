'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { confirmStore } from '@/components/ui/confirm-store';
import { useMe } from '@/lib/me';
import { useShown } from './newest';
import { Busy, Card, Chip, Problem, StateCard, primaryButton, quietButton, secondaryButton } from './parts';

type Alarms = crewDays.AdminCrewDayAlarms;
type Alarm = crewDays.AdminCrewDayAlarm;
const HREF = '/app/admin/crew-days/alarms';
export const caseHref = (no: string) => `/app/admin/crew-days?find=${encodeURIComponent(no)}`;
const isTest = (alarm: Alarm) => alarm.kind === 'test';
const plain = (no: string) => no.toLowerCase().replace(/[^0-9a-z]/g, '');
/** An alarm that nobody at the paging service took over: nobody was called by it. */
const unsent = (alarm: Alarm) => alarm.status === 'not_sent';
/** Somebody may be hurt, then a visit that nobody at Pantopus watches over, then money. The server's order, the newest first, within each. */
const FIRST = ['safety', 'no_cover', 'cover'];
const rank = (alarm: Alarm) => { const at = FIRST.indexOf(alarm.kind); return at < 0 ? FIRST.length : at; };
const urgentFirst = (alarms: Alarm[]) => alarms.filter((one) => !isTest(one)).sort((a, b) => rank(a) - rank(b));
const SERVICES: { key: Alarm['service']; name: string; what: string }[] = [
  { key: 'emergency', name: 'Emergencies', what: 'Work stopped because somebody is hurt or not safe, something broke or it was the wrong home, and a day that lost somebody on duty.' },
  { key: 'money', name: 'Urgent money', what: 'A charge that should have been paused, a wrong charge about to happen, and a deadline for money.' },
];
/** What went wrong while reading: an older server doesn't know this address. Neither says anything about the alarms themselves. */
const unreadFor = (error: unknown) => (apiError(error).status === 404 ? "This server is older and says nothing about its alarms. Don't count on anybody being woken." : "The alarms can't be read right now, so nobody knows here whether somebody can be woken.");

/** Reads them now, every quarter of a minute and on coming back: somebody else may take one meanwhile. */
export function useAlarms() {
  const [now, setNow, begin] = useShown<Alarms | null>(null);
  const [unread, setUnread] = useState('');
  const load = useCallback(() => { const turn = begin(); return crewDays.adminAlarms().then((next) => { if (turn.show(next)) setUnread(''); }).catch((error) => { if (turn.wanted()) setUnread(unreadFor(error)); }); }, [begin]);
  useEffect(() => {
    void load();
    const again = () => { if (document.visibilityState === 'visible') void load(); };
    const timer = setInterval(again, 15_000);
    document.addEventListener('visibilitychange', again);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', again); };
  }, [load]);
  return { now, setNow, unread, load };
}

/** Whether anybody would be woken, in one line. Only "ready" is good news, and nothing that is unread or off ever reads like it. */
function standOf(now: Alarms | null, unread: string): { tone: crewDays.Tone; title: string; body: string } {
  if (unread) return { tone: 'warn', title: 'Not known whether the alarms work', body: unread };
  if (!now) return { tone: 'neutral', title: 'Reading the alarms…', body: '' };
  if (!now.on) return { tone: 'warn', title: 'Nobody can be woken', body: `${now.why ?? 'The alarms are off.'} No paid day can open until they work.` };
  if (!now.ready) return { tone: 'warn', title: "A paid day can't open yet", body: now.why ?? 'The alarms are on, and nobody has shown that they are heard.' };
  return { tone: 'good', title: 'Both alarms were heard', body: 'Somebody took a test of each in the last 24 hours, so the alarms keep no paid day from opening.' };
}

/** From staff's page to the alarms, with where they stand. */
export function AlarmsLink({ now, unread }: Pick<ReturnType<typeof useAlarms>, 'now' | 'unread'>) {
  const { title, tone } = standOf(now, unread);
  return <Link href={HREF} className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface p-4 hover:bg-app-hover"><span className="min-w-0 flex-1"><span className="block font-semibold leading-6 text-app-text">Alarms</span><span className={`block text-sm leading-5 ${tone === 'warn' ? 'font-medium text-app-text' : 'text-app-text-secondary'}`}>{title}</span></span><ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden /></Link>;
}

/** Before everything else in the queue: an alarm that waits for somebody, or that nobody can tell. Alarms that are switched off stand on their own link. */
export function AlarmsWaiting({ now, unread }: Pick<ReturnType<typeof useAlarms>, 'now' | 'unread'>) {
  const waiting = urgentFirst(now?.open ?? []);
  if (!waiting.length) return unread ? <StateCard tone="warn" title="Not known whether an alarm waits" body={unread} /> : null;
  return (
    <section className="rounded-2xl bg-app-error-bg p-4" aria-labelledby="crew-day-alarms-wait">
      <h3 id="crew-day-alarms-wait" className="text-base font-bold leading-6 text-app-text">{waiting.length === 1 ? 'An alarm waits for somebody' : `${waiting.length} alarms wait for somebody`}</h3>
      <ul className="mt-1 space-y-1 text-sm leading-5 text-app-text">{waiting.slice(0, 5).map((one) => <li key={one.id}>{one.title}, {one.case_no}, since {one.at_text}{unsent(one) ? <strong>. It didn&apos;t go out, and nobody was called.</strong> : ''}</li>)}</ul>
      {unread && <p className="mt-2 text-sm leading-5 text-app-text">This may be old. {unread}</p>}
      <Link href={HREF} className={`${primaryButton} mt-3 !w-auto`}>Open the alarms</Link>
    </section>
  );
}

const CHIP: Record<Alarm['status'], [crewDays.Tone, string]> = { new: ['info', 'Goes out now'], not_sent: ['warn', "Didn't go out"], waits: ['warn', 'Nobody has it'], taken: ['good', 'Taken'], over: ['neutral', 'Over'] };
/** A day that lost somebody on duty is put right in the queue, where one asks the next person. */
const lookAt = (alarm: Alarm) => (['cover', 'no_cover'].includes(alarm.kind) ? { href: '/app/admin/crew-days', text: 'See who is on duty' } : { href: caseHref(alarm.case_no), text: 'Look at the case' });
function Line({ alarm, busy, problem, onTake, look = true }: { alarm: Alarm; busy: string; problem: string | null; onTake?: () => void; /** Not where its case stands right below. */ look?: boolean }) {
  const [tone, chip] = CHIP[alarm.status] ?? ['neutral', alarm.status];
  const to = !isTest(alarm) && look ? lookAt(alarm) : null;
  // A test that rang nobody shows nothing, whoever takes it.
  const take = isTest(alarm) && unsent(alarm) ? undefined : onTake;
  return (
    <li className="space-y-2 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><h3 className="text-[0.9375rem] font-semibold leading-6 text-app-text">{alarm.title}</h3>{unsent(alarm) ? <span className="inline-flex flex-none items-center rounded-full border border-app-error bg-app-surface px-2.5 py-1 text-xs font-semibold leading-4 text-app-error">{chip}</span> : <Chip tone={tone}>{chip}</Chip>}</div>
      <p className="text-sm leading-5 text-app-text-strong">{alarm.case_no}{alarm.status === 'waits' ? '' : `, since ${alarm.at_text}`}. {alarm.text}{unsent(alarm) ? ` Nobody was called by it.${isTest(alarm) ? ' It counts only once it went out.' : ''}` : alarm.status === 'waits' ? ` The backup is called ${alarm.backup_after_minutes} minutes after it was sent.` : ''}</p>
      {(take || to) && <div className="flex flex-wrap items-center gap-2">
        {take && <button type="button" className={`${primaryButton} !w-auto`} disabled={Boolean(busy)} aria-label={`I have it: ${alarm.title}, ${alarm.case_no}`} onClick={take}><Busy on={busy === alarm.id}>I have it</Busy></button>}
        {to && <Link href={to.href} className={take ? `${secondaryButton} !w-auto` : `${quietButton} -ml-3`}>{to.text}</Link>}</div>}
      {problem && <Problem>{problem}</Problem>}
    </li>
  );
}

/** Taking an alarm, wherever it stands. `told`: the last one pressed here, once the server says what became of it, also when its answer got lost. */
function useTaking({ now, setNow, load }: Pick<ReturnType<typeof useAlarms>, 'now' | 'setNow' | 'load'>) {
  const [busy, setBusy] = useState('');
  const [pressed, setPressed] = useState('');
  const [problem, setProblem] = useState<{ at: string; text: string } | null>(null);
  const failed = (at: string, error: unknown, lost: string) => {
    setProblem({ at, text: apiError(error).status ? apiError(error).message : lost });
    // Somebody else may have been faster, or the answer got lost: what stands now is read, and nothing is sent again by itself.
    void load();
  };
  const run = async (at: string, call: () => Promise<Alarms>, lost: string) => {
    if (busy) return;
    setBusy(at);
    setProblem(null);
    try { setNow(await call()); } catch (error) { failed(at, error, lost); }
    setBusy('');
  };
  const take = (alarm: Alarm) => { setPressed(alarm.id); return run(alarm.id, () => crewDays.adminAlarmTake(alarm.id), "We didn't hear back. The list is read again and shows whether somebody has it."); };
  const told = pressed ? now?.past.find((one) => one.id === pressed) ?? null : null;
  return { busy, problem, take, run, told };
}

/** What became of the alarm that was just pressed. Two may press at once, and the first has it, so it says whose it is. It stays until the page is left. */
function Told({ alarm, look = true }: { alarm: Alarm | null; look?: boolean }) {
  const name = useMe().data?.name;
  const line = useRef<HTMLDivElement>(null);
  const id = alarm?.id;
  // The button that was pressed is gone, so the keyboard goes on here.
  useEffect(() => { if (id) line.current?.focus(); }, [id]);
  if (!alarm) return null;
  const taken = alarm.status === 'taken';
  const mine = taken && Boolean(name) && alarm.text.startsWith(`Taken by ${name} `);
  const to = lookAt(alarm);
  return (
    <div ref={line} tabIndex={-1} role="status" className="outline-none">
      <StateCard tone={mine ? 'good' : 'info'} title={mine ? `You have it: ${alarm.title}` : taken && name ? `Somebody else has it: ${alarm.title}` : alarm.title} body={`${alarm.case_no}. ${alarm.text}`}>{look && !isTest(alarm) && <Link href={to.href} className={`${secondaryButton} !w-auto`}>{to.text}</Link>}</StateCard>
    </div>
  );
}

/** Above a case that was opened by its number: its alarm, with "I have it" right there, since the link in every alarm leads here. */
export function AlarmOfCase({ number, alarms, onTold }: { number: string; alarms: ReturnType<typeof useAlarms>; /** Taken with its alarm, the case below has somebody now. */ onTold: () => void }) {
  const { busy, problem, take, told } = useTaking(alarms);
  const after = useRef(onTold);
  useEffect(() => { after.current = onTold; });
  const id = told?.id;
  useEffect(() => { if (id) after.current(); }, [id]);
  const waiting = urgentFirst(alarms.now?.open ?? []).filter((one) => plain(one.case_no) === plain(number) || plain(one.case_no) === `cd${plain(number)}`);
  return (
    <>
      <Told alarm={told} look={false} />
      {waiting.length > 0 && <section className="rounded-2xl bg-app-error-bg p-4" aria-label="Its alarm"><ul className="divide-y divide-app-border">{waiting.map((one) => <Line key={one.id} alarm={one} look={one.kind === 'cover' || one.kind === 'no_cover'} busy={busy} problem={problem?.at === one.id ? problem.text : null} onTake={one.can_take ? () => void take(one) : undefined} />)}</ul></section>}
      {alarms.unread && <StateCard tone="warn" title="Not known whether an alarm waits" body={alarms.unread} />}
    </>
  );
}

/** Who is woken when something can't wait, for staff. It names a kind and a case number, as the server sends them: never a home, an address or a sum. */
export function AlarmsPage() {
  const alarms = useAlarms();
  const { now, unread, load } = alarms;
  const { busy, problem, take, run, told } = useTaking(alarms);
  const test = async () => {
    const sure = await confirmStore.open({ title: 'Send a test alarm?', description: "It really goes out, by day and by night: the phones of whoever is on duty ring, once for emergencies and once for urgent money. Both say TEST. Then somebody presses “I have it” here for each of them.", confirmLabel: 'Send the test' });
    if (sure) await run('test', () => crewDays.adminAlarmTest(), "We didn't hear back. Look below whether the test is there before you send another: each one rings the phones.");
  };
  const stand = standOf(now, unread);
  const urgent = urgentFirst(now?.open ?? []);
  const tests = (now?.open ?? []).filter(isTest);
  const past = now?.past ?? [];
  const list = (some: Alarm[]) => <ul className="divide-y divide-app-border">{some.map((one) => <Line key={one.id} alarm={one} busy={busy} problem={one.can_take && problem?.at === one.id ? problem.text : null} onTake={one.can_take ? () => void take(one) : undefined} />)}</ul>;
  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-4">
      <div><Link href="/app/admin/crew-days" className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Street days</Link><h1 className="mt-1 text-2xl font-bold tracking-tight text-app-text">Alarms</h1>
        <p className="mt-1 text-sm leading-5 text-app-text-secondary">Who is woken when something can&apos;t wait. An alarm calls no emergency number: if somebody is hurt, 911 comes first.</p></div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start lg:gap-8">
        <div className="space-y-5">
          <Told alarm={told} />
          {urgent.length > 0 && now && <section className="rounded-2xl bg-app-error-bg p-4 sm:p-5" aria-labelledby="crew-day-alarms-now"><h2 id="crew-day-alarms-now" className="text-base font-bold leading-6 text-app-text">{urgent.some(unsent) ? "An alarm didn't go out, and nobody was called" : `Waiting for somebody: ${urgent.length}`}</h2>
            <p className="mb-3 mt-1 text-sm leading-5 text-app-text-strong">{urgent.some(unsent) ? 'We try again every minute. Until it goes out, only this page, an email and a notice in the app say so.' : now.take_text}</p>{list(urgent)}</section>}
          <StateCard tone={stand.tone} title={stand.title} body={stand.body}>{unread && <>{now && <p className="text-sm leading-5 text-app-text">What stands here was read before and may be old.</p>}<button type="button" className={`${secondaryButton} mt-2 !w-auto`} onClick={() => void load()}>Read them again</button></>}</StateCard>
          {now && !urgent.length && <Card title="Waiting for somebody: 0"><p className="text-sm leading-5 text-app-text">{unread ? 'None when it was last read.' : now.on ? 'No alarm waits.' : 'None is on record. While the alarms are off, none is made.'}</p></Card>}
          {tests.length > 0 && <Card title="Test alarms to take"><p className="mb-3 text-sm leading-5 text-app-text-secondary">A test counts once somebody took it here. Each of the two has to be taken.</p>{list(tests)}</Card>}
          {past.length > 0 && <Card title="Before">{list(past)}</Card>}
        </div>
        {now && <Card title="The two alarms"><ul className="divide-y divide-app-border-subtle">{SERVICES.map(({ key, name, what }) => {
          const heard = past.find((one) => isTest(one) && one.service === key && one.status === 'taken');
          return <li key={key} className="space-y-1 py-4 first:pt-0"><h3 className="text-[0.9375rem] font-semibold leading-6 text-app-text">{name}</h3><p className="text-sm leading-5 text-app-text-secondary">{what}</p><p className="text-sm leading-5 text-app-text">{heard ? `Last test: ${heard.text}` : 'No taken test is among the last alarms.'}</p></li>;
        })}</ul>
          <div className="space-y-3 border-t border-app-border pt-4"><p className="text-sm leading-5 text-app-text-secondary">Before a paid day opens, somebody has to have taken a test of each in the last 24 hours.</p>
            {now.on ? <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => void test()}><Busy on={busy === 'test'}>{tests.length ? 'Send another test alarm' : 'Send a test alarm'}</Busy></button> : <p className="text-sm leading-5 text-app-text">A test can be sent once the alarms are on.</p>}
            {problem?.at === 'test' && <Problem>{problem.text}</Problem>}</div></Card>}
      </div>
    </div>
  );
}
