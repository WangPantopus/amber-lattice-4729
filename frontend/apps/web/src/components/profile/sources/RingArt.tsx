import { useId, type MouseEvent, type ReactNode } from 'react';
import type { ProfileLane, ProfileRings } from '@pantopus/api';
import ProfileAvatar from '@/components/profile/public/atoms/ProfileAvatar';
import {
  CHART_SIZE, FAN_H, FAN_W, MARK_SIZE, avatarRingWidth, chartMonthAt, fullChartShapes, headerMarkShapes, markFacts,
  presentLanes, ringMonthKey, ringMonths, workFanShapes, type FanDot, type RingRole, type RingShape,
} from './rings';
import styles from './ringMark.module.css';

// The page's colours for the rings' roles: theme variables, so the rings follow light and dark (and print light).
const THEME: Record<RingRole, string> = {
  ink: 'rgb(var(--app-text))',
  guide: 'rgb(var(--app-border))',
  plate: 'rgb(var(--app-surface))',
  now: 'var(--color-link)',
  band: 'rgb(var(--app-surface-sunken))',
  picked: 'var(--color-identity-personal-bg)',
  tick: 'rgb(var(--app-text-muted) / 0.7)',
  label: 'rgb(var(--app-text-muted))',
  hub: 'rgb(var(--app-surface-sunken))',
  home: 'var(--color-identity-home)',
  work: 'var(--color-identity-business)',
  others: 'var(--color-identity-personal)',
};

const paint = (value?: string) => (value ? THEME[value as RingRole] ?? value : 'none');

function Shapes({ shapes }: { shapes: RingShape[] }) {
  return (
    <>
      {shapes.map((s, i) => {
        if (s.type === 'circle') {
          return <circle key={i} cx={s.cx} cy={s.cy} r={s.r} fill={paint(s.fill)} stroke={s.stroke ? paint(s.stroke) : undefined} strokeWidth={s.strokeWidth} strokeDasharray={s.dash} opacity={s.opacity} />;
        }
        if (s.type === 'path') {
          return <path key={i} d={s.d} fill={s.fill ? paint(s.fill) : 'none'} stroke={paint(s.stroke)} strokeWidth={s.strokeWidth} strokeLinecap={s.cap} strokeDasharray={s.dash} opacity={s.opacity} />;
        }
        return <text key={i} x={s.x} y={s.y} textAnchor={s.anchor} fontFamily="system-ui, -apple-system, Segoe UI, Roboto, sans-serif" fontSize={s.size} fontWeight={s.weight} fill={paint(s.fill)}>{s.text}</text>;
      })}
    </>
  );
}

/** "12 years on record", "1 year on record", "Less than a year on record". */
export function yearsText(years: number): string {
  const whole = Math.floor(years);
  if (whole < 1) return 'Less than a year on record';
  return `${whole} ${whole === 1 ? 'year' : 'years'} on record`;
}

