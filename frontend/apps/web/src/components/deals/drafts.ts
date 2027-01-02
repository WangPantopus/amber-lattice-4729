// What a person saved to go on with later, on this device alone: a task or a listing that isn't posted, a bid that isn't sent. Nothing
// here ever starts, posts or sends anything. Each is kept under its owner's account, holds what only they may see (a limit,
// their travel numbers), and goes when they sign out (lib/signOut.ts), when it is posted or sent, and after a month.

const PREFIX = 'pantopus.dealDraft.';
const MONTH_MS = 30 * 24 * 60 * 60 * 1000;

interface Kept<T> { v: 1; user: string; savedAt: number; data: T }

function read<T>(store: Storage, key: string, user: string): { savedAt: number; data: T } | null {
  try {
    const kept = JSON.parse(store.getItem(key) ?? 'null') as Kept<T> | null;
    if (!kept) return null;
    // Someone else's, or too old: gone, not shown.
    if (kept.v !== 1 || kept.user !== user || Date.now() - kept.savedAt > MONTH_MS) { store.removeItem(key); return null; }
    return { savedAt: kept.savedAt, data: kept.data };
  } catch {
    return null;
  }
}
function write<T>(store: Storage, key: string, user: string, data: T): boolean {
  try {
    store.setItem(key, JSON.stringify({ v: 1, user, savedAt: Date.now(), data } satisfies Kept<T>));
    return true;
  } catch {
    return false;
  }
}

/** `name`: "task.quick", "task.full", "bid.<task>", or "listing". */
export const readDraft = <T>(name: string, user: string) => (typeof window === 'undefined' ? null : read<T>(localStorage, PREFIX + name, user));
/** False when this browser refuses to keep it (a private window). */
export const saveDraft = <T>(name: string, user: string, data: T): boolean => write(localStorage, PREFIX + name, user, data);
/** Something about the draft that was saved then, beside its words: when it was saved stays. Another tab's newer one is left alone. */
export function noteOnDraft<T>(name: string, user: string, savedAt: number, more: Partial<T>): void {
  const kept = readDraft<T>(name, user);
  if (kept?.savedAt !== savedAt) return;
  try { localStorage.setItem(PREFIX + name, JSON.stringify({ v: 1, user, savedAt, data: { ...kept.data, ...more } } satisfies Kept<T>)); } catch { /* storage refused: it stays as it was */ }
}
/** When what is kept was saved, or null: another tab may have saved since. */
export const draftStamp = (name: string, user: string): number | null => readDraft(name, user)?.savedAt ?? null;
export function dropDraft(name: string): void {
  try { localStorage.removeItem(PREFIX + name); } catch { /* storage refused: nothing was kept */ }
}

const HANDOVER = `${PREFIX}handover`;
/** From the quick composer to the full one: what must not stand in the address. It stays in this tab, for that address only. */
export function handOver<T>(user: string, data: T): string {
  const id = crypto.randomUUID();
  write(sessionStorage, HANDOVER, user, { id, data });
  return id;
}
export function takeOver<T>(id: unknown, user: string): T | null {
  if (typeof window === 'undefined' || typeof id !== 'string') return null;
  const kept = read<{ id: string; data: T }>(sessionStorage, HANDOVER, user)?.data;
  return kept?.id === id ? kept.data : null;
}

/** Someone is signed in: what another account left here (its session ran out, without signing out) goes now, not when a composer opens. */
export function dropOthersDrafts(user: string): void {
  try { localStorage.removeItem('pantopus_listing_draft'); } catch { /* storage refused */ }
  for (const store of ['localStorage', 'sessionStorage'] as const) {
    try {
      for (const key of Object.keys(window[store])) if (key.startsWith(PREFIX)) read(window[store], key, user);
    } catch { /* storage refused */ }
  }
}

/** Everything of this kind on this browser, whoever's it is: on signing out. */
export function clearDealDrafts(): void {
  // Until December 2026 a half-written listing was kept here for whoever used the browser.
  try { localStorage.removeItem('pantopus_listing_draft'); } catch { /* storage refused */ }
  for (const store of ['localStorage', 'sessionStorage'] as const) {
    try {
      for (const key of Object.keys(window[store])) if (key.startsWith(PREFIX)) window[store].removeItem(key);
    } catch { /* storage refused */ }
  }
}
