// ============================================================
// Christmas cards (launch key holiday_cards): the shared look. The pictures
// ship with the web app (public/holiday-cards/<design>.jpg, and a -thumb for
// grids); the card prints its caption, "CHRISTMAS, 2026" and a postmark under
// the picture, on paper the colour of the picture's own border.
// ============================================================

import type { CSSProperties } from 'react';

export const SERIF = "'Iowan Old Style', 'Hoefler Text', Charter, Georgia, serif";
/** The writing on the back: fountain-pen blue. */
export const INK = '#2c4a8a';
/** The flow's buttons and seals: wax red. */
export const WAX = '#8b1d1d';
export const POSTMARK_RED = '#b2413a';
/** The gold of the seals and lettering on the table (CardTable and CardRack's --gold). */
export const SEAL_GOLD = '#d8b76f';

// The cream paper of Mail's "Send a Christmas card" row, which every other way in to a card wears too (TABCARD): it
// keeps its paper in dark mode, only a touch dimmer.
export const CARD_PAPER = 'border border-[#e7dcc6] bg-[#fbf6ec] text-[#111827] [@media(prefers-color-scheme:dark)]:brightness-[0.94]';
export const CARD_PAPER_HOVER = 'hover:bg-[#f5efe3]';
/** Body text on the paper. */
export const CARD_PAPER_TEXT = 'text-[#4e5563]';
/** The quiet brown of the row's chevron: overlines and small print on the paper. */
export const CARD_PAPER_QUIET = 'text-[#8a7a62]';
/** The send flow's full-width wax button (with `style={{ backgroundColor: WAX }}`). */
export const WAX_BUTTON = 'flex h-12 w-full items-center justify-center gap-2 rounded-xl text-[16px] font-semibold text-[#fff7ed] transition hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8b1d1d] focus-visible:ring-offset-2 disabled:opacity-50';
/** The cream ink on wax red. */
export const WAX_INK = 'text-[#fff7ed]';
/** Wax-red fill and its ink, for a button that keeps its own shape. */
export const WAX_FILL = `bg-[#8b1d1d] ${WAX_INK} hover:brightness-110`;

export function cardPicture(design: string, size: 'full' | 'thumb' = 'full'): string {
  return `/holiday-cards/${design}${size === 'thumb' ? '-thumb' : ''}.jpg`;
}

/** A picture trimmed to the one shape every card has (launch key card_table). */
export function cardTrimmedPicture(design: string): string {
  return `/holiday-cards/card/${design}.jpg`;
}

/** The card on the table's art (launch key card_table). */
export const TABLE_ART = '/holiday-cards/table/';
/** The serif the card on the table prints in. */
export const PAPER_SERIF = 'ui-serif, "New York", Georgia, "Times New Roman", serif';

/** The picture's number, from the card or its design id ("christmas-2026-61"). */
function pictureNumber(number: number | null | undefined, design?: string | null): number {
  const picture = number ?? Number(String(design || '').split('-').pop());
  return Number.isInteger(picture) && picture > 0 ? picture : 1;
}

/**
 * Each collection's mood on the table (design plan Part 7), the same in every app. The server names it on every card
 * it sends (`mood`, card shelves SPEC A4, November 21); without it (an answer cached before it), by the picture's number:
 * Christmas with Jesus Christ (59-89) is reverence, Christmas with Santa (50-58 and 90-95) is Santa, every other is
 * nostalgia. The iPhone and Android apps know 59-89 from their builds after November 21; earlier builds know 59-67.
 */
export type CardMood = 'nostalgia' | 'reverence' | 'santa';
const MOODS: readonly string[] = ['nostalgia', 'reverence', 'santa'];
export function cardMood(number: number | null | undefined, design?: string | null, mood?: string | null): CardMood {
  if (mood && MOODS.includes(mood)) return mood as CardMood;
  const picture = pictureNumber(number, design);
  if (picture >= 59 && picture <= 89) return 'reverence';
  if ((picture >= 50 && picture <= 58) || (picture >= 90 && picture <= 95)) return 'santa';
  return 'nostalgia';
}

/** The small stamp a card carries, by its picture's number: the same in every app. Reverence cards carry the star. */
export function cardStampFile(number: number | null | undefined, design: string, mood?: string | null): string {
  if (cardMood(number, design, mood) === 'reverence') return `${TABLE_ART}stamp-star.webp`;
  const stamps = ['fir', 'peak', 'river'];
  return `${TABLE_ART}stamp-${stamps[(pictureNumber(number, design) - 1) % 3]}.webp`;
}

/** The one shared grey cloth is multiplied by this colour to make a picture's table. */
export function tableTint(hex: string | null | undefined): string {
  const value = /^#[0-9a-f]{6}$/i.test(hex ?? '') ? (hex as string) : '#3b4c6e';
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16) / 255);
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const channel = (c: number) => Math.round(Math.min(1, Math.max(0, (lum + (c - lum) * 1.12) * (0.135 / lum) * 1.7)) * 255);
  return `rgb(${channel(r)}, ${channel(g)}, ${channel(b)})`;
}

