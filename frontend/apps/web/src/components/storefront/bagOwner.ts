import { AUTH_SESSION_CHANGE_KEY, getAuthToken } from '@pantopus/api/client';

/**
 * Whose bag it is. A bag is kept in the browser and shows what somebody is about to buy, so on a shared computer the next one to sign in doesn't get
 * to see it. Filled as a guest it is anybody's, until somebody signs in with it: then it is theirs. Theirs again, too, when their session ran out and
 * they sign in anew.
 */
const PREFIX = 'pantopus.bag-of.';
interface Owner { signIn: string; account: string | null }

/** This browser's sign-in, without saying whose: another one after each signing in, out or change of account, in any tab. '' for a guest. */
const signIn = (): string => {
  if (!getAuthToken()) return '';
  try { return `in:${window.localStorage.getItem(AUTH_SESSION_CHANGE_KEY) ?? ''}`; } catch { return 'in:'; }
};
export const isSignedIn = (): boolean => signIn() !== '';
/** Who that is, once a page knows. */
let known: Owner | null = null;
const accountNow = () => (known && known.signIn === signIn() ? known.account : null);

function ownerOf(businessId: string): Owner | null {
  try {
    const kept = JSON.parse(window.localStorage.getItem(PREFIX + businessId) || 'null') as Partial<Owner> | null;
    return typeof kept?.signIn === 'string' ? { signIn: kept.signIn, account: typeof kept.account === 'string' ? kept.account : null } : null;
  } catch {
    return null;
  }
}

/** The bag was just changed by whoever is here now, or emptied (`gone`). Never throws. */
export function claimBag(businessId: string, gone = false): void {
  try {
    const now = signIn();
    if (gone || !now) window.localStorage.removeItem(PREFIX + businessId);
    else window.localStorage.setItem(PREFIX + businessId, JSON.stringify({ signIn: now, account: accountNow() }));
  } catch { /* A browser that keeps nothing keeps no bag either. */ }
}

/** Whether whoever is here now may see the bag. */
export function mayOpenBag(businessId: string): boolean {
  const owner = ownerOf(businessId);
  if (!owner || owner.signIn === signIn()) return true;
  return owner.account !== null && owner.account === accountNow();
}

/** The page knows who is signed in. Whether a bag that is kept here is theirs, or may become it; else it has to go. */
export function meetOwner(businessId: string, account: string): boolean {
  known = { signIn: signIn(), account };
  return mayOpenBag(businessId);
}
