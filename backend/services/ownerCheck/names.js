'use strict';

// Is the name on a confirmed ID one of the owners a county record lists? (VERIFY2.) County records write names many ways:
// "SMITH JOHN A", "John A Smith", "SMITH JOHN & JANE", "SMITH JOHN / DOE MARY". The answer is yes only when one listed person
// carries the ID's whole last name and its first name. An initial alone, a trust, a company or an estate is never a yes: those go
// to a person at Pantopus with a document.

const ENTITY = /\b(TRUST|TRUSTS|TRUSTEE|TRUSTEES|TTEE|TTEES|TR|TRS|LLC|L L C|INC|CORP|CORPORATION|CO|COMPANY|LP|LLP|LTD|PARTNERSHIP|PARTNERS|ESTATE|EST|BANK|CHURCH|ASSOCIATION|ASSN|HOA|PROPERTIES|HOLDINGS|INVESTMENTS|HOMES|REALTY|CITY|COUNTY|STATE|HOUSING|AUTHORITY|FOUNDATION|GROUP|FUND|DISTRICT|LIFE ESTATE)\b/;
const DROPPED = new Set(['JR', 'SR', 'II', 'III', 'IV', 'ETAL', 'ETUX', 'ETVIR', 'HW', 'JT', 'JTWROS', 'MR', 'MRS', 'MS', 'DR']);

/** Upper case, accents off, punctuation to spaces: "Núñez-O'Neil" → "NUNEZ ONEIL". */
function plain(value) {
  return String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/['’`.]/g, '').replace(/[^\p{L}\p{N}&/;+]+/gu, ' ').trim();
}
const words = (text) => text.split(' ').filter((word) => word && !DROPPED.has(word));

/** The people one owner line lists, each as a set of words. A part with one word takes the surname of the part before it. */
function peopleIn(line) {
  const text = plain(line).replace(/\bET AL\b|\bET UX\b|\bET VIR\b|\bH W\b|\bAND WIFE\b|\bAND HUSBAND\b/g, ' ');
  if (!text || ENTITY.test(text)) return [];
  const people = [];
  let before = null;
  for (const part of text.split(/\s*(?:&|\/|;|\+|\bAND\b)\s*/)) {
    const own = words(part);
    if (!own.length) continue;
    const full = own.filter((word) => word.length > 1);
    // "SMITH JOHN & JANE": Jane is a Smith too. The first person's own first name comes along and changes nothing for her.
    people.push(new Set(full.length === 1 && before ? [...full, ...before] : own));
    if (full.length > 1) before = full;
  }
  return people;
}

/** Does one of these owner lines list the person on the ID ({ firstName, lastName })? */
function ownerMatches(ownerLines, { firstName, lastName }) {
  const last = words(plain(lastName));
  const first = words(plain(firstName))[0];
  if (!last.length || !first || first.length < 2) return false;
  return (Array.isArray(ownerLines) ? ownerLines : []).some((line) => peopleIn(line)
    .some((person) => last.every((word) => person.has(word)) && person.has(first)));
}

module.exports = { ownerMatches, peopleIn, plain };
