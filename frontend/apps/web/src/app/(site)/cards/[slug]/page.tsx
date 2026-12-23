// ============================================================
// /cards/[slug] — one Christmas card on its table, with "Send this card to
// someone". What a shared card's link opens. Public and indexable, with the
// picture's Link preview. Never a person's name or note. Hidden unless
// Christmas cards are on (the server's /api/mailbox/cards/designs answers 404 otherwise). ?ref= is the invite
// code of whoever shared it, kept for sign-up.
// ============================================================

import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { notFound, permanentRedirect, redirect } from 'next/navigation';
import { SITE_URL, siteFaqLd } from '@/lib/site/jsonLd';
import { tableEdge } from '@/components/mailbox/cards/cardArt';
import { YOURS } from '@/components/mailbox/cards/cardLinks';
import { beforeDayPacific, dayWords, occasionAnswers, occasionWords, todayPacific } from '@/components/mailbox/cards/cardOccasions';
import { backIn } from '@/components/mailbox/cards/cardSearch';
import { OccasionAwayPage, OccasionCardPage } from '@/components/mailbox/cards/OccasionCards';
import RedEnvelopePage from '@/components/mailbox/cards/RedEnvelopePage';
import { PublicCardPage, PublicCardsTrouble } from '@/components/mailbox/cards/PublicCards';
import { launchFeatures } from '@/lib/featureFlags';
import { cardsStoreLink, fetchPublicCardDesigns, fetchPublicSharedCard, getStoreDownloadCta, inPhoneApp, occasionBySlug, openThankYou, publicShelvesOn, retiredDesign, shareRefFrom, sheetOf, storePlatform } from '@/lib/publicShare';
import type { PublicOccasion } from '@/lib/publicShare';
import type { PublicCardsStore } from '@/components/mailbox/cards/PublicCards';
import { cardDescription, cardLd, cardTrailLd, cardsJsonLd, CHRISTMAS_STEP, collectionOf, hasTwin } from '../_lib/structuredData';

// Rendered on every request. A build or a first visit that met the server with
// cards off (or down) would otherwise be saved as a fixed "not found" page, and
// stay that way until the next web deploy (production, November 9).
export const dynamic = 'force-dynamic';

type CardPageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ ref?: string | string[]; card?: string | string[]; /** An occasion's page: the picture it opens on. */ picture?: string | string[] }>;
};

/**
 * A card its sender made public (founder, 2026-11-29: Christmas cards can be public, private by default): its link is
 * this page with `?card=<its public id>`, and the page shows its words and the sender's first name beside the picture.
 * Null for any other visit, a link its sender turned off, or one for a different picture.
 */
async function sharedCardFor(slug: string, searchParams: CardPageProps['searchParams']) {
  const raw = (await searchParams).card;
  const id = Array.isArray(raw) ? raw[0] : raw;
  if (!id) return null;
  const card = await fetchPublicSharedCard(id);
  return card && card.slug === slug ? card : null;
}

/**
 * Another day's cards by their page's name (/cards/new-year, /cards/birthday), or null: made on that page and handed on by
 * link, on the table (launch key card_table). Outside its days, where it has any, its page says when it is back.
 */
async function occasionFor(slug: string) {
  return launchFeatures.cardTable ? occasionBySlug((await fetchPublicCardDesigns()).data, slug) : null;
}

/** The picture an occasion's page opens on, by its address: one of its own, or `YOURS` while a card can have its sender's; else null. */
async function pictureAsked(occasion: PublicOccasion, searchParams: CardPageProps['searchParams']): Promise<string | null> {
  const raw = (await searchParams).picture;
  const asked = Array.isArray(raw) ? raw[0] : raw;
  return asked && (asked === YOURS ? occasion.photo : occasion.designs.some((one) => one.id === asked)) ? asked : null;
}

/** The occasions' pages. One leads to all the cards while those are switched off, so a link to it is never a dead end. */
const OCCASION_PAGES = new Set(['birthday', 'thank-you', 'weve-moved', 'any-occasion', 'sympathy', 'new-year', 'lunar-new-year', 'valentines-day']);

/** Its row on the sheet, for the day it comes round next while its cards can't be sent. */
async function awayKind(kind: string) {
  const { data } = await fetchPublicCardDesigns();
  const row = data ? sheetOf(data)?.kinds.find((one) => one.kind === kind) : null;
  return row?.days?.length ? row : null;
}
/** Where a thank-you card's page leads up to: the page thank-you cards are made on, while there is one. */
async function thankYouUp() {
  const occasion = await occasionFor('thank-you');
  return occasion?.open ? { path: '/cards/thank-you', label: 'See the thank-you cards' } : { path: '/cards', label: 'See all the cards' };
}

