/** The plan's own change screen, with a time filled in or opened at its list of places. Nothing changes until it is saved. */
export function planChangePath(action: { plan_id?: string; starts_at?: string | null; place?: boolean }, planId?: string): string {
  const query = new URLSearchParams();
  if (action.starts_at) query.set('starts_at', action.starts_at);
  if (action.place) query.set('place', '1');
  return `/app/plans/${encodeURIComponent(action.plan_id ?? planId ?? '')}/edit${query.size ? `?${query}` : ''}`;
}

/** The time such a link asks for: a whole time that is still ahead, or nothing. */
export function askedStart(query: { get: (name: string) => string | null }): string | null {
  const at = Date.parse(query.get('starts_at') ?? '');
  return Number.isFinite(at) && at > Date.now() ? new Date(at).toISOString() : null;
}
