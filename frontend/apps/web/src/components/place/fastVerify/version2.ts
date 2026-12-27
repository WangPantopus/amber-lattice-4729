// Which ways to confirm the web offers (VERIFY2). Everything new asks `isVersion2` first: any other answer keeps
// today's screens. Ids this build doesn't know are never drawn.

import type { VerifyOptions } from '@pantopus/api';

/** The one test for the new screens. */
export const isVersion2 = (options: VerifyOptions | null | undefined): options is VerifyOptions => options?.version === 2;

/** The ways a browser can open. "I'm at home now" needs the phone's own location check, so it isn't one. */
export type WebWay = 'phone' | 'id' | 'document' | 'landlord' | 'mail';
export const WEB_WAYS: WebWay[] = ['phone', 'id', 'document', 'landlord', 'mail'];
const MAIN_WAYS: WebWay[] = ['phone', 'id', 'document'];

const PAGES: Record<WebWay, string> = {
  phone: 'verify-phone',
  id: 'verify-id',
  document: 'verify-residency',
  landlord: 'verify-landlord',
  mail: 'verify-postcard',
};
/** Each way's page, coming back to Place when it's done. */
export const wayHref = (homeId: string, way: WebWay) => `/app/homes/${homeId}/${PAGES[way]}?return=place`;
/** An owner's ID check, deed upload and status are one page. */
export const ownerHref = (homeId: string, claimId: string | null) =>
  `/app/homes/${homeId}/claim-owner/evidence${claimId ? `?claimId=${encodeURIComponent(claimId)}` : ''}`;

export const isOffered = (options: VerifyOptions, way: WebWay) =>
  options.options.some((option) => option.id === way && option.available);

/** What "Confirm I live here" opens: the server's choice, or the first one a browser can do. */
export function mainWay(options: VerifyOptions): WebWay | null {
  const chosen = MAIN_WAYS.find((way) => way === options.primary);
  return chosen && isOffered(options, chosen) ? chosen : MAIN_WAYS.find((way) => isOffered(options, way)) ?? null;
}

/** A residency document already waiting on a reviewer, with no other photo to take meanwhile. */
export const documentWaiting = (options: VerifyOptions) =>
  options.options.some((option) => option.id === 'document' && !option.available && option.reason === 'IN_REVIEW');

/** Stripe's page for an ID check. The local stand-in for Stripe has a plain localhost address. */
export function identityPage(url: string | null | undefined): string | null {
  if (!url) return null;
  if (/^https:\/\//.test(url)) return url;
  return process.env.NODE_ENV !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) ? url : null;
}