/** The mark around a portrait (176 at full size): one line a year, the portrait in the middle. */
export function RingMark({ rings, name, hasName = true, photoUrl, seed, size = MARK_SIZE, portraitRatio, wrapPortrait, label: spoken, onOpen, openHint }: {
  rings: ProfileRings;
  name: string;
  hasName?: boolean;
  photoUrl?: string | null;
  seed: string;
  size?: number;
  /**
   * The portrait's width as a share of the mark (80 of 176 when left out). A larger portrait keeps the rings in the
   * band between it (plus a 6 px gap) and the plate's edge: the phone hero's 88 in 140.
   */
  portraitRatio?: number;
  /** Wraps the portrait (the Moments ring and link around today's profile photo). */
  wrapPortrait?: (portrait: ReactNode) => ReactNode;
  /** The mark's spoken label, in place of "<Name>'s rings: N years on record". */
  label?: string;
  /** The rings open something (the Record tab); the portrait keeps its own tap (Moments). */
  onOpen?: (() => void) | null;
  /** What a tap on the rings does, said after the label ("Opens the record"). */
  openHint?: string;
}) {
  const scale = size / MARK_SIZE;
  const portrait = portraitRatio ? Math.round(size * portraitRatio) : Math.round(80 * scale);
  // The innermost ring sits 6 px outside a larger portrait, in the mark's own units.
  const inner = portraitRatio ? (portrait / 2 + 6) / scale : undefined;
  const facts = markFacts(rings);
  const label = spoken ?? `${hasName ? `${name}'s` : 'Their'} rings: ${yearsText(facts.years).toLowerCase()}`;
  const hintId = useId();
  const art = (
    <svg role={onOpen ? undefined : 'img'} aria-label={onOpen ? undefined : label} aria-hidden={onOpen ? true : undefined} viewBox={`0 0 ${MARK_SIZE} ${MARK_SIZE}`} width={size} height={size} className={`block ${styles.arrive}`}>
      <Shapes shapes={headerMarkShapes(rings, inner)} />
    </svg>
  );
  return (
    // The plate behind the rings is there from the start; only the lines draw themselves over it.
    <div className="relative shrink-0 rounded-full bg-surface" style={{ width: size, height: size }}>
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          aria-label={label}
          aria-describedby={openHint ? hintId : undefined}
          className="block rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--color-link)]"
        >
          {art}
          {openHint ? <span id={hintId} className="sr-only">{openHint}</span> : null}
        </button>
      ) : art}
      {/* Over the rings' button, a tap on a plain portrait still opens the rings; a Moments link keeps its own. */}
      <div
        className={onOpen ? 'absolute pointer-events-none [&_a]:pointer-events-auto [&_button]:pointer-events-auto' : 'absolute'}
        style={{ left: (size - portrait) / 2, top: (size - portrait) / 2 }}
      >
        {wrapPortrait
          ? wrapPortrait(<ProfileAvatar name={hasName ? name : null} seed={seed} photoUrl={photoUrl} size={portrait} />)
          : <ProfileAvatar name={hasName ? name : null} seed={seed} photoUrl={photoUrl} size={portrait} />}
      </div>
    </div>
  );
}

const LANE_WORD: Record<ProfileLane, string> = { home: 'Home', work: 'Work', others: 'With others' };
const LANE_DOT: Record<ProfileLane, string> = { home: 'bg-[var(--color-identity-home)]', work: 'bg-[var(--color-identity-business)]', others: 'bg-[var(--color-identity-personal)]' };

/**
 * The Record chart, the legend in words, and how to read it. Lanes whose part is off are absent from all three. A tap
 * on a month with something in it opens it (board 13), as on the phones; a keyboard or a screen reader gets "Open the
 * latest month", and Earlier and Later in the month from there.
 */
