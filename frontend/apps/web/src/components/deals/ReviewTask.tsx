'use client';

// "Review task" (screen 13): what everyone will see, apart from what only the poster sees. "Post task" is the first time
// anything is published. And right after it, the instructions are turned on, or the poster is told they weren't.

import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { deals } from '@pantopus/api';
import BusinessesMayAnswer from '@/components/gigs/BusinessesMayAnswer';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import Link from '@/components/takenCareOf/OnlineLink';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { FILLED_BUTTON, QUIET_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { TAKEN_CARE_OF_PATH } from '@/lib/takenCareOf';
import { previewAsking } from './adult';
import { TaskInstructions, nextPage } from './Instructions';
import type { Asked } from './JobIncludes';
import { levelOf } from './negotiate';
import { Caption, InfoCard, Lines, Note, SheetButtons } from './parts';
import { codeOf, isRefusal, reasonOf } from './words';

export interface PublicTask {
  title: string;
  /** "Sat · 9 AM–noon · about 1 hour · your area" */
  line: string;
  words: string;
  /** "Get bids", "$40", "Need now · $40". */
  price: string;
  /** For Need now: what is held, and on which card. */
  hold: string | null;
  /** What the job includes, as everyone reads it. null: this kind of job has no list. */
  includes: string[] | null;
  /** Anything else that goes out ("3 photos", "Deadline: Jan 9"). */
  more: { label: string; value: string }[];
}

const POLICIES: Record<string, string> = {
  flexible: 'Flexible: free any time before work starts', standard: 'Standard: free within 1 hour of accepting, 5% after', strict: 'Strict: free within 10 minutes of accepting, 10% after',
};
/** What else goes out with a task, in the composer's own words. */
export const alsoPublic = ({ category, tags = [], policy, urgent = false, items = [] }: { category: string; tags?: string[]; policy?: string | null; urgent?: boolean; items?: string[] }): { label: string; value: string }[] => [
  { label: 'Category', value: category || 'General' },
  ...(urgent ? [{ label: 'Marked', value: 'Urgent' }] : []),
  ...(tags.length ? [{ label: 'Tags', value: tags.join(', ') }] : []),
  ...(items.length ? [{ label: 'Items', value: items.join(', ') }] : []),
  ...(policy ? [{ label: 'If it’s cancelled', value: POLICIES[policy] ?? policy }] : []),
];

export default function ReviewTask({ open, onClose, task, mine, level = 'assist', onPost, onSaveDraft, posting, failure }: {
  open: boolean; onClose: () => void; task: PublicTask;
  /** The private instructions; null: none. undefined: this way of posting has none to give. */
  mine: { label: string; value: string }[] | null | undefined;
  /** How far Pantopus may go. */
  level?: deals.Level;
  onPost: () => void; onSaveDraft: () => void; posting: boolean; failure: string | null;
}) {
  const [all, setAll] = useState(false);
  const count = task.includes?.length ?? 0;
  return (
    <DecisionSheet onClose={posting ? () => { /* it is on its way */ } : onClose} opened={open ? {
      kind: 'other', name: 'review', body: (id) => (
        <div className="space-y-3" data-testid="reviewTask">
          <h2 id={id} tabIndex={-1} className="pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">Review task</h2>
          <Caption>Everyone sees this</Caption>
          <div className="rounded-xl border border-app-border bg-app-surface px-3.5 py-3" data-testid="reviewTask.public">
            <p className="break-words text-[16px] font-bold leading-6 text-app-text">{task.title}</p>
            {task.line ? <p className="break-words text-[14px] leading-5 text-app-text-secondary">{task.line}</p> : null}
            {task.words ? <p className="mt-2 max-h-40 overflow-y-auto whitespace-pre-line break-words text-[15px] leading-6 text-app-text">{task.words}</p> : null}
          </div>
          <Lines rows={[
            { label: 'Price', value: task.price },
            ...task.more,
            ...(task.includes ? [count ? { label: 'Included', value: `${count} ${count === 1 ? 'thing' : 'things'}`, onPress: () => setAll(!all), expanded: all, testId: 'reviewTask.included' } : { label: 'Included', value: 'Nothing in particular' }] : []),
          ]} />
          {all && count ? <ul className="list-disc space-y-1 pl-8 text-[15px] leading-6 text-app-text">{task.includes?.map((row) => <li key={row}>{row}</li>)}</ul> : null}
          {task.hold ? <Note testId="reviewTask.hold">{task.hold}</Note> : null}
          {mine !== undefined ? (
            <>
              <div className="pt-1"><Caption>Only you see this</Caption></div>
              {mine ? (
                <div className="space-y-2.5" data-testid="reviewTask.private">
                  <InfoCard title={levelOf(level).title} line={levelOf(level).line} />
                  <Lines rows={mine} />
                </div>
              ) : <InfoCard tone="plain" title="Nothing" line="You didn’t give Pantopus instructions. You look through the answers yourself." testId="reviewTask.private" />}
            </>
          ) : null}
          <Note>Nothing is posted until you tap Post task. Helpers see your area, never your address, until you pick one.</Note>
          <BusinessesMayAnswer />
          <SheetButtons>
            {failure ? <InfoCard tone="warn" title={failure} status testId="reviewTask.failure" /> : null}
            <button type="button" onClick={onPost} disabled={posting} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="reviewTask.post">{posting ? 'Posting…' : 'Post task'}</button>
            <button type="button" onClick={onSaveDraft} disabled={posting} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="reviewTask.saveDraft">Save draft</button>
          </SheetButtons>
        </div>
      ),
    } : null} />
  );
}

type Starting = { gigId: string; terms: deals.PosterTerms; state: 'working' | 'on' | 'failed'; why: string | null; /** Everything is paused: nothing can start before it is resumed. */ paused?: boolean; /** Whether it may also book is asked on a page of its own, in the place of the task's. */ next?: string | null };

/** Turns on what the poster chose, once the task is up. The task stands whatever comes of it. */
export function useStartAfterPosting() {
  const client = useQueryClient();
  const [now, setNow] = useState<Starting | null>(null);
  /** The page that comes next, for whoever goes on right after `start`. */
  const next = useRef<string | null>(null);
  /** `maybeOn`: the task was there already, so its instructions may be too. They are never given twice. */
  const start = useCallback(async (gigId: string, terms: deals.PosterTerms, maybeOn = false): Promise<boolean> => {
    next.current = null;
    setNow({ gigId, terms, state: 'working', why: null });
    try {
      if (maybeOn && (await deals.previewForTask(gigId, {})).rule_id) { setNow(null); return true; }
      const preview = await previewAsking(() => deals.previewForTask(gigId, terms));
      if (!preview.card_id) { setNow({ gigId, terms, state: 'failed', why: preview.problems[0]?.line ?? null }); return false; }
      const saved = await deals.startDeal(preview.card_id);
      next.current = nextPage(saved.id, gigId, preview.levels);
      setNow({ gigId, terms, state: 'on', why: preview.ends_line, next: next.current });
      needsYouChanged(client);
      return true;
    } catch (error) {
      setNow({ gigId, terms, state: 'failed', why: isRefusal(error) ? reasonOf(error) : null, paused: codeOf(error) === 'PAUSED_ALL' });
      return false;
    }
  }, [client]);
  return { starting: now, start, next };
}

/** After "Post task": what became of the instructions, and the way to the task. */
export function StartingCard({ starting, category, asked, onRetry, onOpenTask }: { starting: Starting; category: string | null; asked: Asked[]; onRetry: () => void; onOpenTask: () => void }) {
  const [changing, setChanging] = useState(false);
  if (starting.state !== 'failed') {
    return <InfoCard title={starting.state === 'on' ? (starting.terms.level === 'negotiate' ? 'I’ll compare bids and negotiate as they come in.' : 'I’ll compare them as they come in.') : 'Saving your instructions…'} line={starting.state === 'on' ? `${starting.why ?? ''} You pick and pay.`.trim() : 'Your task is posted.'} status testId="starting" />;
  }
  // With a reason, the same instructions would be refused again: they are changed instead.
  return (
    <><InfoCard tone="warn" title="Your task is posted. I couldn’t save your instructions." line={starting.why} status testId="starting">
      <span className="mt-3 flex flex-wrap gap-2.5">
        {starting.paused ? <Link href={TAKEN_CARE_OF_PATH} className={`flex-1 basis-32 text-center ${FILLED_BUTTON}`} data-testid="starting.resume">Open Taken care of</Link>
          : <button type="button" onClick={starting.why ? () => setChanging(true) : onRetry} className={`flex-1 basis-32 ${FILLED_BUTTON}`} data-testid="starting.again">{starting.why ? 'Change them' : 'Try again'}</button>}
        <button type="button" onClick={onOpenTask} className={`flex-1 basis-32 ${QUIET_BUTTON}`}>See your task</button>
      </span>
    </InfoCard>
    <TaskInstructions gigId={starting.gigId} category={category} asked={asked} open={changing} start={starting.terms} onClose={() => setChanging(false)} onSaved={onOpenTask} /></>
  );
}

/** Saving over a draft this page hasn't opened: there is one place for it. */
export const mayReplaceDraft = (): Promise<boolean> => askFirst({ title: 'Replace your saved draft?', description: 'This device keeps one draft here. The one that is there now goes.', confirmLabel: 'Replace it', cancelLabel: 'Not now', variant: 'destructive' });

/** A draft kept on this device, offered when the composer opens. */
export function DraftOffer({ title, savedAt, tried = false, onOpen, onDelete }: { title: string; savedAt: number; /** It went out once, and no answer came. */ tried?: boolean; onOpen: () => void; onDelete: () => void }) {
  const at = new Date(savedAt).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return (
    <InfoCard tone="plain" title={`Your draft: ${title || 'a task'}`} line={`Saved ${at}, on this device. ${tried ? 'We couldn’t confirm whether it was posted.' : 'It isn’t posted.'}`} testId="draftOffer">
      <span className="mt-3 flex flex-wrap gap-2.5">
        <button type="button" onClick={onOpen} className={`flex-1 basis-32 ${FILLED_BUTTON}`}>Go on with it</button>
        <button type="button" onClick={() => { void askFirst({ title: 'Delete this draft?', description: 'It can’t be brought back.', confirmLabel: 'Delete draft', cancelLabel: 'Keep it', variant: 'destructive' }).then((yes) => { if (yes) onDelete(); }); }} className={`flex-1 basis-32 ${QUIET_BUTTON}`}>Delete draft</button>
      </span>
    </InfoCard>
  );
}
