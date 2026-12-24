// The two lists. "Needs you" keeps its older key's first two parts, so everything that already marks it out of date
// (a dispatch answered, a hold placed) reaches the new list too.
export const NEEDS_YOU_KEY = ['today', 'needs-you'] as const;
export const TAKEN_CARE_OF_KEY = ['assistant', 'taken-care-of'] as const;
