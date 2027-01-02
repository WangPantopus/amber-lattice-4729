'use client';

// Section 6 of the redesigned homepage: Plans and Support Train (docs/product/homepage-redesign: DESIGN.md section 6,
// CONTRACT.md section 4, PLAN.md Stream 4). The fixed stage holds the town at night behind it.
//
// Left, a sample plan with its privacy switch: before the host approves, a guest sees only a 3-mile area; once
// approved, the exact spot drops in, the bring list opens (claim a dish), and the date poll, chip-in and plan chat
// appear. A business's group deal fills as people join. Right, a sample Support Train: tap an open day to take it and
// watch the coverage bar fill. All of it is client state over illustrative examples; the words are in the first HTML.

import { useState } from 'react';
import Link from 'next/link';
import { isLaunchCutPath } from '@/lib/featureFlags';
import { PILLAR_PAGES } from '@/lib/site/pillarPages';
import { tabKeyDown } from './sandboxTabs';
import styles from './plansTrain.module.css';

const CARDS_OPEN = !isLaunchCutPath('/cards');

/** Compact links for Find work and Buy or sell nearby, shown only while enabled (Blueprint Ch. 06). */
const TOWN_LINKS = [
  { path: '/gigs', label: 'Find work →' },
  { path: '/marketplace', label: 'Buy or sell nearby →' },
].filter((one) => PILLAR_PAGES.some((page) => page.path === one.path));

type PlanState = 'before' | 'after';
const PLAN_STATES: { key: PlanState; label: string }[] = [
  { key: 'before', label: 'Before approval' },
  { key: 'after', label: 'Host approved ✓' },
];
const PLAN_KEYS = PLAN_STATES.map((s) => s.key);

const DEAL_GOAL = 8;
const DEAL_JOINED = 6;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** Two weeks of dinners; true where another helper already has the day. */
const TAKEN = [true, true, false, true, true, false, true, true, false, true, true, false, true, false];
/** Who cooks the first week's taken days (illustrative first names). */
const COOKS: Record<number, string> = {
  0: 'Jo · chicken soup',
  1: 'Sam · baked ziti',
  3: 'Priya · tacos',
  4: 'Ari · veggie curry',
  6: 'Mo · beef stew',
};

