// ============================================================
// What a letter's or card's link says before it's opened: the preview shown in the message it was sent in. Shared by
// /open/[mailId] and a card's short link, /c/[code].
// ============================================================

import { cache } from 'react';
import type { Metadata } from 'next';
import { API_BASE_URL, APP_WEB_URL } from '@pantopus/utils';
import { firstNameOf } from '@/components/mailbox/cards/cardArt';
import { monthDay, occasionWords } from '@/components/mailbox/cards/cardOccasions';
import { launchFeatures } from '@/lib/featureFlags';
import { publicReadLimit } from '@/lib/publicReadLimit';

const LETTER: Metadata = {
  metadataBase: new URL('https://pantopus.com'),
  title: 'A letter for you',
  description: 'Someone sent you a letter on Pantopus.',
  robots: { index: false, follow: false },
};

/**
 * Who it's for and from, as the preview says it in the message the link was sent in: first names only (December 21, 2026).
 * "Someone sent you a card", from a name nobody knows, is what a scam says; the person who has the link was sent it by
 * the person it names. Never the note or the picture.
 */
type Names = { to: string | null; from: string | null };
const titleOf = (kind: string, { to }: Names) => `A ${kind} for ${to || 'you'}`;
const lineOf = (kind: string, { from }: Names) => (from ? `From ${from}. Tap to open it.` : `Someone sent you a ${kind} on Pantopus.`);

const SEALED_PICTURE = '/holiday-cards/share/sealed-link.jpg';
function christmasMetadata(names: Names): Metadata {
  const title = titleOf('Christmas card', names);
  const description = lineOf('Christmas card', names);
  return {
    metadataBase: new URL(APP_WEB_URL),
    title,
    description,
    robots: { index: false, follow: false },
    openGraph: { title, description, type: 'website', images: [{ url: SEALED_PICTURE, width: 1200, height: 630, alt: 'A sealed red envelope with a gold wax seal' }] },
    twitter: { card: 'summary_large_image', title, description, images: [SEALED_PICTURE] },
  };
}

/** A thank-you card's link (Wave 5): its words, and its design's own link picture (made for its email) when known. */
function thanksMetadata(design: string | null, names: Names): Metadata {
  const title = titleOf('thank-you card', names);
  const description = lineOf('thank-you card', names);
  const image = design && /^thank-you-\d{2}$/.test(design) ? `/holiday-cards/share/${design}-link.jpg` : null;
  return {
    metadataBase: new URL(APP_WEB_URL),
    title,
    description,
    robots: { index: false, follow: false },
    openGraph: { title, description, type: 'website', ...(image ? { images: [{ url: image, width: 1200, height: 630, alt: 'A thank-you card on its cream envelope' }] } : {}) },
    twitter: { card: image ? 'summary_large_image' : 'summary', title, description, ...(image ? { images: [image] } : {}) },
  };
}

/** The year-round photo card's link: the server's name for it, and its email's picture (never the sender's photo). */
function photoMetadata(name: string, names: Names): Metadata {
  const title = titleOf(name, names);
  const line = lineOf(name, names);
  const image = '/holiday-cards/share/photo-card-link.jpg';
  return {
    metadataBase: new URL(APP_WEB_URL),
    title,
    description: line,
    robots: { index: false, follow: false },
    openGraph: { title, description: line, type: 'website', images: [{ url: image, width: 1200, height: 630, alt: `A ${name} on a cream envelope` }] },
    twitter: { card: 'summary_large_image', title, description: line, images: [image] },
  };
}

