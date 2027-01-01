/** The id in an older share's link, for a message without it in metadata. */
export function entityIdFromText(message: string, collection: 'gigs' | 'listings'): string | null {
  if (!message) return null;
  const match = message.match(new RegExp(`/${collection}/([A-Za-z0-9-]+)`));
  return match?.[1] || null;
}
