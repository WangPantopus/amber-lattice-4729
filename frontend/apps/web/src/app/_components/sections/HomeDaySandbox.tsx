'use client';

// ─────────────────────────────────────────────────────────────────────────────
// The Home & Day sandbox (HomeDaySection): a sample home's Today, played with on the homepage.
//
// - The Living Sky over a 24-hour scrubber (5 AM to 10 PM). The picture is the Today sky's own scene and painter
//   (components/sky: todaySkyScene, todaySkyPainter, houseSpots), loaded as its own chunk once the section is within
//   600 px of the screen. Until then, and if it never loads, the box is skyHint's gradient for the same hour.
// - The house on Today's three things, as the app draws and opens them: the mailbox (its flag goes up when the mail
//   comes), the note on the door and the bins at the curb (out the evening before a pickup and the pickup morning).
// - A household task to tick off.
// HomeRecordCard, beside it, is the sourced record's three tabs.
//
// Everything is a sample home in Camas, WA: no real address, person or record. Server-rendered at 6:30 PM, then the
// scrubber starts at the visitor's own hour.
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ComponentType, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import type { PlaceHouseShape } from '@pantopus/types';
import { skyHint, skyPhase } from '@/components/sky/skyHint';
import type { TodaySkyInput } from '@/components/sky/todaySky';
import { selectHeroDoor } from '../homeHeroSelect';
import type { LivingSkyPictureProps, LivingSkySpots } from './LivingSkyPicture';
import styles from './homeDay.module.css';

// The sample day: sunrise 6:00, sunset 7:00 PM, so the scrubber runs night → dawn → day → golden hour → dusk → night.
const SUNRISE = 6 * 60;
const SUNSET = 19 * 60;
const FIRST = 5 * 60;
const LAST = 22 * 60;
const STEP = 5;
/** What the server renders, before the visitor's own hour is known: dusk, the house's best light. */
const SERVER_MINUTES = 18 * 60 + 30;

const MARKS = [
  { label: 'Dawn', at: 6 * 60 },
  { label: 'Midday', at: 13 * 60 },
  { label: 'Dusk', at: 18 * 60 + 30 },
  { label: 'Night', at: 22 * 60 },
] as const;

/** A two-storey home with a chimney and a two-car garage, as a county record would describe it. */
const SAMPLE_HOUSE: PlaceHouseShape = {
  kind: 'house',
  stories: 2,
  footprint: 'medium',
  roof: 'gable',
  garage: 'attached',
  garage_spaces: 2,
  fireplace: true,
  pool: false,
};

type Spot = 'mail' | 'note' | 'bins';

const SPOT_NAMES: Record<Spot, string> = { mail: 'Mailbox', note: 'Door note', bins: 'Bins' };

type HomeTab = 'risk' | 'money' | 'around';

const TABS: { id: HomeTab; label: string }[] = [
  { id: 'risk', label: 'Risk & Safety' },
  { id: 'money', label: 'Money & Tax' },
  { id: 'around', label: 'Around You' },
];

const RECORD: Record<HomeTab, { facts: [source: string, value: string, detail: string][]; foot: string }> = {
  risk: {
    facts: [
      ['Flood · FEMA', 'Zone X · minimal risk', 'Lot-level flood map, in plain words'],
      ['Radon · U.S. EPA', 'Zone 1 · test advised', 'County zone prediction — not an indoor test reading'],
      ['Wildfire · USFS', 'Low risk to homes', 'From the Forest Service’s community risk map'],
      ['Drinking water · EPA', '0 health violations', 'The water system serving this sample address'],
    ],
    foot: 'Plus a printable 911 fridge card: cross streets, shut-offs and local numbers.',
  },
  money: {
    facts: [
      ['County assessment', 'Public parcel record', 'Assessed value is distinct from market sale price'],
      ['Tax exemptions · 50 states', 'Homestead check ready', 'Review exemptions your state offers'],
      ['Tax appeal info', 'County comparables', 'Informational comparison — never promises a guaranteed saving'],
      ['Real block rent', '$2,180–$2,490 / mo', 'Sample range from verified renters nearby'],
    ],
    foot: 'Each figure names its source and scope before you decide what to do next.',
  },
  around: {
    facts: [
      ['Camas, WA edition', 'Today’s lead brief', 'Local stories clustered into cited Pantopus Briefs'],
      ['Coming up', 'Council · school board', 'Meetings and tax dates on your calendar'],
      ['Weather & roads', 'Official NWS alerts', 'In the agencies’ own words, never rumor'],
      ['Your controls', 'Mute a topic in one tap', 'Quiet politics, sports or deals any time'],
    ],
    foot: 'Every story links to the outlet that reported it.',
  },
};

