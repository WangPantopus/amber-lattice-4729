import type { QueryClient } from '@tanstack/react-query';

// "Needs you" keeps its older key's first two parts, so everything that already marks it out of date (a dispatch
// answered, a hold placed) reaches the new list too.
export const NEEDS_YOU_KEY = ['today', 'needs-you', 'view'] as const;
/** Taken care of, and what was done earlier. */
export const TAKEN_CARE_OF_KEY = ['assistant', 'taken-care-of'] as const;

/** Home while they are away. */
export const AWAY_KEY = ['assistant', 'away'] as const;

/** Your week, by home. */
export const WEEK_KEY = ['assistant', 'week'] as const;

/** An order, a bill, a booking, a letter or a task changed: Needs you (and Your week, which lists the home's tasks) is read again where it shows, else on its next visit. */
export function needsYouChanged(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: WEEK_KEY });
  void client.invalidateQueries({ queryKey: AWAY_KEY });
  // "Waiting for Sam" becomes "Sam has them" with the task his yes makes.
  void client.invalidateQueries({ queryKey: TAKEN_CARE_OF_KEY });
  void client.invalidateQueries({ queryKey: NEEDS_YOU_KEY });
}
