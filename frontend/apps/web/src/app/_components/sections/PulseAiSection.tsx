'use client';

// Section 7 of the redesigned homepage: Pulse, the Atlas of Moments and Pantopus AI (docs/product/homepage-redesign:
// DESIGN.md section 7, CONTRACT.md section 4, PLAN.md Stream 4). The fixed stage has climbed back out to the orbiting
// Earth; both cards are high-contrast glass over it.
//
// Pins and Moments carry two positions, in percent: x/y, and mx/my for a phone's narrow map.
// Left, Pulse's List | Map | Atlas switch over illustrative posts: a list (an ask, an event you can say you're going
// to, a local deal, a repost with someone's own words), a map whose pins ripple and open, and the Atlas, where Moments
// float over a globe with their elevation and a Voice Spark clip that lights its words. Crime and suspicious-person
// alerts are blocked by rule. Right, Ask Pantopus: four questions, each answered with an approval card that does
// nothing until it is tapped. All panels are in the first HTML. Side by side, each set shares one grid cell, the ones
// not chosen invisible, so a card keeps its tallest view's height and the page never jumps on a switch; in one column
// (phones), the ones not chosen leave the flow.

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { selectHeroDoor } from '../homeHeroSelect';
import { tabKeyDown } from './sandboxTabs';
import styles from './pulseAi.module.css';

type PulseView = 'list' | 'map' | 'atlas';
const PULSE_VIEWS: { key: PulseView; label: string }[] = [
  { key: 'list', label: 'List' },
  { key: 'map', label: 'Map' },
  { key: 'atlas', label: 'Atlas' },
];
const PULSE_KEYS = PULSE_VIEWS.map((v) => v.key);

const MAP_PINS = [
  {
    id: 'moment',
    kind: 'moment',
    label: 'Moment · 4 min ago',
    x: 26,
    y: 36,
    mx: 30,
    my: 40,
    info: 'A Moment from the riverfront: the fog lifting off the water. It fades in 24 hours.',
  },
  {
    id: 'market',
    kind: 'event',
    label: 'Farmers market · 28 going',
    x: 66,
    y: 58,
    mx: 58,
    my: 64,
    info: 'Event · Sunday 9 AM on the north lawn. Tap Going in the List to join the 28.',
  },
  {
    id: 'power',
    kind: 'post',
    label: 'Power back on',
    x: 62,
    y: 16,
    mx: 66,
    my: 16,
    info: 'A post for the area east of the river, never a front door: the power is back on.',
  },
  {
    id: 'ask',
    kind: 'ask',
    label: 'Ask · bike tune-up',
    x: 22,
    y: 72,
    mx: 28,
    my: 82,
    info: 'An ask with 6 replies. The top pick is a bike shop that answers on Pantopus.',
  },
] as const;

const ATLAS_MOMENTS = [
  {
    id: 'hood',
    label: 'Timberline trail',
    elevation: '▲ 5,960 ft',
    x: 30,
    y: 34,
    mx: 28,
    my: 44,
    words: 'The fog just lifted off the whole valley.',
  },
  {
    id: 'flight',
    label: 'Over the Rockies',
    elevation: '✈ 34,000 ft',
    x: 64,
    y: 20,
    mx: 63,
    my: 20,
    words: 'Sunrise from the window seat, all the way down.',
  },
  {
    id: 'lisbon',
    label: 'Lisbon riverfront',
    elevation: '▲ 10 ft',
    x: 72,
    y: 60,
    mx: 70,
    my: 66,
    words: 'Trams and gulls and somebody playing fado.',
  },
] as const;
type MomentId = (typeof ATLAS_MOMENTS)[number]['id'];

type AiKey = 'home' | 'plan' | 'crew' | 'watch';
const AI_PROMPTS: { key: AiKey; label: string }[] = [
  { key: 'home', label: 'What should I take care of at home this month?' },
  { key: 'plan', label: 'Plan something fun this Saturday.' },
  { key: 'crew', label: 'Could I save on window cleaning?' },
  { key: 'watch', label: 'Watch Saturday’s sourdough box.' },
];
const AI_KEYS = AI_PROMPTS.map((p) => p.key);

const AI_THINK_MS = 480;

export default function PulseAiSection() {
  return (
    <section className={styles.section} id="pulse" aria-labelledby="home-pulse-title">
      <div className={styles.wrap}>
        <header className={styles.head} id="moments">
          <span className={styles.eyebrow}>Level 4 · The world · Pulse · Atlas · Ask Pantopus</span>
          <h2 className={styles.title} id="home-pulse-title">
            See what’s happening <em>around you.</em>
          </h2>
          <p className={styles.lede}>
            Explore the map, hear a Moment or turn something you discover into a plan.
          </p>
        </header>

        <div className={styles.grid}>
          <PulseCard />
          <AskCard />
        </div>
      </div>
    </section>
  );
}

