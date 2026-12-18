// ============================================================
// Section 1, the hero over the Retina Earth (docs/product/homepage-redesign/DESIGN.md, section 3.2): the words, the
// 4-door launcher (HeroLookup) and the film. Two columns on a wide screen, the words and the doors on the left and a
// door's live result on the right, over the left edge of the Earth; one column below 960 px, the result under the
// doors. The words are server-rendered and never wait for the sky, three.js or any video.
// ============================================================

import type { HomePageData } from '@/lib/site/homePageData';
import FilmButton from './FilmModal';
import HeroLookup from './HeroLookup';
import home from './home.module.css';
import styles from './homeShell.module.css';

export default function HomeHero({ data }: { data: HomePageData }) {
  return (
    // data-u / data-scrim: the stage's scale and scrim keys for this section (stage/controller.ts).
    <header className={styles.hero} data-u="5" data-scrim=".5" data-stage="hero-night">
      <HeroLookup
        stats={data.stats}
        spotlight={data.spotlight}
        foundingText={data.fees?.summary.founding}
        intro={
          <>
            <span className={home.eyebrow}>Real life, without the noise</span>
            <h1 className={home.h1}>
              Real people.
              <br />
              Real places.
              <br />
              <em>Zero ads.</em>
            </h1>
            <p className={home.lede}>
              Check any U.S. address, make plans friends actually answer, send tactile keepsake cards, or verify a local
              business’s state license—free, with nobody paying to rank.
            </p>
          </>
        }
        meta={
          <div className={styles.heroMeta}>
            <FilmButton />
            <span>Free to look · No account needed · Address never sold</span>
          </div>
        }
      />
    </header>
  );
}
