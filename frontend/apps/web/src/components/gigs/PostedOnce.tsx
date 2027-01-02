'use client';

// One form is one task. Each form has an id of its own (`client_request_id`), kept with its draft and sent with every try, so a task
// whose answer got lost can be sent again, also hours later: the server then answers with the task that is there.

import type { AlreadyPosted as Said } from '@pantopus/types';
import { InfoCard } from '@/components/deals/parts';
import Link from '@/components/takenCareOf/OnlineLink';
import { FILLED_BUTTON, QUIET_BUTTON } from '@/components/takenCareOf/parts';

/** `tried`: it went out once and no answer came, so the task may be there. Kept in the draft too. */
export interface FormTry { requestId: string; tried: boolean }
export const newForm = (): FormTry => ({ requestId: crypto.randomUUID(), tried: false });
/** The form a draft was saved from. One from before drafts had an id gets the page's own. */
export const formOf = (draft: Partial<FormTry>, page: FormTry): FormTry => ({ requestId: draft.requestId ?? page.requestId, tried: draft.tried === true });

/** No answer came: the form is still here, and the same one can go out again. */
export function NotConfirmed({ busy, onAgain, onBack, onMine }: { busy: boolean; onAgain: () => void; onBack?: () => void; onMine: () => void }) {
  return (
    <InfoCard tone="warn" title="We couldn’t confirm your post" line="Your task may already be there. Try again, or look in My tasks first." status testId="post.notConfirmed">
      <span className="mt-3 flex flex-wrap gap-2.5">
        <button type="button" onClick={onAgain} disabled={busy} className={`flex-1 basis-32 ${FILLED_BUTTON}`} data-testid="post.again">{busy ? 'Trying again…' : 'Try again'}</button>
        {onBack ? <button type="button" onClick={onBack} disabled={busy} className={`flex-1 basis-32 ${QUIET_BUTTON}`}>Back to the task</button> : null}
        <button type="button" onClick={onMine} disabled={busy} className={`flex-1 basis-32 ${QUIET_BUTTON}`}>Go to My tasks</button>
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
