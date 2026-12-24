'use client';

// Home while you're away (docs/product/autopilot-v2/16-home-while-away-contract.md): what falls in those days at home, who
// has it, and what nobody has yet. Only the person who gave the dates sees it. Nobody who is asked learns that they are
// away, and nothing goes out before a tap with its exact words on the screen, one person at a time.

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, EyeOff, ListChecks, Lock, Mail, Trash2, Users } from 'lucide-react';
import { ai, chatItems, homeAway, homeProfile } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import type { Opened } from '@/components/decision/WithDecision';
import { LOOKS } from '@/components/dayHelp/looks';
import { useKeyboardKept } from '@/components/findingThings/parts';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import AgeLine from '@/components/takenCareOf/AgeLine';
import { isRefusal, LOOK_AGAIN_MS } from '@/components/tableRequests/moves';
import { AWAY_KEY, needsYouChanged } from '@/components/takenCareOf/keys';
import { kindLook } from '@/components/takenCareOf/looks';
import { CouldNotLoad, FILLED_BUTTON, PageFrame, QUIET_BUTTON, Row, RowList, RowsWaiting, Section, SOFT_BUTTON, TEXT_BUTTON, useSwitchedPage, type Look } from '@/components/takenCareOf/parts';
import { useSettling } from '@/components/takenCareOf/useSettling';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { useSocketEvent } from '@/hooks/useSocket';
import { webPathForAppLink } from '@/lib/appLinks';
import { AWAY_PATH } from '@/lib/takenCareOf';

/** The words the app holds (contract, section 11). */
const DID_NOT_SAVE = 'That didn’t save. Try again.';
const TITLE = 'away-title';
const DATES = '/app/mailbox/travel';
const ROW_LOOK: Record<string, Look> = { bins: LOOKS.bins, task: { icon: ListChecks, tile: 'bg-app-home-bg text-app-home' } };
const TURN_ON_LOOK: Look = { icon: Trash2, tile: 'bg-app-surface-sunken text-app-text-secondary' };

const statusOf = (failure: unknown) => (failure as { statusCode?: number } | null)?.statusCode;
const whyNot = (failure: unknown) => (isRefusal(failure) && (failure as { message?: string } | null)?.message) || DID_NOT_SAVE;

export default function AwayPage() {
  const router = useRouter();
  const client = useQueryClient();
  const allowed = useSwitchedPage(AWAY_PATH, '/app/today');
  // The server says whether there is such a page: after its switch goes off, what was paused from here can still be turned on.
  const read = useQuery({
    queryKey: AWAY_KEY, queryFn: () => homeAway.getAway(), enabled: allowed, staleTime: 0, refetchOnWindowFocus: true, refetchInterval: LOOK_AGAIN_MS,
    // Not kept once the page is left: nothing about being away stays behind in this tab.
    gcTime: 0,
    retry: (tries, error) => tries < 1 && statusOf(error) !== 404,
  });
  const { refetch } = read;
  const off = statusOf(read.error) === 404;
  useEffect(() => { if (off) router.replace('/app/today'); }, [off, router]);
  // Sam's answer comes with a notice.
  useSocketEvent('notification:new', () => { void refetch(); });
  const page = off ? undefined : read.data;
  const box = useRef<HTMLDivElement>(null);
  useKeyboardKept(box, TITLE);
  return (
    <PageFrame titleId={TITLE} title={page?.title ?? 'At home'} back="/app/today" testId="away.screen"
      note={page?.line ? <span className="flex items-start gap-1.5">{page.state === 'none' ? null : <Lock aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />}<span>{page.line}</span></span> : null}>
      <AgeLine readAt={read.dataUpdatedAt} updating={read.isFetching && !!page} />
      <div ref={box}>
        {page ? (
          <Home page={page} onPage={async (next) => {
            // A read that began before the tap would put the page from before it back.
            await client.cancelQueries({ queryKey: AWAY_KEY });
            client.setQueryData(AWAY_KEY, next);
          }} onAgain={async () => (await refetch()).data} onChanged={() => needsYouChanged(client)} />
        ) : read.isError && !off ? <CouldNotLoad title="We couldn’t check what’s happening at home" body="It may be your connection, or it may be us. Nothing has changed at home." trying={read.isFetching} onRetry={() => { void refetch(); }} testId="away.error" />
          : <RowsWaiting rows={4} label="Checking what falls in those days" />}
      </div>
    </PageFrame>
  );
}

