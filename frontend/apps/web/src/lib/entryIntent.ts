// The door a person came in by (Growth Engine G6.1): a plan, a card, an address or a business. Kept on this device
// only, for seven days, and never sent anywhere: while it says someone came for a plan, a card or a business, pages
// that aren't Place don't ask them for a home address unprompted. Asking for the address themselves ends it.
export type EntryIntent = 'plan' | 'card' | 'address' | 'business';

const KEY = 'pantopus:entry-intent';
const WINDOW_MS = 7 * 24 * 60 * 60_000;
const INTENTS: readonly EntryIntent[] = ['plan', 'card', 'address', 'business'];

export function stampEntryIntent(intent: EntryIntent) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ intent, setAt: Date.now() }));
  } catch { /* storage unavailable */ }
}

export function readEntryIntent(): EntryIntent | null {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null') as { intent?: unknown; setAt?: unknown } | null;
    if (!raw || typeof raw.setAt !== 'number' || !INTENTS.includes(raw.intent as EntryIntent)) return null;
    if (Date.now() - raw.setAt > WINDOW_MS || raw.setAt > Date.now() + 60_000) {
      localStorage.removeItem(KEY);
      return null;
    }
    return raw.intent as EntryIntent;
  } catch {
    return null;
  }
}

/** Came for a plan, a card or a business within the last seven days: no unprompted "add your home". */
export function hasNonAddressIntent(): boolean {
  const intent = readEntryIntent();
  return intent !== null && intent !== 'address';
}

/** The door a sign-in's destination belongs to, or null when it says nothing (the default landing, a settings page). */
export function intentFromPath(path: string | null | undefined): EntryIntent | null {
  if (!path || !path.startsWith('/')) return null;
  const route = path.split(/[?#]/)[0];
  const under = (...roots: string[]) => roots.some((root) => route === root || route.startsWith(`${root}/`));
  if (under('/plans', '/plan-link', '/app/plans')) return 'plan';
  if (under('/cards', '/open', '/app/mailbox')) return 'card';
  if (under('/businesses', '/app/business', '/app/businesses', '/b', '/pay')) return 'business';
  if (under('/start', '/tax-check')) return 'address';
  return null;
}

/** A sign-in headed somewhere in particular keeps that door; one headed nowhere keeps whatever was stamped before. */
export function stampEntryIntentFromPath(path: string | null | undefined) {
  const intent = intentFromPath(path);
  if (intent) stampEntryIntent(intent);
}
