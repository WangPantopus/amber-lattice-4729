'use client';

// One form is one task. Each form has an id of its own (`client_request_id`), kept with its draft and sent with every try. When an answer
// gets lost, the server is asked whether the task arrived. The website can be newer than the server: one that doesn't keep the ids
// would post a second task, so "Try again" stands only after a server that does has answered.

import * as api from '@pantopus/api';
import type { AlreadyPosted as Said } from '@pantopus/types';
import { InfoCard } from '@/components/deals/parts';
import { statusOf } from '@/components/deals/words';
import Link from '@/components/takenCareOf/OnlineLink';
import { FILLED_BUTTON, QUIET_BUTTON } from '@/components/takenCareOf/parts';

/**
 * `safe`: a server that keeps the ids has answered for this form, so the same one again is the same task. `never`: the server that may have
 * taken it dropped the id, and no later one can tell. Without either it isn't known yet, and can be asked.
 */
export type Known = 'safe' | 'never';
/** `tried`: it went out once and no answer came, so the task may be there. All of it is kept in the draft too. */
export interface FormTry { requestId: string; tried: boolean; known?: Known }
export interface Found { gig: { id: string; status: string }; already_posted: Said }
export const newForm = (): FormTry => ({ requestId: crypto.randomUUID(), tried: false });
/** The form a draft was saved from. One from before drafts had an id gets the page's own. */
export const formOf = (draft: Partial<FormTry>, page: FormTry): FormTry => ({ requestId: draft.requestId ?? page.requestId, tried: draft.tried === true, known: draft.known });
/** It may be there already, and the server would say so: it goes out again even when its day has passed. */
export const sameAgain = (form: FormTry): boolean => form.tried && form.known === 'safe';
/** Before this one goes out again, the server has to be asked. */
export const mustAsk = (form: FormTry): boolean => form.tried && !form.known;

/** Did it arrive? `found` is the task that is there. Only a clear answer makes it `safe`; `never` stays. */
export async function askPosted(form: FormTry): Promise<{ found: Found | null; known?: Known }> {
  const never = form.known === 'never' ? form.known : undefined;
  try {
    const answer = await api.gigs.wasPosted(form.requestId);
    if (answer?.posted === true && answer.gig?.id && answer.already_posted) return { found: answer, known: never };
    return { found: null, known: never ?? (answer?.posted === false ? 'safe' : undefined) };
  } catch (error) {
    return { found: null, known: never ?? (statusOf(error) === 404 ? 'never' : undefined) };
  }
}

/** What is said of it, the same in the window. */
export const lostLine = (known?: Known): string => (known === 'safe' ? 'It hasn’t arrived so far. Try again: it’s only posted once.' : 'Check My tasks before posting again. Your task may already be there.');

/** No answer came: the form is still here. */
export function NotConfirmed({ known, busy, onAgain, onCheck, onBack, onMine }: { known?: Known; busy: boolean; onAgain: () => void; onCheck: () => void; onBack?: () => void; onMine: () => void }) {
  return (
    <InfoCard tone="warn" title="We couldn’t confirm your post" line={lostLine(known)} status testId="post.notConfirmed">
      <span className="mt-3 flex flex-wrap gap-2.5">
        {known === 'safe' ? <button type="button" onClick={onAgain} disabled={busy} className={`flex-1 basis-32 ${FILLED_BUTTON}`} data-testid="post.again">{busy ? 'Trying again…' : 'Try again'}</button> : null}
        <button type="button" onClick={onMine} disabled={busy} className={`flex-1 basis-32 ${known === 'safe' ? QUIET_BUTTON : FILLED_BUTTON}`}>Go to My tasks</button>
        {known ? null : <button type="button" onClick={onCheck} disabled={busy} className={`flex-1 basis-32 ${QUIET_BUTTON}`} data-testid="post.check">{busy ? 'Checking…' : 'Check again'}</button>}
        {onBack ? <button type="button" onClick={onBack} disabled={busy} className={`flex-1 basis-32 ${QUIET_BUTTON}`}>Back to the task</button> : null}
      </span>
    </InfoCard>
  );
}

/** The same form again: nothing new was posted, in the server's words, and the way to the task that is there. */
export function AlreadyPosted({ gigId, said }: { gigId: string; said: Said }) {
  const task = `/app/gigs/${encodeURIComponent(gigId)}`;
  return (
    <InfoCard title="Already posted" line={said.notice} status testId="post.already">
      <span className="mt-3 flex flex-wrap gap-2.5">
        {said.can_edit ? <Link href={`${task}/edit`} className={`flex-1 basis-32 text-center ${FILLED_BUTTON}`}>Edit task</Link> : null}
        <Link href={task} className={`flex-1 basis-32 text-center ${said.can_edit ? QUIET_BUTTON : FILLED_BUTTON}`}>View task</Link>
      </span>
    </InfoCard>
  );
}
