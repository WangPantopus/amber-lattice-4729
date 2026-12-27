import { getAuthToken, refreshAuthSession } from '@pantopus/api';
import { renewSignIn } from '@/components/scheduling/public/confirm/renewSignIn';

/**
 * Ordering works without an account, so the server takes a sign-in that ran out (they last an hour) for nobody's: it asks
 * a signed-in person for a guest's email, or can't find their own order. Turned down like that, or answered as nobody
 * (`asNobody`), this renews the sign-in and asks once more. While the sign-in is good it costs nothing.
 */
export async function asMyself<T>(ask: () => Promise<T>, asNobody?: (answer: T) => boolean): Promise<T> {
  const renewed = async () => getAuthToken() !== null && await renewSignIn().catch(() => false);
  let answer: T;
  try {
    answer = await ask();
  } catch (error) {
    const status = (error as { statusCode?: number } | null)?.statusCode ?? 0;
    if (status < 400 || status >= 500 || !(await renewed())) throw error;
    return ask();
  }
  return asNobody?.(answer) && await renewed() ? ask() : answer;
}

/**
 * Whether the server still knows this person. A sign-in that ran out is renewed; one that has ended (after a week away)
 * can't be, though this browser still has its mark, and they order, or read a card, as anyone without an account does.
 */
export async function stillSignedIn(trigger = 'ordering'): Promise<boolean> {
  if (getAuthToken() === null) return false;
  // Asked directly: the API client would leave the page for a sign-in that has ended.
  const res = await fetch('/api/users/profile', { credentials: 'same-origin' }).catch(() => null);
  if (res?.status !== 401) return true;
  if ((await refreshAuthSession({ trigger }).catch(() => null))?.status !== 'invalid') return true;
  // Its mark goes too, as when /session/refresh finds one ended: with it, the order's page would ask them to sign in.
  document.cookie = `pantopus_session=; Max-Age=0; Path=/; SameSite=Lax${window.location.protocol === 'https:' ? '; Secure' : ''}`;
  return false;
}
