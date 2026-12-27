/** A public card page with the invite code of whoever shared it, kept for sign-up. */
export const withRef = (path: string, ref: string | null): string => (ref ? `${path}?ref=${encodeURIComponent(ref)}` : path);
/** The same page opened on one of its pictures, or on an empty frame for the sender's own (`YOURS`). */
export const YOURS = 'yours';
export const onPicture = (path: string, picture?: string): string => (picture ? `${path}${path.includes('?') ? '&' : '?'}picture=${encodeURIComponent(picture)}` : path);
