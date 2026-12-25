'use client';

// "Let Pantopus handle it" (screen 12): the one sheet for what it may do for a poster, the private limit, what must be
// included, until when, and what matters most. In a composer it only fills the draft; for a posted task it reads the terms
// back from the server and turns on exactly those (contract, section 8). A limit is only ever sent to that route.

import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { deals } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import { FILLED_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { toast } from '@/components/ui/toast-store';
import { previewAsking } from './adult';
import type { Asked } from './JobIncludes';
import { COMPARE_KEY, DEAL_KEY } from './keys';
import { Choice, FIELD, FIELDS, FieldRow, InfoCard, Note, Segments, SheetButtons, centsOf, numberWord } from './parts';
import { fromField, momentText, toField } from './times';
import { NOT_LOADED, OFFLINE_NOT_SENT, PROMISE, codeOf, reasonOf } from './words';

export const PRIORITIES: { value: deals.Priority; label: string }[] = [
  { value: 'best_value', label: 'Best value' }, { value: 'lowest_cost', label: 'Lowest cost' }, { value: 'soonest', label: 'Soonest' },
];

/** What a draft keeps until the task is posted. `until` null: the time filled in by itself. */
export interface DraftTerms { limit: string; mustNot: string[]; until: string | null; priority: deals.Priority }
export const NO_TERMS: DraftTerms = { limit: '', mustNot: [], until: null, priority: 'best_value' };

/** As they go to the server, with the time that was on the screen. */
export const termsFor = (draft: DraftTerms, asked: Asked[], until: Date): deals.PosterTerms => ({
  level: 'assist', limit_cents: draft.limit.trim() ? centsOf(draft.limit) : null, must: asked.map((item) => item.key).filter((key) => !draft.mustNot.includes(key)),
  must_all: !asked.some((item) => draft.mustNot.includes(item.key)),
  until: (fromField(draft.until ?? '') ?? until).toISOString(), priority: draft.priority,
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
}

function Form({ id, value, onChange, asked, until, latest, start, yes, no, working, onYes, onNo, problems, failure, offline = false }: FormProps) {
  const [open, setOpen] = useState(false);
  const limitWrong = !!value.limit.trim() && (centsOf(value.limit) === null || (centsOf(value.limit) as number) % 100 !== 0);
  const at = fromField(value.until ?? '') ?? until;
  const untilWrong = at.getTime() <= Date.now() ? 'That time has passed. Choose a later one.' : latest && at > latest ? `Choose a time before ${momentText(latest).replace(' · ', ' at ')}.` : null;
  const said = (field: string) => problems.find((problem) => problem.field === field)?.line;
  const general = problems.filter((problem) => !['limit_cents', 'must', 'until'].includes(problem.field ?? ''));
  return (
    <div className="space-y-4" data-testid="instructions">
      <div>
        <p className="pr-10 text-[14px] font-semibold text-app-text-secondary">Let Pantopus handle it</p>
        <h2 id={id} tabIndex={-1} className="break-words text-[21px] font-bold leading-7 text-app-text outline-none">What can I do for you?</h2>
      </div>
      <Choice type="radio" name={`${id}-level`} on title="Assist me" line="Compare bids and draft replies." onChange={() => { /* the one choice there is */ }} />
      <div className={FIELDS}>
        <FieldRow label="Total limit, with fees" hint={limitWrong ? 'Use whole dollars, above $0.' : said('limit_cents')}>
          {(field) => (
            <span className="flex items-center gap-1.5"><span aria-hidden className="text-[16px] font-semibold text-app-text-secondary">$</span>
              <input id={field} inputMode="numeric" autoComplete="off" placeholder="None" value={value.limit} aria-invalid={limitWrong} onChange={(event) => onChange({ ...value, limit: event.target.value.replace(/[^\d.,]/g, '').slice(0, 9) })} className={`w-24 text-right ${FIELD}`} data-testid="instructions.limit" /></span>
          )}
        </FieldRow>
        {asked.length ? (
          <div>
            <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-[60px] w-full flex-wrap items-center justify-between gap-x-4 gap-y-0.5 px-3.5 py-2 text-left transition hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-500" data-testid="instructions.must">
              <span className="text-[15px] text-app-text">Must include</span>
              <span className="flex items-center gap-1 text-right text-[15px] font-semibold text-app-text">{mustText(value, asked)}<ChevronRight aria-hidden className={`h-4 w-4 shrink-0 text-app-text-muted ${open ? 'rotate-90' : ''}`} strokeWidth={2.25} /></span>
            </button>
            {open ? (
              <div className="space-y-2 px-3 pb-3">
                {asked.map((item) => <Choice key={item.key} on={!value.mustNot.includes(item.key)} title={item.label} onChange={(on) => onChange({ ...value, mustNot: on ? value.mustNot.filter((key) => key !== item.key) : [...value.mustNot, item.key] })} testId={`instructions.must.${item.key}`} />)}
              </div>
            ) : null}
          </div>
        ) : null}
        <FieldRow label="Compare until" hint={untilWrong ?? said('until')}>
          {(field) => <input id={field} type="datetime-local" value={value.until ?? toField(until)} max={toField(latest)} aria-invalid={!!untilWrong} onChange={(event) => onChange({ ...value, until: event.target.value || null })} className={`max-w-full ${FIELD}`} data-testid="instructions.until" />}
        </FieldRow>
      </div>
      <Segments label="What matters most" options={PRIORITIES} value={value.priority} onChange={(priority) => onChange({ ...value, priority })} testId="instructions.priority" />
      <Note>Only you see this limit. Helpers see the task and the time window.</Note>
      <InfoCard title="You’ll pick and pay." line={start} />
      <Note>{PROMISE}</Note>
      {general.map((problem) => <InfoCard key={problem.line} tone="warn" title={problem.line} status />)}
      {failure ? <InfoCard tone="warn" title={failure} status testId="instructions.failure" /> : null}
      {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
      <SheetButtons>
        <button type="button" onClick={onYes} disabled={working || offline || limitWrong || !!untilWrong} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="instructions.use">{working ? 'Saving…' : yes}</button>
        <button type="button" onClick={onNo} disabled={working} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="instructions.manual">{no}</button>
      </SheetButtons>
    </div>
  );
}

/** In a composer: the choices stay with the draft, and nothing starts. */
export function DraftInstructions({ open, onClose, value, onUse, onManual, asked, until, latest }: {
  open: boolean; onClose: () => void; value: DraftTerms | null; onUse: (next: DraftTerms) => void; onManual: () => void; asked: Asked[]; until: Date; latest: Date | null;
}) {
  const [now, setNow] = useState<DraftTerms>(value ?? NO_TERMS);
  useEffect(() => { if (open) setNow(value ?? NO_TERMS); }, [open, value]);
  return (
    <DecisionSheet onClose={onClose} opened={open ? {
      kind: 'other', name: 'instructions', body: (id) => (
        <Form id={id} value={now} onChange={setNow} asked={asked} until={until} latest={latest} start="I’ll start when you post the task." yes="Use these instructions" no="Keep it manual"
          working={false} onYes={() => onUse(now)} onNo={onManual} problems={[]} failure={null} />
      ),
    } : null} />
  );
}

/** For a task that is posted: read back by the server, then turned on or changed as it was shown. `rule`: the one being changed. */
export function TaskInstructions({ gigId, category = null, asked: rows, open, onClose, onSaved, rule = null, start = null }: { gigId: string; /** What they had chosen already, when it couldn't be saved: it opens with that, the limit too. */ start?: deals.PosterTerms | null; /** For the short names of what it includes. */ category?: string | null; asked: Asked[]; open: boolean; onClose: () => void; onSaved?: () => void; rule?: { id: string; revision: number } | null }) {
  const client = useQueryClient();
  const offline = !useOnlineStatus().isOnline;
  const [read, setRead] = useState<{ until: Date; rule: { id: string; revision: number } | null } | null>(null);
  const [value, setValue] = useState<DraftTerms>(NO_TERMS);
  const [problems, setProblems] = useState<deals.DealProblem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [lost, setLost] = useState(false);
  const [working, setWorking] = useState(false);
  const [round, setRound] = useState(0);
  const [short, setShort] = useState<Record<string, Pick<Asked, 'short' | 'core'>>>({});
  const asked = rows.map((row) => ({ ...row, ...short[row.key] }));
  const latestAsked = useRef(asked);
  useEffect(() => { latestAsked.current = asked; });
  const ruleId = rule?.id ?? null;
  useEffect(() => {
    if (!open) return undefined;
    let current = true;
    setRead(null); setLost(false); setProblems([]); setFailure(null);
    // The server's own defaults, or what runs now.
    if (category) deals.getJobList(category).then((list) => { if (current) setShort(Object.fromEntries(list.items.map((item) => [item.key, { short: item.short, core: item.core }]))); }, () => { /* the long names do */ });
    (async () => {
      const first = ruleId ? null : await deals.previewForTask(gigId, {});
      const running = ruleId ?? first?.rule_id ?? null;
      const now = running ? await deals.getDeal(running) : null;
      const terms = now?.terms ?? (start && first ? { ...first.terms, ...start } : first?.terms);
      if (!current || !terms) return;
      const keys = latestAsked.current.map((item) => item.key);
      setValue({ limit: terms.limit_cents ? String(terms.limit_cents / 100) : '', mustNot: terms.must && !terms.must_all ? keys.filter((key) => !terms.must?.includes(key)) : [], until: now || start ? toField(terms.until) : null, priority: terms.priority });
      setProblems((first?.problems ?? []).filter((problem) => problem.code !== 'ADULT_CONFIRM_NEEDED'));
      setRead({ until: new Date(terms.until ?? Date.now()), rule: now ? { id: now.id, revision: now.revision } : null });
    })().catch((error) => {
      if (!current) return;
      if (codeOf(error) === 'DEALS_OFF') { void client.invalidateQueries({ queryKey: ['featureFlag', 'deal_agent'] }); onClose(); } else setLost(true);
    });
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, gigId, ruleId, round, category]);

  const save = async () => {
    if (!read || working) return;
    setWorking(true); setFailure(null); setProblems([]);
    try {
      const preview = await previewAsking(() => deals.previewForTask(gigId, termsFor(value, asked, read.until), read.rule));
      if (!preview.card_id) { setProblems(preview.problems); return; }
      await deals.startDeal(preview.card_id);
      toast.success(preview.ends_line ? `On. ${preview.ends_line}` : 'On.');
      void client.invalidateQueries({ queryKey: COMPARE_KEY });
      void client.invalidateQueries({ queryKey: DEAL_KEY });
      needsYouChanged(client);
      onSaved?.();
      onClose();
    } catch (error) {
      setFailure(reasonOf(error));
      // Changed on another device: its terms are the ones to look at.
      if (codeOf(error) === 'DEAL_CHANGED') setRound((n) => n + 1);
    } finally {
      setWorking(false);
    }
  };
  return (
    <DecisionSheet onClose={onClose} opened={open ? {
      kind: 'other', name: read ? 'instructions' : 'loading', body: (id) => (read
        ? <Form id={id} value={value} onChange={setValue} asked={asked} until={read.until} latest={null} start={read.rule ? 'I’ll use the new instructions from now on.' : 'I’ll start now.'} yes="Use these instructions" no={read.rule ? 'Leave it as it is' : 'Keep it manual'}
            working={working} onYes={() => { void save(); }} onNo={onClose} problems={problems} failure={failure} offline={offline} />
        : (
          <div className="space-y-4 py-2">
            <h2 id={id} tabIndex={-1} className="pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">Let Pantopus handle it</h2>
            {lost ? <InfoCard tone="plain" title={NOT_LOADED} status><button type="button" onClick={() => setRound((n) => n + 1)} className={TEXT_BUTTON}>Try again</button></InfoCard>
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

