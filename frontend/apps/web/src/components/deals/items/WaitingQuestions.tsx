'use client';

import { InfoCard } from '../parts';
import { askPath } from './paths';
import { useQuestions } from './QuestionsPage';

/** On the seller's own listing: what people want to know. How many, never who. */
export function WaitingQuestions({ listingId }: { listingId: string }) {
  const waiting = useQuestions(listingId, true).data?.questions ?? [];
  if (!waiting.length) return null;
  return <div className="mb-6 space-y-2.5" data-testid="item.waiting">{waiting.map((one) => <InfoCard key={one.key} title={one.question} line={one.count_line} href={askPath(listingId, one.key)} testId={`item.waiting.${one.key}`} />)}</div>;
}
