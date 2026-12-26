import type { dealLearning } from '@pantopus/api';
import { Row, RowList } from '@/components/takenCareOf/parts';
import { webPathForAppLink } from '@/lib/appLinks';
import { Caption, InfoCard } from '../parts';

/** This change paused it, so it waits to be read again. One that was paused before only lost what was forgotten. */
const waits = (one: dealLearning.Touched) => one.line.startsWith('Paused.');

/** What a change of what is remembered did to searches that rested on it: what waits to be read again first. Nothing bought, booked or paid is ever in it. */
export default function TouchedList({ touched }: { touched: dealLearning.Touched[] }) {
  const goesOn = touched.filter((one) => !waits(one));
  return (
    <section aria-label="What it touched" className="space-y-2.5" data-testid="touched">
      <Caption>What it touched</Caption>
      {touched.filter(waits).map((one) => <InfoCard key={one.deal_id} tone="warn" title={one.title} line={one.line} href={webPathForAppLink(one.link)} testId="touched.waits" />)}
      {goesOn.length ? <RowList>{goesOn.map((one) => <Row key={one.deal_id} title={one.title} line={one.line} href={webPathForAppLink(one.link)} />)}</RowList> : null}
    </section>
  );
}
