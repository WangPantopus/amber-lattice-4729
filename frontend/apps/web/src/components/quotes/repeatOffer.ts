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

const TERM_LINES: [label: string, start: string][] = [
  ['Included', 'Work per visit — '], ['Not included', 'Excluded — '], ['First visit only', 'First visit only — '],
  ['Repeat visits', 'Optional repeats — '], ['Who comes', 'Team — '], ['Moving or canceling', 'Changes and cancellations — '],
];

/**
 * A note's visit terms line by line, in the business's words, so that several quotes read in the same order. `value` is
 * null where the business said nothing. `rest` is whatever else it wrote: the whole note, when it has no visit terms.
 */
export function visitTerms(note: string | null | undefined): { terms: { label: string; value: string | null }[] | null; rest: string } {
  const text = (note || '').trim();
  const [head, ...more] = text.split('\n\n');
  const [covers, ...lines] = head.split('\n');
  if (covers !== FIRST_VISIT && covers !== NEXT_VISIT) return { terms: null, rest: text };
  const used = new Set<string>();
  const terms = TERM_LINES.map(([label, start]) => {
    const line = lines.find((each) => each.startsWith(start));
    if (line) used.add(line);
    return { label, value: line?.slice(start.length).trim() || (label === 'Repeat visits' && lines.includes('No repeats offered.') ? 'None offered' : null) };
  });
  const known = new Set([...used, 'No repeats offered.', 'Time to be agreed.']);
  return { terms, rest: [lines.filter((line) => !known.has(line)).join('\n'), ...more].filter(Boolean).join('\n\n') };
}
