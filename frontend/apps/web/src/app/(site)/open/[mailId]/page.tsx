// ============================================================
// /open/[mailId]?token=… — a letter for someone who isn't on Pantopus
// yet. The letter's email (or text) links here. Never indexed or
// cached, and sent with no referrer (next.config.js): the link carries
// the claim token. Hidden unless both mail_extras and mailbox are on
// (launch cuts #8 and #10, src/lib/featureFlags.ts). With card_table on, a
// Christmas card's link previews as the fixed sealed envelope, never the
// card, with the first names of who it's for and from. A thank-you card (Wave 5) is
// never sealed: its link previews as its design's own link picture, the one
// its email shows, and says "thank-you card". The year-round photo card
// (`kind: 'photo'`) is never sealed either: its link previews as the stock
// picture on the cream envelope (its email's picture, never the sender's
// photo) and says what the server calls it.
// ============================================================

import type { Metadata, Viewport } from 'next';
import OpenLetterView from '@/components/mailbox/OpenLetterView';
import { cardLink, linkMetadata } from '../_lib/cardLink';

type OpenLetterParams = {
  params: Promise<{ mailId: string }>;
  searchParams: Promise<{ token?: string | string[] }>;
};

export async function generateMetadata({ params, searchParams }: OpenLetterParams): Promise<Metadata> {
  const { mailId } = await params;
  const { token } = await searchParams;
  return linkMetadata(await cardLink(mailId, typeof token === 'string' ? token : ''));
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
  const link = await cardLink(mailId, claimToken);
  return <OpenLetterView mailId={mailId} token={claimToken} isCard={Boolean(link)} day={link?.day?.kind ?? null} />;
}
