import type { dealLearning } from '@pantopus/api';
import { Row, RowList } from '@/components/takenCareOf/parts';
import { webPathForAppLink } from '@/lib/appLinks';
import { Caption } from '../parts';

/** What a change of what is remembered did to searches that rested on it. Nothing bought, booked or paid is ever in it. */
export default function TouchedList({ touched }: { touched: dealLearning.Touched[] }) {
  return <><Caption>What it touched</Caption><div data-testid="touched"><RowList>{touched.map((one) => <Row key={one.deal_id} title={one.title} line={one.line} href={webPathForAppLink(one.link)} />)}</RowList></div></>;
}
