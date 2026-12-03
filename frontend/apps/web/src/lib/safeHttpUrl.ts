/**
 * The address a link may open: an http(s) web address, or, with `sitePath`, a path on this site such as
 * "/api/chat/files/<id>" (some server-sent files are served through the web's own /api). Anything else (another
 * scheme, or text that isn't an address) is null, and the caller shows plain text or no link instead.
 * An absolute address comes back as the browser would read it (URL.href).
 */
export function safeHttpUrl(value: unknown, options?: { sitePath?: boolean }): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const text = value.trim();
  if (options?.sitePath && /^\/(?![/\\])/.test(text)) return text;
  try {
    const url = new URL(text);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}
