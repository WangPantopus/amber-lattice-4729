// ─────────────────────────────────────────────────────────────────────────────
// Area 5 · Mail & Keepsake Cards (Pantopus Homepage Blueprint v1, Ch. 04).
// #mail and #cards over the fixed stage's warm home window.
// Left: tactile keepsake card table (CardTableSandbox) with "Open without animation" & voice transcript.
// Right: compact 3-state Mail panel (Personal · Household · Offers I chose) with expired-offer recovery.
// ─────────────────────────────────────────────────────────────────────────────

import Link from 'next/link';
import { isLaunchCutPath } from '@/lib/featureFlags';
import type { HomePageData } from '@/lib/site/homePageData';
import CardTableSandbox, { MailStatesPanel } from './CardTableSandbox';
import styles from './mailCards.module.css';

export default function MailCardsSection({ data }: { data: HomePageData }) {
  const { stats, spotlight, cardPages } = data;
  const cardsOpen = !isLaunchCutPath('/cards');
  return (
    <section id="mail" className={styles.section} aria-labelledby="mail-cards-title">
      <div className={styles.wrap}>
        <div id="cards" className={styles.head}>
          <span className={styles.eyebrow}>
            {cardsOpen ? `${spotlight.eyebrow} · Mail & Keepsake Cards` : 'Mail & Keepsake Previews'}
          </span>
          <h2 id="mail-cards-title" className={styles.h2}>
            A little more personal than <em>a notification.</em>
          </h2>
          <p className={styles.lede}>
            {cardsOpen
              ? 'Open a card from someone you love. Keep household mail, offers you choose and important receipts within reach.'
              : 'Keep household mail, offers you choose and important receipts within reach — with a tactile look at how Pantopus keepsake mail works.'}
          </p>
        </div>

        <div className={styles.layout}>
          <CardTableSandbox
            spotlight={spotlight}
            mailDeliveryTime={stats.mailDeliveryTime}
            cardPages={cardPages}
            cardsOpen={cardsOpen}
          />

          <div className={styles.mailbox}>
            <MailStatesPanel
              mailDeliveryTime={stats.mailDeliveryTime}
              cardsCatalogDisplay={stats.cardsCatalogDisplay}
              cardsOpen={cardsOpen}
            />
            <div className={styles.links}>
              {cardsOpen ? (
                <Link className={styles.btnLight} href="/cards">
                  Choose a card →
                </Link>
              ) : (
                <Link className={styles.btnLight} href="/mail">
                  Explore Mail →
                </Link>
              )}
              {cardsOpen ? (
                <Link className={styles.btnGhost} href="/mail">
                  Explore Mail
                </Link>
              ) : (
                <Link className={styles.btnGhost} href="/pickup">
                  See local pickups
                </Link>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
