// The repeat visits a quote's note offers, read back after the job is done. It is what the business offered then, never
// an agreement: another visit takes a new quote, which the customer accepts like any other.

export const CADENCES = ['Weekly', 'Every two weeks', 'Every four weeks', 'Monthly'];
export const FIRST_VISIT = 'The quoted total covers the first visit only.';
export const NEXT_VISIT = 'The quoted total covers this visit only.';
const REPEATS = new RegExp(`^Optional repeats — (${CADENCES.join('|')}), (?:(\\$[\\d,.]+) total per visit|price pending a separate quote)\\. Each visit needs separate approval and an available time\\.$`);

export interface RepeatOffer {
  cadence: string;
  /** "$140.00", tax included; null when the price was left for a separate quote. */
  price: string | null;
}

/** Null for a note with no repeat visits in it, or with those words changed by hand. */
export function repeatOffer(note: string | null | undefined): RepeatOffer | null {
  const lines = (note || '').split('\n\n')[0].split('\n');
  if (lines[0] !== FIRST_VISIT && lines[0] !== NEXT_VISIT) return null;
  const found = lines.map((line) => REPEATS.exec(line)).find(Boolean);
  return found ? { cadence: found[1], price: found[2] ?? null } : null;
}

/** The same terms for the next visit's own quote, without what was only for the first. */
export function nextVisitNote(note: string): string {
  const [head, ...more] = note.split('\n\n');
  const lines = head.split('\n').slice(1).filter((line) => !line.startsWith('First visit only — ') && line !== 'Time to be agreed.');
  return [[NEXT_VISIT, ...lines].join('\n'), ...more].join('\n\n');
}
