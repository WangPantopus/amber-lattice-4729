// ============================================================
// /c/[code] — the short link of a card made without an account (GuestCardMaker): the same page as /open/[mailId], with
// the code as the link's token. Never indexed or cached, and sent with no referrer (next.config.js): the code opens the
// card. Hidden with the card table (launch key card_table).
// ============================================================

import type { Metadata, Viewport } from 'next';
import OpenLetterView, { CardLinkMissing } from '@/components/mailbox/OpenLetterView';
import { cardByCode, cardLink, linkMetadata, NIGHT } from '../../open/_lib/cardLink';

type CodeParams = { params: Promise<{ code: string }> };

export async function generateMetadata({ params }: CodeParams): Promise<Metadata> {
  const { code } = await params;
  const { mailId } = await cardByCode(code);
  const link = mailId ? await cardLink(mailId, code) : null;
  return link ? linkMetadata(link) : { title: 'A card for you', robots: { index: false, follow: false } };
}

/** A New Year card's page is a night street (NewYearNight); any other card's is the table. */
export async function generateViewport({ params }: CodeParams): Promise<Viewport> {
  const { code } = await params;
  const { mailId } = await cardByCode(code);
  const link = mailId ? await cardLink(mailId, code) : null;
  return { width: 'device-width', initialScale: 1, themeColor: link?.night ? NIGHT : '#171e2d' };
}

export default async function ShortCardLinkPage({ params }: CodeParams) {
  const { code } = await params;
  const { mailId, answered } = await cardByCode(code);
  if (!mailId) return <CardLinkMissing answered={answered} />;
  return <OpenLetterView mailId={mailId} token={code} isCard night={Boolean((await cardLink(mailId, code))?.night)} />;
}
