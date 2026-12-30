// ============================================================
// Area 3 · Proof band beneath the hero (Pantopus Homepage Blueprint v1, Ch. 04).
// Compact band over the Retina Earth: lead line, link to /about/data-sources, three honest facts
// answering three distinct questions, accessible source disclosure, and slim return chip when an area is chosen.
// ============================================================

import Link from 'next/link';
import type { HomePageData } from '@/lib/site/homePageData';
import ProofAreaReturn from './ProofAreaReturn';
import styles from './homeShell.module.css';

export default function ProofStrip({ stats }: { stats: HomePageData['stats'] }) {
  const facts: Array<{ value: string; line: string }> = [
    {
      value: `Up to ${stats.homeFactsMax} facts`,
      line: 'Where county records are available — value, risks and systems with source and scope.',
    },
    {
      value: `${stats.businessesDisplay} U.S. businesses`,
      line: `Indexed from ${stats.registriesCount} public registries. Claimed pages, licenses and bookable openings are labeled separately.`,
    },
    {
      value: 'Source & date shown',
      line: 'Businesses can’t pay to rank higher in regular search results. Any future paid placement is labeled separately.',
    },
  ];

  return (
    // The stage holds the Earth behind this section (stage/HomeStage.tsx reads #how-it-works).
    <section className={styles.proof} id="how-it-works" aria-labelledby="how-it-works-title">
      <div className={styles.proofShell}>
        <div className={styles.proofTop}>
          <div>
            <span className={styles.proofEyebrow}>Provenance &amp; privacy</span>
            <h2 id="how-it-works-title" className={styles.proofHeading}>
              See where the information comes from.
            </h2>
          </div>
          <div className={styles.proofTopActions}>
            <ProofAreaReturn />
            <Link className={styles.proofLink} href="/about/data-sources">
              How we check records →
            </Link>
          </div>
        </div>

        <ul className={styles.proofGrid3}>
          {facts.map((f) => (
            <li key={f.value} className={styles.proofStat}>
              <b>{f.value}</b>
              <span>{f.line}</span>
            </li>
          ))}
        </ul>

        <details className={styles.sourcesDisclosure}>
          <summary>Official public sources (County Assessors, FEMA, EPA, USGS &amp; {stats.registriesCount} registries)</summary>
          <ul className={styles.sourcePills} aria-label="Official sources">
            <li>
              <Link href="/about/data-sources">County Assessors</Link>
            </li>
            <li>
              <Link href="/about/data-sources">FEMA Flood</Link>
            </li>
            <li>
              <Link href="/about/data-sources">EPA Radon &amp; Water</Link>
            </li>
            <li>
              <Link href="/about/data-sources">USGS &amp; NOAA</Link>
            </li>
            <li>
              <Link href="/about/data-sources">USFS Wildfire</Link>
            </li>
            <li>
              <Link href="/about/data-sources">{stats.registriesCount} State &amp; Federal Registries</Link>
            </li>
          </ul>
        </details>
      </div>
    </section>
  );
}