interface Asking { row: homeAway.AwayRow; action: homeAway.AwayAction }

export function Home({ page, onPage, onAgain, onChanged }: { page: homeAway.AwayPage; onPage: (page: homeAway.AwayPage) => Promise<void>; onAgain: () => Promise<homeAway.AwayPage | undefined>; onChanged: () => void }) {
  const { isOnline } = useOnlineStatus();
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const acted = useRef(false);
  const rows = page.rows ?? [];
  const settling = useSettling(`${rows.map((row) => `${row.id}:${row.state}`).join('|')}|${page.turn_on?.rows.length ?? ''}|${page.goes_on?.map((row) => row.state).join() ?? ''}`, acted);
  const id = page.id ?? '';

  /** One tap, and the page as it is afterwards. True when it went through. `inSheet`: the row a sheet is open about. */
  const run = async (name: string, act: () => Promise<homeAway.AwayPage | void>, inSheet: string | null = null): Promise<boolean> => {
    if (busy || !isOnline) return false;
    acted.current = true;
    setBusy(name);
    setProblem(null);
    try {
      const next = await act();
      if (next && Array.isArray((next as homeAway.AwayPage).rows)) await onPage(next); else await onAgain();
      onChanged();
      return true;
    } catch (failure) {
      // Only the answer may have been lost: what is so now decides.
      if (inSheet && !isRefusal(failure)) {
        const now = (await onAgain())?.rows?.find((row) => row.id === inSheet);
        if (now && now.state !== 'open') { onChanged(); return true; }
      }
      const changed = [404, 409].includes(statusOf(failure) ?? 0);
      if (inSheet && !changed) setProblem(whyNot(failure)); else toast.error(whyNot(failure));
      // Something changed since: the page as it is now, and no question about what isn't so any more.
      if (changed) { setAsking(null); await onAgain(); }
      return false;
    } finally {
      setBusy(null);
    }
  };

  // ── One row's buttons ──
  const people = asking?.action.people ?? [];
  const person = people.find((one) => one.user_id === chosen) ?? people[0];
  const open = (row: homeAway.AwayRow, action: homeAway.AwayAction) => { setProblem(null); setChosen(null); setAsking({ row, action }); };
  const send = async () => {
    if (!asking || !person) return;
    const { row, action } = asking;
    const went = await run('send', async () => {
      if (action.kind === 'away_ask') return homeAway.askWhileAway(id, row.id, person.user_id);
      await homeProfile.updateHomeTask(action.home_id as string, action.task_id as string, { assigned_to: person.user_id });
    }, row.id);
    if (went) { setAsking(null); toast.success(action.kind === 'away_ask' ? `${person.name} has been asked` : `${person.name} has it`); }
  };
  const buttonFor = (row: homeAway.AwayRow, action: homeAway.AwayAction, i: number) => {
    const name = `${row.id}:${action.kind}`;
    const look = action.style === 'filled' || i === 0 ? SOFT_BUTTON : TEXT_BUTTON;
    const about = <span className="sr-only">: {row.title}, {row.day}</span>;
    const button = (onPress: () => void) => <button key={action.kind} type="button" onClick={onPress} disabled={!isOnline || busy !== null} className={look} data-testid={`away.action.${action.kind}`}>{busy === name ? 'Saving…' : action.label}{about}</button>;
    switch (action.kind) {
      case 'away_ask': return action.people?.length ? button(() => open(row, action)) : null;
      case 'task_give': return action.people?.length && action.home_id && action.task_id ? button(() => open(row, action)) : null;
      case 'away_hide': return button(() => { void run(name, () => homeAway.letItWait(id, row.id)); });
      case 'take_back_ask': { const message = action.message_id; return message ? button(() => { void run(name, async () => { await chatItems.act(message, 'cancel'); }); }) : null; }
      case 'open': {
        const href = webPathForAppLink(action.link);
        if (!href) return null;
        return action.note ? button(() => open(row, action)) : <Link key={action.kind} href={href} className={look}>{action.label}{about}</Link>;
      }
      default: return null;
    }
  };

  const sheet = (): Opened => {
    if (!asking) return null;
    const { row, action } = asking;
    const look = ROW_LOOK[row.kind] ?? LOOKS.home;
    const line = `${row.title} · ${row.day}`;
    const notNow = { label: 'Not now', disabled: busy !== null, onPress: () => setAsking(null) };
    if (action.kind === 'open') return { kind: 'decision', view: { look, title: action.label, line, words: undefined, facts: [{ icon: Users, title: action.note ?? '' }], yes: { label: action.label, href: webPathForAppLink(action.link) ?? undefined }, others: [notNow] } };
    if (!person) return null;
    const first = people[0].name;
    const label = person.name === first ? action.label : action.label.replace(first, person.name);
    return { kind: 'decision', view: {
      // The same while they choose: a new title would take the keyboard away from the choice.
      look, title: people.length === 1 ? `${label}?` : action.kind === 'away_ask' ? 'Who do you want to ask?' : 'Who do you want to give it to?', line,
      words: person.says ?? undefined,
      facts: [...(person.line ? [{ icon: Users, title: person.line }] : []), { icon: EyeOff, title: `${person.name} isn’t told that you’re away, or why you ask`, quiet: true }],
      options: people.length > 1 ? { list: people.map((one) => ({ id: one.user_id, label: one.name })), picked: person.user_id, onPick: (next) => { setChosen(next); setProblem(null); } } : undefined,
      warning: !isOnline ? 'You’re offline. No one is asked.' : problem ?? (person.says ? undefined : 'We can’t show the exact words just now, so nothing can be sent. Try again in a while.'),
      yes: { label, disabled: !isOnline || !person.says, working: busy === 'send' ? 'Sending…' : undefined, onPress: () => { void send(); } },
      others: [notNow], nothing: 'If you do nothing, no one is told.',
    } };
  };

  // ── What Pantopus goes on doing ──
  const pause = async (row: ai.TakenCareRow, rule: string) => {
    if (!(await confirmStore.open({ title: `Pause “${row.title}”?`, description: 'It stays paused until you turn it on again. We’ll remind you when you’re back.', confirmLabel: 'Pause', cancelLabel: 'Not now' }))) return;
    await run(`pause:${rule}`, () => homeAway.pauseWhileAway(id, rule));
  };
  const goesOn = (row: ai.TakenCareRow) => {
    const pausing = row.state === 'on' ? row.controls.find((control) => control.kind === 'pause' && control.id) : undefined;
    const opens = webPathForAppLink(row.controls.find((control) => control.kind === 'open')?.link);
    return <Row key={row.id} look={kindLook(row.kind)} title={row.title} line={row.line} href={pausing ? undefined : opens} testId="away.goesOn"
      trailing={pausing ? <button type="button" onClick={() => { void pause(row, pausing.id as string); }} disabled={!isOnline || busy !== null} className={TEXT_BUTTON}>{busy === `pause:${pausing.id}` ? 'Saving…' : 'Pause'}<span className="sr-only">: {row.title}</span></button> : null} />;
  };

  const turnOn = page.turn_on?.rows.length ? page.turn_on : null;
  const links = (page.actions ?? []).flatMap((action) => { const href = webPathForAppLink(action.link); return action.kind === 'open' && href ? [{ label: action.label, href }] : []; });
  const bare = page.state === 'none';
  return (
    <div {...settling}>
      {turnOn ? (
        <Section title={turnOn.title} testId="away.turnOn">
          <RowList>{turnOn.rows.map((row) => {
            const control = row.controls.find((one) => one.kind === 'turn_on' && one.id);
            const rule = control?.id;
            return <Row key={row.id} look={{ ...TURN_ON_LOOK, icon: kindLook(row.kind).icon }} title={row.title} line={row.line}
              trailing={rule ? <button type="button" onClick={() => { void run(`on:${rule}`, async () => { await ai.changeRule(rule, { enabled: true }); }); }} disabled={!isOnline || busy !== null} className={SOFT_BUTTON}>{busy === `on:${rule}` ? 'Saving…' : control.label}<span className="sr-only">: {row.title}</span></button> : null} />;
          })}</RowList>
          <button type="button" onClick={() => { void run('done', () => homeAway.leaveOff(id)); }} disabled={!isOnline || busy !== null} className={`mt-1 ${TEXT_BUTTON}`}>{busy === 'done' ? 'Saving…' : 'Leave them off'}</button>
        </Section>
      ) : null}
      {bare ? (links.length ? links : [{ label: 'Give the dates', href: DATES }]).map((link) => <Link key={link.href} href={link.href} className={`w-full sm:w-auto ${FILLED_BUTTON}`}>{link.label}</Link>) : (
        <>
          {page.problem ? (
            <div role="status" className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-app-border bg-app-surface p-4" data-testid="away.problem">
              <p className="min-w-0 flex-1 basis-52 text-[15px] leading-6 text-app-text"><span className="block font-semibold">{page.problem.title}</span>{page.problem.line}</p>
              <button type="button" onClick={() => { void onAgain(); }} className={TEXT_BUTTON}>Try again</button>
            </div>
          ) : null}
          <Section title="At home" testId="away.rows">
            {rows.length ? (
              <RowList>{rows.map((row) => {
                const buttons = row.actions.map((action, i) => buttonFor(row, action, i)).filter(Boolean);
                return <Row key={row.id} look={ROW_LOOK[row.kind] ?? LOOKS.home} title={row.title} testId={`away.row.${row.state}`}
                  line={<><span className="block">{row.day}</span><span className={`block ${row.state === 'open' ? 'font-semibold text-app-warning' : row.state === 'covered' ? 'text-app-text' : ''}`}>{row.state === 'covered' ? <Check aria-hidden className="mr-1 inline h-4 w-4 text-app-success" strokeWidth={2.75} /> : null}{row.who}</span></>}
                  under={buttons.length ? <div className="flex flex-wrap items-center gap-x-2 gap-y-1">{buttons}</div> : null} />;
              })}</RowList>
            ) : page.nothing_line ? <p className="px-1 text-[15px] leading-6 text-app-text-secondary">{page.nothing_line}</p> : null}
            {page.alone ? <p className="mt-3 px-1 text-[15px] leading-6 text-app-text">{page.alone.line} {webPathForAppLink(page.alone.link) ? <Link href={webPathForAppLink(page.alone.link) as string} className={`-my-2.5 ${TEXT_BUTTON}`}>{page.alone.label}</Link> : null}</p> : null}
            {[[Users, page.asked_line], [Mail, page.mail_line]].map(([icon, words], i) => {
              const Icon = icon as typeof Users;
              return words && !(i === 0 && page.alone) ? <p key={i} className="mt-3 flex items-start gap-2 px-1 text-[14px] leading-5 text-app-text-secondary"><Icon aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />{words as string}</p> : null;
            })}
          </Section>
          {page.plans?.length ? <Section title="Your plans" testId="away.plans"><RowList>{page.plans.map((plan) => <Row key={`${plan.title}${plan.link}`} look={LOOKS.people} title={plan.title} line={plan.line} href={webPathForAppLink(plan.link)} />)}</RowList></Section> : null}
          {page.goes_on?.length ? <Section title="Pantopus goes on with" testId="away.goesOnList"><RowList>{page.goes_on.map(goesOn)}</RowList></Section> : null}
          {links.length ? <div className="flex flex-wrap gap-2.5">{links.map((link) => <Link key={link.href} href={link.href} className={`flex-1 basis-40 text-center ${QUIET_BUTTON}`}>{link.label}</Link>)}</div> : null}
        </>
      )}
      <DecisionSheet opened={sheet()} onClose={() => { if (busy !== 'send') setAsking(null); }} />
    </div>
  );
}
