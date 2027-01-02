// ─────────────────────────────────────────────────────────────────────────────
// Pantopus homepage: "Real people. Real places. Get things done." (Pantopus Homepage Blueprint v1, December 2026)
//
// One fixed stage behind the whole page (stage/HomeStage: the Retina Earth over the Milky Way, and the lit home,
// street and town at night) and nine sections on frosted glass over it. Scroll moves the stage with the sections:
// the Earth behind the hero and the proof strip, one home for Home & Day and Mail & Cards, the street for
// Businesses, the town for Plans & Support Train, orbit again for Pulse, Atlas & AI, and dawn at the close.
//
// Every heading, sentence and number is server-rendered from one read (getHomePageData), so no two places on the
// page can say different numbers and no fee is typed here. First paint is the words and the Earth's still picture;
// three.js, the sandboxes' art and the film load later, and Mapbox only when someone asks for the 3D map.
// ─────────────────────────────────────────────────────────────────────────────

import type { Metadata } from 'next';
import { IBM_Plex_Mono } from 'next/font/google';
import localFont from 'next/font/local';
import { IOS_APP_STORE_APP_ID } from '@pantopus/utils';
import { isLaunchCutPath } from '@/lib/featureFlags';
import { getHomePageData } from '@/lib/site/homePageData';
import { jsonLd, siteLd } from '@/lib/site/jsonLd';
import { HOME_OG_ALT, HOME_OG_IMAGE_URL } from '@/lib/site/ogRevision';
import HomeStage from './_components/stage/HomeStage';
import HomeNav from './_components/HomeNav';
import HomeHero from './_components/HomeHero';
import ProofStrip from './_components/ProofStrip';
import HomeDaySection from './_components/sections/HomeDaySection';
import MailCardsSection from './_components/sections/MailCardsSection';
import BusinessesSection from './_components/sections/BusinessesSection';
import PlansTrainSection from './_components/sections/PlansTrainSection';
import PulseAiSection from './_components/sections/PulseAiSection';
import CloseSection from './_components/CloseSection';
import HomeFooter from './_components/HomeFooter';
import styles from './_components/home.module.css';

// Newsreader with every weight, optical size and both styles. The page loads a cut of Google's Latin file holding
// every English letter and digit and the punctuation headings use, with all its axes, kerning and figure styles, so
// those glyphs draw exactly as from the whole file at about half the bytes. Every other character still draws in
// Newsreader, from Google's own files in home.module.css, fetched only when a text uses one; its fallback while
// loading is there too. Files and ranges come from scripts/newsreader-subset.py.
//
// Not preloaded: first paint waits for the stylesheets, and on a slow connection these 152 KB, requested alongside
// them, usually reach the wire first (about a second's delay at 1.5 Mbit/s). A first visit paints the heading in its
// size-matched fallback and swaps when the font lands; a return visit has the font from the cache before first paint.
// next/font names the family after this constant, and the stylesheets ask for 'Newsreader' (letter case doesn't matter).
const newsreader = localFont({
  src: [
    { path: './_components/fonts/newsreader-core.woff2', weight: '200 800', style: 'normal' },
    { path: './_components/fonts/newsreader-italic-core.woff2', weight: '200 800', style: 'italic' },
  ],
  variable: '--home-serif',
  display: 'swap',
  adjustFontFallback: false,
  preload: false,
});
// Plex Mono's fallbacks are in home.module.css (adjustFontFallback is off): next/font's Arial-based one has wider
// capitals than Plex Mono, so when the page painted before Plex Mono arrived, the hero's eyebrow wrapped
// differently and the hero moved when the font landed. A Courier New face with Plex Mono's advance stands in.
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--home-mono', display: 'swap', adjustFontFallback: false });

const CARDS_OPEN = !isLaunchCutPath('/cards');
const MARKETPLACE_OPEN = !isLaunchCutPath('/marketplace');

const TITLE = 'Pantopus | Find local help, shop nearby and manage your home';
const SHARE_TITLE = 'Real people. Real places. Get things done.';
const DESCRIPTION = [
  'Check a home’s public record, explore local businesses, find help',
  MARKETPLACE_OPEN ? 'buy and sell nearby' : 'order local pickup',
  CARDS_OPEN ? 'make plans and send keepsake cards with Pantopus.' : 'and make plans with Pantopus.',
].join(', ');

export const metadata: Metadata = {
  metadataBase: new URL('https://pantopus.com'),
  title: TITLE,
  description: DESCRIPTION,
  alternates: {
    canonical: '/',
    types: {
      'application/rss+xml': [{ url: 'https://pantopus.com/guides/feed.xml', title: 'Pantopus Guides' }],
    },
  },
  robots: { index: true, follow: true },
  openGraph: {
    type: 'website',
    url: '/',
    siteName: 'Pantopus',
    title: SHARE_TITLE,
    description: DESCRIPTION,
    images: [{ url: HOME_OG_IMAGE_URL, width: 1200, height: 630, alt: HOME_OG_ALT }],
  },
  twitter: { card: 'summary_large_image', title: SHARE_TITLE, description: DESCRIPTION, images: [HOME_OG_IMAGE_URL] },
  // Safari on an iPhone offers the app in its own banner above the page.
  ...(IOS_APP_STORE_APP_ID ? { itunes: { appId: IOS_APP_STORE_APP_ID } } : {}),
};

// Re-rendered hourly, as before.
export const revalidate = 3600;

export default async function HomePage() {
  const data = await getHomePageData();
  return (
    <div className={`${styles.page} ${newsreader.variable} ${mono.variable}`}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(siteLd(DESCRIPTION)) }} />
      <HomeStage />

      <HomeNav />

      <main id="top" className={styles.main}>
        <HomeHero data={data} />
        <ProofStrip stats={data.stats} />
        <HomeDaySection data={data} />
        <MailCardsSection data={data} />
        <BusinessesSection data={data} />
        <PlansTrainSection />
        <PulseAiSection />
        <CloseSection />
      </main>
      <HomeFooter variant="home" />
    </div>
  );
}
