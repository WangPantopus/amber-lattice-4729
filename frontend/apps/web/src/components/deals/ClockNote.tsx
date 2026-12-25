import { Note } from './parts';
import { otherClock } from './times';

/** Every time on these pages is the task's own. Said where the reader's clock is another one. */
export default function ClockNote({ zone, at }: { zone: string | null | undefined; at?: Date }) {
  const clock = otherClock(zone, at ?? new Date());
  return clock ? <Note testId="clock">Times are at the task: {clock}.</Note> : null;
}
