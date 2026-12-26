// A thing that changes who can see it (contract 08, section 7): what was reviewed is handed to the form for the other kind, in memory and once. Nothing has
// changed by then, and leaving the form changes nothing.

import type { privateItems } from '@pantopus/api';
import { codeOf } from '../words';

/** Its switch is off, or went off meanwhile: nothing of the change was begun. */
export const CHANGE_OFF = 'This can’t be changed right now. Nothing changed.';
export const isChangeOff = (error: unknown): boolean => ['AUDIENCE_CHANGE_OFF', 'PRIVATE_OFF'].includes(codeOf(error) ?? '');

let handed: { review: privateItems.AudienceReview; at: number } | null = null;
export const handReplacing = (review: privateItems.AudienceReview) => { handed = { review, at: Date.now() }; };
export function takeReplacing(): privateItems.AudienceReview | null {
  const mine = handed && Date.now() - handed.at < 60_000 ? handed.review : null;
  handed = null;
  return mine;
}

const PHOTO_MS = 20_000;
/** Its pictures, as files to be added again. What can't be read is counted, never left out in silence. */
export async function filesOf(photos: { url: string }[]): Promise<{ files: File[]; missing: number }> {
  const read = await Promise.all(photos.map(async ({ url }, i) => {
    try {
      // Read anew: the copy the page has just drawn came without the word that this page may read it. One that hangs counts as missing.
      const answer = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(PHOTO_MS) });
      const blob = answer.ok ? await answer.blob() : null;
      return blob?.type.startsWith('image/') ? new File([blob], `photo-${i + 1}.${blob.type.split('/')[1] || 'jpg'}`, { type: blob.type }) : null;
    } catch {
      return null;
    }
  }));
  const files = read.filter((file): file is File => !!file);
  return { files, missing: photos.length - files.length };
}
