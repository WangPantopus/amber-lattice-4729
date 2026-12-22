// ─────────────────────────────────────────────────────────────────────────────
// Homepage section 4, Mail & Keepsake Cards (docs/product/homepage-redesign: DESIGN.md 3.2, CONTRACT.md sections 2
// and 4): #mail and #cards. Frosted glass over the fixed stage, which holds on the warm home window here; inside it
// the card sits on a smoked-slate table under warm light (CardTableSandbox).
//
// Every heading and sentence is server-rendered. The card count, the free cards, the morning mail's hour and the
// seasonal spotlight all come from the page's single read (getHomePageData), so this section and the Proof Strip
// can never say two different numbers.
// ─────────────────────────────────────────────────────────────────────────────

import Link from 'next/link';
import type { HomePageData } from '@/lib/site/homePageData';
import CardTableSandbox from './CardTableSandbox';
import styles from './mailCards.module.css';

export default function MailCardsSection({ data }: { data: HomePageData }) {
  const { stats, spotlight, cardPages } = data;
  return (
    <section id="mail" className={styles.section} aria-labelledby="mail-cards-title">
      <div className={styles.wrap}>
        <div id="cards" className={styles.head}>
          <span className={styles.eyebrow}>{spotlight.eyebrow} · Morning Mail</span>
          <h2 id="mail-cards-title" className={styles.h2}>
            Mail that feels worth opening&nbsp;— delivered <em>at {stats.mailDeliveryTime}</em>
          </h2>
          <p className={styles.lede}>
            A calm household mailbox on your phone, plus keepsake cards people open by hand on a real table&nbsp;— in any
            browser, with no account.
          </p>
        </div>

        <div className={styles.layout}>
          <CardTableSandbox spotlight={spotlight} mailDeliveryTime={stats.mailDeliveryTime} cardPages={cardPages} />

          <div className={styles.mailbox}>
            <div className={`${styles.glass} ${styles.info}`}>
              <span className={styles.infoTag}>Mail</span>
              <b>{stats.mailDeliveryTime} delivery, vault &amp; summaries</b>
              <p>
                Separate drawers for you, your home and your business. Bills arrive in window envelopes with a one-tap Pay;
                urgent notices come right away. Pantopus sums up long letters, holds mail while you’re away and tracks
                packages to the door.
              </p>
            </div>
            <div className={`${styles.glass} ${styles.info}`}>
              <span className={styles.infoTag}>Cards</span>
              <b>
                {stats.cardsCatalogDisplay} keepsake cards&nbsp;— your first {stats.freeCardsCount} free
              </b>
              <p>
                Holiday editions, museum paintings, thank-you notes, your own photos and Travelling Cards that collect town
                postmarks. Add a Live Photo and your voice; they open it on a real table in any browser, no account needed.
              </p>
            </div>
            <div className={`${styles.glass} ${styles.info}`}>
              <span className={styles.infoTag}>Offers &amp; Earn</span>
              <b>Opt-in local offers &amp; Earn</b>
              <p>
                Local businesses send real, timed offers and coupons to verified homes in their area. You stay in
                control: stop any sender in one tap, or earn rewards for reading the offers you choose.
              </p>
            </div>
            <div className={styles.links}>
              <Link className={styles.btnLight} href="/cards">
                Pick a card &amp; write a note →
              </Link>
              <Link className={styles.btnGhost} href="/mail">
                More about Mail
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
