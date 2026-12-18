// ============================================================
// The hero, over the Earth at night: "Real people. Real places. Right now." and the address lookup (HeroLookup).
// The words are server-rendered and never wait for the sky, three.js or any video.
// ============================================================

import HeroLookup from './HeroLookup';
import styles from './home.module.css';

/** `foundingText`: what founding gives a business, in the server's words (lib/site/businessFees). */
export default function HomeHero({ foundingText }: { foundingText?: string }) {
  return (
    <header className={styles.hero} data-u="5" data-scrim=".5">
      <div className={styles.wrap}>
        <div className={styles.heroInner}>
          <span className={styles.eyebrow}>Real life, without the noise</span>
          <h1 className={styles.h1}>
            Real people.
            <br />
            Real places.
            <br />
            <em>Zero ads.</em>
          </h1>
          <p className={styles.lede}>
            Look up any U.S. address, make plans friends actually answer, send keepsake cards, or check a business’s real
            state license — free, with nobody paying to rank.
          </p>
          <HeroLookup foundingText={foundingText} />
        </div>
      </div>
      <div className={styles.cue}>
        <div className={styles.wrap}>
          <span>Scroll · from the whole Earth down to one window</span>
        </div>
      </div>
    </header>
  );
}
