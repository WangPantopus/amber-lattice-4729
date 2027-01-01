import { Note } from './parts';
import { otherClock } from './times';

/** Every time on these pages is on the clock at the task, or `where` an item is. Said where the reader's clock is another one. */
export default function ClockNote({ zone, at, where = 'at the task' }: { zone: string | null | undefined; at?: Date; where?: string }) {
  const clock = otherClock(zone, at ?? new Date());
  return clock ? <Note testId="clock">Times are {where}: {clock}.</Note> : null;
}
