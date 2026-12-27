/** An amount as its seller typed it: "$45.50", "$45", "$1,200". Never rounded: what a card, a pin and the page say is what is asked. */
export function listingDollars(amount: number | string): string {
  const value = Number(amount);
  const cents = Number.isInteger(value) ? 0 : 2;
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: cents, maximumFractionDigits: cents })}`;
}
