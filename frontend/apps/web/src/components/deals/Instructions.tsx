'use client';

// "Let Pantopus handle it" (drawing 77; 17-founder-review.md, 1.3 and 2.1): the one short sheet for a poster. One level is chosen, a few rules stand
// first, the rest is one closed row, and the whole permission stands above the button. In a composer it only fills the draft; for a posted
// task it reads the terms back from the server and turns on exactly those. A limit is only ever sent to that route.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { deals, type dealLearning } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import Link from '@/components/takenCareOf/OnlineLink';
import { FILLED_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { toast } from '@/components/ui/toast-store';
import { TAKEN_CARE_OF_PATH, useLearning, useNegotiation } from '@/lib/takenCareOf';
import { previewAsking } from './adult';
import type { Asked } from './JobIncludes';
import { COMPARE_KEY, DEAL_KEY } from './keys';
import { keepRepeat } from './learn/handed';
import { allowForTaskPath } from './hold/paths';
import { REPEAT_TASKS_PATH } from './learn/paths';
import SuggestionCard from './learn/SuggestionCard';
import UsedHere from './learn/Uses';
import { NO_NEGOTIATING, POSTER_LEVELS, QUESTIONS, askText, moreText, negotiateFrom, negotiateLines, negotiateProblems, negotiateTerms, provideText, tradeable, type NegotiateDraft } from './negotiate';
import { Caption, Choice, FIELD, FIELDS, FieldRow, InfoCard, Note, OpenRow, SheetButtons, centsOf, numberWord } from './parts';
import Permission, { Levels, samePermission, useReadBack } from './Permission';
import { Adjust, Goal, WhatYouGet, useFirstOffer, useSaid } from './sheet';
import { fromField, momentText, toField } from './times';
import { NOT_LOADED, OFFLINE_NOT_SENT, codeOf, hasRunOut, isRefusal, reasonOf } from './words';

export const PRIORITIES: { value: deals.Priority; label: string }[] = [
  { value: 'best_value', label: 'Best value' }, { value: 'lowest_cost', label: 'Lowest cost' }, { value: 'soonest', label: 'Soonest' },
];

/** What a draft keeps until the task is posted. `until` null: the time filled in by itself. */
export interface DraftTerms extends NegotiateDraft {
  limit: string; mustNot: string[]; until: string | null; priority: deals.Priority;
  /** At the same price, the part of the day that goes first. undefined: there is no such choice. */
  preferTime?: deals.PosterTerms['prefer_time']; learned?: deals.Learned[];
}
export const NO_TERMS: DraftTerms = { ...NO_NEGOTIATING, limit: '', mustNot: [], until: null, priority: 'best_value' };
/** One kept from before there was anything to negotiate; and on a price that is set, there is nothing to. */
export const asItIs = (draft: DraftTerms, negotiable: boolean): DraftTerms => ({ ...NO_TERMS, ...draft, ...(negotiable ? {} : { level: 'assist' as const }) });

/** As they go to the server, with the time that was on the screen. */
export const termsFor = (draft: DraftTerms, asked: Asked[], until: Date): deals.PosterTerms => ({
  ...negotiateTerms(draft, asked, draft.mustNot), limit_cents: draft.limit.trim() ? centsOf(draft.limit) : null, must: asked.map((item) => item.key).filter((key) => !draft.mustNot.includes(key)),
  must_all: !asked.some((item) => draft.mustNot.includes(item.key)),
  until: (fromField(draft.until ?? '') ?? until).toISOString(), priority: draft.priority,
  ...(draft.preferTime === undefined ? {} : { prefer_time: draft.preferTime, learned: draft.learned ?? [] }),
});
/** "Rake and bags + haul-away", as the server says it: the job itself is left out while there is more, and more than three are counted. */
function mustText(draft: DraftTerms, asked: Asked[]): string {
  const kept = asked.filter((item) => !draft.mustNot.includes(item.key));
  if (!kept.length) return 'Nothing in particular';
  const said = kept.some((item) => !item.core) ? kept.filter((item) => !item.core) : kept;
  if (said.length > 3) return `${numberWord(kept.length)} things`;
  const text = said.map((item) => (item.short ?? item.label).toLowerCase()).join(' + ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}
/** The same rows on "Review task". */
export const draftLines = (draft: DraftTerms, asked: Asked[], until: Date) => [
  { label: 'Max total, with fees', value: draft.limit.trim() ? `$${draft.limit.replace(/[$\s]/g, '')}` : 'None' },
  ...(asked.length ? [{ label: 'Must include', value: mustText(draft, asked) }] : []),
  { label: 'Compare until', value: momentText(fromField(draft.until ?? '') ?? until) },
  { label: 'What matters most', value: PRIORITIES.find((item) => item.value === draft.priority)?.label ?? 'Best value' },
  ...negotiateLines(draft, asked, draft.mustNot),
];

/** The job moved after the time was chosen: said before anything is posted, not after. */
export function untilProblem(draft: DraftTerms | null, latest: Date | null): string | null {
  const at = fromField(draft?.until ?? '');
  if (!at) return null;
  if (at.getTime() <= Date.now()) return 'The time to compare until has passed. Open “Let Pantopus handle it” and choose a later one.';
  return latest && at > latest ? `Pantopus would compare until ${momentText(at).replace(' · ', ' at ')}, after the job starts. Open “Let Pantopus handle it” and choose an earlier time.` : null;
}

interface FormProps {
  id: string; /** What a request in words filled in. */ from?: ReturnType<typeof useSaid>; value: DraftTerms; onChange: (next: DraftTerms) => void; asked: Asked[]; until: Date;
  /** What it is about: the task, and when. */
  goal: { title: string; line?: string | null };
  /** The latest moment there still is something to compare: the start, or the deadline. */
  latest: Date | null;
  start: string; yes: string; no: string; working: boolean; onYes: () => void; onNo: () => void;
  /** Lines from the server, by the field they are about. */
  problems: deals.DealProblem[]; failure: string | null; offline?: boolean;
  /** What stands in the way is that everything is paused. */
  paused?: boolean;
  /** The terms as the server reads them now: the levels, the permission, and what fills the sheet. `settled`: of exactly what is on the screen. */
  back: { read: deals.PosterPreview | null; settled: boolean; error: unknown; again: () => void };
  /** What is saved now, after it changed elsewhere. */
  onReload?: () => void;
  /** Only the first level: its switch is off, or the price is set. */
  only?: boolean;
  /** In the closed row: what goes first at the same price. And under it: a suggestion, and "Repeat this". */
  prefer?: ReactNode; preferLine?: string | null; more?: ReactNode;
}

/** A price in whole or part dollars. */
function Dollars({ id, value, onChange, wrong = false, off = false, placeholder = 'None', testId }: { off?: boolean; id: string; value: string; onChange: (value: string) => void; wrong?: boolean; placeholder?: string; testId: string }) {
  return (
    <span className="flex items-center gap-1.5"><span aria-hidden className="text-[16px] font-semibold text-app-text-secondary">$</span>
      <input id={id} inputMode="numeric" autoComplete="off" disabled={off} placeholder={placeholder} value={off ? '' : value} aria-invalid={wrong} onChange={(event) => onChange(event.target.value.replace(/[^\d.,]/g, '').slice(0, 9))} className={`w-24 text-right ${FIELD}`} data-testid={testId} /></span>
  );
}

function Form({ id, from, value, onChange, asked, until, goal, latest, start, yes, no, working, onYes, onNo, problems, failure, offline = false, paused = false, back, only = false, prefer = null, preferLine = null, more: beneath = null, onReload }: FormProps) {
  const { read } = back;
  const negotiating = value.level !== 'assist';
  // What is missing is said once they tried to go on; what doesn't fit together, at once.
  const [tried, setTried] = useState(false);
  const own = negotiateProblems(value, asked, value.mustNot, value.limit.trim() ? centsOf(value.limit) : null);
  const ownSaid = (field: string) => own.find((problem) => problem.field === field && (tried || value.target.trim()))?.line;
  const { more, provide } = tradeable(asked, value.mustNot);
  const limitWrong = !!value.limit.trim() && (centsOf(value.limit) === null || (centsOf(value.limit) as number) % 100 !== 0);
  const at = fromField(value.until ?? '') ?? until;
  const untilWrong = at.getTime() <= Date.now() ? 'That time has passed. Choose a later one.' : latest && at > latest ? `Choose a time before ${momentText(latest).replace(' · ', ' at ')}.` : null;
  const all = [...problems, ...(tried ? read?.problems ?? [] : [])];
  const said = (field: string) => all.find((problem) => problem.field === field)?.line;
  const fields = ['limit_cents', 'must', 'until', 'target_cents', 'last_cents', 'trades'];
  const general = all.filter((problem, i) => !fields.includes(problem.field ?? '') && problem.code !== 'ADULT_CONFIRM_NEEDED' && all.findIndex((one) => one.line === problem.line) === i);
  const set = (part: Partial<DraftTerms>) => { from?.changed(part); onChange({ ...value, ...part }); };
  // The first offer comes from the typical price, or they say it: then it stands among the rules.
  const first = useFirstOffer(value.target, value.level === 'negotiate' && read && back.settled ? read.suggested?.target_cents ?? null : undefined, value.level === 'handle', (target) => set({ target }));
  const asking = value.level === 'negotiate' && first.asked;
  /** With "Handle everything" a last offer counts only after a first one of their own. */
  const noFirst = value.level === 'handle' && !value.target.trim();
  const firstOffer = negotiating ? (
    <FieldRow id={`${id}-aim`} label="First offer" tag={first.from?.label} note={first.from?.line ?? (value.level === 'handle' ? 'It can stay empty: then I don’t negotiate.' : 'What I’d offer first, with fees.')} hint={ownSaid('target_cents') ?? said('target_cents')}>
      {(field) => <Dollars id={field} value={value.target} wrong={!!ownSaid('target_cents')} placeholder={value.level === 'handle' ? 'None' : ''} onChange={(target) => set({ target })} testId="instructions.target" />}
    </FieldRow>
  ) : null;
  const wrongInside = (!asking && !!(ownSaid('target_cents') ?? said('target_cents'))) || !!(ownSaid('last_cents') ?? said('last_cents') ?? ownSaid('trades') ?? said('trades'));
  const yesPressed = () => { setTried(true); if (!own.length) onYes(); else setTimeout(() => document.getElementById(`${id}-aim`)?.focus(), 0); };
  const refused = !!back.error && isRefusal(back.error);
  const full = codeOf(back.error) === 'DEAL_LIMIT';
  const mustFrom = read?.suggested?.must;
  return (
    <div className="space-y-4" data-testid="instructions">
      <Goal id={id} over="Let Pantopus handle it" title={goal.title} line={goal.line} testId="instructions.goal" />
      <Levels id={id} levels={(read?.levels ?? POSTER_LEVELS.slice(0, only ? 1 : 2)).filter((level) => !only || level.id === 'assist')} value={value.level} onChange={(level) => set({ level })} />
      <Caption>Your rules</Caption>
      <div className={FIELDS}>
        <FieldRow label="Max total, with fees" tag={from?.tag('limit_cents')} note="Only you see it." hint={limitWrong ? 'Use whole dollars, above $0.' : said('limit_cents')}>
          {(field) => <Dollars id={field} value={value.limit} wrong={limitWrong} onChange={(limit) => set({ limit })} testId="instructions.limit" />}
        </FieldRow>
        {asked.length ? (
          <OpenRow label="Must include" value={mustText(value, asked)} testId="instructions.must">
            {mustFrom?.line ? <Note>{mustFrom.line}</Note> : null}
            {asked.map((item) => <Choice key={item.key} on={!value.mustNot.includes(item.key)} title={item.label} onChange={(on) => set({ mustNot: on ? value.mustNot.filter((key) => key !== item.key) : [...value.mustNot, item.key] })} testId={`instructions.must.${item.key}`} />)}
          </OpenRow>
        ) : null}
        <FieldRow label="Compare until" tag={from?.tag('until')} hint={untilWrong ?? said('until')}>
          {(field) => <input id={field} type="datetime-local" value={value.until ?? toField(until)} max={toField(latest)} aria-invalid={!!untilWrong} onChange={(event) => set({ until: event.target.value || null })} className={`max-w-full ${FIELD}`} data-testid="instructions.until" />}
        </FieldRow>
        <FieldRow label="What matters most">
          {(field) => <select id={field} value={value.priority} onChange={(event) => set({ priority: event.target.value as deals.Priority })} className={`max-w-full ${FIELD}`} data-testid="instructions.priority">{PRIORITIES.map((one) => <option key={one.value} value={one.value}>{one.label}</option>)}</select>}
        </FieldRow>
        {asking ? firstOffer : null}
      </div>
      {negotiating || prefer ? (
        <Adjust title={negotiating ? undefined : 'Adjust preferences'} line={negotiating ? read?.adjust_line : preferLine} wrong={wrongInside}>
          {negotiating ? (
            <>
              {asking ? null : firstOffer}
              <FieldRow label="Last offer" note={noFirst ? 'Only with a first offer: then I negotiate too.' : 'My second and last one. It can stay empty.'} hint={noFirst ? undefined : ownSaid('last_cents') ?? said('last_cents')}>
                {(field) => <Dollars id={field} value={value.last} wrong={!!ownSaid('last_cents')} off={noFirst} onChange={(last) => set({ last })} testId="instructions.last" />}
              </FieldRow>
              {asked.length ? (
                <OpenRow label="Worth more to me" value={moreText(value, more)} hint={ownSaid('trades') ?? said('trades')} testId="instructions.more">
                  {more.length ? (
                    <>
                      <Note>What you’d add to an offer when a helper includes it.</Note>
                      {more.map((item) => <FieldRow key={item.key} label={item.label}>{(field) => <Dollars id={field} value={value.more[item.key] ?? ''} onChange={(typed) => set({ more: { ...value.more, [item.key]: typed } })} testId={`instructions.more.${item.key}`} />}</FieldRow>)}
                    </>
                  ) : <Note>Everything is a must now. Take something out of “Must include” to say what it’s worth.</Note>}
                </OpenRow>
              ) : null}
              {provide.length ? (
                <OpenRow label="I can provide" value={provideText(value, provide)} testId="instructions.provide">
                  <Note>What you have yourself, if a helper doesn’t bring it.</Note>
                  {provide.map((item) => <Choice key={item.key} on={value.provide.includes(item.key)} title={item.short ?? item.label} onChange={(on) => set({ provide: on ? [...value.provide, item.key] : value.provide.filter((key) => key !== item.key) })} testId={`instructions.provide.${item.key}`} />)}
                </OpenRow>
              ) : null}
              <OpenRow label="I may ask about" value={askText(value)} testId="instructions.questions">
                {QUESTIONS.map((one) => <Choice key={one.value} on={value.questions.includes(one.value)} title={one.label} onChange={(on) => set({ questions: QUESTIONS.map((item) => item.value).filter((kind) => (kind === one.value ? on : value.questions.includes(kind))) })} testId={`instructions.questions.${one.value}`} />)}
              </OpenRow>
            </>
          ) : null}
          {prefer}
        </Adjust>
      ) : null}
      {beneath}
      {read ? (
        <div aria-busy={!back.settled} className={`space-y-4 ${back.settled ? '' : 'opacity-60'}`}>
          <WhatYouGet lines={read.get} />
          <Permission words={read} ends={`${start} ${read.ends_line}`} />
        </div>
      ) : back.error ? <InfoCard tone="warn" title={refused ? reasonOf(back.error) : NOT_LOADED} status testId="instructions.unread"><span className="flex flex-wrap gap-x-3">{codeOf(back.error) === 'DEAL_CHANGED' && onReload ? <button type="button" onClick={onReload} className={TEXT_BUTTON} data-testid="instructions.reload">Show what’s saved</button> : <button type="button" onClick={back.again} className={TEXT_BUTTON}>Try again</button>}{full ? <Link href={TAKEN_CARE_OF_PATH} className={TEXT_BUTTON}>Open Taken care of</Link> : null}</span></InfoCard>
        : <p role="status" className="px-1 text-[15px] text-app-text-secondary">Reading them back…</p>}
      {general.map((problem) => <InfoCard key={problem.line} tone="warn" title={problem.line} status />)}
      {/* The permission is read before it is given: its button comes after it, never pinned over it. */}
      <SheetButtons after>
        {failure ? <InfoCard tone="warn" title={failure} status testId="instructions.failure">{paused ? <Link href={TAKEN_CARE_OF_PATH} className={TEXT_BUTTON}>Open Taken care of</Link> : null}</InfoCard> : null}
        {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
        {tried && own.length ? <InfoCard tone="warn" title={own[0].line} status testId="instructions.problem" /> : null}
        <button type="button" onClick={yesPressed} disabled={working || offline || limitWrong || !!untilWrong || (!own.length && (!back.settled || !read))} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="instructions.use">{working ? 'Saving…' : yes}</button>
        <button type="button" onClick={onNo} disabled={working} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="instructions.manual">{no}</button>
      </SheetButtons>
    </div>
  );
}

/** Which of the server's fields each of the draft's own is. */
const FIELD_OF = { limit: 'limit_cents', until: 'until', priority: 'priority', mustNot: 'must' };

/** In a composer: the choices stay with the draft, and nothing starts. */
export function DraftInstructions({ open, onClose, value, onUse, onManual, asked, until, latest, negotiable = false, task, goal, said }: {
  /** Filled in by what they said in the assistant. */ said?: string[];
  /** The task as it will be called, and when. */ goal: { title: string; line?: string | null };
  open: boolean; onClose: () => void; value: DraftTerms | null; onUse: (next: DraftTerms) => void; onManual: () => void; asked: Asked[]; until: Date; latest: Date | null;
  /** Helpers name a price here, and the switch for it is on. */
  negotiable?: boolean;
  /** The task as it stands, to read the terms back for. */
  task: deals.DraftSubject;
}) {
  const [now, setNow] = useState<DraftTerms>(value ?? NO_TERMS);
  useEffect(() => { if (open) setNow(asItIs(value ?? NO_TERMS, negotiable)); }, [open, value, negotiable]);
  const offline = !useOnlineStatus().isOnline;
  const terms = termsFor(now, asked, until);
  const from = useSaid(said, FIELD_OF);
  // Every level is read back: a refusal is better heard now than after the task is posted.
  const back = useReadBack(open ? JSON.stringify([terms, task]) : null, () => deals.previewDraft(task, terms, from.left));
  return (
    <DecisionSheet onClose={onClose} opened={open ? {
      kind: 'other', name: 'instructions', body: (id) => (
        <Form id={id} from={from} value={now} onChange={setNow} asked={asked} until={until} goal={goal} latest={latest} start="I’ll start when you post the task." yes="Use these instructions" no="Keep it manual"
          working={false} onYes={() => onUse(now)} onNo={onManual} problems={[]} failure={null} back={back} only={!negotiable} offline={offline} />
      ),
    } : null} />
  );
}

/** After "Handle everything" there may be one thing more to allow, on a page of its own: whether Pantopus also books (`then`; 21-hiring-hold-contract.md, section 12). What was saved stays, whatever is done there. */
export const nextPage = (ruleId: string, gigId: string, levels: deals.LevelChoice[] | undefined): string | null => (levels?.some((one) => one.chosen && one.then?.kind === 'hold_permission') ? allowForTaskPath(ruleId, gigId) : null);

/** For a task that is posted: read back by the server, then turned on or changed as it was shown. `rule`: the one being changed. */
export function TaskInstructions({ gigId, when = null, category = null, asked: rows, open, onClose, onSaved, rule = null, start = null, said }: { gigId: string; /** `start` was filled in by what they said in the assistant: these fields. */ said?: string[]; /** "Saturday, 9 AM–noon", where the page knows it. */ when?: string | null; /** What they had chosen already, when it couldn't be saved: it opens with that, the limit too. */ start?: deals.PosterTerms | null; /** For the short names of what it includes. */ category?: string | null; asked: Asked[]; open: boolean; onClose: () => void; onSaved?: () => void; rule?: { id: string; revision: number } | null }) {
  const client = useQueryClient();
  const offline = !useOnlineStatus().isOnline;
  const [read, setRead] = useState<{ title: string; until: Date; rule: { id: string; revision: number } | null; uses: dealLearning.Used[]; suggestion: dealLearning.Suggestion | null } | null>(null);
  const [value, setValue] = useState<DraftTerms>(NO_TERMS);
  const [problems, setProblems] = useState<deals.DealProblem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [lost, setLost] = useState<{ words: string; full: boolean } | null>(null);
  const [working, setWorking] = useState(false);
  const [round, setRound] = useState(0);
  const [short, setShort] = useState<Record<string, Pick<Asked, 'short' | 'core' | 'kind' | 'noun'>>>({});
  const asked = rows.map((row) => ({ ...row, ...short[row.key] }));
  const latestAsked = useRef(asked);
  useEffect(() => { latestAsked.current = asked; });
  const ruleId = rule?.id ?? null;
  useEffect(() => {
    if (!open) return undefined;
    let current = true;
    setRead(null); setLost(null); setProblems([]); setFailure(null);
    // The server's own defaults, or what runs now.
    if (category) deals.getJobList(category).then((list) => { if (current) setShort(Object.fromEntries(list.items.map((item) => [item.key, { short: item.short, core: item.core, kind: item.kind, noun: item.noun }]))); }, () => { /* the long names do */ });
    (async () => {
      // The first reading also says which ways there are to be helped.
      const [first, own] = await Promise.all([deals.previewForTask(gigId, {}), ruleId ? deals.getDeal(ruleId) : null]);
      const now = own ?? (first.rule_id ? await deals.getDeal(first.rule_id) : null);
      const terms = now?.terms ?? (start ? { ...first.terms, ...start } : first.terms);
      if (!current) return;
      const keys = latestAsked.current.map((item) => item.key);
      setValue({ ...negotiateFrom(terms), limit: terms.limit_cents ? String(terms.limit_cents / 100) : '', mustNot: terms.must && !terms.must_all ? keys.filter((key) => !terms.must?.includes(key)) : [], until: now || start ? toField(terms.until) : null, priority: terms.priority, preferTime: terms.prefer_time, learned: terms.learned ?? [] });
      setProblems(first.problems.filter((problem) => problem.code !== 'ADULT_CONFIRM_NEEDED'));
      setRead({ title: first.title, until: new Date(terms.until ?? Date.now()), rule: now ? { id: now.id, revision: now.revision } : null, uses: first.uses ?? [], suggestion: first.suggestion ?? null });
    })().catch((error) => {
      if (!current) return;
      if (codeOf(error) === 'DEALS_OFF') { void client.invalidateQueries({ queryKey: ['featureFlag', 'deal_agent'] }); onClose(); } else setLost({ words: isRefusal(error) ? reasonOf(error) : NOT_LOADED, full: codeOf(error) === 'DEAL_LIMIT' });
    });
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, gigId, ruleId, round, category]);

  // Read back as it is written: only what stands on the screen can be turned on. With the switch off there is only the one way.
  const negotiation = useNegotiation(open).on;
  const draft = asItIs(value, negotiation);
  const terms = read ? termsFor(draft, asked, read.until) : null;
  const learning = useLearning(open).on;
  const router = useRouter();
  const from = useSaid(said, FIELD_OF);
  const back = useReadBack(open && read ? JSON.stringify([terms, read.rule]) : null, () => deals.previewForTask(gigId, terms as deals.PosterTerms, read?.rule, from.left));
  // As it is read now: one that was declined elsewhere isn't there any more.
  const suggestion = (back.read ?? read)?.suggestion ?? null;
  const TIMES = { morning: 'Mornings first', afternoon: 'Afternoons first', evening: 'Evenings first' } as const;
  const prefer = !learning || !read || draft.preferTime === undefined ? null : (
    <>
      <FieldRow label="At the same price">
        {(id) => <select id={id} value={draft.preferTime ?? ''} onChange={(event) => setValue({ ...draft, preferTime: (event.target.value || null) as DraftTerms['preferTime'], learned: (draft.learned ?? []).filter((one) => one.field !== 'prefer_time') })} className={`max-w-full ${FIELD}`} data-testid="instructions.preferTime"><option value="">Nothing first</option>{Object.entries(TIMES).map(([time, label]) => <option key={time} value={time}>{label}</option>)}</select>}
      </FieldRow>
      {(draft.learned ?? []).some((one) => one.field === 'prefer_time') ? <div className="px-3.5 py-2.5"><UsedHere uses={read.uses} field="prefer_time" /></div> : null}
    </>
  );
  const beneath = !learning || !read ? null : (
    <>
      {suggestion ? <SuggestionCard key={suggestion.seen} suggestion={suggestion} onStale={back.again} onAnswered={(answer) => { const time = suggestion.id.split(':').pop(); if (answer !== 'no' && draft.preferTime !== undefined && time) setValue({ ...draft, preferTime: time as DraftTerms['preferTime'] }); }} /> : null}
      {read.rule ? null : <InfoCard tone="plain" title="Repeat this" line="Use these for each new task you post. You still pick and pay each time." testId="instructions.repeat" onPress={() => { keepRepeat('poster', { limit_cents: draft.limit.trim() ? centsOf(draft.limit) : null, priority: draft.priority }, { categories: category ? [category] : [] }); onClose(); router.push(REPEAT_TASKS_PATH); }} />}
    </>
  );
  /** Changed on another device: its terms are the ones to look at, and the page behind says so too. */
  const showSaved = () => { void client.invalidateQueries({ queryKey: COMPARE_KEY }); void client.invalidateQueries({ queryKey: DEAL_KEY }); setRound((n) => n + 1); };
  const save = async () => {
    if (!read || !terms || working) return;
    setWorking(true); setFailure(null); setProblems([]);
    try {
      const shown = back.settled ? back.read : null;
      const preview = shown?.card_id && Date.parse(shown.expires_at ?? '') > Date.now() + 60_000 ? shown : await previewAsking(() => deals.previewForTask(gigId, terms, read.rule, from.left));
      if (!preview.card_id) { setProblems(preview.problems); return; }
      if (!samePermission(back.read, preview)) { back.again(); setFailure('What I may do has changed. Read it once more.'); return; }
      const saved = await deals.startDeal(preview.card_id);
      toast.success(preview.ends_line ? `On. ${preview.ends_line}` : 'On.');
      void client.invalidateQueries({ queryKey: COMPARE_KEY });
      void client.invalidateQueries({ queryKey: DEAL_KEY });
      needsYouChanged(client);
      const next = nextPage(saved.id, gigId, preview.levels);
      if (!next) onSaved?.();
      onClose();
      if (next) router.push(next);
    } catch (error) {
      setFailure(reasonOf(error)); setPaused(codeOf(error) === 'PAUSED_ALL');
      if (hasRunOut(error)) back.again();
      // Changed on another device: its terms are the ones to look at.
      if (codeOf(error) === 'DEAL_CHANGED') showSaved();
    } finally {
      setWorking(false);
    }
  };
  return (
    <DecisionSheet onClose={onClose} opened={open ? {
      kind: 'other', name: read ? 'instructions' : 'loading', body: (id) => (read
        ? <Form id={id} from={from} value={draft} onChange={setValue} asked={asked} until={read.until} goal={{ title: read.title, line: when }} latest={null} start={read.rule ? 'I’ll use the new instructions from now on.' : 'I’ll start now.'} yes="Use these instructions" no={read.rule ? 'Leave it as it is' : 'Keep it manual'}
            working={working} onYes={() => { void save(); }} onNo={onClose} problems={problems} failure={failure} paused={paused} offline={offline}
            back={back} onReload={showSaved} only={!negotiation} prefer={prefer} preferLine={draft.preferTime ? TIMES[draft.preferTime] : 'Nothing goes first at the same price'} more={beneath} />
        : (
          <div className="space-y-4 py-2">
            <h2 id={id} tabIndex={-1} className="pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">Let Pantopus handle it</h2>
            {lost ? <InfoCard tone="plain" title={lost.words} status testId="instructions.lost">{lost.full ? <Link href={TAKEN_CARE_OF_PATH} className={TEXT_BUTTON}>Open Taken care of</Link> : <button type="button" onClick={() => setRound((n) => n + 1)} className={TEXT_BUTTON}>Try again</button>}</InfoCard>
              : <p role="status" className="text-[15px] text-app-text-secondary">Loading…</p>}
          </div>
        )),
    } : null} />
  );
}

/** The card that opens the sheet. */
export function HandleItCard({ onPress, line }: { onPress: () => void; line?: string }) {
  return <InfoCard title="Let Pantopus handle it" line={line ?? 'Set a limit and choose when to ask you.'} onPress={onPress} testId="handleIt" />;
}

