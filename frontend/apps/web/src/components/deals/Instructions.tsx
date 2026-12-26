'use client';

// "Let Pantopus handle it" (screens 12 and 23): the one sheet for what it may do for a poster, the private limit, what must
// be included, until when, and what matters most; with "Negotiate for me" also what it may offer and ask, and then the whole
// permission above the button. In a composer it only fills the draft; for a posted task it reads the terms back from the
// server and turns on exactly those (contract, section 8; 05, section 7). A limit is only ever sent to that route.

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
import { REPEAT_TASKS_PATH } from './learn/paths';
import SuggestionCard from './learn/SuggestionCard';
import UsedHere from './learn/Uses';
import { NO_NEGOTIATING, POSTER_LEVELS, QUESTIONS, askText, moreText, negotiateFrom, negotiateLines, negotiateProblems, negotiateTerms, provideText, tradeable, type NegotiateDraft } from './negotiate';
import { Choice, FIELD, FIELDS, FieldRow, InfoCard, Note, OpenRow, Segments, SheetButtons, centsOf, numberWord } from './parts';
import Permission, { Levels, samePermission, useReadBack, type Allowed } from './Permission';
import { fromField, momentText, toField } from './times';
import { NOT_LOADED, OFFLINE_NOT_SENT, PROMISE, codeOf, isRefusal, reasonOf } from './words';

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
  { label: 'Total limit, with fees', value: draft.limit.trim() ? `$${draft.limit.replace(/[$\s]/g, '')}` : 'None' },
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
  id: string; value: DraftTerms; onChange: (next: DraftTerms) => void; asked: Asked[]; until: Date;
  /** The latest moment there still is something to compare: the start, or the deadline. */
  latest: Date | null;
  start: string; yes: string; no: string; working: boolean; onYes: () => void; onNo: () => void;
  /** Lines from the server, by the field they are about. */
  problems: deals.DealProblem[]; failure: string | null; offline?: boolean;
  /** What stands in the way is that everything is paused. */
  paused?: boolean;
  /** The ways to be helped. null: there is only the one. */
  levels: deals.DealPreview['levels'] | null;
  /** With "Negotiate for me": the permission for what is on the screen, and whether that is still being read. */
  permission: Allowed | null; reading?: boolean; unread?: { words: string; again: () => void; /** There are as many as there can be: one has to end first. */ full: boolean } | null;
  /** "Typical: $40 to $70 for about 1 hour." */
  typical?: string | null;
  /** Under what matters most: what goes first at the same price, and "Repeat this". */
  more?: ReactNode;
}

const ASSIST_ONLY = POSTER_LEVELS.slice(0, 1);

/** A price in whole or part dollars. */
function Dollars({ id, value, onChange, wrong = false, placeholder = 'None', testId }: { id: string; value: string; onChange: (value: string) => void; wrong?: boolean; placeholder?: string; testId: string }) {
  return (
    <span className="flex items-center gap-1.5"><span aria-hidden className="text-[16px] font-semibold text-app-text-secondary">$</span>
      <input id={id} inputMode="numeric" autoComplete="off" placeholder={placeholder} value={value} aria-invalid={wrong} onChange={(event) => onChange(event.target.value.replace(/[^\d.,]/g, '').slice(0, 9))} className={`w-24 text-right ${FIELD}`} data-testid={testId} /></span>
  );
}