/** The link of a card for another day: its envelope, and when it opens. Never the card's own picture, or a new address. */
function dayMetadata({ kind, name, sealed, day }: NonNullable<CardLink['day']>, names: Names): Metadata {
  const title = titleOf(name, names);
  const from = names.from ? `From ${names.from}. ` : '';
  const when = kind === 'new_year' ? 'at midnight' : day ? monthDay(day) : null;
  const description = sealed && when ? `${from}It opens ${when}.` : `${from}Tap to open it.`;
  const { url: image, alt } = occasionWords(kind)!.picture;
  return {
    metadataBase: new URL(APP_WEB_URL),
    title,
    description,
    robots: { index: false, follow: false },
    openGraph: { title, description, type: 'website', images: [{ url: image, width: 1200, height: 630, alt }] },
    twitter: { card: 'summary_large_image', title, description, images: [image] },
  };
}
export type CardLink = {
  names: Names; thanks: { design: string | null } | null; photo: { name: string } | null;
  /**
   * A card for another day (cardOccasions): its kind and name, whether it's still sealed (by its sender's clock unless the
   * reader's time zone was given), and the day it opens.
   */
  day: { kind: string; name: string; sealed: boolean; day: string | null } | null;
};

/**
 * Whether this link is a card's, who it's for and from, and a thank-you card's (Wave 5) design. Only the server knows,
 * and it tells only that. Shared by the page and its metadata.
 */
export const cardLink = cache(async (mailId: string, token: string, timeZone?: string): Promise<CardLink | null> => {
  if (!launchFeatures.cardTable || !token) return null;
  try {
    const response = await fetch(`${API_BASE_URL.replace(/\/+$/, '')}/api/mailbox/claim/${encodeURIComponent(mailId)}?token=${encodeURIComponent(token)}${timeZone ? `&tz=${encodeURIComponent(timeZone)}` : ''}`, {
      cache: 'no-store',
      signal: publicReadLimit(),
      headers: { Accept: 'application/json' },
    });
    type Card = { kind?: string; name?: string; to_name?: string | null; front?: { design?: string | null } | null; sealed?: boolean; opens_day?: string; web_only?: boolean };
    const answer = await response.json() as { mail?: { senderName?: string; card?: Card | null }; card?: Card | null };
    const card = answer.mail?.card || answer.card;
    if (!card) return null;
    // "Someone nearby" is the server's word for a sender whose account and name are gone.
    const sender = answer.mail?.senderName === 'Someone nearby' ? null : answer.mail?.senderName;
    return {
      names: { to: card.to_name?.trim() || null, from: sender ? firstNameOf(sender) : null },
      thanks: card.kind === 'thank_you' ? { design: card.front?.design ?? null } : null,
      // Its name is the server's; kept to letters, spaces and hyphens since it goes into the page's title.
      photo: card.kind === 'photo' ? { name: /^[\p{L} -]{1,40}$/u.test(card.name ?? '') ? (card.name as string) : 'photo card' } : null,
      day: card.web_only && card.kind && occasionWords(card.kind)
        ? { kind: card.kind, name: /^[\p{L} -]{1,40}$/u.test(card.name ?? '') ? (card.name as string) : 'card', sealed: card.sealed === true, day: card.opens_day ?? null } : null,
    };
  } catch {
    return null;
  }
});

/** The link's own page title and preview; a letter's when it isn't a card's, or can't be read. */
export function linkMetadata(link: CardLink | null): Metadata {
  if (!link) return LETTER;
  if (link.day) return dayMetadata(link.day, link.names);
  if (link.thanks) return thanksMetadata(link.thanks.design, link.names);
  return link.photo ? photoMetadata(link.photo.name, link.names) : christmasMetadata(link.names);
}

/** The card a short link's code names (GET /api/mailbox/claim/code/:code), or null when there is none. */
export const cardByCode = cache(async (code: string): Promise<{ mailId: string | null; answered: boolean }> => {
  if (!launchFeatures.cardTable) return { mailId: null, answered: true };
  try {
    const response = await fetch(`${API_BASE_URL.replace(/\/+$/, '')}/api/mailbox/claim/code/${encodeURIComponent(code)}`, {
      cache: 'no-store',
      signal: publicReadLimit(),
      headers: { Accept: 'application/json' },
    });
    if (response.status === 404) return { mailId: null, answered: true };
    const answer = await response.json() as { mail_id?: string };
    return { mailId: answer.mail_id ?? null, answered: response.ok };
  } catch {
    return { mailId: null, answered: false };
  }
});
