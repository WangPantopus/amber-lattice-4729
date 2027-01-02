// ============================================================
// WHO SOMEBODY IS: Stripe's check of an ID and a selfie, for the person and not for a home (docs/product/deal-agent/21-hiring-hold-contract.md, section 12.1). Pantopus books a
// helper, or says yes to a job, by itself only when both people have a verified home and a verified identity. Every sentence is the server's.
// ============================================================

import { get, post } from '../client';

/** One of the two things, as it stands. An unknown `state` is "not_verified", an unknown `action` has no button. */
export interface VerifyNeed {
  kind: 'home' | 'identity';
  title: string;
  state: 'done' | 'missing' | 'not_verified' | 'checking' | 'try_again' | 'no_match' | 'unavailable' | (string & {});
  mark: string;
  line: string | null;
  button: { label: string; action: 'add_home' | 'verify_home' | 'verify_identity' | 'edit_name' | (string & {}); home_id?: string | null } | null;
}
/** Where the notice about its end leads back to. */
export type VerifyBack = { deal_id: string } | { page: 'find_work' };

const QUIET = { suppressDevErrorOverlay: true };
export async function getIdentityCheck(): Promise<{ need: VerifyNeed }> { return get('/api/identity-check', undefined, QUIET); }
/** `verification_url`: Stripe's page, fresh each time and never kept. null: it is done, or being looked at. */
export async function startIdentityCheck(back?: VerifyBack | null): Promise<{ state: 'started' | 'done' | 'checking'; verification_url: string | null }> {
  return post('/api/identity-check', { platform: 'web', ...(back ? { back } : {}) }, QUIET);
}