function PulseCard() {
  const [view, setView] = useState<PulseView>('list');
  const [going, setGoing] = useState(false);
  const [pin, setPin] = useState<string | null>(null);
  const [moment, setMoment] = useState<MomentId>('hood');
  const [playing, setPlaying] = useState(false);
  const [word, setWord] = useState(-1);

  const m = ATLAS_MOMENTS.find((x) => x.id === moment) ?? ATLAS_MOMENTS[0];
  const words = m.words.split(' ');
  const pinPick = MAP_PINS.find((p) => p.id === pin) ?? null;

  // Voice Spark: the clip lights its words one at a time while it "plays".
  useEffect(() => {
    if (!playing) return;
    if (word >= words.length) {
      setPlaying(false);
      return;
    }
    const id = window.setTimeout(() => setWord((w) => w + 1), word < 0 ? 120 : 260);
    return () => window.clearTimeout(id);
  }, [playing, word, words.length]);

  const pickMoment = (id: MomentId) => {
    setMoment(id);
    setPlaying(false);
    setWord(-1);
  };

  return (
    <article className={styles.card} aria-labelledby="pulse-card-title">
      <div className={styles.cardTop}>
        <div>
          <strong className={styles.cardName} id="pulse-card-title">
            Pulse
          </strong>
          <span className={styles.cardSub}>Area-only privacy · never opens empty</span>
        </div>
        <div
          className={styles.seg}
          role="tablist"
          aria-label="Pulse views"
          onKeyDown={(e) => tabKeyDown(e, PULSE_KEYS, view, setView)}
        >
          {PULSE_VIEWS.map((v) => (
            <button
              key={v.key}
              type="button"
              role="tab"
              id={`pulse-tab-${v.key}`}
              aria-controls={`pulse-panel-${v.key}`}
              aria-selected={view === v.key}
              tabIndex={view === v.key ? 0 : -1}
              className={styles.segBtn}
              onClick={() => setView(v.key)}
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>

      <div className={styles.view}>
        <div
          role="tabpanel"
          id="pulse-panel-list"
          aria-labelledby="pulse-tab-list"
          data-off={view !== 'list' ? '' : undefined}
        >
          <ul className={styles.posts}>
            <li className={styles.post}>
              <small>Ask · 0.4 mi · 12 min ago</small>
              <strong>Best bike tune-up before Saturday’s ride?</strong>
              <p>6 replies · top pick: a bike shop that answers on Pantopus</p>
            </li>
            <li className={styles.post}>
              <small>Event · Sunday 9 AM</small>
              <strong>The farmers market moves to the north lawn — the peach stand is back</strong>
              <div className={styles.postRow}>
                <p>{going ? 29 : 28} going · shown by area, never a front door</p>
                <div className={styles.postBtns}>
                  <button
                    type="button"
                    className={styles.planBtn}
                    onClick={() => selectHeroDoor({ door: 'plan', prefill: 'Farmers market picnic', scroll: true, focusInput: true })}
                  >
                    Make a plan
                  </button>
                  <button
                    type="button"
                    className={styles.goingBtn}
                    aria-pressed={going}
                    onClick={() => setGoing((v) => !v)}
                  >
                    {going ? '✓ Going' : 'Going?'}
                  </button>
                </div>
              </div>
            </li>
            <li className={styles.post}>
              <small className={styles.skyText}>Local deal · from a verified business</small>
              <strong>Two-for-one pour-overs before 9 AM this week</strong>
              <p>Eastside Roastery · ends Friday</p>
            </li>
            <li className={styles.post}>
              <small>↻ Maya reposted with her own words</small>
              <strong>“Power’s back on east of the river — thank you to the crews out all night.”</strong>
            </li>
          </ul>
        </div>

        <div
          role="tabpanel"
          id="pulse-panel-map"
          aria-labelledby="pulse-tab-map"
          data-off={view !== 'map' ? '' : undefined}
        >
          <div className={styles.map}>
            {MAP_PINS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={styles.mapPin}
                data-kind={p.kind}
                data-picked={pin === p.id ? '' : undefined}
                aria-pressed={pin === p.id}
                style={
                  {
                    '--x': `${p.x}%`,
                    '--y': `${p.y}%`,
                    '--mx': `${p.mx}%`,
                    '--my': `${p.my}%`,
                  } as CSSProperties
                }
                onClick={() => setPin(p.id)}
              >
                <span className={styles.ripple} aria-hidden="true" />
                {p.id === 'market' ? `Farmers market · ${going ? 29 : 28} going` : p.label}
              </button>
            ))}
            <span className={styles.mapCaption} aria-hidden="true">
              Live ripples · the list over the map · posts end when they’re done
            </span>
          </div>
          <p className={styles.readout} aria-live="polite">
            {!pinPick
              ? 'Tap a pin. New posts and Moments ripple in as they happen.'
              : pinPick.id === 'market' && going
                ? 'Event · Sunday 9 AM on the north lawn. You’re going, with 28 others.'
                : pinPick.info}
          </p>
        </div>

        <div
          role="tabpanel"
          id="pulse-panel-atlas"
          aria-labelledby="pulse-tab-atlas"
          data-off={view !== 'atlas' ? '' : undefined}
        >
          <div className={styles.atlas}>
            <div className={styles.globe} aria-hidden="true" />
            {ATLAS_MOMENTS.map((x, i) => (
              <button
                key={x.id}
                type="button"
                className={styles.moment}
                data-picked={moment === x.id ? '' : undefined}
                aria-pressed={moment === x.id}
                style={
                  {
                    '--x': `${x.x}%`,
                    '--y': `${x.y}%`,
                    '--mx': `${x.mx}%`,
                    '--my': `${x.my}%`,
                    animationDelay: `${i * -1.3}s`,
                  } as CSSProperties
                }
                onClick={() => pickMoment(x.id)}
              >
                <b>{x.label}</b>
                <span>{x.elevation}</span>
              </button>
            ))}
            <span className={styles.aliveChip}>Alive elsewhere · Explore</span>
          </div>
          <div className={styles.spark}>
            <button
              type="button"
              className={styles.playBtn}
              aria-pressed={playing}
              aria-label={playing ? `Stop the Voice Spark from ${m.label}` : `Play the Voice Spark from ${m.label}`}
              onClick={() => {
                if (playing) {
                  setPlaying(false);
                  setWord(-1);
                } else {
                  setWord(-1);
                  setPlaying(true);
                }
              }}
            >
              {playing ? '■' : '▶'}
            </button>
            <div className={styles.sparkBody}>
              <small>
                Voice Spark · {m.label} · {m.elevation}
              </small>
              <p className={styles.sparkWords}>
                {words.map((w, i) => (
                  <span key={`${m.id}-${i}`} data-lit={i <= word ? '' : undefined}>
                    {w}{' '}
                  </span>
                ))}
              </p>
            </div>
            <span className={styles.wave} data-playing={playing ? '' : undefined} aria-hidden="true">
              {Array.from({ length: 14 }, (_, i) => (
                <i
                  key={i}
                  style={{
                    animationDelay: `${(i % 7) * 0.09}s`,
                    height: `${30 + ((i * 37) % 60)}%`,
                  }}
                />
              ))}
            </span>
          </div>
          <p className={styles.readout}>
            Zoom out and your street becomes the planet: Moments float at their real elevation, even from a flight.
            Pulse never opens empty, even before you add a home.
          </p>
        </div>
      </div>

      <span className={styles.rulePill}>✓ Crime &amp; suspicious-person alerts: blocked by rule</span>
      <div className={styles.links}>
        <Link href="/pulse">More about Pulse →</Link>
        <Link href="/moments">Moments →</Link>
      </div>
    </article>
  );
}

function AskCard() {
  const [ask, setAsk] = useState<AiKey>('home');
  const [thinking, setThinking] = useState(false);
  const [tried, setTried] = useState<Partial<Record<AiKey, boolean>>>({});
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const choose = (key: AiKey) => {
    setAsk(key);
    window.clearTimeout(timer.current);
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (still) {
      setThinking(false);
      return;
    }
    setThinking(true);
    timer.current = window.setTimeout(() => setThinking(false), AI_THINK_MS);
  };

  const toggleTry = (key: AiKey) => setTried((prev) => ({ ...prev, [key]: !prev[key] }));

  return (
    <article className={styles.card} id="ai" aria-labelledby="home-ai-title">
      <div>
        <span className={styles.aiKicker}>✦ Ask Pantopus · Fictional public demo</span>
        <h3 className={styles.aiTitle} id="home-ai-title">
          What would make today better?
        </h3>
      </div>

      <div
        className={styles.prompts}
        role="tablist"
        aria-label="Questions to ask Pantopus"
        onKeyDown={(e) => tabKeyDown(e, AI_KEYS, ask, choose)}
      >
        {AI_PROMPTS.map((p) => (
          <button
            key={p.key}
            type="button"
            role="tab"
            id={`ai-tab-${p.key}`}
            aria-controls={`ai-panel-${p.key}`}
            aria-selected={ask === p.key}
            tabIndex={ask === p.key ? 0 : -1}
            className={styles.prompt}
            onClick={() => choose(p.key)}
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className={styles.reply} aria-live="polite" aria-busy={thinking}>
        {AI_PROMPTS.map(({ key }) => (
          <div
            key={key}
            role="tabpanel"
            id={`ai-panel-${key}`}
            aria-labelledby={`ai-tab-${key}`}
            data-off={ask !== key ? '' : undefined}
          >
            {ask === key && thinking ? (
              <p className={styles.thinking}>
                <span aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                Pantopus is drafting…
              </p>
            ) : (
              <div className={styles.answer}>
                {key === 'home' ? (
                  <>
                    <p>
                      “Your sample home has a <strong>furnace filter change due Friday</strong>.” Source: sample home
                      heating schedule · Audience: private until you choose to share with your household.
                    </p>
                    <ActionCard
                      title="Review reminder · Replace furnace filter"
                      sub="Choose private or permitted household sharing before saving"
                      cta="Try the example"
                      manualHref="#place"
                      manualLabel="Check Home manually →"
                      tried={!!tried.home}
                      onToggle={() => toggleTry('home')}
                    />
                  </>
                ) : key === 'plan' ? (
                  <>
                    <p>
                      “There’s a <strong>farmers market at 10 AM</strong>. Here’s a private picnic draft for afterward.”
                      Copies only public event context — no RSVP, purchase or invite is sent.
                    </p>
                    <ActionCard
                      title="Review plan · Saturday park picnic"
                      sub="Spot stays hidden until you approve each guest · you choose who gets the link"
                      cta="Try the example"
                      manualHref="/plans"
                      manualLabel="Draft manually in Plans →"
                      tried={!!tried.plan}
                      onToggle={() => toggleTry('plan')}
                    />
                  </>
                ) : key === 'crew' ? (
                  <>
                    <p>
                      “For the same scope, the group option could save <strong>$25</strong> ($120 Thursday vs. $145
                      Friday) if one more home joins.” Rain backup Saturday · Deal Agent compares eligible totals
                      independently of sponsorship.
                    </p>
                    <ActionCard
                      title="Compare choices · Individual vs. Crew Day"
                      sub="Any existing booking remains unchanged during review"
                      cta="Try the example"
                      manualHref="#businesses"
                      manualLabel="Compare manually on Street →"
                      tried={!!tried.crew}
                      onToggle={() => toggleTry('crew')}
                    />
                  </>
                ) : (
                  <>
                    <p>
                      “Watch Eastside Bakery for <strong>one Saturday sourdough box</strong> until Friday at 6 PM. I’ll
                      ask before you order.” Autopilot watches use explicit expiry, pause and stop controls.
                    </p>
                    <ActionCard
                      title="Review watch · Saturday sourdough box"
                      sub="Confirms seller, expiry and notification choice — every purchase needs fresh confirmation"
                      cta="Try the example"
                      manualHref="#businesses"
                      manualLabel="Check Shop nearby manually →"
                      tried={!!tried.watch}
                      onToggle={() => toggleTry('watch')}
                    />
                  </>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      <p className={styles.trust}>
        Every action works manually even when AI is off — <strong>nothing is sent, booked or paid without your tap.</strong>
      </p>
      <div className={styles.links}>
        <Link href="/businesses#for-businesses">See how a business can fill an opening →</Link>
      </div>
    </article>
  );
}

function ActionCard({
  title,
  sub,
  cta,
  manualHref,
  manualLabel,
  tried,
  onToggle,
}: {
  title: string;
  sub: string;
  cta: string;
  manualHref: string;
  manualLabel: string;
  tried: boolean;
  onToggle: () => void;
}) {
  return (
    <div className={styles.action} data-approved={tried ? '' : undefined}>
      <div>
        <strong>{title}</strong>
        <span>{tried ? 'Example complete. Nothing was sent or booked.' : sub}</span>
        {manualHref.startsWith('#') ? (
          <a href={manualHref} className={styles.manualLink}>
            {manualLabel}
          </a>
        ) : (
          <Link href={manualHref} className={styles.manualLink}>
            {manualLabel}
          </Link>
        )}
      </div>
      <button type="button" className={styles.approveBtn} onClick={onToggle}>
        {tried ? 'Reset example' : cta}
      </button>
    </div>
  );
}
