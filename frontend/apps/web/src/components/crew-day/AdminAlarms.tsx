'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { useShown } from './newest';
import { Busy, Card, Chip, Problem, StateCard, primaryButton, quietButton, secondaryButton } from './parts';

type Alarms = crewDays.AdminCrewDayAlarms;
type Alarm = crewDays.AdminCrewDayAlarm;
const HREF = '/app/admin/crew-days/alarms';
export const caseHref = (no: string) => `/app/admin/crew-days?find=${encodeURIComponent(no)}`;
const isTest = (alarm: Alarm) => alarm.kind === 'test';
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

/** Before everything else in the queue, and only while an alarm waits for somebody. */
export function AlarmsWaiting({ now }: { now: Alarms | null }) {
  const waiting = urgentFirst(now?.open ?? []);
  if (!waiting.length) return null;
  return (
    <section className="rounded-2xl bg-app-error-bg p-4" aria-labelledby="crew-day-alarms-wait">
      <h3 id="crew-day-alarms-wait" className="text-base font-bold leading-6 text-app-text">{waiting.length === 1 ? 'An alarm waits for somebody' : `${waiting.length} alarms wait for somebody`}</h3>
      <ul className="mt-1 space-y-1 text-sm leading-5 text-app-text">{waiting.slice(0, 5).map((one) => <li key={one.id}>{one.title}, {one.case_no}, since {one.at_text}</li>)}</ul>
      <Link href={HREF} className={`${primaryButton} mt-3 !w-auto`}>Open the alarms</Link>
    </section>
  );
}

const CHIP: Record<Alarm['status'], [crewDays.Tone, string]> = { new: ['info', 'Goes out now'], not_sent: ['warn', "Didn't go out"], waits: ['warn', 'Nobody has it'], taken: ['good', 'Taken'], over: ['neutral', 'Settled'] };
function Line({ alarm, busy, problem, onTake }: { alarm: Alarm; busy: string; problem: string | null; onTake?: () => void }) {
  const [tone, chip] = CHIP[alarm.status] ?? ['neutral', alarm.status];
  return (
    <li className="space-y-2 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><h3 className="text-[0.9375rem] font-semibold leading-6 text-app-text">{alarm.title}</h3><Chip tone={tone}>{chip}</Chip></div>
      <p className="text-sm leading-5 text-app-text-strong">{alarm.case_no}, since {alarm.at_text}. {alarm.text}{onTake && alarm.status === 'waits' ? ` The backup is called after ${alarm.backup_after_minutes} minutes.` : ''}</p>
      {(onTake || !isTest(alarm)) && <div className="flex flex-wrap items-center gap-2">
        {onTake && <button type="button" className={`${primaryButton} !w-auto`} disabled={Boolean(busy)} aria-label={`I have it: ${alarm.title}, ${alarm.case_no}`} onClick={onTake}><Busy on={busy === alarm.id}>I have it</Busy></button>}
        {!isTest(alarm) && <Link href={caseHref(alarm.case_no)} className={onTake ? `${secondaryButton} !w-auto` : `${quietButton} -ml-3`}>Look at the case</Link>}</div>}
      {problem && <Problem>{problem}</Problem>}
    </li>
  );
}

/** Who is woken when something can't wait, for staff. It names a kind and a case number, as the server sends them: never a home, an address or a sum. */
export function AlarmsPage() {
  const { now, setNow, unread, load } = useAlarms();
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState<{ at: string; text: string; /** No answer came back, so nobody knows what became of it until the list says so. */ unsure?: boolean } | null>(null);
  const failed = (at: string, error: unknown, lost: string) => {
    setProblem(apiError(error).status ? { at, text: apiError(error).message } : { at, text: lost, unsure: true });
    // Somebody else may have been faster, or the answer got lost: what stands now is read, and nothing is sent again by itself.
    void load();
  };
  const take = async (alarm: Alarm) => {
    if (busy) return;
    setBusy(alarm.id);
    setProblem(null);
    try {
      const next = await crewDays.adminAlarmTake(alarm.id);
      setNow(next);
      // Two may press at once, and the first has it: whose it is, the server says.
      const mine = next.past.find((one) => one.id === alarm.id);
      toast.info(mine ? `${alarm.title}: ${mine.text}` : 'Sent. Look below who has it.');
    } catch (error) { failed(alarm.id, error, "We didn't hear back. The list below is read again and shows whether somebody has it."); }
    setBusy('');
  };
  const test = async () => {
    if (busy) return;
    const sure = await confirmStore.open({ title: 'Send a test alarm?', description: "It really goes out, by day and by night: the phones of whoever is on duty ring, once for emergencies and once for urgent money. Both say TEST. Then somebody presses “I have it” here for each of them.", confirmLabel: 'Send the test' });
    if (!sure) return;
    setBusy('test');
    setProblem(null);
    try { setNow(await crewDays.adminAlarmTest()); } catch (error) { failed('test', error, "We didn't hear back. Look below whether the test is there before you send another: each one rings the phones."); }
    setBusy('');
  };
  const stand = standOf(now, unread);
  const urgent = urgentFirst(now?.open ?? []);
  const tests = (now?.open ?? []).filter(isTest);
  const past = now?.past ?? [];
  // It isn't in the list above any more: what became of it is said once, here.
  const gone = problem && problem.at !== 'test' && !now?.open.some((one) => one.id === problem.at) ? past.find((one) => one.id === problem.at) ?? null : null;
  const list = (alarms: Alarm[]) => <ul className="divide-y divide-app-border-subtle">{alarms.map((one) => <Line key={one.id} alarm={one} busy={busy} problem={one.can_take && problem?.at === one.id ? problem.text : null} onTake={one.can_take ? () => void take(one) : undefined} />)}</ul>;
  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-4">
      <div><Link href="/app/admin/crew-days" className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Street days</Link><h1 className="mt-1 text-2xl font-bold tracking-tight text-app-text">Alarms</h1>
        <p className="mt-1 text-sm leading-5 text-app-text-secondary">Who is woken when something can&apos;t wait. An alarm calls no emergency number: if somebody is hurt, 911 comes first.</p></div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start lg:gap-8">
        <div className="space-y-5">
          <StateCard tone={stand.tone} title={stand.title} body={stand.body}>{unread && <>{now && <p className="text-sm leading-5 text-app-text">What stands below was read before and may be old.</p>}<button type="button" className={`${secondaryButton} mt-2 !w-auto`} onClick={() => void load()}>Read them again</button></>}</StateCard>
          {gone && (problem?.unsure ? <p role="status" className="rounded-xl bg-app-info-bg px-3 py-2.5 text-sm leading-5 text-app-text">{gone.title}, {gone.case_no}: {gone.text}</p> : <Problem>{problem?.text}</Problem>)}
          {now && <Card title={`Waiting for somebody: ${urgent.length}`}>{urgent.length ? <><p className="mb-3 text-sm leading-5 text-app-text-secondary">{now.take_text}</p>{list(urgent)}</> : <p className="text-sm leading-5 text-app-text">{unread ? 'None when it was last read.' : now.on ? 'No alarm waits.' : 'None is on record. While the alarms are off, none is made.'}</p>}</Card>}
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
