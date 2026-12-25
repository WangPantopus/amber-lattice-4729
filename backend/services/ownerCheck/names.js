'use strict';

// Is the person on a confirmed ID one of the owners a county record lists? (VERIFY2.) County records write names many ways:
// "SMITH JOHN A", "John A Smith", "SMITH JOHN & JANE", "SMITH JOHN / DOE MARY". The answer is yes only when one listed person has the
// ID's whole last name at one end and its first name in the first name's place, and nothing says it is someone else: a suffix (Jr, Sr)
// must be the same on both sides, and two middle names must not disagree. A trust, a company, an estate, heirs or a care-of line is never
// a yes. Those go to a person at Pantopus with a document.

const NOT_A_PERSON = /\b(TRUST|TRUSTS|TRUSTEE|TRUSTEES|TTEE|TTEES|TR|TRS|LLC|L L C|INC|CORP|CORPORATION|CO|COMPANY|LP|LLP|LTD|PARTNERSHIP|PARTNERS|ESTATE|EST|BANK|CHURCH|ASSOCIATION|ASSN|HOA|PROPERTIES|HOLDINGS|INVESTMENTS|HOMES|REALTY|CITY|COUNTY|STATE|HOUSING|AUTHORITY|FOUNDATION|GROUP|FUND|DISTRICT|FBO|HEIRS?|DECD|DECEASED|DEVISEES?|ATTN|CARE OF|IN CARE)\b|\bC\s*\/\s*O\b|%/;
const SUFFIXES = new Set(['JR', 'SR', 'II', 'III', 'IV', 'V']);
const DROPPED = new Set(['ETAL', 'ETUX', 'ETVIR', 'HW', 'JT', 'JTWROS', 'MR', 'MRS', 'MS', 'DR']);

/** Upper case, accents off, punctuation to spaces: "Núñez-O'Neil" → "NUNEZ ONEIL". */
function plain(value) {
  return String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/['’`.]/g, '').replace(/[^\p{L}\p{N}&/;+%]+/gu, ' ').trim();
}
const words = (text) => text.split(' ').filter((word) => word && !DROPPED.has(word));
const suffixOf = (list) => list.find((word) => SUFFIXES.has(word)) || null;
const named = (list) => list.filter((word) => !SUFFIXES.has(word));
const startsWith = (list, part) => part.every((word, i) => list[i] === word);
const endsWith = (list, part) => list.length >= part.length && part.every((word, i) => list[list.length - part.length + i] === word);

/** The given names one part of an owner line leaves once this last name is taken from its start or its end: [[first, middle...], ...]. */
function givenNames(list, last) {
  const found = [];
  if (list.length > last.length && startsWith(list, last)) found.push(list.slice(last.length));
  if (list.length > last.length && endsWith(list, last)) found.push(list.slice(0, -last.length));
  return found;
}

/**
 * Compare the person on the ID ({ firstName, lastName }) with the owner lines. Returns { match, middle }: `middle` is true when both sides
 * give a middle name or initial and they agree, which tells namesakes apart.
 */
function compareOwner(ownerLines, { firstName, lastName }) {
  const idLast = words(plain(lastName));
  const idGiven = words(plain(firstName));
  const last = named(idLast);
  const given = named(idGiven);
  const suffix = suffixOf(idLast) || suffixOf(idGiven);
  const none = { match: false, middle: false };
  if (!last.length || !given.length || given[0].length < 2) return none;
  let best = none;
  for (const line of Array.isArray(ownerLines) ? ownerLines : []) {
    const text = plain(line).replace(/\bET AL\b|\bET UX\b|\bET VIR\b|\bH W\b|\bAND WIFE\b|\bAND HUSBAND\b/g, ' & ');
    if (!text || NOT_A_PERSON.test(text)) continue;
    let carried = false; // the person before had this last name, so a part with only given names has it too
    for (const part of text.split(/\s*(?:&|\/|;|\+|\bAND\b)\s*/)) {
      const all = words(part);
      const list = named(all);
      if (!list.length) continue;
      const own = givenNames(list, last);
      const full = list.filter((word) => word.length > 1);
      const readings = own.length ? own : carried && full.length === 1 && list[0] === full[0] ? [list] : [];
      if (full.length > 1) carried = own.length > 0;
      if (suffixOf(all) !== suffix) continue;
      for (const [first, ...middle] of readings) {
        if (first !== given[0]) continue;
        const theirs = middle[0]; const mine = given[1];
        const same = theirs && mine ? (theirs.length === 1 || mine.length === 1 ? theirs[0] === mine[0] : theirs === mine) : null;
        if (same === false) continue;
        if (!best.match || same) best = { match: true, middle: Boolean(best.middle || same) };
      }
    }
  }
  return best;
}

// First names people use for each other. Only for the account's own name beside a confirmed ID (idCheck.js), never for an owner of record.
const SHORT = ['ALEXANDER ALEX', 'ALEXANDRA ALEX SASHA', 'ANDREW ANDY DREW', 'ANTHONY TONY', 'BENJAMIN BEN', 'CATHERINE KATHERINE KATHRYN CATHY KATHY KATE KATIE CATE',
  'CHARLES CHARLIE CHUCK', 'CHRISTOPHER CHRIS', 'CHRISTINE CHRISTINA CHRIS TINA', 'DANIEL DAN DANNY', 'DAVID DAVE', 'DEBORAH DEBRA DEB DEBBIE', 'DONALD DON', 'EDWARD ED EDDIE TED',
  'ELIZABETH LIZ BETH BETTY ELIZA LIZZIE', 'FREDERICK FRED', 'GREGORY GREG', 'JACOB JAKE', 'JAMES JIM JIMMY JAMIE', 'JEFFREY JEFF', 'JENNIFER JEN JENNY', 'JESSICA JESS',
  'JOHN JACK JOHNNY', 'JONATHAN JON', 'JOSEPH JOE JOEY', 'JOSHUA JOSH', 'KENNETH KEN KENNY', 'KIMBERLY KIM', 'LAWRENCE LARRY', 'MARGARET MAGGIE MEG PEGGY', 'MATTHEW MATT',
  'MICHAEL MIKE', 'NATHANIEL NATHAN NATE', 'NICHOLAS NICK', 'PAMELA PAM', 'PATRICIA PAT PATTY TRISH', 'PATRICK PAT', 'PETER PETE', 'REBECCA BECKY BECCA', 'RICHARD RICK RICH DICK',
  'ROBERT ROB BOB BOBBY', 'RONALD RON', 'SAMANTHA SAM', 'SAMUEL SAM', 'STEPHEN STEVEN STEVE', 'SUSAN SUE SUSIE', 'THEODORE TED THEO', 'THOMAS TOM TOMMY', 'TIMOTHY TIM',
  'VICTORIA VICKY TORI', 'WILLIAM BILL WILL BILLY', 'ZACHARY ZACH'].map((group) => new Set(group.split(' ')));
/** Is one first name the other, its initial, or a usual short form of it? */
const sameFirstName = (a, b) => Boolean(a && b) && (a === b || (Math.min(a.length, b.length) === 1 && a[0] === b[0]) || SHORT.some((group) => group.has(a) && group.has(b)));

module.exports = { compareOwner, sameFirstName, plain, words: (value) => named(words(plain(value))) };
