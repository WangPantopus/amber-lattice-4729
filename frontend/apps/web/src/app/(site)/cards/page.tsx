// ============================================================
// /cards — "What's it for?" (CardSheet; the founder's picks of December 23, 2026): the near days, Birthday and one's own
// picture as real cards, every other occasion as a stamp, and a box that finds one. Where a shared picture's slip sends people ("Send one at
// pantopus.com/cards"). The Christmas cards have a page of their own, /cards/christmas. Public and indexable. Hidden
// unless Christmas cards are on (the server's /api/mailbox/cards/designs answers 404 otherwise). ?ref= is the invite code
// of whoever shared it, kept for sign-up.
// ============================================================

import type { Metadata, Viewport } from 'next';
import { notFound, redirect } from 'next/navigation';
import { SITE_URL } from '@/lib/site/jsonLd';
import CardSheet from '@/components/mailbox/cards/CardSheet';
import { withRef } from '@/components/mailbox/cards/cardLinks';
import { todayPacific } from '@/components/mailbox/cards/cardOccasions';
import { CardsMadeHere } from '@/components/mailbox/cards/GuestCardMaker';
import { Foot, HowSendingWorks, PaperPage, PublicCardsTrouble } from '@/components/mailbox/cards/PublicCards';
import { fetchPublicCardDesigns, shareRefFrom, sheetOf } from '@/lib/publicShare';
import { cardTrailLd, cardsJsonLd, sheetLd } from './_lib/structuredData';

// Rendered on every request. A build or a first visit that met the server with
// cards off (or down) would otherwise be saved as a fixed "not found" page, and
// stay that way until the next web deploy (production, November 9).
export const dynamic = 'force-dynamic';

const PAGE_TITLE = 'Free ecards for any occasion, written by you | Pantopus';
const TITLE = 'What’s it for? A card for any occasion';
/** The cards there are today: a day's come down when it's over. */
const descriptionOf = (names: string[]) => `${names.length ? `${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]} cards, or one in your own words.` : 'A card in your own words.'} Write it and send its link. Free, with no account and no app.`;
const IMAGE = { url: '/holiday-cards/share/cards-link.jpg', width: 1200, height: 630, alt: 'Stamps for a birthday, a thank-you, a new address, Christmas, New Year and Valentine’s Day' };

export async function generateMetadata(): Promise<Metadata> {
  // The same answer the page draws, kept a minute (fetchPublicCardDesigns).
  const kinds = sheetOf((await fetchPublicCardDesigns()).data)?.kinds ?? [];
  const description = descriptionOf(kinds.filter((kind) => kind.open && !kind.quiet && kind.kind !== 'any_occasion').map((kind) => kind.name).slice(0, 6));
  return {
    metadataBase: new URL(SITE_URL),
    title: { absolute: PAGE_TITLE },
    description,
    alternates: { canonical: '/cards' },
    robots: { index: true, follow: true },
    openGraph: { type: 'website', url: '/cards', siteName: 'Pantopus', title: TITLE, description, images: [IMAGE] },
    twitter: { card: 'summary_large_image', title: TITLE, description, images: [IMAGE.url] },
  };
}

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#f6f1e7' };

export default async function CardsPage({ searchParams }: { searchParams: Promise<{ ref?: string | string[] }> }) {
  const { data, status } = await fetchPublicCardDesigns();
  if (status === 404) notFound();
  if (!data) return <PublicCardsTrouble />;
  const inviteCode = shareRefFrom((await searchParams).ref);
  const sheet = sheetOf(data);
  // The other occasions are switched off: Christmas cards are all there is.
  if (!sheet) redirect(withRef('/cards/christmas', inviteCode));
  return (
    <>
      <PaperPage>
        <CardSheet sheet={sheet} inviteCode={inviteCode} today={todayPacific()}>
          <CardsMadeHere />
          <HowSendingWorks freeCards={null} guestSend media={false} ownPicture={data.occasions?.some((one) => one.photo)} />
          <Foot guide={false} />
        </CardSheet>
      </PaperPage>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: cardsJsonLd(sheetLd(sheet)) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: cardsJsonLd(cardTrailLd([])) }} />
    </>
  );
}
