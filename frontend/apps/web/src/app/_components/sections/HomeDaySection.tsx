// ─────────────────────────────────────────────────────────────────────────────
// Homepage section 3, Your Home & Day (docs/product/homepage-redesign: DESIGN.md 3.2, CONTRACT.md section 4):
// #place, #today and #real. Frosted cosmic glass over the fixed stage, which glides down to one lit home here; the
// section draws no background of its own.
//
// Every heading and sentence is server-rendered. The interactive parts are client islands: on the left the Today sky
// scrubbed through the day with the house's mailbox, door note and bins and a household task (HomeDaySandbox; its
// picture is the Today sky's own painter, loaded when the section comes near); on the right the sourced record's
// three tabs (HomeRecordCard), above the verified-and-private card (#real).
// Numbers come from the page's single read (getHomePageData); none is typed here.
// ─────────────────────────────────────────────────────────────────────────────

import Link from 'next/link';
import type { HomePageData } from '@/lib/site/homePageData';
import HomeDaySandbox, { HomeRecordCard } from './HomeDaySandbox';
import styles from './homeDay.module.css';

export default function HomeDaySection({ data }: { data: HomePageData }) {
  const { stats } = data;
  return (
    <section id="place" className={styles.section} aria-labelledby="home-day-title">
      <div className={styles.wrap}>
        <div id="today" className={styles.head}>
          <span className={styles.eyebrow}>Level 1 · One home · Place · Today · Around you · Verified</span>
          <h2 id="home-day-title" className={styles.h2}>
            Everything true about your home&nbsp;— and what’s due <em>today.</em>
          </h2>
          <p className={styles.lede}>
            Start with one address or just your city. See your Living Sky, your household’s tasks, local Around You briefs
            and the county’s own record, in plain words.
          </p>
        </div>

        <div className={styles.layout}>
          <div className={styles.colMain}>
            <HomeDaySandbox mailDeliveryTime={stats.mailDeliveryTime} />
            <div className={styles.links}>
              <Link className={styles.btnLight} href="/start">
                Look up your address →
              </Link>
              <Link className={styles.btnGhost} href="/place">
                Explore Place
              </Link>
              <Link className={styles.btnGhost} href="/today">
                Explore Today
              </Link>
            </div>
          </div>

          <div className={styles.colSide}>
            <HomeRecordCard homeFactsMax={stats.homeFactsMax} />

            <div id="real" className={`${styles.glass} ${styles.verified}`}>
              <span className={`${styles.eyebrow} ${styles.eyebrowGreen}`}>Verified · privacy first</span>
              <h3 className={styles.h3}>Proven by where you live&nbsp;— without exposing your door.</h3>
              <p className={styles.sideText}>
                Verify in about a minute by phone, location or a utility bill, or with the code on a mailed postcard. Others
                see your first name, last initial and street&nbsp;— never your house number, unit or a dot on a map.
              </p>
              <div className={styles.cells} role="img" aria-label="Verified homes are shown as a range for each area, never as dots">
                <i />
                <i className={styles.cellFew} />
                <i className={styles.cellFew} />
                <i className={styles.cellYou} />
                <i className={styles.cellMany} />
                <i className={styles.cellFew} />
                <i />
              </div>
              <div className={styles.cellLegend}>
                <span>Verified homes near you</span>
                <strong>10 to 24 in your cell</strong>
              </div>
              <div className={styles.checkup}>
                <strong>Home Privacy Checkup</strong>
                <span>See your home the way a stranger does, and get guided steps to take your address off data-broker sites.</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
