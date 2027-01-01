// ============================================================
// Finding a card on the sheet (CardSheet; the founder's pick of December 23, 2026): how far off each occasion's day is,
// what is coming up, and what the words someone types may mean. All of it from the server's list (lib/publicShare
// `sheet`) and on their own device: what they type is never sent, kept or counted.
// ============================================================

import type { CardSheetList, SheetKind, SheetLater } from '@/lib/publicShare';

const DAY_MS = 86_400_000;
const at = (day: string) => new Date(`${day}T12:00:00`);
const short = (day: string) => at(day).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/** The next time its day comes round from `today` ("2027-05-05"), and how many days off that is; null for any day. */
export function nextDay(kind: Pick<SheetKind, 'days'>, today: string): { day: string; away: number } | null {
  const day = kind.days?.find((one) => one >= today);
  return day ? { day, away: Math.round((at(day).getTime() - at(today).getTime()) / DAY_MS) } : null;
}

/**
 * "Feb 6", or "Mar 9 or 10" where the moon decides. Once this year's has passed: "Until Jan 10" while a late one can still
 * be sent, then "Dec 2027", so it never reads as this week's.
 */
type Dated = Pick<SheetKind, 'days' | 'day_words' | 'until' | 'open'>;
export function dayLabel(kind: Dated, today: string): string {
  const next = nextDay(kind, today);
  if (!next) return '';
  if (next.away > 300 && kind.open && kind.until && kind.until >= today) return `Until ${short(kind.until)}`;
  if (next.away > 300 && next.day.slice(0, 4) !== today.slice(0, 4)) return at(next.day).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  return kind.day_words?.[next.day] ?? short(next.day);
}

/** "Today", "Tomorrow", "Friday" within the week, then the date. */
export function whenWords(kind: Dated, today: string): string {
  const next = nextDay(kind, today);
  if (!next) return '';
  if (next.away < 2) return next.away ? 'Tomorrow' : 'Today';
  return next.away < 7 ? at(next.day).toLocaleDateString('en-US', { weekday: 'long' }) : dayLabel(kind, today);
}

/**
 * What stands in "Coming up", at most three: the days within their own lead, soonest first, each until it's over, then a
 * season that is on. Never a quiet one, and never one that can't be made now.
 */
export function comingUp(kinds: SheetKind[], today: string): SheetKind[] {
  const open = kinds.filter((kind) => kind.open && !kind.quiet);
  const days = open.flatMap((kind) => { const next = nextDay(kind, today); return next && kind.lead && next.away <= kind.lead ? [{ kind, away: next.away }] : []; })
    .sort((a, b) => a.away - b.away).map(({ kind }) => kind);
  return [...days, ...open.filter((kind) => kind.season?.some(([from, to]) => today >= from && today <= to))].slice(0, 3);
}

/** When a day's cards are taken out again: `lead` days before it, the day it begins to stand in "Coming up". */
export function backOn(day: string, lead = 14): Date {
  const on = at(day);
  on.setDate(on.getDate() - lead);
  return on;
}
/** The month of that: "November". */
export const backIn = (day: string, lead?: number): string => backOn(day, lead).toLocaleDateString('en-US', { month: 'long' });
/** For one that can't be sent now: "Back in November"; '' for one without a day. */
export function backWords(kind: Pick<SheetKind, 'days' | 'lead'>, today: string): string {
  const next = nextDay(kind, today);
  return next ? `Back in ${backIn(next.day, kind.lead)}` : '';
}

/** Letters alone: "Mother’s Day" and "mothers day" are one, "b-day" is "bday", and "quinceañera" is "quinceanera". */
const plain = (text: string) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['’‘]/g, '').replace(/(^|[^a-z])([a-z])-(?=[a-z])/g, '$1$2').replace(/[^a-z0-9]+/g, ' ').trim();
const wordsOf = (text: string) => plain(text).split(' ').filter(Boolean);
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Whether one word is the other with a letter or two wrong ("birtday"): one for a word of five letters, two from eight. */
function nearly(a: string, b: string): boolean {
  const room = Math.min(a.length, b.length) >= 8 ? 2 : Math.min(a.length, b.length) >= 5 ? 1 : 0;
  if (!room || Math.abs(a.length - b.length) > room) return false;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length] <= room;
}