async function designFor(slug: string) {
  const { data, status } = await fetchPublicCardDesigns();
  // A thank-you card's page (Wave 5) exists only while the server lists its collection as open.
  const thanks = openThankYou(data);
  const design = data?.designs.find((candidate) => candidate.slug === slug) ?? thanks.designs.find((candidate) => candidate.slug === slug) ?? null;
  const thanked = design?.kind === 'thank_you';
  const collection = data && design ? collectionOf(design, thanked ? thanks.collections : data.collections ?? []) : null;
  const twin = data && design && !thanked ? hasTwin(design, data.designs) : false;
  // A thank-you collection has its own page whenever it is open (no shelves switch).
  const shelves = thanked ? true : data ? publicShelvesOn(data) : false;
  // A picture taken out of Pantopus (founder, 2026-11-30): only a card someone sent with it still shows here.
  const retired = design ? null : retiredDesign(data, slug);
  return {
    design,
    retired,
    collection,
    twin,
    shelves,
    year: data?.year ?? new Date().getFullYear(),
    improved: data?.improved === true,
    mediaFreeLimit: data?.media_free_limit ?? null,
    guestSend: data?.guest_send === true,
    // Christmas cards are over for this year: its pages show the card, and lead to the ones that can be sent.
    closed: Boolean(design) && !thanked && data?.open === false,
    status,
  };
}

export async function generateMetadata({ params, searchParams }: CardPageProps): Promise<Metadata> {
  const { slug } = await params;
  const occasion = await occasionFor(slug);
  const words = occasionWords(occasion?.kind);
  if (occasion && words) {
    const image = { url: words.picture.url, width: 1200, height: 630, alt: words.picture.alt };
    const away = occasion.open ? null : await awayKind(occasion.kind);
    const said = dayWords(words, beforeDayPacific(occasion.sealed_day, occasion.sealed_hour));
    const day = away?.days ? { ...said, description: `${occasion.plural.charAt(0).toUpperCase() + occasion.plural.slice(1)} are put away until ${backIn(away.days[0], away.lead)}. Until then, write a card for any day and send its link. Free, with no account.` } : said;
    return {
      metadataBase: new URL(SITE_URL),
      title: { absolute: day.pageTitle },
      description: day.description,
      alternates: { canonical: `/cards/${occasion.slug}` },
      robots: { index: true, follow: true },
      openGraph: { type: 'website', url: `/cards/${occasion.slug}`, siteName: 'Pantopus', title: day.shareTitle, description: day.description, images: [image] },
      twitter: { card: 'summary_large_image', title: day.shareTitle, description: day.description, images: [image.url] },
    };
  }
  const { design: listed, retired, collection, twin } = await designFor(slug);
  const shared = listed || retired ? await sharedCardFor(slug, searchParams) : null;
  // A retired picture's page is only ever a card someone sent with it (the page sends any other visit to /cards).
  const design = listed ?? (shared ? retired : null);
  if (!design) return { metadataBase: new URL(SITE_URL), title: 'Christmas cards on Pantopus', robots: { index: false, follow: true } };
  // A caption ends with a full stop, or a question mark; the First Christmas ones end with their verse's reference.
  const sentence = /[.!?]$/.test(design.caption) ? design.caption : `${design.caption}.`;
  const kind = listed?.kind === 'thank_you' ? 'thank-you card' : 'Christmas card';
  // A public card's link names its sender (first name only) and is never indexed: it is one person's card.
  const title = shared?.from ? `A ${kind} from ${shared.from}` : `${sentence} A ${kind} on Pantopus${twin ? ` (card ${design.number})` : ''}`;
  const description = listed ? cardDescription(listed, collection, twin) : `“${design.caption}” A Christmas card sent on Pantopus.`;
  const url = `/cards/${design.slug}`;
  const image = { url: `/holiday-cards/share/${design.id}-link.jpg`, width: 1200, height: 630, alt: `A ${kind}: ${design.caption}` };
  return {
    metadataBase: new URL(SITE_URL),
    title,
    description,
    alternates: { canonical: url },
    robots: shared ? { index: false, follow: true } : { index: true, follow: true },
    openGraph: { type: 'website', url, siteName: 'Pantopus', title, description, images: [image] },
    twitter: { card: 'summary_large_image', title, description, images: [image.url] },
  };
}

export async function generateViewport({ params, searchParams }: CardPageProps): Promise<Viewport> {
  const { slug } = await params;
  const occasion = await occasionFor(slug);
  const asked = occasion ? await pictureAsked(occasion, searchParams) : null;
  const first = asked === YOURS ? occasion?.photo : occasion?.designs.find((one) => one.id === asked) ?? occasion?.designs[0];
  const { design, retired } = await designFor(slug);
  // Inside the phone app the page reaches the bottom of the screen: it keeps clear of the Home indicator itself.
  const cover = inPhoneApp((await headers()).get('user-agent')) ? ({ viewportFit: 'cover' } as const) : {};
  return { width: 'device-width', initialScale: 1, themeColor: tableEdge((first ?? design ?? retired)?.table), ...cover };
}

