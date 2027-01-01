// Reads that may have nothing for the person, told apart from reads that failed.

/** The server's no: refused (403), or not there, or a server without the route (404). An answer, not a failure. */
export function isRefusal(error: unknown): boolean {
  const status = (error as { statusCode?: number } | null)?.statusCode;
  return status === 403 || status === 404;
}

/**
 * The server is older than the website and doesn't have this address yet: its plain "Route not found", never a missing
 * thing's own 404. The website is released first, and the server follows about an hour later.
 */
export function isServerBehind(error: unknown): boolean {
  const e = error as { statusCode?: number; data?: { error?: string } } | null;
  return e?.statusCode === 404 && e.data?.error === 'Route not found';
}

/** What [read] answers, null when the server's answer is no. Any other failure stays one. */
export async function orNothing<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (isRefusal(error)) return null;
    throw error;
  }
}
