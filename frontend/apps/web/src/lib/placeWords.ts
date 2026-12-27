// Return on a map's search (Pulse's, the business map's) goes to a place when the words read as one and the list has it: a
// street address, a ZIP code, or a town by its name. The iPhone and Android apps read them the same way.

import { plainText } from './searchText';

const words = (text: string) => plainText(text).split(/[\s,]+/).map((word) => word.replace(/\.+$/, '')).filter(Boolean);
const set = (list: string) => new Set(list.split(' '));

/** What a street can begin with, or be: "2000 SE 8th", "12 Highway 99", "100 Broadway". */
const STREET_STARTS = set('n s e w ne nw se sw north south east west northeast northwest southeast southwest hwy highway route rte broadway');
/** What a street ends with, after its own name: "123 Main St", never "3 Way Plumbing". */
const STREET_ENDS = set('st street ave av avenue rd road dr drive ln lane ct court pl place blvd boulevard way cir circle ter terrace pkwy parkway loop trl trail sq square aly alley plz plaza pike xing crossing');
const ZIP = /^\d{5}(?:-\d{4})?$/;

/** "2000 SE 8th", "616 NE 4th Ave, Camas" or "98607": an address, whoever else has the words in their name. */
export function readsAsAddress(typed: string): boolean {
  if (ZIP.test(typed.trim())) return true;
  const [house = '', ...street] = words(typed);
  return /^\d+(?:[a-z]|-\d+)?$/.test(house)
    && (street.some((word) => STREET_STARTS.has(word) || /^\d+(?:st|nd|rd|th)$/.test(word)) || street.slice(1).some((word) => STREET_ENDS.has(word)));
}

/** An address, or few enough words to be a town: worth waiting for the list to say so. */
export const mayBePlace = (typed: string) => readsAsAddress(typed) || (/^[^\d?]+$/.test(typed) && typed.trim().split(/\s+/).length <= 4);

/**
 * The row of [places] the words name, if there is one. `address`: whether a row is a street address; `region`: what stands
 * beside its name. An address needs its own house number, and "Camas, OR" is never the Camas in Washington.
 */
export function placeMeant<T>(typed: string, places: readonly T[], read: (row: T) => { title: string; address: boolean; region?: string | null }): T | undefined {
  const asked = words(typed);
  if (ZIP.test(typed.trim())) return places.find((row) => !read(row).address && read(row).title.includes(typed.trim().slice(0, 5)));
  if (readsAsAddress(typed)) return places.find((row) => read(row).address && words(read(row).title)[0] === asked[0]);
  return places.find((row) => {
    const { title, address, region } = read(row);
    return !address && [title, `${title} ${region ?? ''}`].some((name) => words(name).join(' ') === asked.join(' '));
  });
}
