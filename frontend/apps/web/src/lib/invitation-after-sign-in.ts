import * as api from '@pantopus/api';
import { stampEntryIntentFromPath } from '@/lib/entryIntent';

/** Where signing in lands when it isn't headed anywhere in particular (the auth pages' default). */
const DEFAULT_LANDING = '/app/place';
/** Where it lands instead for someone with no home while "Pulse, reinvented" is on for them (founder, 2026-11-30). */
const PULSE_LANDING = '/app/feed';

/**
 * Where to go right after signing in or up. Someone invited to a household by email before they had an account, who
 * signed up without the email's button, lands on that invitation instead of the default landing, once (the server's
 * GET /api/homes/invitations/next, as the apps ask after a fresh sign-in). Someone with no home while "Pulse,
 * reinvented" is on for them lands on Pulse, as the apps open on it (founder, 2026-11-30): the switch and the home list
 * are read beside the invitation, so the landing waits no longer than before. A sign-in headed somewhere in particular
 * (an invite page, a plan, a place being previewed) keeps its destination; any failure keeps the default.
 */
export async function landingAfterSignIn(redirectTo: string): Promise<string> {
  // The door this sign-in came in by (Growth G6.1), kept on this device.
  stampEntryIntentFromPath(redirectTo);
  if (redirectTo !== DEFAULT_LANDING) return redirectTo;
  const [invitation, pulseFirst] = await Promise.all([nextInvitation(), opensOnPulse()]);
  return invitation ?? (pulseFirst ? PULSE_LANDING : redirectTo);
}

async function nextInvitation(): Promise<string | null> {
  try {
    const { token } = await api.homes.getNextHomeInvitation();
    return typeof token === 'string' && /^[a-f0-9]{64}$/.test(token) ? `/invite/${token}` : null;
  } catch {
    return null;
  }
}

/** No home and the switch on; false on any failure (the default landing stands). */
async function opensOnPulse(): Promise<boolean> {
  try {
    const [flag, homes] = await Promise.all([
      api.featureFlags.getFeatureFlag('pulse_reinvented'),
      api.homes.getMyHomes(),
    ]);
    const primary = (homes as { primary_home?: unknown } | null)?.primary_home;
    return flag?.enabled === true && primary === null;
  } catch {
    return false;
  }
}
