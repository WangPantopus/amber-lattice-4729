'use client';

import type { deals } from '@pantopus/api';
import { Row, RowList } from '@/components/takenCareOf/parts';
import Badge from './Badge';
import { Caption } from './parts';
import { talkPath } from './paths';
import { Face } from './TalkView';

/** The discussions one instruction speaks in. A helper reads which task each is about. */
export default function DealTalks({ talks, helper }: { talks: deals.TalkItem[]; helper: boolean }) {
  return (
    <section aria-label="For discussion" className="space-y-2.5" data-testid="deal.talks">
      <Caption>For discussion</Caption>
      <RowList>
        {talks.map((talk) => <Row key={talk.id} lead={<Face person={talk.with} size={40} />} title={helper && talk.title ? `${talk.title} · ${talk.with.name}` : talk.with.name} href={talkPath(talk.gig_id, talk.id)} testId="deal.talk"
          line={<><span className="font-semibold text-app-text">{talk.line}</span><br />{talk.status_line}<Badge badge={talk.badge} className="mt-1 !flex" /></>} />)}
      </RowList>
    </section>
  );
}
