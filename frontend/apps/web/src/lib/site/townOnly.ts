// A town or a ZIP out of what somebody typed, for a page that needs no more (/pickup). A street, a number or a point never gets into an address that
// may be shared, nor to anybody who looks the town up.

const COUNTRY = /[\s,]+(?:usa?|u\.s\.a?\.?|united states(?: of america)?)$/i;
const ZIP = /(?:^|[\s,])(\d{5})(?:-\d{4})?$/;
const STREET = /\b(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|boulevard|ct|court|way|pl|place|cir|circle|hwy|highway|pkwy|parkway|ter|terrace|trl|trail|loop|sq|square)\.?$/i;

/** "123 Main St, Camas, WA 98607" is "98607", "123 Main St, Camas, WA" is "Camas, WA"; null when no town is left. */
export function townOnly(typed: string): string | null {
  const text = typed.replace(/\s+/g, ' ').trim().slice(0, 120).replace(COUNTRY, '');
  const zip = ZIP.exec(text);
  if (zip) return zip[1];
  const parts = text.split(',').map((part) => part.trim()).filter((part) => part && !/\d/.test(part));
  // "Federal Way, WA" is a town: a street has a town and a state after it.
  const town = (parts.length > 2 && STREET.test(parts[0]) ? parts.slice(1) : parts).join(', ');
  return /\p{L}{2}/u.test(town) ? town.slice(0, 80) : null;
}