export default async function OneCardPage({ params, searchParams }: CardPageProps) {
  const { slug } = await params;
  const { design: listed, retired, collection, twin, shelves, year, improved, mediaFreeLimit, guestSend, closed, status } = await designFor(slug);
  const inviteCode = shareRefFrom((await searchParams).ref);
  const occasion = await occasionFor(slug);
  if (occasion && !occasion.open) {
    const away = await awayKind(occasion.kind);
    if (!away) redirect(inviteCode ? `/cards?ref=${encodeURIComponent(inviteCode)}` : '/cards');
    return <OccasionAwayPage occasion={occasion} kind={away} inviteCode={inviteCode} />;
  }
  const words = occasionWords(occasion?.kind);
  if (occasion && words) {
    const before = beforeDayPacific(occasion.sealed_day, occasion.sealed_hour);
    return (
      <>
        {occasion.kind === 'lunar_new_year' ? <RedEnvelopePage occasion={occasion} inviteCode={inviteCode} picture={await pictureAsked(occasion, searchParams)} before={before} today={todayPacific()} />
          : <OccasionCardPage occasion={occasion} inviteCode={inviteCode} picture={await pictureAsked(occasion, searchParams)} before={before} today={todayPacific()} more={occasion.kind === 'thanks' ? openThankYou((await fetchPublicCardDesigns()).data).designs : []} />}
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: cardsJsonLd(siteFaqLd(occasionAnswers(words, before, Boolean(occasion.photo)))) }} />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: cardsJsonLd(cardTrailLd([{ name: occasion.plural.charAt(0).toUpperCase() + occasion.plural.slice(1), path: `/cards/${occasion.slug}` }])) }} />
      </>
    );
  }
  const shared = listed || retired ? await sharedCardFor(slug, searchParams) : null;
  if (retired && !shared) {
    // A picture taken out of Pantopus (founder, 2026-11-30): its old page goes to all the cards, keeping the invite.
    permanentRedirect(inviteCode ? `/cards?ref=${encodeURIComponent(inviteCode)}` : '/cards');
  }
  if (retired) {
    // A card someone sent with a retired picture and made public: it shows as it is, with nothing offering its picture.
    const store = await phoneStore('/app/mailbox/cards', inviteCode);
    return (
      <PublicCardPage
        design={retired}
        year={year}
        inviteCode={inviteCode}
        store={store}
        shared={shared}
        sendable={false}
        improved={improved}
        mediaFreeLimit={mediaFreeLimit}
      />
    );
  }
  const design = listed;
  if (!design) {
    if (status === 200 && OCCASION_PAGES.has(slug)) redirect(inviteCode ? `/cards?ref=${encodeURIComponent(inviteCode)}` : '/cards');
    // Not one of the cards, or the feature is off (the server says 404). Anything else: the server didn't answer.
    if (status === 200 || status === 404) notFound();
    return <PublicCardsTrouble />;
  }
  const store = await phoneStore(`/app/mailbox/cards?design=${encodeURIComponent(design.id)}`, inviteCode);
  return (
    <>
      <PublicCardPage
        design={design}
        year={year}
        inviteCode={inviteCode}
        store={store}
        shared={shared}
        improved={improved}
        mediaFreeLimit={mediaFreeLimit}
        guestSend={guestSend}
        closed={closed}
        up={design.kind === 'thank_you' ? await thankYouUp() : { path: '/cards/christmas', label: 'See all the Christmas cards' }}
      />
      {/* For search engines, what this card is (data only; nothing drawn). */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: cardsJsonLd(cardLd({ design, collection, shelves, twin })) }} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: cardsJsonLd(
            cardTrailLd([
              ...(design.kind === 'thank_you' ? [] : [CHRISTMAS_STEP]),
              ...(shelves && collection?.slug ? [{ name: collection.name, path: `/cards/collection/${collection.slug}` }] : []),
              { name: design.caption, path: `/cards/${design.slug}` },
            ]),
          ),
        }}
      />
    </>
  );
}

/**
 * On a phone, the store button that carries the sending flow (`path`) through the install, or the join link of the
 * code in `ref` when it is a creator's code (`cardsStoreLink`); null anywhere else, and inside the app itself.
 */
async function phoneStore(path: string, ref: string | null): Promise<PublicCardsStore | null> {
  const userAgent = (await headers()).get('user-agent') || '';
  const platform = storePlatform(userAgent);
  if (!platform || inPhoneApp(userAgent)) return null;
  const carried = await cardsStoreLink(path, ref);
  const cta = getStoreDownloadCta(userAgent, carried.path);
  return cta ? { href: cta.href, copyPath: cta.copyPath ?? null, platform, ...(carried.joins ? { joins: true } : {}) } : null;
}
