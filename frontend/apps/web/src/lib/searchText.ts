// What every search on the web shares: how typed words match a list already here, and what a failed search says.

import { lookupLimitMessage } from '@/components/place/lookupLimit';

export { matchesTyped, plainText } from '@pantopus/utils';

/** What a failed search says: the server's own sentence when there were too many, else [fallback]. */
export const searchFailedText = (error: unknown, fallback = 'Couldn’t search. Try again.') => lookupLimitMessage(error) ?? fallback;
