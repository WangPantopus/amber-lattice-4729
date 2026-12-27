'use client';

// ============================================================
// Cards that aren't Christmas cards (Wave 5, card improvements; the year-round photo card, December 13): a card whose
// read carries a `kind` ('thank_you', 'photo') is called by the server's `name` ("thank-you card", "photo card")
// wherever a Christmas card is called "Christmas card", and lies on the envelope the read names (`envelope: 'cream'`,
// the cream linen one). The strip is general: ANY card whose read carries `strip` prints it, verbatim, where a
// Christmas card prints "CHRISTMAS, 2026" ("THANK YOU, 2027", "2027", or whatever line the server sends later, on a
// Christmas design too). A card without those fields is drawn exactly as before. No date or word here comes from the
// browser's clock. A `kind` this build doesn't know is treated as these wherever they agree: its name, its strip, its
// envelope, no mantel and no share video.
// ============================================================

import { createContext } from 'react';
import type { HolidayCards } from '@pantopus/api';

/** What the card on screen prints under its picture and on its back's last line; null: "CHRISTMAS, {year}" as before. */
export const CardStripContext = createContext<string | null>(null);

/**
 * In the send flow: what a design prints (a thank-you design's strip; null for a Christmas card). A view that shows a
 * card other than the one chosen (the rack, the larger view) sets its own strip from it, card by card.
 */
export const CardStripOfContext = createContext<((designId: string) => string | null) | null>(null);

type Kinded = { kind?: string | null; name?: string | null } | null | undefined;
type Stripped = { strip?: string | null } | null | undefined;
type Enveloped = { envelope?: string | null } | null | undefined;

/** A thank-you card's read (Wave 5). */
export const isThankYouCard = (card: Kinded): boolean => card?.kind === 'thank_you';

/** The year-round photo card's read (`kind: 'photo'`): no mantel, share, share video, travel or "make public". */
export const isEverydayPhotoCard = (card: Kinded): boolean => card?.kind === 'photo';

/** A card of a kind of its own (thank-you, photo, or one this build doesn't know): not a Christmas card. */
export const isKindedCard = (card: Kinded): boolean => Boolean(card?.kind);

/** What the read says to print under the picture or photo, verbatim; null: "CHRISTMAS, {year}" as before. Any card's. */
export const cardStrip = (card: Stripped): string | null => card?.strip || null;

/** The cream linen envelope, where the read names it. */
export const isCreamCard = (card: Enveloped): boolean => card?.envelope === 'cream';
/** The envelopes that aren't the red one, by what the server calls them: a valentine's is 'blush', a sympathy card's 'mist'. */
const ENVELOPES = ['cream', 'blush', 'mist'] as const;
/** What the names of its envelope's pictures begin with ('cream-'), or nothing for the red one. */
export type EnvelopeArt = '' | `${(typeof ENVELOPES)[number]}-`;
export const envelopeArt = (card: Enveloped): EnvelopeArt => { const own = ENVELOPES.find((name) => name === card?.envelope); return own ? `${own}-` : ''; };

/** The read's own fields for a card of a kind, or with a strip, to hand on with the card; nothing for a card without. */
export function kindFields<K extends string, E extends string>(
  card: { kind?: K | null; name?: string | null; strip?: string | null; envelope?: E | null } | null | undefined,
): { kind?: K; name?: string; strip?: string; envelope?: E } {
  if (!card) return {};
  return {
    ...(card.kind ? { kind: card.kind } : {}),
    ...(card.name ? { name: card.name } : {}),
    ...(card.strip ? { strip: card.strip } : {}),
    ...(card.envelope ? { envelope: card.envelope } : {}),
  };
}

/** What to call the card, lower case: the server's `name` for a card of a kind, else "Christmas card". */
export const cardKindName = (card: Kinded): string => (isKindedCard(card) && card?.name ? card.name : 'Christmas card');

/** "A photo card" / "A Christmas card": the name with its article. */
export const cardKindA = (card: Kinded): string => `A ${cardKindName(card)}`;

/** The same with its first letter up ("Thank-you card"), for the start of a sentence or a label. */
export const cardKindTitle = (card: Kinded): string => {
  const name = cardKindName(card);
  return name.charAt(0).toUpperCase() + name.slice(1);
};

/** The back's last line: "PANTOPUS POST · THANK YOU 2026" for a strip, as "CHRISTMAS 2026" is printed today. */
export const stripFooter = (strip: string): string => strip.replace(/,\s*/, ' ');

/**
 * The way in's words: "Send a Christmas card"; the server's `thank_you.entry` once only thank-you cards are open (the
 * year-round photo card is then offered on Pick a card); or, with the year-round photo card alone to send (no
 * thank-you cards in the read), its own `entry`, which leads straight to the photo studio.
 */
export function cardEntry(cards: HolidayCards | null | undefined): string {
  if (!cards || !cards.improved) return 'Send a Christmas card';
  if (cards.thank_you?.only) return cards.thank_you.entry;
  if (!cards.open && !cards.thank_you && cards.photo_card_everyday) return cards.photo_card_everyday.entry;
  return 'Send a Christmas card';
}
