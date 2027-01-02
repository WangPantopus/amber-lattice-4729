import type { gigRequests } from '@pantopus/api';

/** What a new public task starts from: never the helper's name, the note to them, the address or how to get in. */
export interface PublicTaskStart {
  title: string; description: string; category: string;
  includes: gigRequests.GigRequest['includes'];
  start: string | null; minutes: number | null;
}

/** The ordinary form for a new task, filled in. The person reads it and posts it, or doesn't. It stays in this tab. */
export function publicTaskFrom({ title, description, category, includes, start, minutes }: PublicTaskStart): string {
  try {
    sessionStorage.setItem('ai_gig_draft', JSON.stringify({
      title, description, category, includes: includes ?? [], from_request: true,
      ...(minutes ? { estimated_duration: minutes / 60 } : {}),
      ...(start && Date.parse(start) > Date.now() ? { start, end: minutes ? new Date(Date.parse(start) + minutes * 60_000).toISOString() : null } : {}),
    }));
  } catch { /* storage refused: the form starts empty */ }
  return '/app/gigs/new';
}
