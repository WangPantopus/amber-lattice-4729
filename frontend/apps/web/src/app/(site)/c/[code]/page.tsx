// ============================================================
// /c/[code] — the short link of a card made without an account (GuestCardMaker): the same page as /open/[mailId], with
// the code as the link's token. Never indexed or cached, and sent with no referrer (next.config.js): the code opens the
// card. Hidden with the card table (launch key card_table).
// ============================================================

import type { Metadata, Viewport } from 'next';
import OpenLetterView, { CardLinkMissing } from '@/components/mailbox/OpenLetterView';
import { cardByCode, cardLink, linkMetadata } from '../../open/_lib/cardLink';
import { dayColor } from '@/components/mailbox/cards/cardOccasions';

type CodeParams = { params: Promise<{ code: string }> };

export async function generateMetadata({ params }: CodeParams): Promise<Metadata> {
  const { code } = await params;
  const { mailId } = await cardByCode(code);
  const link = mailId ? await cardLink(mailId, code) : null;
  return link ? linkMetadata(link) : { title: 'A card for you', robots: { index: false, follow: false } };
}

/** A card for another day has a page of its own (NewYearNight, CardDay), whose colour the browser's bars take from the first paint. */
export async function generateViewport({ params }: CodeParams): Promise<Viewport> {
  const { code } = await params;
  const { mailId } = await cardByCode(code);
  const link = mailId ? await cardLink(mailId, code) : null;
  return { width: 'device-width', initialScale: 1, themeColor: link?.day ? dayColor(link.day.kind) : '#171e2d' };
}

export default async function ShortCardLinkPage({ params }: CodeParams) {
  const { code } = await params;
  const { mailId, answered } = await cardByCode(code);
  if (!mailId) return <CardLinkMissing answered={answered} />;
  return <OpenLetterView mailId={mailId} token={code} isCard day={(await cardLink(mailId, code))?.day?.kind ?? null} />;
}
