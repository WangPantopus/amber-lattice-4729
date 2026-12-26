'use client';

// The page of something that repeats (drawing 70; contract 10, section 8): its clock and caps, what runs now, what each one asks for
// and what it did. What it started has pages of its own.

import type { dealLearning, deals } from '@pantopus/api';
import AgeLine from '@/components/takenCareOf/AgeLine';
import Link from '@/components/takenCareOf/OnlineLink';
import { DANGER_BUTTON, Row, RowList, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { webPathForAppLink } from '@/lib/appLinks';
import { TAKEN_CARE_OF_PATH } from '@/lib/takenCareOf';
import DealControls from '../DealControls';
import { Caption, Lines, Note } from '../parts';
import Trail from '../Trail';

export interface Repeating {
  id: string; role: 'buyer' | 'helper' | 'poster'; repeats: true; state: string; revision: number; title: string; status_line: string; line: string; often: string; promise: string | null;
  rows: { label: string; value: string }[]; summary: { label: string; value: string }[]; now: { deal_id: string; state: string; link: string; ends_line: string }[]; controls: deals.DealControl[]; history: { at: string; day: string; line: string }[];
  terms: Record<string, unknown> & { repeat: dealLearning.RepeatTerms; zone?: string };
}
const PAUSED = { buyer: 'The search it started', helper: 'The search it started', poster: 'A task it is about' } as const;
const RUNNING = { buyer: 'The search running now', helper: 'The search running now', poster: 'A task it is on now' } as const;

export default function RepeatView({ deal, titled, busy, readAt, updating, onGone, onForget, forgetting }: { deal: Repeating; titled: boolean; busy: boolean; readAt: number; updating: boolean; onGone: () => void; onForget: (() => void) | null; forgetting: { label: string } | null }) {
  const withAll = deal.state === 'paused' && !deal.controls.some((control) => control.kind === 'repeat_resume');
  const running = deal.now.some((one) => one.state === 'on');
  return (
    <div className="space-y-4" data-testid="deal" data-repeats data-role={deal.role}>
      <AgeLine readAt={readAt} updating={updating} />
      <div>
        <p className="text-[13px] font-bold uppercase tracking-wide text-app-text-secondary" data-testid="deal.status">{deal.status_line}</p>
        {titled ? null : <h2 className="break-words text-[22px] font-bold leading-8 text-app-text">{deal.title}</h2>}
        <p className="mt-0.5 break-words text-[17px] font-semibold leading-6 text-app-text" data-testid="deal.line">{deal.line}</p>
        <p className="mt-0.5 text-[15px] leading-6 text-app-text-secondary" data-testid="deal.often">{deal.often}</p>
        {withAll ? <Link href={TAKEN_CARE_OF_PATH} className={`-ml-2 ${TEXT_BUTTON}`}>Resume in Taken care of</Link> : null}
      </div>
      {deal.now.length ? <section aria-label={running ? 'Running now' : 'This time'} className="space-y-2.5" data-testid="repeat.now"><Caption>{running ? 'Running now' : 'This time'}</Caption><RowList>{deal.now.map((one) => <Row key={one.deal_id} title={(one as { title?: string }).title ?? (one.state === 'on' ? RUNNING : PAUSED)[deal.role]} line={one.state === 'on' ? one.ends_line : withAll ? 'Paused with everything else' : 'Paused. Open it to go on.'} href={webPathForAppLink(one.link)} />)}</RowList></section> : null}
      <Caption>How it repeats</Caption>
      <Lines rows={deal.rows} testId="repeat.rows" />
      <Caption>What each one asks for</Caption>
      <Lines rows={deal.summary} testId="deal.terms" />
      {deal.promise ? <Note testId="deal.promise">{deal.promise}</Note> : null}
      <div className="flex flex-wrap gap-2.5">
        <DealControls controls={deal.controls} dealId={deal.id} revision={deal.revision} about={deal.title} role={deal.role} skipOpen busy={busy} onGone={onGone} />
        {onForget && forgetting ? <button type="button" onClick={onForget} disabled={busy} className={`flex-1 basis-40 ${DANGER_BUTTON}`} data-testid="deal.delete">{forgetting.label}</button> : null}
      </div>
      <Trail history={deal.history} />
    </div>
  );
}
