// Everything the homepage says that is a number or changes with the date, read once by the page (src/app/page.tsx,
// re-rendered hourly) and handed to its sections, so the Proof Strip, the hero and the Mail & Cards section can never
// say two different things (docs/product/homepage-redesign/CONTRACT.md, section 2.1). No section types one of these
// numbers itself.
//
// - fees: the server's own sentences about what a business pays (businessFees.ts); null when unread, and a page then
//   says FEES_UNREAD. Never a percentage typed into a page.
// - cardsCatalogDisplay and freeCardsCount: from the public card list the /cards pages draw
//   (GET /api/mailbox/cards/designs), kept an hour like the page. While it can't be read (cards off, or the server
//   down) the fallbacks are what the page said before: "more than a hundred cards" and the first seven free.
// - The other stats have no server read yet; each names where it comes from, and changing one changes every section.

import { getSeasonalSpotlight, type SeasonalSpotlight } from '@/app/_components/seasonalSpotlight';
import { launchFeatures } from '@/lib/featureFlags';
import { comingUp, whenWords } from '@/components/mailbox/cards/cardSearch';
import { openOccasions, sheetOf, type PublicCardDesigns } from '@/lib/publicShare';
import { fetchBizJson } from './business';
import { fetchBusinessFees, type BusinessFees } from './businessFees';

export interface HomePageData {
  fees: BusinessFees | null;
  stats: {
    /** U.S. businesses in the public catalog, as the business pages say it, e.g. "30.9M+". */
    businessesDisplay: string;
    /** Public registries the business checks read, e.g. 50. */
    registriesCount: number;
    /** The most facts one home's county record gives, e.g. 86. */
    homeFactsMax: number;
    /** Cards in the catalog, rounded down, e.g. "100+". */
    cardsCatalogDisplay: string;
    /** Cards an account sends free before a stamp. */
    freeCardsCount: number;
    /** When the mail comes, every morning in the mailbox's own time zone. */
    mailDeliveryTime: string;
  };
  spotlight: SeasonalSpotlight;
  /** The other days' card pages that are open now, by their page's name ("birthday" is /cards/birthday). */
  cardPages: string[];
  /** The hero's card door: three stamps, each straight to its card. Empty while the sheet can't be read. */
  cardStamps: { href: string; stamp: string; title: string; line: string }[];
}

/** The business catalog's size, as the businesses page and the business lookup say it. */
const BUSINESSES_DISPLAY = '30.9M+';
/** The public registries a business check reads (businesses page, business lookup). */
const REGISTRIES_COUNT = 50;
/** "Up to 86 facts about one home, from the county's own record" (the Place page). */
const HOME_FACTS_MAX = 86;
/** backend/services/mailStamps.js FREE_CARDS, for when the card list can't be read. */
const FREE_CARDS = 7;
/** What the page said before the card list was read: "more than a hundred cards". */
const CARDS_CATALOG_FALLBACK = '100+';
/** The morning mail (backend/services/mailDelivery.js). */
const MAIL_DELIVERY_TIME = '7:00 a.m.';

/** A count as the page says it: rounded down to fifty from 100 ("100+", "150+"), to ten from 20, exact below. */
export function catalogDisplay(count: number): string {
  if (count >= 100) return `${Math.floor(count / 50) * 50}+`;
  if (count >= 20) return `${Math.floor(count / 10) * 10}+`;
  return String(count);
}

/** Every card the public list offers now: the Christmas cards and the thank-you collections open today. */
function cardsInCatalog(data: PublicCardDesigns | null): number {
  if (!data?.designs?.length) return 0;
  const open = new Set((data.thank_you?.collections ?? []).filter((c) => c.open).flatMap((c) => c.designs));
  const thankYou = (data.thank_you?.designs ?? []).filter((d) => open.has(d.id)).length;
  return data.designs.length + thankYou;
}

/** The days that are near, at most two, then what people send most; by the spotlight's day, as the rest of the page. */
function cardStamps(data: PublicCardDesigns | null, today: string): HomePageData['cardStamps'] {
  const kinds = (sheetOf(data)?.kinds ?? []).filter((kind) => kind.open);
  const near = comingUp(kinds, today).slice(0, 2);
  const often = ['birthday', 'thanks', 'moved'].flatMap((id) => kinds.find((kind) => kind.kind === id && !near.includes(kind)) ?? []);
  return [...near, ...often].slice(0, 3)
    .map((kind) => ({ href: `/cards/${kind.slug}`, stamp: kind.stamp, title: kind.name, line: whenWords(kind, today) || kind.line || '' }));
}

/** The homepage's numbers and seasonal spotlight. `now` is for checking another day; the page passes nothing. */
export async function getHomePageData(now: Date = new Date()): Promise<HomePageData> {
  const [fees, cards] = await Promise.all([
    fetchBusinessFees(),
    // Kept an hour, as the page: a shorter keep here would re-render the whole page more often.
    fetchBizJson<PublicCardDesigns>('/api/mailbox/cards/designs', 3600),
  ]);
  const count = cardsInCatalog(cards.data);
  const free = cards.data?.free_cards;
  const spotlight = getSeasonalSpotlight(now);
  return {
    fees,
    stats: {
      businessesDisplay: BUSINESSES_DISPLAY,
      registriesCount: REGISTRIES_COUNT,
      homeFactsMax: HOME_FACTS_MAX,
      cardsCatalogDisplay: count ? catalogDisplay(count) : CARDS_CATALOG_FALLBACK,
      freeCardsCount: typeof free === 'number' && free > 0 ? free : FREE_CARDS,
      mailDeliveryTime: MAIL_DELIVERY_TIME,
    },
    spotlight,
    cardStamps: cardStamps(cards.data, spotlight.date),
    cardPages: launchFeatures.cardTable ? openOccasions(cards.data).map((occasion) => occasion.slug) : [],
  };
}
