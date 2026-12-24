// Return on a map's search (Pulse's, the business map's) goes to a place when the words read as one and the list has it: a
// street address, a ZIP code, or a town by its name. The iPhone and Android apps read them the same way.

import { plainText } from './searchText';

const STREET_WORD = /\b(?:\d+(?:st|nd|rd|th)|[ns][ew]?|[ew]|north|south|east|west|st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|ct|court|way|pkwy|parkway|cir|circle|pl|place|ter|terrace|trl|trail|loop|sq|square|hwy|highway|broadway)\b/;

/** "2000 SE 8th", "616 NE 4th Ave, Camas" or "98607": an address, whoever else has the words in their name. */
export function readsAsAddress(typed: string): boolean {
  const text = plainText(typed).trim();
  if (/^\d{5}(?:-\d{4})?$/.test(text)) return true;
  const street = /^\d{1,6}[a-z]?\s+(.+)$/.exec(text)?.[1];
  return !!street && STREET_WORD.test(street);
}

/** An address, or few enough words to be a town: worth waiting for the list to say so. */
export const mayBePlace = (typed: string) => readsAsAddress(typed) || (/^[^\d?]+$/.test(typed) && typed.trim().split(/\s+/).length <= 4);

/** The row of [places] the words name, if there is one. `address`: whether a row is a street address. */
export function placeMeant<T>(typed: string, places: readonly T[], read: (row: T) => { title: string; address: boolean }): T | undefined {
  const text = plainText(typed).trim();
  const zip = /^\d{5}/.exec(text)?.[0];
  if (readsAsAddress(typed)) {
    return zip && /^\d{5}(?:-\d{4})?$/.test(text)
      ? places.find((row) => !read(row).address && read(row).title.includes(zip))
      : places.find((row) => read(row).address);
  }
  // "Camas" or "Camas, WA": the server lists the one in that state first.
  const town = text.split(',')[0].trim();
  return places.find((row) => !read(row).address && plainText(read(row).title).trim() === town);
}
