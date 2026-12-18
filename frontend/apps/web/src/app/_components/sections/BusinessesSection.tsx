// Section 5 of the redesigned homepage: local businesses and the money between a customer and a business
// (docs/product/homepage-redesign: DESIGN.md section 5, CONTRACT.md section 4, PLAN.md Stream 4). The fixed stage behind
// it has pulled out to the street; everything here floats on frosted night glass.
//
// A server component: the heading, the lede and every fee sentence are in the first HTML. The fee sentences are the
// server's own (HomePageData.fees, read by fetchBusinessFees): this file types no fee number, and while the fees can't be
// read every place that would show one says FEES_UNREAD instead. The three tabs, the map and the live business search
// are BusinessesSandbox, on the client.

import Link from 'next/link';
import { FEES_UNREAD, type BusinessFees } from '@/lib/site/businessFees';
import type { HomePageData } from '@/lib/site/homePageData';
import BusinessesSandbox, { type BusinessFeeCopy } from './BusinessesSandbox';
import styles from './businesses.module.css';

/** One sale kind's line, as /pricing says it: "Invoices, from your own customers: …". */
function saleLine(fees: BusinessFees, key: string): string[] {
  const sale = fees.sales.find((s) => s.key === key);
  return sale ? [`${sale.label}, from your own customers: ${sale.own_text}.`] : [];
}

/** The server's fee sentences each part of the sandbox shows; every one is FEES_UNREAD while the fees are unread. */
export function businessFeeCopy(fees: BusinessFees | null): BusinessFeeCopy {
  if (!fees) {
    const unread = [FEES_UNREAD];
    return {
      read: false,
      claim: unread,
      steps: [unread, unread, unread, unread],
    };
  }
  const { summary } = fees;
  return {
    read: true,
    claim: [summary.founding, summary.customers],
    steps: [
      saleLine(fees, 'invoices'),
      [...saleLine(fees, 'bookings'), summary.free_bookings],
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
            Honest local businesses. Real records. <em>Effortless payments.</em>
          </h2>
          <p className={styles.lede}>
            {businessesDisplay} U.S. businesses, each tied back to {registriesCount} public state and federal
            registries. Nobody pays to rank — and customers can ask, book and pay a business without creating an
            account.
          </p>
        </header>

        <BusinessesSandbox
          businessesDisplay={businessesDisplay}
          registriesCount={registriesCount}
          fees={businessFeeCopy(data.fees)}
        />

        <div className={styles.ctaRow}>
          <Link className={styles.btnLight} href="/businesses">
            Search {businessesDisplay} businesses →
          </Link>
          <Link className={styles.btnGhost} href="/list-your-business">
            Claim or list your business free
          </Link>
          <Link className={styles.ctaNote} href="/pricing">
            See every fee →
          </Link>
        </div>
      </div>
    </section>
  );
}