function Form({ id, value, onChange, asked, until, latest, start, yes, no, working, onYes, onNo, problems, failure, offline = false, paused = false, levels, permission, reading = false, unread = null, typical = null, more: beneath = null }: FormProps) {
  const negotiating = value.level === 'negotiate';
  // What is missing is said once they tried to go on; what doesn't fit together, at once.
  const [tried, setTried] = useState(false);
  const own = negotiateProblems(value, asked, value.mustNot, value.limit.trim() ? centsOf(value.limit) : null);
  const ownSaid = (field: string) => own.find((problem) => problem.field === field && (tried || value.target.trim()))?.line;
  const { more, provide } = tradeable(asked, value.mustNot);
  const limitWrong = !!value.limit.trim() && (centsOf(value.limit) === null || (centsOf(value.limit) as number) % 100 !== 0);
  const at = fromField(value.until ?? '') ?? until;
  const untilWrong = at.getTime() <= Date.now() ? 'That time has passed. Choose a later one.' : latest && at > latest ? `Choose a time before ${momentText(latest).replace(' · ', ' at ')}.` : null;
  const said = (field: string) => problems.find((problem) => problem.field === field)?.line;
  const general = problems.filter((problem) => !['limit_cents', 'must', 'until', ...(negotiating ? ['target_cents', 'last_cents', 'trades'] : [])].includes(problem.field ?? ''));
  const yesPressed = () => { setTried(true); if (!own.length) onYes(); else document.getElementById(`${id}-aim`)?.focus(); };
  return (
    <div className="space-y-4" data-testid="instructions">
      <div>
        <p className="pr-10 text-[14px] font-semibold text-app-text-secondary">Let Pantopus handle it</p>
        <h2 id={id} tabIndex={-1} className="break-words text-[21px] font-bold leading-7 text-app-text outline-none">What can I do for you?</h2>
      </div>
      <Levels id={id} levels={levels ?? ASSIST_ONLY} value={value.level} onChange={(level) => onChange({ ...value, level })} />
      <div className={FIELDS}>
        <FieldRow label="Total limit, with fees" hint={limitWrong ? 'Use whole dollars, above $0.' : said('limit_cents')}>
          {(field) => <Dollars id={field} value={value.limit} wrong={limitWrong} onChange={(limit) => onChange({ ...value, limit })} testId="instructions.limit" />}
        </FieldRow>
        {negotiating ? (
          <>
            <FieldRow id={`${id}-aim`} label="Aim for" note={`My first offer.${typical ? ` ${typical}` : ''}`} hint={ownSaid('target_cents') ?? said('target_cents')}>
              {(field) => <Dollars id={field} value={value.target} wrong={!!ownSaid('target_cents')} placeholder="" onChange={(target) => onChange({ ...value, target })} testId="instructions.target" />}
            </FieldRow>
            <FieldRow label="Last offer" note="My second and last one. It can stay empty." hint={ownSaid('last_cents') ?? said('last_cents')}>
              {(field) => <Dollars id={field} value={value.last} wrong={!!ownSaid('last_cents')} onChange={(last) => onChange({ ...value, last })} testId="instructions.last" />}
            </FieldRow>
          </>
        ) : null}
        {asked.length ? (
          <OpenRow label="Must include" value={mustText(value, asked)} testId="instructions.must">
            {asked.map((item) => <Choice key={item.key} on={!value.mustNot.includes(item.key)} title={item.label} onChange={(on) => onChange({ ...value, mustNot: on ? value.mustNot.filter((key) => key !== item.key) : [...value.mustNot, item.key] })} testId={`instructions.must.${item.key}`} />)}
          </OpenRow>
        ) : null}
        {negotiating && asked.length ? (
          <OpenRow label="Worth more to me" value={moreText(value, more)} hint={ownSaid('trades') ?? said('trades')} testId="instructions.more">
            {more.length ? (
              <>
                <Note>What you’d add to an offer when a helper includes it.</Note>
                {more.map((item) => <FieldRow key={item.key} label={item.label}>{(field) => <Dollars id={field} value={value.more[item.key] ?? ''} onChange={(typed) => onChange({ ...value, more: { ...value.more, [item.key]: typed } })} testId={`instructions.more.${item.key}`} />}</FieldRow>)}
              </>
            ) : <Note>Everything is a must now. Take something out of “Must include” to say what it’s worth.</Note>}
          </OpenRow>
        ) : null}
        {negotiating && provide.length ? (
          <OpenRow label="I can provide" value={provideText(value, provide)} testId="instructions.provide">
            <Note>What you have yourself, if a helper doesn’t bring it.</Note>
            {provide.map((item) => <Choice key={item.key} on={value.provide.includes(item.key)} title={item.short ?? item.label} onChange={(on) => onChange({ ...value, provide: on ? [...value.provide, item.key] : value.provide.filter((key) => key !== item.key) })} testId={`instructions.provide.${item.key}`} />)}
          </OpenRow>
        ) : null}
        {negotiating ? (
          <OpenRow label="I may ask about" value={askText(value)} testId="instructions.questions">
            {QUESTIONS.map((one) => <Choice key={one.value} on={value.questions.includes(one.value)} title={one.label} onChange={(on) => onChange({ ...value, questions: QUESTIONS.map((item) => item.value).filter((kind) => (kind === one.value ? on : value.questions.includes(kind))) })} testId={`instructions.questions.${one.value}`} />)}
          </OpenRow>
        ) : null}
        <FieldRow label="Compare until" hint={untilWrong ?? said('until')}>
          {(field) => <input id={field} type="datetime-local" value={value.until ?? toField(until)} max={toField(latest)} aria-invalid={!!untilWrong} onChange={(event) => onChange({ ...value, until: event.target.value || null })} className={`max-w-full ${FIELD}`} data-testid="instructions.until" />}
        </FieldRow>
      </div>
      <Segments label="What matters most" options={PRIORITIES} value={value.priority} onChange={(priority) => onChange({ ...value, priority })} testId="instructions.priority" />
      {beneath}
      {!negotiating ? <Note>Only you see this limit. Helpers see the task and the time window.</Note> : permission ? <div aria-busy={reading} className={reading ? 'opacity-60' : ''}><Permission words={permission} others="What helpers see" /></div>
        : unread ? <InfoCard tone="warn" title={unread.words} status testId="instructions.unread"><span className="flex flex-wrap gap-x-3"><button type="button" onClick={unread.again} className={TEXT_BUTTON}>Try again</button>{unread.full ? <Link href={TAKEN_CARE_OF_PATH} className={TEXT_BUTTON}>Open Taken care of</Link> : null}</span></InfoCard> : <p role="status" className="px-1 text-[15px] text-app-text-secondary">Reading them back…</p>}
      <InfoCard title="You’ll pick and pay." line={start} />
      <Note>{PROMISE}</Note>
      {general.map((problem) => <InfoCard key={problem.line} tone="warn" title={problem.line} status />)}
      {/* The permission is read before it is given: its button comes after it. */}
      <SheetButtons after={negotiating}>
        {/* Refused before anything is posted, such as one instruction too many: said here, not after. */}
        {!negotiating && unread ? <InfoCard tone="warn" title={unread.words} status testId="instructions.unread">{unread.full ? <Link href={TAKEN_CARE_OF_PATH} className={TEXT_BUTTON}>Open Taken care of</Link> : null}</InfoCard> : null}
        {failure ? <InfoCard tone="warn" title={failure} status testId="instructions.failure">{paused ? <Link href={TAKEN_CARE_OF_PATH} className={TEXT_BUTTON}>Open Taken care of</Link> : null}</InfoCard> : null}
        {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
        {tried && own.length ? <InfoCard tone="warn" title={own[0].line} status testId="instructions.problem" /> : null}
        <button type="button" onClick={yesPressed} disabled={working || offline || limitWrong || !!untilWrong || (negotiating && !own.length && (reading || !permission))} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="instructions.use">{working ? 'Saving…' : yes}</button>
        <button type="button" onClick={onNo} disabled={working} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="instructions.manual">{no}</button>
      </SheetButtons>
    </div>
  );
}

/** In a composer: the choices stay with the draft, and nothing starts. */
export function DraftInstructions({ open, onClose, value, onUse, onManual, asked, until, latest, negotiable = false, task }: {
  open: boolean; onClose: () => void; value: DraftTerms | null; onUse: (next: DraftTerms) => void; onManual: () => void; asked: Asked[]; until: Date; latest: Date | null;
  /** Helpers name a price here, and the switch for it is on. */
  negotiable?: boolean;
  /** The task as it stands, to read the terms back for. */
  task: deals.DraftSubject;
}) {
  const [now, setNow] = useState<DraftTerms>(value ?? NO_TERMS);
  useEffect(() => { if (open) setNow(asItIs(value ?? NO_TERMS, negotiable)); }, [open, value, negotiable]);
  const offline = !useOnlineStatus().isOnline;
  const negotiating = now.level === 'negotiate';
  const terms = termsFor(now, asked, until);
  // "Assist me" is read back too: a refusal is better heard now than after the task is posted.
  const back = useReadBack(open ? JSON.stringify([terms, task]) : null, () => deals.previewDraft(task, terms));
  const refused = isRefusal(back.error);
  return (
    <DecisionSheet onClose={onClose} opened={open ? {
      kind: 'other', name: 'instructions', body: (id) => (
        <Form id={id} value={now} onChange={setNow} asked={asked} until={until} latest={latest} start="I’ll start when you post the task." yes="Use these instructions" no="Keep it manual"
          working={false} onYes={() => onUse(now)} onNo={onManual} problems={[]} failure={null} levels={negotiable ? POSTER_LEVELS : null} permission={back.read} reading={negotiating && !back.settled} typical={back.read?.typical?.line} offline={negotiating && offline}
          unread={back.error && (negotiating || refused) ? { words: refused ? reasonOf(back.error) : NOT_LOADED, again: back.again, full: codeOf(back.error) === 'DEAL_LIMIT' } : null} />
      ),
    } : null} />
  );
}

/** For a task that is posted: read back by the server, then turned on or changed as it was shown. `rule`: the one being changed. */
export function TaskInstructions({ gigId, category = null, asked: rows, open, onClose, onSaved, rule = null, start = null }: { gigId: string; /** What they had chosen already, when it couldn't be saved: it opens with that, the limit too. */ start?: deals.PosterTerms | null; /** For the short names of what it includes. */ category?: string | null; asked: Asked[]; open: boolean; onClose: () => void; onSaved?: () => void; rule?: { id: string; revision: number } | null }) {
  const client = useQueryClient();
  const offline = !useOnlineStatus().isOnline;
  const [read, setRead] = useState<{ until: Date; rule: { id: string; revision: number } | null; levels: deals.DealPreview['levels'] | null; uses: dealLearning.Used[]; suggestion: dealLearning.Suggestion | null } | null>(null);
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
      setValue({ ...negotiateFrom(terms), limit: terms.limit_cents ? String(terms.limit_cents / 100) : '', mustNot: terms.must && !terms.must_all ? keys.filter((key) => !terms.must?.includes(key)) : [], until: now || start ? toField(terms.until) : null, priority: terms.priority , preferTime: terms.prefer_time, learned: terms.learned ?? [] });
      setProblems(first.problems.filter((problem) => problem.code !== 'ADULT_CONFIRM_NEEDED'));
      setRead({ until: new Date(terms.until ?? Date.now()), rule: now ? { id: now.id, revision: now.revision } : null, levels: first.levels ?? null, uses: first.uses ?? [], suggestion: first.suggestion ?? null });
    })().catch((error) => {
      if (!current) return;
      if (codeOf(error) === 'DEALS_OFF') { void client.invalidateQueries({ queryKey: ['featureFlag', 'deal_agent'] }); onClose(); } else setLost({ words: isRefusal(error) ? reasonOf(error) : NOT_LOADED, full: codeOf(error) === 'DEAL_LIMIT' });
    });
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, gigId, ruleId, round, category]);

  // "Negotiate for me" is read back as it is written: only what stands on the screen can be turned on. With its switch off
  // there is only the one way.
  const negotiation = useNegotiation(open).on;
  const draft = asItIs(value, negotiation);
  const negotiating = draft.level === 'negotiate';
  const terms = read ? termsFor(draft, asked, read.until) : null;
  const learning = useLearning(open).on;
  const router = useRouter();
  const suggestion = read?.suggestion ?? null;
  const beneath = !learning || !read ? null : (
    <>
      {draft.preferTime !== undefined ? (
        <div className={FIELDS}>
          <FieldRow label="At the same price">
            {(id) => <select id={id} value={draft.preferTime ?? ''} onChange={(event) => setValue({ ...draft, preferTime: (event.target.value || null) as DraftTerms['preferTime'], learned: (draft.learned ?? []).filter((one) => one.field !== 'prefer_time') })} className={`max-w-full ${FIELD}`} data-testid="instructions.preferTime"><option value="">Nothing first</option><option value="morning">Mornings first</option><option value="afternoon">Afternoons first</option><option value="evening">Evenings first</option></select>}
          </FieldRow>
          {(draft.learned ?? []).some((one) => one.field === 'prefer_time') ? <div className="px-3.5 py-2.5"><UsedHere uses={read.uses} field="prefer_time" /></div> : null}
        </div>
      ) : null}
      {suggestion ? <SuggestionCard key={suggestion.seen} suggestion={suggestion} onAnswered={(answer) => { const time = suggestion.id.split(':').pop(); if (answer !== 'no' && draft.preferTime !== undefined && time) setValue({ ...draft, preferTime: time as DraftTerms['preferTime'] }); }} /> : null}
      {read.rule ? null : <InfoCard title="Repeat this" line="Use these for each new task you post. You still pick and pay each time." testId="instructions.repeat" onPress={() => { keepRepeat('poster', { limit_cents: draft.limit.trim() ? centsOf(draft.limit) : null, priority: draft.priority }, { categories: category ? [category] : [] }); onClose(); router.push(REPEAT_TASKS_PATH); }} />}
    </>
  );
  const back = useReadBack(open && read && negotiating ? JSON.stringify([terms, read.rule]) : null, () => deals.previewForTask(gigId, terms as deals.PosterTerms, read?.rule));
  const save = async () => {
    if (!read || !terms || working) return;
    setWorking(true); setFailure(null); setProblems([]);
    try {
      const shown = negotiating && back.settled ? back.read : null;
      const preview = shown?.card_id && Date.parse(shown.expires_at ?? '') > Date.now() + 60_000 ? shown : await previewAsking(() => deals.previewForTask(gigId, terms, read.rule));
      if (!preview.card_id) { setProblems(preview.problems); return; }
      if (negotiating && !samePermission(back.read, preview)) { back.again(); setFailure('What I may do has changed. Read it once more.'); return; }
      await deals.startDeal(preview.card_id);
      toast.success(preview.ends_line ? `On. ${preview.ends_line}` : 'On.');
      void client.invalidateQueries({ queryKey: COMPARE_KEY });
      void client.invalidateQueries({ queryKey: DEAL_KEY });
      needsYouChanged(client);
      onSaved?.();
      onClose();
    } catch (error) {
      setFailure(reasonOf(error)); setPaused(codeOf(error) === 'PAUSED_ALL');
      // Changed on another device: its terms are the ones to look at.
      if (codeOf(error) === 'DEAL_CHANGED') setRound((n) => n + 1);
    } finally {
      setWorking(false);
    }
  };
  return (
    <DecisionSheet onClose={onClose} opened={open ? {
      kind: 'other', name: read ? 'instructions' : 'loading', body: (id) => (read
        ? <Form id={id} value={draft} onChange={setValue} asked={asked} until={read.until} latest={null} start={`${read.rule ? 'I’ll use the new instructions from now on.' : 'I’ll start now.'}${negotiating && back.read ? ` ${back.read.ends_line}` : ''}`} yes="Use these instructions" no={read.rule ? 'Leave it as it is' : 'Keep it manual'}
            working={working} onYes={() => { void save(); }} onNo={onClose} problems={problems} failure={failure} paused={paused} offline={offline}
            levels={negotiation ? read.levels : null} permission={back.read} reading={negotiating && !back.settled} typical={back.read?.typical?.line} more={beneath}
            unread={back.error ? { words: isRefusal(back.error) ? reasonOf(back.error) : NOT_LOADED, again: back.again, full: codeOf(back.error) === 'DEAL_LIMIT' } : null} />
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