type Entry = { kind: SheetKind | null; later: SheetLater | null; order: number; terms: { words: string[]; name: boolean }[]; not: Set<string> };
type Index = { entries: Entry[]; filler: Set<string>; people: { row: CardSheetList['people'][number]; words: Set<string>; names: Set<string> }[]; named: Set<string> };
const indexes = new WeakMap<CardSheetList, Index>();
function indexOf(sheet: CardSheetList): Index {
  const kept = indexes.get(sheet);
  if (kept) return kept;
  const filler = new Set(wordsOf(sheet.filler));
  // A term's own small words don't have to be typed ("Fourth of July", "sorry for your loss").
  const term = (text: string, name = false) => { const all = wordsOf(text); const telling = all.filter((word) => !filler.has(word)); return { words: telling.length ? telling : all, name }; };
  const entry = (row: SheetKind | SheetLater, order: number, sheeted: boolean): Entry => ({
    kind: sheeted ? (row as SheetKind) : null, later: sheeted ? null : (row as SheetLater), order,
    terms: [term(row.name, true), ...(row.words ?? '').split(',').filter((one) => one.trim()).map((one) => term(one))],
    not: new Set((row.not ?? '').split(',').flatMap(wordsOf)),
  });
  const made: Index = {
    entries: [...sheet.kinds.map((kind, i) => entry(kind, i, true)), ...sheet.later.map((later, i) => entry(later, 100 + i, false))],
    filler,
    people: sheet.people.map((row) => ({ row, words: new Set(row.words.split(',').flatMap(wordsOf)), names: new Set((row.name ?? '').split(',').flatMap(wordsOf)) })),
    // "mothers day" is a day, not somebody's mother.
    named: new Set([...sheet.kinds, ...sheet.later].flatMap((row) => wordsOf(row.name))),
  };
  indexes.set(sheet, made);
  return made;
}

/**
 * How well these words name one occasion; 0: not at all. All the words of one of its terms have to be there, so "good
 * luck" isn't "good news"; the last may still be being typed. What is left over takes a little off. `full`: a term is all
 * there; `whole`: and nothing else is said; `words`: the ones it goes by. (`all`: with the words for people in them, which
 * "new neighbor" needs.)
 */
type Match = { score: number; full: boolean; whole: boolean; words: string[] };
function match(entry: Entry, said: string[], all: string[]): Match {
  const full = entry.terms.filter(({ words }) => words.every((word) => all.includes(word)));
  if (full.length) {
    const covered = new Set(full.flatMap(({ words }) => words));
    const left = said.filter((word) => !covered.has(word)).length;
    return { score: Math.max(...full.map(({ words, name }) => 100 + 20 * (words.length - 1) + (name ? 10 : 0))) - 6 * left, full: true, whole: !left, words: [...covered] };
  }
  const last = said[said.length - 1] ?? '';
  let score = 0;
  for (const { words, name } of entry.terms) {
    // Still typing: what is there is how the term begins.
    if (said.length <= words.length && said.slice(0, -1).every((word, i) => word === words[i]) && (last.length > 1 || said.length > 1) && words[said.length - 1].startsWith(last)) score = Math.max(score, name ? 60 : 42);
    else if (name && said.length === 1 && last.length > 2 && words.some((word) => word.startsWith(last))) score = Math.max(score, 46);
    else if (words.length === 1 && said.some((word) => nearly(word, words[0]))) score = Math.max(score, (name ? 56 : 40) - 4 * (said.length - 1));
  }
  return { score, full: false, whole: false, words: [] };
}

