'use client';

// ============================================================
// Which of Place and Today is first on the phone-width bar (founder decision
// 2026-11-21). A person with a home gets Today first: it is the page they come
// back to each day. Until they have one, Place is first, because Place is
// where a home is added and verified. "Has a home" is the primary home the
// home list answers with (GET /api/homes/my-homes), the home Place and Today
// already show.
//
// The answer is kept in this browser with the account it belongs to, each
// time the home list is read, and the bar reads it once, when it mounts. So
// the bar is drawn in its order at once, with no request, and never moves
// while the app is in use: a home set up now shows Today first on the next
// load. An account new to this browser gets Place first until then. As on the
// iPhone and Android apps.
//
// Pulse goes first instead (founder decision 2026-11-30) for an account with no
// home while "Pulse, reinvented" is on for it, as this browser last read both:
// Pulse · Place · Today · Mail · Plans. Signing in lands on Pulse for it too
// (lib/invitation-after-sign-in.ts).
// ============================================================

const STORAGE_KEY = 'pantopus-tabs-today-first';

export type KeptTabOrder = { account: string; todayFirst: boolean; pulseFirst?: boolean };

/** What this browser kept, or null (nothing kept, or storage is closed). */
export function keptTabOrder(): KeptTabOrder | null {
  if (typeof window === 'undefined') return null;
  try {
    const kept = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<KeptTabOrder> | null;
    return kept && typeof kept.account === 'string' && typeof kept.todayFirst === 'boolean'
      ? { account: kept.account, todayFirst: kept.todayFirst, pulseFirst: kept.pulseFirst === true }
      : null;
  } catch {
    return null;
  }
}

/**
 * The home list was read for `account`: keep its answer for the next load. `reinvented`: the "Pulse, reinvented" switch
 * as known now (undefined while unknown: what was kept for it stays).
 */
export function noteTabOrder(account: string, hasHome: boolean, reinvented?: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    const kept = keptTabOrder();
    const same = kept?.account === account;
    const pulseFirst = !hasHome && (reinvented ?? (same && !!kept?.pulseFirst));
    if (kept && same && kept.todayFirst === hasHome && !!kept.pulseFirst === pulseFirst) return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ account, todayFirst: hasHome, pulseFirst }));
  } catch {
    // Storage is closed (private mode, a full disk): the bar keeps Place first.
  }
}

/**
 * Today first for the bar that mounted with `kept`. Before the account is known the kept answer stands, so the bar
 * doesn't move when the profile arrives; an answer kept for another account doesn't count.
 */
export function todayIsFirst(kept: KeptTabOrder | null, account: string | null | undefined): boolean {
  return !!kept?.todayFirst && (!account || kept.account === account);
}

/** Pulse first for the bar that mounted with `kept`, on the same terms as `todayIsFirst`. */
export function pulseIsFirst(kept: KeptTabOrder | null, account: string | null | undefined): boolean {
  return !!kept?.pulseFirst && !kept.todayFirst && (!account || kept.account === account);
}
