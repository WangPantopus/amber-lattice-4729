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

type AiKey = 'radon' | 'plan' | 'card' | 'rule';
const AI_PROMPTS: { key: AiKey; label: string }[] = [
  { key: 'radon', label: 'Is radon a risk at my address?' },
  { key: 'plan', label: 'Plan a Friday game night for 8' },
  { key: 'card', label: 'Write a warm thank-you card to Maya' },
  { key: 'rule', label: 'Remind us every Monday before bin day' },
];
const AI_KEYS = AI_PROMPTS.map((p) => p.key);

const CARD_MOODS = {
  Heartfelt: '“Maya — thank you for the soup, the walks and checking in all week. It meant more than I can say.”',
  Light: '“Maya, you’re the soup fairy we didn’t know we needed. Thank you!”',
  Brief: '“Thank you for everything this week, Maya.”',
} as const;
type Mood = keyof typeof CARD_MOODS;

const AI_THINK_MS = 650;

export default function PulseAiSection() {
  return (
    <section className={styles.section} id="pulse" aria-labelledby="home-pulse-title">
      <div className={styles.wrap}>
        <header className={styles.head} id="moments">
          <span className={styles.eyebrow}>Level 4 · The world · Pulse · Atlas · Pantopus AI</span>
          <h2 className={styles.title} id="home-pulse-title">
            What’s alive around you&nbsp;— and one AI that <em>connects it all.</em>
          </h2>
          <p className={styles.lede}>
            Switch between the List, a live Map and the 3D Atlas of Moments. Ask Pantopus on any screen: it drafts
            tasks, plans, cards and replies, and nothing happens without your yes.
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
                <button
                  type="button"
                  className={styles.goingBtn}
                  aria-pressed={going}
                  onClick={() => setGoing((v) => !v)}
                >
                  {going ? '✓ Going' : 'Going?'}
                </button>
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
  const [ask, setAsk] = useState<AiKey>('radon');
  const [thinking, setThinking] = useState(false);
  const [approved, setApproved] = useState<Partial<Record<AiKey, boolean>>>({});
  const [mood, setMood] = useState<Mood>('Heartfelt');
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

  const approve = (key: AiKey) => setApproved((prev) => ({ ...prev, [key]: true }));

  return (
    <article className={styles.card} id="ai" aria-labelledby="home-ai-title">
      <div>
        <span className={styles.aiKicker}>✦ Ask Pantopus · on every screen</span>
        <h3 className={styles.aiTitle} id="home-ai-title">
          Tap a question to see an approval card.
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
                {key === 'radon' ? (
                  <>
                    <p>
                      This sample address is in <strong>EPA radon zone 1</strong>, where indoor levels are predicted to
                      be highest. No radon test is logged in its Home Record yet.
                    </p>
                    <ActionCard
                      title="Add a household task: order a radon test kit"
                      sub="Due Saturday · shared with your household in Today"
                      cta="Approve & add task"
                      done="✓ Added to Today for your household"
                      approved={!!approved.radon}
                      onApprove={() => approve('radon')}
                    />
                  </>
                ) : key === 'plan' ? (
                  <>
                    <p>
                      Drafted a private <strong>Friday game night</strong> for 8 at 7:00 PM, with a snack bring list and
                      an invite link guests open in any browser.
                    </p>
                    <ul className={styles.draftList} aria-label="Bring list draft">
                      <li>Chips &amp; salsa</li>
                      <li>Drinks</li>
                      <li>A favorite board game</li>
                    </ul>
                    <ActionCard
                      title="Plan draft · Friday game night"
                      sub="Spot hidden until you approve each guest · bring list ready"
                      cta="Create plan & invite link"
                      done="✓ Plan created · invite link ready"
                      approved={!!approved.plan}
                      onApprove={() => approve('plan')}
                    />
                  </>
                ) : key === 'card' ? (
                  <>
                    <p>Three drafts for the linen thank-you card. Pick a mood, then sign and seal it yourself:</p>
                    <div className={styles.moods} role="group" aria-label="Mood">
                      {(Object.keys(CARD_MOODS) as Mood[]).map((md) => (
                        <button
                          key={md}
                          type="button"
                          className={styles.mood}
                          aria-pressed={mood === md}
                          onClick={() => setMood(md)}
                        >
                          {md}
                        </button>
                      ))}
                    </div>
                    <p className={styles.draft}>{CARD_MOODS[mood]}</p>
                    <ActionCard
                      title="Open on the card table · for Maya"
                      sub={`${mood} draft · nothing is sent until you seal it`}
                      cta="Open to sign & seal"
                      done="✓ Opened on the card table · nothing sent yet"
                      approved={!!approved.card}
                      onApprove={() => approve('card')}
                    />
                  </>
                ) : (
                  <>
                    <p>
                      Your household’s garbage pickup is <strong>Tuesday</strong>. I can remind everyone Monday at 7:00
                      PM, every week.
                    </p>
                    <ActionCard
                      title="Standing rule · weekly bin reminder"
                      sub="Weekly · Mondays 7:00 PM · pause or delete it any time"
                      cta="Turn rule on"
                      done="✓ Rule on · find it in Settings"
                      approved={!!approved.rule}
                      onApprove={() => approve('rule')}
                    />
                  </>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      <p className={styles.trust}>
        Works by voice with Siri and Android shortcuts. You choose what it remembers and which rules run —{' '}
        <strong>nothing is sent, posted or paid without your tap.</strong>
      </p>
    </article>
  );
}

function ActionCard({
  title,
  sub,
  cta,
  done,
  approved,
  onApprove,
}: {
  title: string;
  sub: string;
  cta: string;
  done: string;
  approved: boolean;
  onApprove: () => void;
}) {
  return (
    <div className={styles.action} data-approved={approved ? '' : undefined}>
      <div>
        <strong>{title}</strong>
        <span>{sub}</span>
      </div>
      <button type="button" className={styles.approveBtn} onClick={approved ? undefined : onApprove}>
        {approved ? done : cta}
      </button>
    </div>
  );
}