export type Found = {
  /** The cards there are for it, best first. */
  kinds: SheetKind[];
  /** Who the words name: `said` as it's read back ("your sister", "Mom"), `name` when it can go on the envelope. */
  person: { said: string; name: string | null } | null;
  /**
   * The card for any occasion, for what has none of its own yet or isn't known here: `says` is what to write on it.
   * `quiet`: it's for a hard day, so it begins with a quiet picture. With no `says`, nobody's words are put on it for them.
   * `kind`: the occasion it stands in for, when it's one of ours (sheet `later`).
   */
  own: { name: string; says: string; quiet: boolean; kind?: string } | null;
  /** That one is the answer, and `kinds` only come close. */
  ownFirst: boolean;
};

const LEADING = new Set('a an the for to my our send sending write make i im need want get some'.split(' '));
const TRAILING = new Set('a an the for to my our of and'.split(' '));
/** What they typed, as it can stand on a card: "a good luck card for my brother" is "Good luck". */
function asWritten(text: string, person: Set<string>, limit: number): string {
  let words = text.trim().split(/\s+/).filter((word) => !/^e?-?cards?$/i.test(word));
  const who = words.findIndex((word) => person.has(plain(word)));
  if (who >= 0 && who === words.length - 1) words = words.slice(0, who);
  while (words.length && LEADING.has(plain(words[0]))) words.shift();
  while (words.length && TRAILING.has(plain(words[words.length - 1]))) words.pop();
  let line = '';
  for (const word of words) { const next = line ? `${line} ${word}` : word; if ([...next].length > limit) break; line = next; }
  return capital(line || [...words.join(' ')].slice(0, limit).join(''));
}