/** A tick under the scrubber's track at `f` (0–1): centred under the thumb there, or held at the track's ends. */
function markAt(f: number): CSSProperties {
  if (f > 0.9) return { right: 0 };
  if (f < 0.1) return { left: 0 };
  return { left: `calc(11px + (100% - 22px) * ${f.toFixed(4)})`, transform: 'translateX(-50%)' };
}

/** "7:00 a.m." → 420 (minutes past midnight); null when it can't be read. */
function clockOf(text: string): number | null {
  const m = /(\d{1,2}):(\d{2})\s*([ap])/i.exec(text);
  if (!m) return null;
  return ((Number(m[1]) % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0)) * 60 + Number(m[2]);
}

function timeText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

/** The sample day's temperature: 41° before 7 AM, about 52° mid-afternoon, back to 41° at 10 PM. */
function tempAt(minutes: number): number {
  const rise = Math.sin((Math.PI * (minutes - 7 * 60)) / (15 * 60));
  return Math.round(41 + 11 * Math.max(0, rise));
}

/** The phase's name, from the Today sky's own phases. */
function phaseName(minutes: number): string {
  const phase = skyPhase(minutes, SUNRISE, SUNSET);
  if (phase === 'night') return minutes < 12 * 60 ? 'Before dawn' : 'Starlight';
  if (phase === 'dawn') return 'Dawn';
  if (phase === 'dusk') return 'Dusk';
  if (minutes >= SUNSET - 60) return 'Golden hour';
  return minutes >= 11 * 60 && minutes < 15 * 60 ? 'Midday sun' : 'Daylight';
}

/** The bins stand at the curb the evening before a pickup (from 4 PM) and the pickup morning (until noon): todaySky's rule. */
function binsOut(minutes: number): boolean {
  return minutes < 12 * 60 || minutes >= 16 * 60;
}

/** The plain gradient before the picture: the same hour's sky (skyHint), the same on the server and in the browser. */
function plainSky(minutes: number): string {
  const day = Date.UTC(2026, 0, 1);
  return skyHint('partly_cloudy', day + minutes * 60_000, '2026-01-01T06:00:00Z', '2026-01-01T19:00:00Z');
}

/** "YYYY-MM-DD" of this browser's day. */
function localDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * The Today sky's input for the sample home at `minutes` on `day`. The scene reads only the clock time on its time
 * zone's clock, so a UTC instant at that wall time on that date (and sunrise and sunset as wall clock) draws that hour,
 * with the real season and moon of the visitor's day.
 */
function sampleSky(minutes: number, day: string, mailAt: number): { input: TodaySkyInput; now: number } {
  const [y, mo, d] = day.split('-').map(Number);
  const now = Date.UTC(y, mo - 1, d) + minutes * 60_000;
  const tomorrow = new Date(Date.UTC(y, mo - 1, d + 1)).toISOString().slice(0, 10);
  return {
    now,
    input: {
      condition: 'partly_cloudy',
      tempF: tempAt(minutes),
      timeZone: 'UTC',
      sunrise: `${day}T06:00`,
      sunset: `${day}T19:00`,
      windMph: 7,
      windFrom: 'SW',
      hourly: [{ time: new Date(now).toISOString(), precip_chance: 5 }],
      air: { index: 24, pollutant: 'pm25' },
      pickups: [day, tomorrow].flatMap((date) => [
        { kind: 'garbage', scope: 'home', date },
        { kind: 'recycling', scope: 'home', date },
      ]),
      objects: { mailbox: true, flagUp: minutes >= mailAt, note: true },
      house: SAMPLE_HOUSE,
      homeType: 'house',
      density: 'growing',
    },
  };
}

