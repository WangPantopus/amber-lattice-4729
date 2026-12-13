// ============================================================
// /open/[mailId]?token=… — a letter for someone who isn't on Pantopus
// yet. The letter's email (or text) links here. Never indexed or
// cached, and sent with no referrer (next.config.js): the link carries
// the claim token. Hidden unless both mail_extras and mailbox are on
// (launch cuts #8 and #10, src/lib/featureFlags.ts). With card_table on, a
// Christmas card's link previews as the fixed sealed envelope, never the
// card, whoever it's for and whoever sent it. A thank-you card (Wave 5) is
// never sealed: its link previews as its design's own link picture, the one
// its email shows, and says "thank-you card". The year-round photo card
// (`kind: 'photo'`) is never sealed either: its link previews as the stock
// picture on the cream envelope (its email's picture, never the sender's
// photo) and says what the server calls it.
// ============================================================

import { cache } from 'react';
import type { Metadata, Viewport } from 'next';
import { API_BASE_URL, APP_WEB_URL } from '@pantopus/utils';
import OpenLetterView from '@/components/mailbox/OpenLetterView';
import { launchFeatures } from '@/lib/featureFlags';

const LETTER: Metadata = {
  metadataBase: new URL('https://pantopus.com'),
  title: 'A letter for you',
  description: 'Someone sent you a letter on Pantopus.',
  robots: { index: false, follow: false },
};

const CARD_TITLE = 'A Christmas card for you';
const CARD_LINE = 'Someone sent you a Christmas card on Pantopus.';
const CARD: Metadata = {
  metadataBase: new URL(APP_WEB_URL),
  title: CARD_TITLE,
  description: CARD_LINE,
  robots: { index: false, follow: false },
  openGraph: {
    title: CARD_TITLE,
    description: CARD_LINE,
    type: 'website',
    images: [{ url: '/holiday-cards/share/sealed-link.jpg', width: 1200, height: 630, alt: 'A sealed red envelope with a gold wax seal' }],
  },
  twitter: { card: 'summary_large_image', title: CARD_TITLE, description: CARD_LINE, images: ['/holiday-cards/share/sealed-link.jpg'] },
};

const THANKS_TITLE = 'A thank-you card for you';
const THANKS_LINE = 'Someone sent you a thank-you card on Pantopus.';
/** A thank-you card's link (Wave 5): its words, and its design's own link picture (made for its email) when known. */
function thanksMetadata(design: string | null): Metadata {
  const image = design && /^thank-you-\d{2}$/.test(design) ? `/holiday-cards/share/${design}-link.jpg` : null;
  return {
    metadataBase: new URL(APP_WEB_URL),
    title: THANKS_TITLE,
    description: THANKS_LINE,
    robots: { index: false, follow: false },
    openGraph: { title: THANKS_TITLE, description: THANKS_LINE, type: 'website', ...(image ? { images: [{ url: image, width: 1200, height: 630, alt: 'A thank-you card on its cream envelope' }] } : {}) },
    twitter: { card: image ? 'summary_large_image' : 'summary', title: THANKS_TITLE, description: THANKS_LINE, ...(image ? { images: [image] } : {}) },
  };
}

/** The year-round photo card's link: the server's name for it, and its email's picture (never the sender's photo). */
function photoMetadata(name: string): Metadata {
  const title = `A ${name} for you`;
  const line = `Someone sent you a ${name} on Pantopus.`;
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

type CardLink = { thanks: { design: string | null } | null; photo: { name: string } | null };

/**
 * Whether this link is a card's, and a thank-you card's (Wave 5) with its design. Only the server knows, and it tells
 * only that. Shared by the page and its metadata.
 */
const cardLink = cache(async (mailId: string, token: string): Promise<CardLink | null> => {
  if (!launchFeatures.cardTable || !token) return null;
  try {
    const response = await fetch(`${API_BASE_URL.replace(/\/+$/, '')}/api/mailbox/claim/${encodeURIComponent(mailId)}?token=${encodeURIComponent(token)}`, {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    type Card = { kind?: string; name?: string; front?: { design?: string | null } | null };
    const answer = await response.json() as { mail?: { card?: Card | null }; card?: Card | null };
    const card = answer.mail?.card || answer.card;
    if (!card) return null;
    return {
      thanks: card.kind === 'thank_you' ? { design: card.front?.design ?? null } : null,
      // Its name is the server's; kept to letters, spaces and hyphens since it goes into the page's title.
      photo: card.kind === 'photo' ? { name: /^[\p{L} -]{1,40}$/u.test(card.name ?? '') ? (card.name as string) : 'photo card' } : null,
    };
  } catch {
    return null;
  }
});

type OpenLetterParams = {
  params: Promise<{ mailId: string }>;
  searchParams: Promise<{ token?: string | string[] }>;
};

export async function generateMetadata({ params, searchParams }: OpenLetterParams): Promise<Metadata> {
  const { mailId } = await params;
  const { token } = await searchParams;
  const link = await cardLink(mailId, typeof token === 'string' ? token : '');
  return !link ? LETTER : link.thanks ? thanksMetadata(link.thanks.design) : link.photo ? photoMetadata(link.photo.name) : CARD;
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#f6f7f9',
};

export default async function OpenLetterPage({ params, searchParams }: OpenLetterParams) {
  const { mailId } = await params;
  const { token } = await searchParams;
  const claimToken = typeof token === 'string' ? token : '';
  return <OpenLetterView mailId={mailId} token={claimToken} isCard={Boolean(await cardLink(mailId, claimToken))} />;
}