export function RecordChart({ rings, firstName, note, openedMonth, onOpenMonth }: {
  rings: ProfileRings;
  firstName: string;
  /** How to read it, with how to open a month ("Open a ring to see what happened in it."). */
  note?: string | null;
  /** The month open over the page ("2026-08"), marked on the chart. */
  openedMonth?: string | null;
  onOpenMonth: (month: string) => void;
}) {
  const lanes = presentLanes(rings);
  const lanesWords = lanes.map((lane) => LANE_WORD[lane].toLowerCase());
  const label = `${firstName}'s rings in full. Each ring is a year, from ${rings.from} at the centre to this year outside, with January at the top.`
    + (lanes.length > 0 ? ` The lines are ${lanesWords.join(', ')}.` : '')
    + ' Thick lines are seen, thin lines are signed, dotted lines are said.';
  const reading = `The centre is ${rings.from} and the outer ring is this year.`;
  const months = ringMonths(rings).map(ringMonthKey);
  const picked = openedMonth ? { year: Number(openedMonth.slice(0, 4)), month: Number(openedMonth.slice(5, 7)) - 1 } : null;
  const monthUnder = (event: MouseEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const unit = CHART_SIZE / box.width;
    const at = chartMonthAt(rings, (event.clientX - box.left) * unit, (event.clientY - box.top) * unit);
    const key = at && ringMonthKey(at);
    return key && months.includes(key) ? key : null;
  };
  return (
    <div className="relative">
      <svg
        role="img"
        aria-label={label}
        viewBox={`0 0 ${CHART_SIZE} ${CHART_SIZE}`}
        className="block w-full max-w-[24rem] h-auto mx-auto"
        onClick={(event) => { const month = monthUnder(event); if (month) onOpenMonth(month); }}
        // The pointer says where a month opens: most of a young chart is empty.
        onMouseMove={(event) => { event.currentTarget.style.cursor = monthUnder(event) ? 'pointer' : ''; }}
      >
        <Shapes shapes={fullChartShapes(rings, picked)} />
      </svg>
      {months.length > 0 ? (
        <button
          type="button"
          onClick={() => onOpenMonth(months[months.length - 1])}
          className="sr-only print:hidden focus-visible:not-sr-only focus-visible:absolute focus-visible:left-1 focus-visible:top-1 focus-visible:min-h-[2.75rem] focus-visible:px-3 focus-visible:rounded-xl focus-visible:border focus-visible:border-app-strong focus-visible:bg-surface focus-visible:text-[0.8125rem] focus-visible:font-semibold focus-visible:text-app"
        >
          Open the latest month
        </button>
      ) : null}
      <div className="mt-2 px-1 flex flex-col gap-2 text-xs leading-4 text-app-muted" aria-hidden="true">
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1.5"><i className="block w-[18px] h-[5px] rounded-sm bg-[rgb(var(--app-text))]" />Seen</span>
          <span className="inline-flex items-center gap-1.5"><i className="block w-[18px] h-[1.5px] bg-[rgb(var(--app-text))]" />Signed</span>
          <span className="inline-flex items-center gap-1.5"><i className="block w-[18px] h-[2px] bg-[repeating-linear-gradient(90deg,rgb(var(--app-text-muted))_0_2px,transparent_2px_5px)]" />Said</span>
        </div>
        {lanes.length > 0 && (
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {lanes.map((lane) => (
              <span key={lane} className="inline-flex items-center gap-1.5"><i className={`block w-2 h-2 rounded-full ${LANE_DOT[lane]}`} />{LANE_WORD[lane]}</span>
            ))}
          </div>
        )}
      </div>
      <p className="mt-2 px-1 text-xs leading-4 text-app-muted">
        {months.length > 0 && note ? (
          <>
            <span className="print:hidden">{note}</span>
            {/* Paper has nothing to open. */}
            <span className="hidden print:inline">{reading}</span>
          </>
        ) : reading}
      </p>
    </div>
  );
}

/** An avatar wearing the outer ring of its mark (board 6): thicker with years on record, dotted until something is seen. */
export function AvatarRing({ rings, children }: { rings: ProfileRings; children: ReactNode }) {
  const facts = markFacts(rings);
  const style = facts.seen
    ? { borderWidth: avatarRingWidth(facts.years), borderStyle: 'solid' as const, borderColor: 'rgb(var(--app-text))' }
    : { borderWidth: 1.5, borderStyle: 'dotted' as const, borderColor: 'rgb(var(--app-text-muted))' };
  return <span className="inline-flex shrink-0 rounded-full p-0.5" style={style}>{children}</span>;
}

/** The work rings opened flat, with a dot per piece and the legend in words (board 7). */
export function WorkFan({ from, now, months, dots, label }: { from: number; now: string; months: string[]; dots: FanDot[]; label: string }) {
  return (
    <div>
      <svg role="img" aria-label={label} viewBox={`0 0 ${FAN_W} ${FAN_H}`} className="block w-full max-w-[24rem] h-auto mx-auto">
        <Shapes shapes={workFanShapes({ from, now, months }, dots)} />
      </svg>
      <div aria-hidden="true" className="mt-1.5 px-1 flex flex-wrap gap-x-3.5 gap-y-1 text-xs leading-4 text-app-muted">
        <span className="inline-flex items-center gap-1.5"><i className="block w-2.5 h-2.5 rounded-full bg-[var(--color-identity-business)]" />Seen</span>
        <span className="inline-flex items-center gap-1.5"><i className="flex w-2.5 h-2.5 rounded-full border-[1.5px] border-[var(--color-identity-business)] items-center justify-center"><i className="block w-[3px] h-[3px] rounded-full bg-[var(--color-identity-business)]" /></i>Signed</span>
        <span className="inline-flex items-center gap-1.5"><i className="block w-2.5 h-2.5 rounded-full border-[1.5px] border-dotted border-[var(--color-identity-business)]" />Said</span>
        <span>A dot is a piece</span>
      </div>
    </div>
  );
}
