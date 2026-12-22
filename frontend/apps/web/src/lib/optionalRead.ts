// Reads that may have nothing for the person, told apart from reads that failed.

/** The server's no: refused (403), or not there, or a server without the route (404). An answer, not a failure. */
export function isRefusal(error: unknown): boolean {
  const status = (error as { statusCode?: number } | null)?.statusCode;
  return status === 403 || status === 404;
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
