import type { crewDays } from '@pantopus/api';

/**
 * A short name for each kind of difference whose sentence is long, or carries a sum or a date of its own: the kind is the
 * heading, and the sentence stands with each one below it. A kind that isn't here has one short sentence, which is its heading.
 */
const NAMES: Record<string, string> = {
  // What stands on homes' cards before a visit is paid.
  taken_early: 'Taken before the work was done',
  two_holds: 'More than one hold for a visit',
  hold_elsewhere: "Another payment holds it than the one the visit names",
  hold_unsaid: "Held, and the visit doesn't say so",
  hold_lost: 'A lost hold, and the bank is asked',
  hold_late: 'An older hold that has to go',
  hold_letting_go: 'A hold that is being let go',
  hold_ended: 'A hold that ran out',
  hold_missing: "The hold isn't as the visit says",
  hold_amount: 'Held for another sum than the visit says',
  hold_processing: 'Under way at the bank',
  hold_stray: 'Held for a visit that needs no hold',
  // Charges, refunds and disputes.
  collector: 'Not clear who collects the tax',
  no_share: "The crew's share can't be worked out",
  total: 'Another sum was taken than agreed',
  tax: 'Another tax than agreed',
  split: 'Divided another way than agreed',
  visit_total: 'Another sum was taken than the visit costs',
  visit_refund: "What went back isn't what the visit says",
  decided: "What went back isn't what was decided",
  refund: "The refunds don't add up",
  refund_open: 'A refund on its way to the card',
  refund_returned: "A refund the home's bank sent back",
  dispute_lost: 'A lost dispute',
  card_fee_estimate: "The card's fee was estimated",
  bank_amount: 'The bank took another sum than we recorded',
  bank_fee: "The card's fee isn't what we recorded",
  bank_refund_unknown: 'A refund that only the bank has',
  bank_refund_state: 'A refund that stands otherwise at the bank',
  bank_dispute_state: 'A dispute that stands otherwise at the bank',
  bank_dispute_amount: 'A lost dispute for another sum',
  bank_charge_unmarked: "The bank took it, and our payment doesn't say so",
  bank_charge_unknown: "A charge we can't place",
  // The crews' part.
  credit: 'The crew was credited another sum than its share',
  recovery: 'What has to come back from the crew',
  recovery_missing: 'Nothing asks the crew for what has to come back',
  taken_back: "What was taken back from the crew doesn't add up",
  crew_owes: 'A crew owes it',
  wallet: "A crew's wallet doesn't add up",
  withdrawal: 'A transfer to a crew, not confirmed yet',
  sent_and_kept: 'Sent to the crew and given back as well',
  reversal_missing: 'A transfer given back that never arrived',
  payout: "On its way to a crew's bank",
  payout_failed: "A payout the crew's bank refused",
  no_payout: "In a crew's account, with no payout yet",
  bank_transfer_missing: "A transfer the bank doesn't have",
  bank_transfer_amount: 'A transfer for another sum at the bank',
  bank_transfer_reversed: "Taken back from a crew's account at the bank",
  bank_transfer_unknown: 'A transfer that only the bank has',
  bank_payout_missing: "A payout the bank doesn't have",
  bank_payout_amount: 'A payout for another sum at the bank',
  bank_payout_status: 'A payout that stands otherwise at the bank',
  bank_payout_unknown: 'A payout that only the bank has',
};

/** The kind's name, or null when its sentence is short enough to be the heading. What only the bank showed of a hold is the same kind of thing. */
export const nameOfKind = (what: string): string | null => NAMES[what] ?? (what.startsWith('bank_') ? NAMES[what.slice(5)] ?? null : null);

type Difference = crewDays.AdminCrewDayDifference;
/** Differences of one kind together, the largest group first. */
export function byKind(list: Difference[]): { heading: string; named: boolean; list: Difference[] }[] {
  const groups = new Map<string, { heading: string; named: boolean; list: Difference[] }>();
  for (const one of list) {
    const name = nameOfKind(one.what);
    const heading = name ?? one.text;
    const group = groups.get(heading) ?? { heading, named: Boolean(name), list: [] };
    group.list.push(one);
    groups.set(heading, group);
  }
  return [...groups.values()].sort((a, b) => b.list.length - a.list.length);
}

/** What stands on homes' cards and in no charge yet, part by part. They add up to `open`. */
export const ON_CARDS: { key: Exclude<keyof crewDays.AdminCrewDayOnCards, 'open' | 'visits'>; label: string }[] = [
  { key: 'held', label: 'Held as the visits say' },
  { key: 'beside', label: 'Held beside that' },
  { key: 'under_way', label: 'Under way at the bank' },
  { key: 'not_known', label: 'Not known' },
  { key: 'stray', label: 'Held for visits that need no hold' },
  { key: 'taken_unrecorded', label: "Taken, and our record doesn't say so" },
];
