/** A public card page with the invite code of whoever shared it, kept for sign-up. */
export const withRef = (path: string, ref: string | null): string => (ref ? `${path}?ref=${encodeURIComponent(ref)}` : path);
