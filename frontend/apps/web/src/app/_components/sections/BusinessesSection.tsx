// Area 6 · Level 2 · The street (Pantopus Homepage Blueprint v1, Ch. 05).
// Translucent night glass over the fixed stage's street panorama.
// Server-rendered headings and fee copy from HomePageData (never hardcoded percentages).
// Interactive single-row 3-job selector (Shop nearby · Find help · Save together) + synced sample map,
// live business lookup, credibility legend and expandable booking/payment walkthrough live in BusinessesSandbox.

import Link from 'next/link';
import { FEES_UNREAD, saleLine, type BusinessFees } from '@/lib/site/businessFees';
import type { HomePageData } from '@/lib/site/homePageData';
import BusinessesSandbox, { type BusinessFeeCopy } from './BusinessesSandbox';
import styles from './businesses.module.css';

/** The server's fee sentences each part of the sandbox shows; every one is FEES_UNREAD while unread. */
export function businessFeeCopy(fees: BusinessFees | null): BusinessFeeCopy {
  if (!fees) {
    const unread = [FEES_UNREAD];
    return {
      read: false,
      giftCards: false,
      claim: unread,
      steps: [unread, unread, unread, unread],
    };
  }
  const { summary } = fees;
  return {
    read: true,
    giftCards: fees.gift_cards === true,
    claim: [summary.founding, summary.customers],
    steps: [
      saleLine(fees, 'invoices'),
      [...saleLine(fees, 'bookings'), ...saleLine(fees, 'packages'), summary.free_bookings],
      [summary.customers, ...saleLine(fees, 'pay_links')],
      [fees.payout.text, summary.tips, summary.pantopus_customers],
    ],
  };
}

export default function BusinessesSection({ data }: { data: HomePageData }) {
  const { businessesDisplay, registriesCount } = data.stats;
  return (
    <section className={styles.section} id="businesses" aria-labelledby="home-businesses-title">
      <div className={styles.wrap}>
        <header className={styles.head}>
          <span className={styles.eyebrow}>
            Level 2 · The street · {businessesDisplay} businesses · {registriesCount} public registries
          </span>
          <h2 className={styles.title} id="home-businesses-title">
            What can you get done <em>nearby?</em>
          </h2>
          <p className={styles.lede}>
            See what local shops are offering, find help and compare ways to save on work around your home.
          </p>
        </header>

        <BusinessesSandbox
          businessesDisplay={businessesDisplay}
          registriesCount={registriesCount}
          fees={businessFeeCopy(data.fees)}
        />

        <div className={styles.ctaRow}>
          <Link className={styles.btnLight} href="/businesses">
            Check a business or license →
          </Link>
          <Link className={styles.btnGhost} href="/businesses#for-businesses">
            For businesses
          </Link>
          <Link className={styles.ctaNote} href="/pricing">
            See every fee →
          </Link>
        </div>
      </div>
    </section>
  );
}
