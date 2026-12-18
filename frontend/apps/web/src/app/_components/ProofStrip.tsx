// ============================================================
// Section 2, the proof strip (docs/product/homepage-redesign/DESIGN.md, section 3.2): five numbers and the official
// sources behind them, on frosted glass between the hero and the first section. `/#how-it-works` lands here.
//
// A server component with no client code. Every number is HomePageData's (lib/site/homePageData.ts), the same object
// the hero and the Mail & Cards section read, so the page can never say two different things.
// ============================================================

import type { HomePageData } from '@/lib/site/homePageData';
import styles from './homeShell.module.css';

export default function ProofStrip({ stats }: { stats: HomePageData['stats'] }) {
  const numbers: Array<{ value: string; line: string }> = [
    { value: stats.businessesDisplay, line: `U.S. businesses indexed across ${stats.registriesCount} public state & federal registries` },
    { value: String(stats.homeFactsMax), line: 'Sourced home facts per county record — value, risks & systems' },
    { value: stats.cardsCatalogDisplay, line: `Keepsake cards to seal by hand — your first ${stats.freeCardsCount} are free` },
    { value: stats.mailDeliveryTime, line: 'Morning household mail delivery in your own time zone' },
    { value: '0', line: 'Ads sold on your address. Paid rankings. Crime-panic alerts.' },
  ];
  return (
    // data-u: the stage stays on the Earth behind the numbers (stage/controller.ts).
    <section className={styles.proof} id="how-it-works" data-u="5" data-scrim=".45" aria-labelledby="how-it-works-title">
      <div className={styles.proofShell}>
        <h2 id="how-it-works-title" className={styles.srOnly}>
          Pantopus by the numbers
        </h2>
        <ul className={styles.proofGrid}>
          {numbers.map((n) => (
            <li key={n.line} className={styles.proofStat}>
              <b>{n.value}</b>
              <span>{n.line}</span>
            </li>
          ))}
        </ul>
        <div className={styles.sources}>
          <span>Every public fact cites its official source</span>
          <ul className={styles.sourcePills} aria-label="Official sources">
            <li>FEMA Flood</li>
            <li>EPA Radon &amp; Water</li>
            <li>USGS &amp; NOAA</li>
            <li>County Assessors</li>
            <li>{stats.registriesCount} State &amp; Federal Registries</li>
          </ul>
        </div>
      </div>
    </section>
  );
}
