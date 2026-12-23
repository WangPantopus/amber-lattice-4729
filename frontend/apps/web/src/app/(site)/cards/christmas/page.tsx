// ============================================================
// /cards/christmas — every Christmas card there is, in its collections. It opened as /cards and moved here when that page
// became the sheet of every occasion (December 23, 2026). It stays up all year: once Christmas cards are over (the server's
// `open: false`) they can be looked at, and it says when they are back. Public and indexable. Hidden unless Christmas cards
// are on (the server's /api/mailbox/cards/designs answers 404 otherwise). ?ref= is the invite code of whoever shared it,
// kept for sign-up.
// ============================================================

import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { SITE_URL } from '@/lib/site/jsonLd';
import { PublicCardsPage, PublicCardsTrouble, PublicShelvesPage } from '@/components/mailbox/cards/PublicCards';
import CardsGoal from '@/components/mailbox/cards/CardsGoal';
import { backIn } from '@/components/mailbox/cards/cardSearch';
import { cardsStoreLink, fetchCardJourneyGoal, fetchPublicCardDesigns, getStoreDownloadCta, goalWorthShowing, publicShelvesOn, shareRefFrom, sheetOf, storePlatform } from '@/lib/publicShare';
import type { PublicCardDesigns } from '@/lib/publicShare';
import type { PublicCardsStore } from '@/components/mailbox/cards/PublicCards';
import { cardListLd, cardTrailLd, cardsInPageOrder, cardsJsonLd, CHRISTMAS_STEP } from '../_lib/structuredData';

// Rendered on every request. A build or a first visit that met the server with
// cards off (or down) would otherwise be saved as a fixed "not found" page, and
// stay that way until the next web deploy (production, November 9).
export const dynamic = 'force-dynamic';

// TITLE and DESCRIPTION are the shared link's card; the page's own title and description say what people search for
// ("digital Christmas cards", "Christmas ecards", "send online") and count the cards from the list the page draws.
const TITLE = 'Christmas cards you can send on Pantopus';
const DESCRIPTION = 'Pick a card and send it to someone. It arrives with their morning mail, and they open it like real mail.';
const DESCRIPTION_IMPROVED = 'Pick a card, write a note, and share by link or email. They open it on a real table right in their browser — free, no account needed.';
const PAGE_TITLE = 'Digital Christmas cards and ecards to send online | Pantopus';
const IMAGE = { url: '/holiday-cards/share/christmas-2026-08-link.jpg', width: 1200, height: 630, alt: 'A Christmas card lying on its open envelope' };

/** Between two seasons: the next Christmas on the sheet, and how long before it these cards are back. Null while they can be sent. */
function awayUntil(data: PublicCardDesigns | null) {
  const row = data?.open === false ? sheetOf(data)?.kinds.find((kind) => kind.kind === 'christmas') : null;
  return row?.days?.[0] ? { day: row.days[0], lead: row.lead } : null;
}

export async function generateMetadata(): Promise<Metadata> {
  // The same answer the page draws, kept a minute (fetchPublicCardDesigns).
  const { data } = await fetchPublicCardDesigns();
  const cards = data?.designs?.length ?? 0;
  const collections = data && publicShelvesOn(data) ? (data.collections ?? []).length : 0;
  const away = awayUntil(data);
  const socialDescription = away ? `Put away until ${backIn(away.day, away.lead)}. Have a look, or send a card for any day.` : data?.improved === true ? DESCRIPTION_IMPROVED : DESCRIPTION;
  const description = away ? `${cards} Christmas cards${collections > 1 ? ` in ${collections} collections` : ''}, put away until ${backIn(away.day, away.lead)}. Have a look, or write a card for any day and send its link.` : cards
    ? `${cards} Christmas cards${collections > 1 ? ` in ${collections} collections` : ''} to send online. Pick one, write a few words and sign it.${
        data?.link_free || data?.guest_send ? ' Free to send by link.' : data?.free_cards ? ` Your first ${data.free_cards} are free.` : ''
      } ${data?.improved === true ? 'They open it right in their browser — no account needed.' : 'It arrives with their morning mail.'}`
    : socialDescription;
  return {
    metadataBase: new URL(SITE_URL),
    title: { absolute: PAGE_TITLE },
    description,
    alternates: { canonical: '/cards/christmas' },
    robots: { index: true, follow: true },
    openGraph: { type: 'website', url: '/cards/christmas', siteName: 'Pantopus', title: TITLE, description: socialDescription, images: [IMAGE] },
    twitter: { card: 'summary_large_image', title: TITLE, description: socialDescription, images: [IMAGE.url] },
  };
}

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#171e2d' };

