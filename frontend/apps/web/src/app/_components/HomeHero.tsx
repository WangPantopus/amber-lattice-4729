// ============================================================
// Area 2 · Hero over the Retina Earth (Pantopus Homepage Blueprint v1, Ch. 02).
// Server-rendered promise ("Real people. Real places. Get things done."), 6-choice interactive launcher
// (HeroLookup), and secondary links (Find work · For businesses · Watch the film).
// ============================================================

import Link from 'next/link';
import { isLaunchCutPath } from '@/lib/featureFlags';
import type { HomePageData } from '@/lib/site/homePageData';
import FilmButton from './FilmModal';
import HeroLookup from './HeroLookup';
import home from './home.module.css';
import styles from './homeShell.module.css';

export default function HomeHero({ data }: { data: HomePageData }) {
  const gigsOpen = !isLaunchCutPath('/gigs');
  return (
    <header className={styles.hero}>
      <HeroLookup
        stats={data.stats}
        spotlight={data.spotlight}
        cardStamps={data.cardStamps}
        foundingText={data.fees?.summary.founding}
        intro={
          <>
            <span className={home.eyebrow}>Real life, connected</span>
            <h1 className={home.h1}>
              Real people.
              <br />
              Real places.
              <br />
              <em>Get things done.</em>
            </h1>
            <p className={home.lede}>
              Find help, shop nearby, make plans and keep track of what needs doing at home.
            </p>
          </>
        }
        meta={
          <div className={styles.heroMeta}>
            {gigsOpen ? (
              <Link className={styles.heroMetaLink} href="/gigs">
                Find work
              </Link>
            ) : null}
            <Link className={styles.heroMetaBiz} href="/businesses#for-businesses">
              For businesses
            </Link>
            <FilmButton />
          </div>
        }
      />
    </header>
  );
}
