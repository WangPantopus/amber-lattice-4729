// The few sentences these screens hold themselves (docs/product/deal-agent/02-pilot-contract.md, section 15, and 05-negotiation-contract.md, section 11). Everything else is the server's.

export const NOT_LOADED = 'We couldn’t load this.';
export const OFFLINE_NOT_SENT = 'You’re offline. Nothing was sent.';
/** Certain: the page was read again and the step isn't in it. */
export const NOT_SENT = 'We couldn’t send this. Try again.';
/** The switch went off with a discussion under way: it can still be read and ended. */
export const TALKS_OFF = 'New offers and answers are off right now. You can still read this, or pass.';
export const NOT_CONFIRMED = 'I couldn’t confirm that. Check before you try again.';

export const statusOf = (error: unknown): number | undefined => (error as { statusCode?: number } | null)?.statusCode;
export const codeOf = (error: unknown): string | undefined => (error as { code?: string; data?: { code?: string } } | null)?.code ?? (error as { data?: { code?: string } } | null)?.data?.code;
/** What was read ran out, or says something else now: it is read once more. */
export const hasRunOut = (error: unknown): boolean => ['CARD_EXPIRED', 'TERMS_CHANGED'].includes(codeOf(error) ?? '');
/** A clear no from the server. Anything else may have gone through, and only its answer was lost. */
export const isRefusal = (error: unknown): boolean => { const status = statusOf(error); return !!status && status >= 400 && status < 500 && status !== 408; };
const NOT_READABLE = 'Something here isn’t right yet. Check what you filled in, then try again.';
/** The server's own sentence. What its check of a request says ("subject does not match any of the allowed types") is for whoever wrote the page, never for a person. */
export function wordsIn(error: unknown, fallback = NOT_CONFIRMED): string {
  if ((error as { data?: { error?: string } } | null)?.data?.error === 'Validation failed') return NOT_READABLE;
  return (error as { message?: string } | null)?.message || fallback;
}
/** Why it didn't happen: the server's own sentence, or that nobody knows. */
export function reasonOf(error: unknown): string {
  if (codeOf(error) === 'NEGOTIATION_OFF') return TALKS_OFF;
  return isRefusal(error) ? wordsIn(error) : NOT_CONFIRMED;
}
