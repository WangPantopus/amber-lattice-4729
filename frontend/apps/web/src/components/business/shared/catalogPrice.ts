// Catalog prices are stored in cents and typed and shown in dollars.

/** Stored cents → what the owner sees in the price box (1500 → "15", 1550 → "15.50"); "" when there is no price. */
export function priceInputFromCents(cents: number | null | undefined): string {
  if (cents == null || !Number.isFinite(Number(cents)) || Number(cents) < 0) return '';
  const dollars = Number(cents) / 100;
  return Number.isInteger(dollars) ? String(dollars) : dollars.toFixed(2);
}

/**
 * The owner's dollars → cents to store. Accepts "15", "15.5", "$1,200.00". Blank is no price (null); anything that
 * isn't an amount of dollars and cents answers 'invalid'.
 */
export function centsFromPriceInput(text: string): number | null | 'invalid' {
  const cleaned = text.trim().replace(/^\$/, '').replace(/,/g, '').trim();
  if (!cleaned) return null;
  if (!/^\d+(\.\d{0,2})?$|^\.\d{1,2}$/.test(cleaned)) return 'invalid';
  return Math.round(parseFloat(cleaned) * 100);
}

export const PRICE_INPUT_ERROR = 'Enter the price in dollars, like 15 or 15.50.';

/** Stored cents → a price to read ("$15.00"). */
export function formatCatalogPrice(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}
