/** A client's metadata as words, numbers and yes/no only: anything else in it would be drawn as it is, and break the page. */
export function plainFields(metadata: Record<string, any>): Record<string, any> {
  return Object.fromEntries(Object.entries(metadata).filter(([, value]) => ['string', 'number', 'boolean'].includes(typeof value)));
}
