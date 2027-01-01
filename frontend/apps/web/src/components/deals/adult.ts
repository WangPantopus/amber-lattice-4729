import type { deals } from '@pantopus/api';
import { askingAdult } from '@/lib/askingAdult';

const NEEDED = 'ADULT_CONFIRM_NEEDED';

/** A preview that says the person hasn't confirmed they're 18: asked once, as before a bid, then read again. "Not now" leaves it as a problem to read. */
export async function previewAsking<T extends { problems: deals.DealProblem[] }>(read: () => Promise<T>): Promise<T> {
  let last: T | null = null;
  try {
    return await askingAdult(async () => {
      last = await read();
      const adult = last.problems.find((problem) => problem.code === NEEDED);
      if (adult) throw Object.assign(new Error(adult.line), { code: NEEDED });
      return last;
    });
  } catch (error) {
    if (last && (error as { code?: string }).code === NEEDED) return last;
    throw error;
  }
}