/** The table's colour at the darkened edge of the screen, for the browser's own bars. */
export function tableEdge(hex: string | null | undefined): string {
  const [r, g, b] = (tableTint(hex).match(/\d+/g) ?? ['45', '60', '89']).map((c) => Math.round(Number(c) * 0.5));
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * How large the handwritten line under a picture is, in hundredths of the card's width: a long one is smaller, so it ends
 * before the postmark (the hand runs up to 0.53 em a letter). Capitals run wider, so past the few any line has they count
 * for more: a sender's own line may be all capitals.
 */
export function handLineSize(text: string): number {
  const capitals = text.match(/\p{Lu}/gu)?.length ?? 0;
  return Math.min(4.8, 70 / Math.max(1, text.length * 0.53 + Math.max(0, capitals - 4) * 0.17));
}

/**
 * A Bible verse reference ("John 3:16 (KJV)"), the caption of the Christmas with Jesus Christ pictures. It prints in the
 * card's serif, italic, not in the pen, so the colon reads (design plan 1.12). Stored captions don't change.
 */
export function isVerseReference(caption: string | null | undefined): boolean {
  return /\d+:\d+(?:[-\u2013]\d+)?(?:\s*\([A-Z]+\))?$/u.test((caption || '').trim());
}

// Said with the name after it, never alone: "Aunt Lin", "Mr. Lee", "Your neighbors".
const GOES_WITH_A_NAME = /^(?:the|my|your|our|aunt|auntie|aunty|uncle|cousin|grandma|grandpa|granny|nana|papa|mr|mrs|ms|miss|dr|pastor|father|mother|sister|brother|coach|t[ií]a|t[ií]o|abuela|abuelo)\.? /i;
/**
 * The first name of a shown name ("Juniper H." is Juniper). A family, people signing together, or a name that starts with
 * what someone is called is said whole: "The Patel family", "Ana and Luis", "Aunt Lin". So is a name typed on a card made
 * without an account, whose words the server joins with no-break spaces.
 */
export function firstNameOf(name: string | null | undefined): string {
  const whole = (name || '').trim().replace(/[^\S\u00a0]+/g, ' ');
  if (GOES_WITH_A_NAME.test(whole) || /\s(?:and|&|y)\s| family$/i.test(whole)) return whole;
  return whole.split(' ')[0] || 'Someone';
}

/** A name typed on a card made without an account, for a line that may wrap: the server joins its words so the apps say it whole. */
export const looseName = (name: string | null | undefined): string => (name || '').replace(/\u00a0/g, ' ');

/** A small repeatable random: the same seed draws the same numbers in every app. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Paper grain over a flat colour, so the printed strip reads as card stock. */
export function paperStyle(paper: string): CSSProperties {
  return {
    backgroundColor: paper,
    backgroundImage: 'radial-gradient(rgba(120, 95, 60, 0.07) 1px, transparent 1.3px)',
    backgroundSize: '6px 6px',
  };
}

/** "DEC 18" for the postmark, from a calendar day (YYYY-MM-DD) or a time. */
export function postmarkDay(when: string | null | undefined): string {
  if (!when) return '';
  const date = new Date(when.length === 10 ? `${when}T12:00:00` : when);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toUpperCase();
}

/** The postmark's year: the year it was mailed, by the same clock as its day; `year` (the card's own) when there's no day.
 *  They differ on a New Year card, mailed in December for the year it brings in. */
export function postmarkYear(when: string | null | undefined, year: number): number {
  const date = when ? new Date(when.length === 10 ? `${when}T12:00:00` : when) : null;
  return date && !Number.isNaN(date.getTime()) ? date.getFullYear() : year;
}

/** Days from now until `iso`, counted by calendar day in this browser. */
export function daysUntil(iso: string, now = new Date()): number {
  const at = new Date(iso);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const end = new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();
  return Math.max(0, Math.round((end - start) / 86_400_000));
}

/** "in 6 days", "tomorrow", "today", for a count of days. */
export function daysAway(days: number): string {
  if (days <= 0) return 'today';
  if (days === 1) return 'tomorrow';
  return `in ${days} days`;
}

/** "in 6 days", "tomorrow", "today". */
export function inDays(iso: string, now = new Date()): string {
  return daysAway(daysUntil(iso, now));
}

/** "Friday, December 25", from a calendar day ("2026-12-25", read at noon here so no zone moves it a day) or a time. */
export function longDay(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
}

/** "Sat, Dec 19", from a time or a calendar day ("2026-12-19", read at noon here so no zone moves it a day). */
export function shortDay(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

/** When a card's email goes, by your clock: "Mon, Nov 16 at 7 a.m.". */
export function emailGoesAt(iso: string | null | undefined): string {
  return iso ? `${shortDay(iso)} at ${clockTime(iso)}` : '';
}

/** "7 a.m." */
export function clockTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: date.getMinutes() ? '2-digit' : undefined })
    .replace(' AM', ' a.m.').replace(' PM', ' p.m.');
}