export default function PlansTrainSection() {
  return (
    <section className={styles.section} id="plans" aria-labelledby="home-plans-title">
      <div className={styles.wrap}>
        <header className={styles.head}>
          <span className={styles.eyebrow}>Level 3 · The town · Plans · Support Train</span>
          <h2 className={styles.title} id="home-plans-title">
            Make a plan people <em>can join.</em>
          </h2>
          <p className={styles.lede}>
            Pick a time, see who’s coming and work out who’s bringing what. Guests RSVP from one link in any browser —
            no app to download.
          </p>
        </header>

        <div className={styles.storyStrip} aria-label="One Saturday story across Pulse, Plans and Mail">
          <span className={styles.storyBadge}>One Saturday story (example)</span>
          <span>Public Farmers Market on Pulse</span>
          <span aria-hidden="true">→</span>
          <span>Private picnic plan</span>
          <span aria-hidden="true">→</span>
          <span>Browser RSVP &amp; bring list</span>
          <span aria-hidden="true">→</span>
          <span>{CARDS_OPEN ? 'Thank-you card in Mail' : 'Follow-up note in Mail'}</span>
        </div>

        <div className={styles.grid}>
          <PlanCard />
          <TrainCard />
        </div>

        {TOWN_LINKS.length ? (
          <div className={styles.townLinks} aria-label="More nearby">
            {TOWN_LINKS.map((one) => (
              <Link key={one.path} href={one.path} className={styles.townLink}>
                {one.label}
              </Link>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function PlanCard() {
  const [state, setState] = useState<PlanState>('before');
  const [bringing, setBringing] = useState(false);
  const approved = state === 'after';
  const joined = DEAL_JOINED + (approved ? 1 : 0);

  return (
    <article className={styles.planBox} aria-labelledby="plan-sample-title">
      <div className={styles.planTop}>
        <div>
          <span className={styles.kickerGold}>Sample plan · dinner &amp; potluck</span>
          <h3 className={styles.cardTitle} id="plan-sample-title">
            Saturday backyard taco night
          </h3>
          <span className={styles.meta}>Sat 6:00 PM · {approved ? 13 : 12} going · bring list</span>
        </div>
        <div
          className={styles.seg}
          role="tablist"
          aria-label="What a guest sees"
          onKeyDown={(e) => tabKeyDown(e, PLAN_KEYS, state, setState)}
        >
          {PLAN_STATES.map((s) => (
            <button
              key={s.key}
              type="button"
              role="tab"
              id={`plan-tab-${s.key}`}
              aria-controls="plan-view"
              aria-selected={state === s.key}
              tabIndex={state === s.key ? 0 : -1}
              className={styles.segBtn}
              onClick={() => setState(s.key)}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <div className={styles.planBody} role="tabpanel" id="plan-view" aria-labelledby={`plan-tab-${state}`}>
        <div className={styles.planMap} data-approved={approved ? '' : undefined}>
          <span className={styles.road} aria-hidden="true" />
          <span className={styles.roadCross} aria-hidden="true" />
          {approved ? (
            <div className={styles.exactPin} key="pin">
              <span className={styles.pinDot} aria-hidden="true" />
              <span className={styles.pinBadge}>Exact spot · side gate · Sat 6:00 PM</span>
              <span className={styles.unlocked}>Address and plan chat unlocked</span>
            </div>
          ) : (
            <div className={styles.ring} key="ring">
              <span>
                3-mile area only
                <br />
                The exact spot stays private until the host says yes
              </span>
            </div>
          )}
        </div>

        {approved ? (
          <div className={styles.unlockRow} aria-label="Now open to you">
            <span>Date poll</span>
            <span>Chip-in</span>
            <span>Plan chat</span>
          </div>
        ) : (
          <button type="button" className={styles.askBtn} onClick={() => setState('after')}>
            Ask to join →
          </button>
        )}

        <ul className={styles.bringList} aria-label="Bring list">
          <li className={styles.bringRow}>
            <span>
              <strong>Tortillas &amp; limes</strong> · Jo is bringing these
            </span>
            <span className={styles.covered}>Covered</span>
          </li>
          <li className={styles.bringRow}>
            <span aria-live="polite">
              <strong>Fresh salsa &amp; chips</strong> · {bringing && approved ? 'you’re bringing these' : 'open'}
            </span>
            {approved ? (
              <button
                type="button"
                className={styles.claimBtn}
                aria-pressed={bringing}
                onClick={() => setBringing((v) => !v)}
              >
                {bringing ? '✓ You’re bringing this' : 'I’ll bring this'}
              </button>
            ) : (
              <span className={styles.locked}>Opens once you’re in</span>
            )}
          </li>
        </ul>

        <div className={styles.deal}>
          <div className={styles.dealTop}>
            <span className={styles.kickerSky}>Business group deal · Eastside Roastery</span>
            <span className={styles.dealCount} aria-live="polite">
              {joined} of {DEAL_GOAL} joined
            </span>
          </div>
          <b>A free dessert tray once {DEAL_GOAL} guests join</b>
          <div className={styles.bar} aria-hidden="true">
            <i style={{ width: `${Math.round((joined / DEAL_GOAL) * 100)}%` }} />
          </div>
        </div>

        <div className={styles.planFoot}>
          <span className={styles.browserBadge}>Guests RSVP in any browser — no app needed</span>
          <span>Paid tickets, food orders and RSVPs stay separate</span>
        </div>
      </div>

      <Link className={styles.cardLink} href="/plans">
        Draft an invite →
      </Link>
    </article>
  );
}

function TrainCard() {
  const [mine, setMine] = useState<Set<number>>(() => new Set());
  const covered = TAKEN.filter(Boolean).length + mine.size;
  const open = TAKEN.length - covered;
  const last = [...mine].pop();

  const toggle = (i: number) =>
    setMine((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  return (
    <article className={styles.trainBox} id="train" aria-labelledby="train-sample-title">
      <div>
        <span className={styles.kickerGreen}>Support Train · Help when life gets busy</span>
        <h3 className={styles.cardTitle} id="train-sample-title">
          Dinners for the Parkers after surgery
        </h3>
        <p className={styles.trainNote}>Sample calendar · tap an open day to try taking it (tap again to undo)</p>
      </div>

      <div className={styles.days} role="group" aria-label="Two weeks of dinners">
        {TAKEN.map((taken, i) => {
          const day = WEEKDAYS[i % 7];
          const isMine = mine.has(i);
          return (
            <button
              key={i}
              type="button"
              className={styles.day}
              data-state={taken ? 'taken' : isMine ? 'mine' : 'open'}
              disabled={taken}
              aria-pressed={taken ? undefined : isMine}
              aria-label={`${day}, day ${i + 1}: ${taken ? 'covered by a helper' : isMine ? 'you’re bringing dinner' : 'open'}`}
              onClick={() => toggle(i)}
            >
              <b>{day[0]}</b>
              <small>{i + 1}</small>
            </button>
          );
        })}
      </div>

      <div>
        <div className={styles.trainBar} aria-hidden="true">
          <i style={{ width: `${Math.round((covered / TAKEN.length) * 100)}%` }} />
        </div>
        <div className={styles.trainCount} role="status">
          <span>
            {covered} of {TAKEN.length} dinners covered
          </span>
          <strong>{open === 0 ? 'Every day covered ✓' : `${open} ${open === 1 ? 'day' : 'days'} open`}</strong>
        </div>
      </div>

      <p className={styles.trainStatus} aria-live="polite">
        {last !== undefined
          ? `You’re on for ${WEEKDAYS[last % 7]}, day ${last + 1}. Lee sees your name; the drop-off address comes by email once you’re confirmed.`
          : 'Pick any open day. Your sign-up takes an email address — no account and no app.'}
      </p>

      <div className={styles.week}>
        <span className={styles.weekHead}>This week’s dinners</span>
        <ul>
          {WEEKDAYS.map((day, i) => {
            const isMine = mine.has(i);
            return (
              <li key={day} data-state={TAKEN[i] ? 'taken' : isMine ? 'mine' : 'open'}>
                <b>
                  {day.slice(0, 3)} {i + 1}
                </b>
                <span>{TAKEN[i] ? COOKS[i] : isMine ? 'You · dinner' : 'Open'}</span>
              </li>
            );
          })}
        </ul>
      </div>

      <ul className={styles.trainFacts}>
        <li>Sign up by email — no account needed</li>
        <li>The address goes only to confirmed helpers</li>
        <li>Thank-you cards arrive in Mail</li>
      </ul>

      <Link className={styles.cardLink} href="/support-train">
        Start a Support Train →
      </Link>
    </article>
  );
}
