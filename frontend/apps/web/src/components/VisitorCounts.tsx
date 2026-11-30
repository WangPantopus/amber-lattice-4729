'use client';

import { Analytics, type BeforeSendEvent } from '@vercel/analytics/next';

// Counts visitors and page views with Vercel Web Analytics: no cookies, no personal data. A link's
// query string and #part can carry invite codes, sign-in tokens or search words, so only the path is
// sent.
function pathOnly(event: BeforeSendEvent): BeforeSendEvent {
  try {
    const url = new URL(event.url);
    return { ...event, url: `${url.origin}${url.pathname}` };
  } catch {
    return event;
  }
}

export default function VisitorCounts() {
  return <Analytics beforeSend={pathOnly} />;
}