export default async function ChristmasCardsPage({ searchParams }: { searchParams: Promise<{ ref?: string | string[] }> }) {
  const [{ data, status }, goal] = await Promise.all([fetchPublicCardDesigns(), fetchCardJourneyGoal()]);
  if (status === 404) notFound();
  if (!data) return <PublicCardsTrouble />;
  const inviteCode = shareRefFrom((await searchParams).ref);
  const store = await phoneStore('/app/mailbox/cards', inviteCode);
  // The shared goal (travelling card Part 8): only while the travelling card is on (404 otherwise), the server answers,
  // and at least one card is travelling (an empty map and "0 of 50 states" say nothing on the day it's switched on);
  // while the card round is on, only from 10 states (goalWorthShowing).
  const goalShown = goal.data && goalWorthShowing(goal.data, data.improved === true, goal.data.travelling > 0)
    ? <CardsGoal goal={goal.data} /> : null;
  const away = awayUntil(data);
  const sheet = sheetOf(data) !== null;
  const shelves = publicShelvesOn(data);
  const { designs } = data;
  const collections = data.collections ?? [];
  // For search engines, every card the page shows, in its order, plus its breadcrumb (data only; nothing drawn).
  const list = (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: cardsJsonLd(cardListLd({ name: TITLE, path: '/cards/christmas', designs: cardsInPageOrder(designs, collections, shelves) })),
        }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: cardsJsonLd(cardTrailLd([CHRISTMAS_STEP])) }}
      />
    </>
  );
  // The shelves (server key card_shelves, card shelves SPEC Part D); without them, today's page.
  if (shelves) {
    return (
      <>
        <PublicShelvesPage
          sheet={sheet}
          away={away}
          designs={designs}
          collections={collections}
          opening={data.opening ?? null}
          inviteCode={inviteCode}
          store={store}
          freeCards={data.free_cards ?? null}
          goal={goalShown}
          year={data.year}
          improved={data.improved === true}
          mediaFreeLimit={data.media_free_limit ?? null}
          guestSend={data.guest_send === true}
        />
        {list}
      </>
    );
  }
  return (
    <>
      <PublicCardsPage
        sheet={sheet}
        away={away}
        designs={designs}
        collections={collections}
        inviteCode={inviteCode}
        store={store}
        freeCards={data.free_cards ?? null}
        goal={goalShown}
        year={data.year}
        improved={data.improved === true}
        mediaFreeLimit={data.media_free_limit ?? null}
        guestSend={data.guest_send === true}
      />
      {list}
    </>
  );
}

/**
 * On a phone, the store button that carries the sending flow (`path`) through the install, or the join link of the
 * code in `ref` when it is a creator's code (`cardsStoreLink`); null anywhere else.
 */
async function phoneStore(path: string, ref: string | null): Promise<PublicCardsStore | null> {
  const userAgent = (await headers()).get('user-agent') || '';
  const platform = storePlatform(userAgent);
  if (!platform) return null;
  const carried = await cardsStoreLink(path, ref);
  const cta = getStoreDownloadCta(userAgent, carried.path);
  return cta ? { href: cta.href, copyPath: cta.copyPath ?? null, platform, ...(carried.joins ? { joins: true } : {}) } : null;
}