/** What someone typed: the cards it may be for, who it's for, and the card for any occasion with their words on it. Null while it says nothing. */
export function findCards(sheet: CardSheetList, text: string, today: string, limit = 40): Found | null {
  if (!text.trim()) return null;
  const { entries, filler, people, named } = indexOf(sheet);
  // "sister", "sisters" and "sister's", but not "mothers", which is a day's name.
  const personOf = (word: string) => people.find((p) => p.words.has(word)) ?? (word.endsWith('s') && !named.has(word) ? people.find((p) => p.words.has(word.slice(0, -1))) : undefined);
  const typed = wordsOf(text.replace(/(\p{L}+)['’]s(?!\p{L})/gu, (whole, one: string) => (people.some((p) => p.words.has(plain(one))) && !named.has(`${plain(one)}s`) ? one : whole)));
  // Another alphabet: their words, as they are.
  if (!typed.length) { const words = asWritten(text, new Set(), limit); return { kinds: [], person: null, own: { name: words, says: words, quiet: false }, ownFirst: true }; }

  // One letter tells nothing yet.
  if (typed.join('').length < 2) return null;

  const whos = [...new Set(typed.filter((word) => personOf(word)))];
  const someone = whos.length ? personOf(whos[0])! : null;
  const all = typed.filter((word) => !filler.has(word));
  const said = all.filter((word) => !personOf(word));
  const excluded = (entry: Entry) => typed.some((word) => entry.not.has(word));
  /** Who it's for, when it is one person and not part of what it's called ("new mom"). */
  const personIn = (called: string[]): Found['person'] => {
    if (!someone || whos.length > 1 || called.includes(whos[0])) return null;
    const one = someone.words.has(whos[0]) ? whos[0] : whos[0].slice(0, -1);
    if (/\bin law\b/.test(typed.join(' '))) return { said: `your ${one}-in-law`, name: null };
    return someone.names.has(one) ? { said: capital(one), name: capital(one) } : { said: `your ${one}`, name: null };
  };

  const scored = entries.filter((entry) => !excluded(entry)).map((entry) => ({ entry, ...match(entry, said, all) })).filter(({ score }) => score > 0)
    // While it's only the beginning of a word, a card there is goes before one there isn't yet.
    .sort((a, b) => b.score - a.score || Number(Boolean(b.entry.kind)) - Number(Boolean(a.entry.kind)) || a.entry.order - b.entry.order);

  // Only somebody, or nothing that tells: what they're usually sent, a near day first.
  if (!said.length && !scored.some(({ full }) => full)) {
    if (!someone) return null;
    const usual = someone.row.usual.split(' ');
    const near = comingUp(sheet.kinds, today).filter((kind) => usual.includes(kind.kind) || (kind.fits ?? '').split(' ').includes(someone.row.id));
    const rest = usual.flatMap((id) => sheet.kinds.find((kind) => kind.kind === id && kind.open && !near.includes(kind)) ?? []);
    const kinds = [...near.filter((kind) => kind.most), ...rest.slice(0, 1), ...near.filter((kind) => !kind.most), ...rest.slice(1)]
      .filter((kind) => !excluded(entries.find((entry) => entry.kind === kind)!));
    // "mother" also begins a day's name.
    const day = whos[0].length > 3 ? entries.find((entry) => !excluded(entry) && wordsOf((entry.kind ?? entry.later!).name)[0]?.startsWith(whos[0])) : undefined;
    return {
      kinds: day?.kind ? [day.kind, ...kinds.filter((kind) => kind !== day.kind)] : kinds,
      person: personIn([]), own: day?.later?.says ? { name: day.later.name, says: day.later.says, quiet: false } : null, ownFirst: !kinds.length,
    };
  }

  const words = asWritten(text, new Set(whos), limit);
  const theirs = { name: words, says: words, quiet: false };
  const top = scored[0];
  if (!top) return { kinds: [], person: personIn([]), own: theirs, ownFirst: true };
  const { later } = top.entry;
  // Someone has died: whoever is named may be the one who did ("my dad passed"), so nobody's name goes along.
  const person = (top.entry.kind ?? later)?.mourns ? null : personIn(top.words);
  const likely = scored.filter(({ score }) => score >= top.score * 0.65);
  const kinds = likely.flatMap(({ entry }) => (entry.kind && entry.kind.kind !== 'any_occasion' ? [entry.kind] : []));
  // A hard day we have no words for: the card is offered, and none with it.
  if (later && !later.says) return { kinds, person: null, own: { name: later.name, says: '', quiet: true, kind: later.kind }, ownFirst: true };
  // It's known, only without a card of its own yet: its own words, unless they said more ("50th anniversary").
  if (later) return { kinds, person, own: { ...(top.full && !top.whole ? theirs : { name: later.name, says: later.says! }), quiet: Boolean(later.quiet), kind: later.kind }, ownFirst: true };
  if (top.entry.kind?.kind === 'any_occasion') return { kinds, person, own: { name: '', says: '', quiet: false }, ownFirst: true };
  // They said more than the card's own name, or something else there is no card for yet: their words can go on one too.
  const other = likely.find(({ entry, full }) => full && entry.later?.says)?.entry.later;
  const own = other ? { name: other.name, says: other.says!, quiet: Boolean(other.quiet) } : top.full && !top.whole ? theirs : null;
  return { kinds, person, own: top.entry.kind?.quiet ? null : own, ownFirst: false };
}

/**
 * Whether a search across all of Pantopus is for a card to send, and which: "birthday card", "a card for mom", "good luck
 * card", or just the name of an occasion there is a card for ("Valentine's Day"). `found` null: any card ("cards"). Null when it isn't:
 * "gift card", "business cards", or anything else that only shares a word with one.
 */
export function cardAsked(sheet: CardSheetList, text: string, today: string): { found: Found | null } | null {
  const words = wordsOf(text);
  const asked = words.some((word) => word === 'card' || word === 'cards' || word === 'ecard' || word === 'ecards');
  const other = new Set(wordsOf(sheet.other_cards ?? ''));
  if (asked && words.some((word) => other.has(word))) return null;
  const found = findCards(sheet, text, today);
  if (asked) return { found };
  // Without the word, only the name of a day there is a card for: "birthday cake" and "moving" are looking for something else.
  const { filler } = indexOf(sheet);
  const only = (name: string) => wordsOf(name).filter((word) => !filler.has(word)).join(' ').replace(/s$/, '');
  return found?.kinds[0] && !found.ownFirst && only(text) === only(found.kinds[0].name) ? { found } : null;
}
