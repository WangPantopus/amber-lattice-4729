/**
 * The cards someone made on this device without an account (GuestCardMaker): each one's link and the key that takes it
 * back, which nothing else holds. Kept in this browser only, for as long as a card waits (90 days), so closing the page
 * before the link was sent doesn't lose the card. Never sent anywhere; "Forget these" empties it.
 */
export type MadeCard = {
  id: string;
  link: string;
  /** The sender's own key to take it back. */
  keep: string;
  design: string;
  to: string;
  /** When it was made (ms). */
  at: number;
  /** Its link was shared from here, or only copied (which may never have been pasted). */
  handedOn?: 'shared' | 'copied';
  /** A card for another day (cardOccasions): the server's name for it ("New Year card"), its kind, when it opens (ISO) and the
   *  day that is ("2027-01-16"). */
  kind?: string;
  name?: string;
  opensAt?: string;
  opensDay?: string;
  /** "We've moved": the new address is on it (never the address itself). */
  address?: boolean;
};

const KEY = 'pantopus:cards-made-here';
const NAME_KEY = 'pantopus:card-from-name';
const WAITS_MS = 90 * 24 * 60 * 60_000;
const MOST = 40;
const CHANGED = 'pantopus:cards-made-here-changed';

const isMade = (x: unknown): x is MadeCard => {
  const m = x as MadeCard | null;
  return Boolean(m) && [m!.id, m!.link, m!.keep, m!.design].every((v) => typeof v === 'string' && v.length > 0 && v.length < 400)
    && typeof m!.to === 'string' && Number.isFinite(m!.at);
};

/** When its link stops working: its 90 days are counted from the day it opens. */
const lastsUntil = (m: MadeCard) => Math.max(m.at, Date.parse(m.opensAt ?? '') || 0) + WAITS_MS;
/** Newest first; one past its 90 days is gone. */
export function cardsMadeHere(): MadeCard[] {
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(KEY) || '[]');
    return Array.isArray(kept) ? kept.filter(isMade).filter((m) => Date.now() < lastsUntil(m)).sort((a, b) => b.at - a.at) : [];
  } catch {
    return [];
  }
}

function write(cards: MadeCard[]) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(cards.slice(0, MOST)));
    window.dispatchEvent(new Event(CHANGED));
  } catch { /* storage off: the card's own screen still has its link */ }
}

export const keepMadeCard = (card: MadeCard) => write([card, ...cardsMadeHere().filter((m) => m.id !== card.id)]);
export const markHandedOn = (id: string, how: 'shared' | 'copied') =>
  write(cardsMadeHere().map((m) => (m.id === id && m.handedOn !== 'shared' ? { ...m, handedOn: how } : m)));
export const forgetMadeCard = (id: string) => write(cardsMadeHere().filter((m) => m.id !== id));
export const forgetMadeCards = () => write([]);

/** Calls back whenever the list changes, here or in another tab. Answers how to stop. */
export function onMadeCardsChange(changed: () => void): () => void {
  window.addEventListener(CHANGED, changed);
  window.addEventListener('storage', changed);
  return () => {
    window.removeEventListener(CHANGED, changed);
    window.removeEventListener('storage', changed);
  };
}

/** The name they signed their last card with, for the next one. */
export function lastFromName(): string {
  try { return window.localStorage.getItem(NAME_KEY)?.slice(0, 40) ?? ''; } catch { return ''; }
}
export function keepFromName(name: string): void {
  try { window.localStorage.setItem(NAME_KEY, name); } catch { /* storage off */ }
}

/** "Send Ana one back": who the next card made here is for, until the maker opens on one (this tab only). */
const TO_KEY = 'pantopus:card-next-to';
export function rememberCardTo(name: string): void {
  try { window.sessionStorage.setItem(TO_KEY, name.slice(0, 40)); } catch { /* storage off: they type it */ }
}
export function cardToHere(): string {
  try { return window.sessionStorage.getItem(TO_KEY) ?? ''; } catch { return ''; }
}

/**
 * What the next card for any occasion is for, in their words, until it's sealed (this tab only): never in an address, which
 * is kept and shared. `quiet`: it's for a hard day, so its page is a quiet one.
 */
const WORDS_KEY = 'pantopus:card-next-words';
const QUIET_KEY = 'pantopus:card-next-quiet';
export function rememberCardWords(words: string, quiet = false): void {
  try {
    window.sessionStorage.setItem(WORDS_KEY, words.slice(0, 40));
    if (quiet) window.sessionStorage.setItem(QUIET_KEY, '1'); else window.sessionStorage.removeItem(QUIET_KEY);
  } catch { /* storage off: they type it */ }
}
export function cardWordsHere(): string {
  try { return window.sessionStorage.getItem(WORDS_KEY) ?? ''; } catch { return ''; }
}
export function quietCardHere(): boolean {
  try { return window.sessionStorage.getItem(QUIET_KEY) === '1'; } catch { return false; }
}

/** The link as people read it, without "https://". */
export const plainLink = (link: string) => link.replace(/^https?:\/\//, '');

/** Hand a card's link on with the phone's share sheet, else copy it. Answers what happened. */
export async function handOn(link: string, words: { title: string; text: string }, copyOnly = false): Promise<'shared' | 'copied' | 'dismissed' | 'failed'> {
  if (!copyOnly && typeof navigator !== 'undefined' && 'share' in navigator) {
    try {
      await navigator.share({ ...words, url: link });
      return 'shared';
    } catch (error) {
      if ((error as { name?: string } | null)?.name === 'AbortError') return 'dismissed';
      // The share sheet didn't open here (some in-app browsers): copy it instead.
    }
  }
  try {
    await navigator.clipboard.writeText(link);
    return 'copied';
  } catch {
    return 'failed';
  }
}
