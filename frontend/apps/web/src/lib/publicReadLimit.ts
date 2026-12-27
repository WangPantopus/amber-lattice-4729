// How long a page read on the server waits for the API. fetch has no limit of its own, so without one an API that
// accepts a request and never answers holds the visitor on a blank page until the host gives up. Past it the read counts
// as failed, and every caller already says what a failed read shows. An ordinary answer takes well under a second, and
// the API gives its own database 10.
//
// Next leaves the signal out when it refreshes a stored copy in the background, so the limit only ever applies to somebody who is waiting.
const PUBLIC_READ_MS = 6_000;

export const publicReadLimit = (ms = PUBLIC_READ_MS): AbortSignal => AbortSignal.timeout(ms);