function spotMessage(spot: Spot, minutes: number, mailTime: string, mailAt: number): ReactNode {
  if (spot === 'mail') {
    return minutes >= mailAt ? (
      <>
        <strong>The mailbox flag is up.</strong> Two pieces came at {mailTime}: a keepsake card and the water bill.
      </>
    ) : (
      <>
        <strong>Mailbox:</strong> today’s mail comes at {mailTime}, and the flag goes up when it does.
      </>
    );
  }
  if (spot === 'note') {
    return (
      <>
        <strong>Note on the door:</strong> “Lawn crew at 8 tomorrow—please leave the side gate unlatched.” —Sam
      </>
    );
  }
  if (!binsOut(minutes)) {
    return (
      <>
        <strong>Bins:</strong> they go out the evening before pickup. Drag the sky past 4 PM to see them at the curb.
      </>
    );
  }
  return minutes >= 16 * 60 ? (
    <>
      <strong>Bins at the curb:</strong> garbage and recycling go tomorrow morning, and the household got the reminder.
    </>
  ) : (
    <>
      <strong>Pickup morning:</strong> the bins are at the curb. Bring them in once the truck has been.
    </>
  );
}

export default function HomeDaySandbox({ mailDeliveryTime }: { mailDeliveryTime: string }) {
  const mailAt = clockOf(mailDeliveryTime) ?? 7 * 60;
  const [minutes, setMinutes] = useState(SERVER_MINUTES);
  const [day, setDay] = useState<string | null>(null);
  const [spot, setSpot] = useState<Spot>('mail');
  const [done, setDone] = useState(false);
  const [visitOpen, setVisitOpen] = useState(false);
  const [recordSaved, setRecordSaved] = useState(false);
  const [reminderSet, setReminderSet] = useState(false);
  const [spots, setSpots] = useState<LivingSkySpots | null>(null);
  const [Picture, setPicture] = useState<ComponentType<LivingSkyPictureProps> | null>(null);
  const skyRef = useRef<HTMLDivElement | null>(null);
  const id = useId();

  // The visitor's own hour and day, once in the browser.
  useEffect(() => {
    const now = new Date();
    setDay(localDay(now));
    const at = Math.round((now.getHours() * 60 + now.getMinutes()) / STEP) * STEP;
    setMinutes(Math.min(LAST, Math.max(FIRST, at)));
  }, []);

  // The picture's chunk, once the sky is within 600 px of the screen.
  useEffect(() => {
    const el = skyRef.current;
    if (!el) return;
    let cancelled = false;
    const load = () => {
      import('./LivingSkyPicture')
        .then((module) => {
          if (!cancelled) setPicture(() => module.default);
        })
        // The plain gradient stays.
        .catch(() => {});
    };
    if (typeof IntersectionObserver === 'undefined') {
      load();
      return () => {
        cancelled = true;
      };
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          io.disconnect();
          load();
        }
      },
      { rootMargin: '600px 0px' },
    );
    io.observe(el);
    return () => {
      cancelled = true;
      io.disconnect();
    };
  }, []);

  const sky = useMemo(() => (day ? sampleSky(minutes, day, mailAt) : null), [minutes, day, mailAt]);
  const onSpots = useCallback((next: LivingSkySpots | null) => {
    setSpots((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
  }, []);

  const phase = phaseName(minutes);
  const clock = timeText(minutes);
  const out = binsOut(minutes);
  const ringAt: Partial<Record<Spot, [number, number]>> = spots
    ? { mail: spots.mail, note: spots.note, ...(spots.bins ? { bins: spots.bins } : {}) }
    : {};
  const active = ringAt[spot];

  return (
    <div className={`${styles.glass} ${styles.sandbox}`}>
      <div ref={skyRef} className={styles.sky} style={{ background: plainSky(minutes) }}>
        {Picture && sky ? <Picture input={sky.input} now={sky.now} onSpots={onSpots} /> : null}
        <div className={styles.skyTop}>
          <div className={styles.reading} style={spots ? { maxWidth: Math.max(130, spots.left - 28) } : undefined}>
            <span className={styles.temp}>{tempAt(minutes)}°</span>
            <span className={styles.where}>Camas, WA · Partly cloudy · AQI 24</span>
            <span className={styles.badge}>
              {clock} · {phase}
            </span>
          </div>
        </div>
        {(Object.keys(ringAt) as Spot[]).map((key) => {
          const at = ringAt[key]!;
          return (
            <button
              key={key}
              type="button"
              tabIndex={-1}
              aria-hidden="true"
              className={styles.ring}
              data-active={spot === key}
              style={{ left: at[0] - 22, top: at[1] - 22 }}
              onClick={() => setSpot(key)}
            />
          );
        })}
        {active ? (
          <span className={styles.tip} style={{ left: `clamp(44px, ${active[0]}px, calc(100% - 44px))`, top: active[1] + 22 }} aria-hidden="true">
            {SPOT_NAMES[spot]}
          </span>
        ) : null}
      </div>

      <div className={styles.controls}>
        <div className={styles.scrub}>
          <label className={styles.scrubLabel} htmlFor={`${id}-time`}>
            Drag the sky
          </label>
          <div className={styles.track}>
          <input
            id={`${id}-time`}
            className={styles.range}
            type="range"
            min={FIRST}
            max={LAST}
            step={STEP}
            value={minutes}
            aria-valuetext={`${clock}, ${phase.toLowerCase()}`}
            onChange={(event) => setMinutes(Number(event.target.value))}
          />
          <div className={styles.marks}>
          {MARKS.map((mark) => (
            <button
              key={mark.label}
              type="button"
              className={styles.mark}
              aria-pressed={minutes === mark.at}
              aria-label={`${mark.label}, ${timeText(mark.at)}`}
              style={markAt((mark.at - FIRST) / (LAST - FIRST))}
              onClick={() => setMinutes(mark.at)}
            >
              {mark.label}
            </button>
          ))}
          </div>
          </div>
          <output className={styles.phase} htmlFor={`${id}-time`}>
            {phase}
          </output>
        </div>
        <div className={styles.spots} role="group" aria-label="Things at the house">
          {(['mail', 'note', 'bins'] as Spot[]).map((key) => (
            <button
              key={key}
              type="button"
              className={styles.spot}
              aria-pressed={spot === key}
              data-away={key === 'bins' && !out ? 'true' : undefined}
              onClick={() => setSpot(key)}
            >
              <span className={styles.spotDot} aria-hidden="true" />
              {key === 'mail' && minutes >= mailAt ? 'Mailbox · 2' : key === 'bins' ? (out ? 'Bins out' : 'Bins') : SPOT_NAMES[key]}
            </button>
          ))}
        </div>
        <div className={styles.banner} aria-live="polite">
          <span>{spotMessage(spot, minutes, mailDeliveryTime, mailAt)}</span>
          <span className={styles.bannerTag}>Sample home</span>
        </div>
      </div>

      <div className={styles.body}>
        <button type="button" className={styles.task} aria-pressed={done} onClick={() => setDone((was) => !was)}>
          <span className={styles.taskMain}>
            <span className={styles.check} aria-hidden="true">
              {done ? '✓' : ''}
            </span>
            <span>
              <span className={styles.taskTitle}>Replace furnace filter (MERV 11)</span>
              {done ? (
                <span className={`${styles.taskSub} ${styles.toastIn}`}>
                  Marked done in this example · tap again to Undo. Nothing leaves the sample.
                </span>
              ) : (
                <span className={styles.taskSub}>Worked example · shared with household · tap to mark done</span>
              )}
            </span>
          </span>
          <span className={styles.due}>{done ? 'Undo' : 'Due today'}</span>
        </button>

        <div className={styles.taskActions}>
          <button
            type="button"
            className={styles.taskChip}
            onClick={() => selectHeroDoor({ door: 'help', prefill: 'HVAC furnace filter & tune-up', scroll: true, focusInput: true })}
          >
            Need help?
          </button>
          <button
            type="button"
            className={styles.taskChip}
            aria-expanded={visitOpen}
            onClick={() => setVisitOpen((v) => !v)}
          >
            {visitOpen ? 'Hide service visit' : 'See a service visit'}
          </button>
          {done ? (
            <button
              type="button"
              className={styles.taskChip}
              aria-pressed={reminderSet}
              onClick={() => setReminderSet((v) => !v)}
            >
              {reminderSet ? '✓ Next seasonal reminder drafted' : 'Set next reminder'}
            </button>
          ) : null}
        </div>

        {visitOpen ? (
          <div className={styles.visitDrawer} aria-live="polite">
            <div className={styles.visitTop}>
              <strong>Sample completed visit · Cedar &amp; Pine HVAC</strong>
              <span className={styles.visitBadge}>Private receipt</span>
            </div>
            <p className={styles.visitText}>
              Nov 14 · Annual furnace tune-up &amp; filter check · Paid $185.00 (your receipt stays personal by default).
            </p>
            <div className={styles.audienceBox}>
              <strong>Preview before saving to Home Record (optional)</strong>
              <span>Target: Sample Home (Camas) · Audience: Verified household adults only</span>
              <span className={styles.audYes}>✓ Included: Service type, provider name, date and scope</span>
              <span className={styles.audNo}>✕ Kept private: Bill amount, payment details, private chat and access notes</span>
            </div>
            <div className={styles.visitBtns}>
              <button
                type="button"
                className={styles.visitSaveBtn}
                aria-pressed={recordSaved}
                onClick={() => setRecordSaved((v) => !v)}
              >
                {recordSaved ? '✓ Saved to Sample Home Record (Undo)' : 'Save to Home Record (example)'}
              </button>
            </div>
          </div>
        ) : null}

        <p className={styles.srOnly} aria-live="polite">
          {done ? 'Task marked done in example. Tap again to undo.' : ''}
        </p>
      </div>
    </div>
  );
}

/** The county's record for the sample home, in three tabs (beside the sky on wide screens). */
export function HomeRecordCard({ homeFactsMax }: { homeFactsMax: number }) {
  const [tab, setTab] = useState<HomeTab>('risk');
  const tabRefs = useRef<Record<HomeTab, HTMLButtonElement | null>>({ risk: null, money: null, around: null });
  const id = useId();

  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const keys: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    let next: HomeTab | null = null;
    if (event.key in keys) {
      const at = TABS.findIndex((t) => t.id === tab);
      next = TABS[(at + keys[event.key] + TABS.length) % TABS.length].id;
    } else if (event.key === 'Home') next = TABS[0].id;
    else if (event.key === 'End') next = TABS[TABS.length - 1].id;
    if (!next) return;
    event.preventDefault();
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <div className={`${styles.glass} ${styles.record}`}>
      <div className={styles.recordHead}>
        <span className={styles.eyebrow}>Place · the county’s own record</span>
        <span className={styles.recordNote}>Up to {homeFactsMax} sourced facts about one home, in plain words.</span>
      </div>
      <div className={styles.tabs} role="tablist" aria-label="The home’s record">
        {TABS.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[t.id] = el;
            }}
            id={`${id}-tab-${t.id}`}
            type="button"
            role="tab"
            className={styles.tab}
            aria-selected={tab === t.id}
            aria-controls={`${id}-panel`}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => setTab(t.id)}
            onKeyDown={onTabKey}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${tab}`} className={styles.facts}>
        {RECORD[tab].facts.map(([source, value, detail]) => (
          <div key={`${tab}-${source}`} className={styles.fact}>
            <small>{source}</small>
            <b>{value}</b>
            <span>{detail}</span>
          </div>
        ))}
        <p className={styles.factFoot}>{RECORD[tab].foot}</p>
      </div>
    </div>
  );
}
