// Somebody leaves a page to get verified and comes back to it: at once from Stripe, or days later, when a postcard has come. On this device alone, under their own account.

import type { identityCheck } from '@pantopus/api';
import { dropDraft, readDraft, saveDraft } from '@/components/deals/drafts';

const BACK = 'verify.back';
export const IDENTITY_PATH = '/app/identity-check';
const FIND_WORK = '/app/deals/find-work';
const HOME = '/app/taken-care-of';
/** Only a page of ours. */
const isOurs = (path: unknown): path is string => typeof path === 'string' && /^\/app\/(?!\/)[^\s\\]*$/.test(path);

export const keepWayBack = (user: string, path: string): void => { if (isOurs(path)) saveDraft(BACK, user, path); };
export function wayBack(user: string | null | undefined): string | null { const path = user ? readDraft<string>(BACK, user)?.data : null; return isOurs(path) ? path : null; }
export const forgetWayBack = (): void => dropDraft(BACK);

const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i;
/** The same for the server, whose notice leads back on any device. */
export function backFor(path: string | null): identityCheck.VerifyBack | null {
  if (path?.startsWith(FIND_WORK)) return { page: 'find_work' };
  const id = path?.startsWith('/app/deals/') ? path.match(UUID)?.[0] : null;
  return id ? { deal_id: id } : null;
}
/** What Stripe's page came back with, for another browser than the one that left. */
export const fromAddress = (back: string | null): string => { const id = back?.match(UUID)?.[0]; return back === 'find_work' ? FIND_WORK : id ? `/app/deals/${id}` : HOME; };
