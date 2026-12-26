'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeft, ChevronRight, Eye, Info, Lock, Mail, Phone, Sparkles } from 'lucide-react';
import * as api from '@pantopus/api';
import type {
  ProfileDoor, ProfileLink, ProfileLinesBlock, ProfileMonthRead, ProfilePage, ProfilePageSummary, ProfilePageTab,
  ProfilePieceRead, ProfilePreviewView, ProfileRecordChartBlock, ProfileRings, ProfileCanDoBlock, ProfileMet, ProfilePiecesBlock, ProfileRoleLine, ProfileCircleRead, ProfileShelfBlock, ProfileKnownForBlock, ProfileKnownForLine, ProfileKnownForWrite, ProfileKnownForWriteBlock, ProfileOpenDoorsBlock,
} from '@pantopus/api';
import { buildGigPath, buildPlanPath, buildSupportTrainPath, buildUserProfilePath } from '@pantopus/utils';
import BottomSheet from '@/components/ui/BottomSheet';
import { MomentAvatar } from '@/components/moments/MomentLinks';
import SavedRecordCard from '@/components/saved/SavedRecordCard';
import { Blocks, HeaderLines, drawable, pieceInks, recordRings, type BlockContext } from './blocks';
import { InkGlyph, InkLine, howText, type Target } from './ink';
import { RingMark, yearsText } from './RingArt';
import { ringMonthKey, ringMonthWords, ringMonths } from './rings';
import PieceView from './PieceView';
import PieceEditor, { type PieceEditorStart } from './PieceEditor';
import OwnerWork from './OwnerWork';
import RoleEditor from './RoleEditor';
import ShelfEditor from './ShelfEditor';
import CircleView from './CircleView';
import KnownForScreen, { type KnownState } from './KnownFor';
import { DoorsEditor, LeaveCardSheet } from './Doors';
import { printOnly } from './print';
import { HandshakesScreen, MetSheet, findMetWith, type Face } from './Handshakes';
import AskRecord from './AskRecord';
import { CoverDoor, CoverPicture, CoverStart } from './CoverTop';
import { COVER_HEIGHT, useCover } from './useCover';
import { toast } from '@/components/ui/toast-store';

const SKY_TIMES = new Set(['day', 'dawn', 'evening', 'night']);
const SKY_WEATHERS = new Set(['cloudy', 'fog', 'rain', 'snow', 'storm']);

/**
 * The picture of the server's sky word, "<time>" or "<time>_<weather>" ("evening_rain"): the time's plain sky for a
 * weather this page doesn't know, none for a time it doesn't. `soft` is the phone hero's (below `lg`): a shorter band,
 * its horizon two soft hills and a mist strip, not firs. Drawn by scripts/build-profile-skies.mjs.
 */
export function skyPicture(word: string | null | undefined, soft = false): string | null {
  const [time, weather] = String(word || '').split('_');
  if (!SKY_TIMES.has(time)) return null;
  return `/profile-sources/sky-${time}${SKY_WEATHERS.has(weather) ? `-${weather}` : ''}${soft ? '-soft' : ''}.svg`;
}

const LG_UP = '(min-width: 1024px)';

function subscribeLgUp(onChange: () => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia(LG_UP);
  query.addEventListener?.('change', onChange);
  return () => query.removeEventListener?.('change', onChange);
}

/** Whether the page is at its desktop width (`lg`, the two columns); false on the server and on phones. */
function useLgUp(): boolean {
  return useSyncExternalStore(
    subscribeLgUp,
    () => typeof window.matchMedia === 'function' && window.matchMedia(LG_UP).matches,
    () => false,
  );
}

/** The city's clock: the composed time first (the server-rendered page), then the time there, kept running. */
function useCityClock(tz: string | null | undefined, composed: string | null | undefined): string | null {
  const [time, setTime] = useState<string | null>(composed ?? null);
  useEffect(() => {
    if (!tz) return;
    let format: Intl.DateTimeFormat;
    try {
      format = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' });
    } catch {
      return;
    }
    const tick = () => setTime(format.format(new Date()));
    tick();
    const timer = window.setInterval(tick, 20_000);
    return () => window.clearInterval(timer);
  }, [tz]);
  return time;
}

/** "8 months", "2 years": under 24 months in months, as board 1 writes them (contract 2.2). */
export function monthsText(months: number): string {
  const m = Math.max(0, Math.round(months));
  if (m < 24) return `${m} ${m === 1 ? 'month' : 'months'}`;
  return `${Math.round(m / 12)} years`;
}

/** "November 23, 2026" from YYYY-MM-DD, read as a calendar day (no time zone shift). */
export function dayText(value: string | null | undefined): string | null {
  const match = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})/.exec(value) : null;
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

/** The tabs this page can draw: known blocks only, empty tabs left out (contract 0). */
export function drawnTabs(page: ProfilePage): ProfilePageTab[] {
  return (Array.isArray(page.tabs) ? page.tabs : [])
    .filter((tab) => tab && typeof tab.key === 'string')
    .map((tab) => ({ ...tab, blocks: (Array.isArray(tab.blocks) ? tab.blocks : []).filter(drawable) }))
    .filter((tab) => tab.blocks.length > 0);
}

/** The first tab's opening group of untitled lines (`key_lines`) sits in the header card (board 1). */
function splitHeaderLines(tab: ProfilePageTab | undefined) {
  const blocks = tab?.blocks ?? [];
  // `key_lines` by its id wherever it is (a `notice` may come first on the person's own page); else, as before, an
  // untitled group of lines that opens the tab.
  let at = blocks.findIndex((block) => block?.kind === 'lines' && (block as ProfileLinesBlock).id === 'key_lines');
  if (at < 0) {
    const first = blocks[0] as ProfileLinesBlock | undefined;
    at = first?.kind === 'lines' && !first.title ? 0 : -1;
  }
  if (at < 0) return { header: null, rest: blocks };
  return { header: blocks[at] as ProfileLinesBlock, rest: blocks.filter((_, i) => i !== at) };
}

/**
 * The owner's first tab with a shelf to add to when the server sent none (it sends one only with objects): an empty
 * `shelf` block where the server would put it (before Get to know, pinned posts, With others and the rows).
 */
function withOwnShelf(blocks: ProfilePageTab['blocks'], firstName: string): ProfilePageTab['blocks'] {
  if (blocks.some((block) => block?.kind === 'shelf')) return blocks;
  const shelf = { kind: 'shelf', id: 'shelf', title: `On ${firstName}'s shelf`, objects: [] } as ProfileShelfBlock;
  const at = blocks.findIndex((block) => ['prompts', 'pinned_posts', 'rows'].includes(block?.kind) || block?.id === 'with_others');
  return at < 0 ? [...blocks, shelf] : [...blocks.slice(0, at), shelf, ...blocks.slice(at)];
}

/**
 * The owner's first tab with their doors to choose when the server sent none (P3.3 sends `open_doors` only when it
 * holds a door): an empty block where the doors go (before More closer, the shelf, Get to know and the rest).
 */
function withOwnDoors(blocks: ProfilePageTab['blocks'], firstName: string): ProfilePageTab['blocks'] {
  if (blocks.some((block) => block?.kind === 'open_doors' || block?.kind === 'doors')) return blocks;
  const doors = { kind: 'open_doors', id: 'doors', title: `Doors ${firstName} keeps open`, doors: [], leave_card: null, sign_in_note: null } as ProfileOpenDoorsBlock;
  const at = blocks.findIndex((block) => ['more_closer', 'shelf', 'prompts', 'pinned_posts', 'rows'].includes(block?.kind) || block?.id === 'with_others');
  return at < 0 ? [...blocks, doors] : [...blocks.slice(0, at), doors, ...blocks.slice(at)];
}

/** Each ink with months this view may see, in the record's order. */
function inkParts(summary: ProfilePageSummary) {
  return ([
    ['seen', summary.seen_months],
    ['signed', summary.signed_months],
    ['said', summary.said_months],
  ] as const).filter(([, months]) => typeof months === 'number' && months > 0);
}

/**
 * The year the record starts: the rings' first year (the server sends it), else this year less the years on record.
 * "On record since 2023" never sits over months that add up to less, as "4 years on record" over "5 months" did.
 */
export function recordSince(rings: ProfileRings | null | undefined, years: number): number {
  const from = Number(rings?.from);
  if (Number.isInteger(from) && from > 1900) return from;
  return new Date().getFullYear() - Math.floor(Math.max(0, Number(years) || 0)) + 1;
}

/**
 * "12 years on record" (on the header, "On record since 2014" with `since`), the ink meter and each ink's months
 * (board 1; the card's back, board 17). With no months this view may see, there is no well: a bare "1 year on
 * record" would claim a record nobody can see (as on iOS and Android).
 */
export function SummaryWell({ summary, onOpenRecord, className = 'mx-4', since = null }: { summary: ProfilePageSummary; onOpenRecord: (() => void) | null; className?: string; since?: number | null }) {
  const parts = inkParts(summary);
  if (parts.length === 0) return null;
  return (
    <div className={`${className} rounded-2xl bg-app-surface-sunken px-3.5 py-3 flex flex-col gap-2`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-[0.9375rem] leading-[1.3125rem] font-semibold text-app">{since != null ? `On record since ${since}` : yearsText(summary.years)}</p>
        {onOpenRecord ? (
          <button type="button" onClick={onOpenRecord} className="min-h-[2.75rem] -my-3 text-[0.8125rem] font-semibold text-app-link hover:underline print:hidden">
            Open the record
          </button>
        ) : null}
      </div>
      <div aria-hidden="true" className="flex items-center gap-[3px] h-2">
        {parts.map(([ink, months]) => (
          <i
            key={ink}
            className={`block rounded-sm min-w-[6px] ${ink === 'seen' ? 'h-[5px] bg-[rgb(var(--app-text))]' : ink === 'signed' ? 'h-[1.5px] bg-[rgb(var(--app-text))]' : 'h-[2px] bg-[repeating-linear-gradient(90deg,rgb(var(--app-text-muted))_0_2px,transparent_2px_5px)]'}`}
            style={{ flexGrow: months, flexBasis: 0 }}
          />
        ))}
      </div>
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(4.5rem,1fr))] gap-2">
        {parts.map(([ink, months]) => (
          <div key={ink}>
            <dt className="flex items-center gap-1.5 text-xs leading-4 font-semibold text-app-strong"><InkGlyph ink={ink} inline />{howText(ink)}</dt>
            <dd className="text-xs leading-4 text-app-muted">{monthsText(months)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * The phone hero's record (spec 6): "On record since 2023", a thinner ink meter and each ink's months on one line,
 * the whole strip one button to the Record tab. With no months this view may see, no strip (as the well).
 */
function RecordStrip({ summary, since, onOpenRecord }: { summary: ProfilePageSummary; since: number; onOpenRecord: (() => void) | null }) {
  const hintId = useId();
  const parts = inkParts(summary);
  if (parts.length === 0) return null;
  const body = (
    <>
      <span className="flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-1 text-[0.8125rem] leading-[1.125rem] font-semibold text-app">
          On record since {since}
          <Info aria-hidden="true" className="w-3.5 h-3.5 shrink-0 text-app-muted" strokeWidth={2} />
        </span>
        {onOpenRecord ? (
          <span className="inline-flex items-center text-xs leading-4 font-semibold text-app-link">
            Record<ChevronRight aria-hidden="true" className="w-3.5 h-3.5 shrink-0" strokeWidth={2.5} />
          </span>
        ) : null}
      </span>
      <span aria-hidden="true" className="flex items-center gap-[3px] h-1">
        {parts.map(([ink, months]) => (
          <i
            key={ink}
            className={`block rounded-sm min-w-[6px] ${ink === 'seen' ? 'h-[4px] bg-[rgb(var(--app-text))]' : ink === 'signed' ? 'h-[1.5px] bg-[rgb(var(--app-text))]' : 'h-[2px] bg-[repeating-linear-gradient(90deg,rgb(var(--app-text-muted))_0_2px,transparent_2px_5px)]'}`}
            style={{ flexGrow: months, flexBasis: 0 }}
          />
        ))}
      </span>
      {/* One line at phone widths (360 and up); it wraps at large text sizes. */}
      <span className="flex flex-wrap items-center justify-between gap-x-1.5 gap-y-1 text-xs leading-4 text-app-secondary">
        {parts.map(([ink, months]) => (
          <span key={ink} className="inline-flex items-center gap-1">
            <InkGlyph ink={ink} inline />
            <span><strong className="font-semibold text-app-strong">{howText(ink)}</strong> {monthsText(months)}</span>
          </span>
        ))}
      </span>
    </>
  );
  const strip = 'mx-4 rounded-xl bg-app-surface-sunken px-3 py-2.5 flex flex-col gap-1.5 text-left';
  if (!onOpenRecord) return <div className={strip}>{body}</div>;
  const spoken = [`On record since ${since}`, ...parts.map(([ink, months]) => `${howText(ink)}, ${monthsText(months)}`)].join('. ');
  return (
    <button
      type="button"
      onClick={onOpenRecord}
      aria-label={spoken}
      aria-describedby={hintId}
      className={`${strip} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--color-link)]`}
    >
      {body}
      <span id={hintId} className="sr-only">Opens the record</span>
    </button>
  );
}

/** The first tab's opening run, as the phones draw it: notices, cards and lines for you, the wall, Says, Known for, doors. */
const LEAD_KINDS = new Set(['notice', 'cards', 'lines_for_you', 'wall', 'says', 'known_for', 'known_for_write', 'known_for_hidden', 'in_common', 'doors', 'open_doors']);

function leadRun(blocks: ProfilePageTab['blocks']): number {
  let at = 0;
  while (at < blocks.length && LEAD_KINDS.has(blocks[at]?.kind)) at += 1;
  return at;
}

/** What Seen, Signed and Said mean (board 12's "How to read a line"). */
function InksExplainer({ open, onClose, firstName }: { open: boolean; onClose: () => void; firstName: string }) {
  const row = 'grid grid-cols-[1rem_minmax(0,1fr)] gap-x-2.5 items-start text-[0.9375rem] leading-[1.3125rem] text-app';
  return (
    <BottomSheet open={open} onClose={onClose} title="How to read a line">
      <div className="pb-2 flex flex-col gap-3">
        <div className={row}><InkGlyph ink="seen" /><p><strong>Seen.</strong> Pantopus&apos;s own records show it happened.</p></div>
        <div className={row}><InkGlyph ink="signed" /><p><strong>Signed.</strong> The named person, business or issuer confirmed it.</p></div>
        <div className={row}><InkGlyph ink="said" /><p><strong>Said.</strong> {firstName}&apos;s own words.</p></div>
      </div>
    </BottomSheet>
  );
}

/** A month of the rings, or a piece, opened in a sheet (contract 5). */
type Opened =
  | { kind: 'month'; month: string; state: 'loading' | 'gone' | 'failed' | ProfileMonthRead }
  | { kind: 'piece'; id: string; state: 'loading' | 'gone' | 'failed' | ProfilePieceRead };

/** To the month with something in it on either side (board 13); dimmed at the first and the last. */
function MonthStep({ month, later, onOpen }: { month: string | null; later?: boolean; onOpen: (month: string) => void }) {
  const Arrow = later ? ChevronRight : ChevronLeft;
  return (
    <button
      type="button"
      disabled={!month}
      onClick={() => { if (month) onOpen(month); }}
      aria-label={month ? ringMonthWords(month) : later ? 'No later month' : 'No earlier month'}
      className="w-11 h-11 shrink-0 rounded-full flex items-center justify-center bg-app-surface-sunken text-app hover-bg-app disabled:opacity-40"
    >
      <Arrow aria-hidden="true" className="w-[1.125rem] h-[1.125rem]" />
    </button>
  );
}

function OpenedSheet({ opened, months, onOpenMonth, onClose, onRetry }: {
  opened: Opened | null;
  /** The months with something in them, oldest first ("2026-08"). */
  months: string[];
  onOpenMonth: (month: string) => void;
  onClose: () => void;
  onRetry: () => void;
}) {
  const state = opened?.state;
  let title = opened?.kind === 'month' ? ringMonthWords(opened.month) : 'This piece';
  let body: ReactNode = null;
  if (state === 'loading') {
    body = <div className="py-10 flex justify-center" role="status"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" aria-hidden="true" /><span className="sr-only">Loading</span></div>;
  } else if (state === 'gone') {
    body = <p className="py-6 text-center text-[0.9375rem] text-app-secondary">{opened?.kind === 'month' ? 'Nothing to show for this month.' : 'This piece isn’t here.'}</p>;
  } else if (state === 'failed') {
    body = (
      <div className="py-6 text-center">
        <p className="text-[0.9375rem] text-app-secondary">Couldn&apos;t load this. Check your connection and try again.</p>
        <button type="button" onClick={onRetry} className="mt-3 min-h-[2.75rem] px-4 rounded-xl border border-app-strong text-[0.9375rem] font-semibold text-app hover-bg-app">Try again</button>
      </div>
    );
  } else if (state && typeof state === 'object' && 'lines' in state) {
    title = state.title || title;
    body = (
      <div className="flex flex-col gap-3">
        {state.subtitle ? <p className="-mt-1 text-xs leading-4 text-app-muted">{state.subtitle}</p> : null}
        {(state.lines || []).filter((line) => line?.text).map((line, i) => <InkLine key={i} line={line} />)}
      </div>
    );
  }
  const month = opened?.kind === 'month' ? opened.month : null;
  return (
    <BottomSheet open={Boolean(opened)} onClose={onClose} title={title}>
      <div className="pb-2">{body}</div>
      {month && months.length > 1 ? (
        <div className="flex justify-between pt-2">
          <MonthStep month={months.filter((m) => m < month).pop() ?? null} onOpen={onOpenMonth} />
          <MonthStep later month={months.find((m) => m > month) ?? null} onOpen={onOpenMonth} />
        </div>
      ) : null}
    </BottomSheet>
  );
}

// "Save as PDF" (SPEC phase 1): the page alone, every tab in order, in the light theme, with nothing of the app around
// it (bars, menus, buttons, sheets). Ancestors of the page stay as plain blocks; everything else is not printed.
const PRINT_CSS = `
@media print {
  @page { margin: 14mm 12mm; }
  ${printOnly('profile-sources')}
  .profile-sources section { break-inside: avoid; box-shadow: none !important; }
  .profile-sources .lg\\:sticky { position: static !important; }
}
`;

export interface SourcesProfileProps {
  page: ProfilePage;
  /** The signed-in viewer's account id ('' signed out). */
  viewerId: string;
  /** Connect and Message, Edit profile and Preview as, or Join: today's buttons. */
  actions?: ReactNode;
  /** Under the header card: what only the owner sees (tips). */
  afterHeader?: ReactNode;
  /** After the page: the owner's month, account list and Sign out. */
  afterPage?: ReactNode;
  /** Signed in and not blocked: pinned posts read themselves. */
  postsReadable: boolean;
  /** The owner's Preview as: the page is to look at, not to act on, and opened months and pieces read as that view. */
  previewAs?: ProfilePreviewView | null;
  /** A link for one purpose: its months and pieces open through the same link. */
  viaLink?: { username: string; key: string } | null;
  signedOut?: boolean;
  /** A door was used (phase 3), or Leave your card. */
  onDoor?: (door: ProfileDoor | { key: 'leave_card' }) => void;
  /** More closer's Ask to connect. */
  onConnect?: () => void;
  onReport?: (() => void) | null;
  onJoin?: (() => void) | null;
  /** The owner (not previewing): their Work can be changed here; call after a change to read the page again. */
  onChanged?: (() => void) | null;
  /** Any signed-in view (not a preview): read the page again after the viewer changed a tie of their own on it. */
  onReread?: (() => void) | null;
  /** False while this is a stand-in page (a signed-in visit draws the visitor's page first): it opens no piece. */
  ready?: boolean;
  /** The owner's Share your profile (board 21), for a handshake's "Who sees it: Change". */
  onShare?: (() => void) | null;
  /** The signed-in viewer's own face, beside the other person's on a handshake (board 19). */
  viewerFace?: Face | null;
}

/**
 * A profile with sources (contract v1): the header card with the rings, then the server's tabs and blocks. A kind
 * this page doesn't know is skipped, a tab with nothing to draw is not drawn, and one tab left means no tab bar.
 * Every tab prints, in order, so "Save as PDF" gives the whole page.
 */
export default function SourcesProfile({
  page, viewerId, actions, afterHeader, afterPage, postsReadable, previewAs = null, viaLink = null, signedOut = false,
  onDoor, onConnect, onReport, onJoin, onChanged = null, onReread = null, ready = true, onShare = null, viewerFace = null,
}: SourcesProfileProps) {
  const router = useRouter();
  const tabsId = useId();
  const header = page.header;
  const personId = String(header.user_id || '');
  const name = header.name?.trim() || 'Pantopus member';
  const firstName = header.first_name?.trim() || name.split(/\s+/)[0];
  const inert = Boolean(previewAs);
  // The owner changes their Work here (phase 2): an empty Work still has its tab for them, with "Add a piece".
  const owner = page.view === 'owner' && !previewAs && Boolean(onChanged);
  // The first tab's key lines sit in the header card; a first tab left with nothing else is not drawn as a tab.
  const { headerLines, tabs } = useMemo(() => {
    const all = drawnTabs(page);
    const split = splitHeaderLines(all[0]);
    // The owner's own first tab always offers a shelf: the server sends one only when it holds something (P3.1).
    const firstBlocks = owner ? withOwnDoors(withOwnShelf(split.rest, firstName), firstName) : split.rest;
    const rest = all.map((tab, i) => (i === 0 ? { ...tab, blocks: firstBlocks } : tab)).filter((tab) => tab.blocks.length > 0);
    if (owner && !rest.some((tab) => tab.key === 'work')) rest.splice(Math.min(1, rest.length), 0, { key: 'work', title: 'Work', blocks: [] });
    // Their Record always has its tab too: what they saved is there (components/saved/SavedRecordCard).
    if (owner && !rest.some((tab) => tab.key === 'record')) rest.push({ key: 'record', title: 'Record', blocks: [] });
    return { headerLines: split.header, tabs: rest };
  }, [page, owner, firstName]);
  const [editing, setEditing] = useState<PieceEditorStart | null>(null);
  // Credits are on when the owner's asks can be read (the server's PROFILE_TIES).
  const [tiesOn, setTiesOn] = useState(false);
  // The work circle opened (board 9), and whether this page put `?circle=1` in the history.
  const [circle, setCircle] = useState<'loading' | 'failed' | ProfileCircleRead | null>(null);
  const pushedCircle = useRef(false);
  const circleRound = useRef(0);
  // Known for opened (board 14, `?known=1`), and whether it opened on the sentence box ("Write a line").
  const [known, setKnown] = useState<KnownState | null>(null);
  const [knownWriteFirst, setKnownWriteFirst] = useState(false);
  const pushedKnown = useRef(false);
  const knownRound = useRef(0);
  const knownOpen = useRef(false);
  // A role or school being added (`role: null`) or changed.
  const [roleEdit, setRoleEdit] = useState<{ role: ProfileRoleLine | null } | null>(null);
  // The owner's shelf open to change (P3.1).
  const [shelfEdit, setShelfEdit] = useState(false);
  // The owner's doors open to change, and a visitor's "Leave your card" sheet (P3.3).
  const [doorsEdit, setDoorsEdit] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  // Handshakes (P4): the owner's list (the Met in person line), and the viewer's own handshake with this person.
  const [handshakesOpen, setHandshakesOpen] = useState(false);
  const [youMet, setYouMet] = useState<ProfileMet | null>(null);
  const youMetRound = useRef(0);
  // Ask the record (P5.3): a signed-in viewer other than the owner, on the page itself (never a link, never a preview).
  const [askOpen, setAskOpen] = useState(false);
  // Each new read of the page (after a change) reads the owner's offers again.
  // The first page is read with round 0 already, so only a later read of the page counts.
  const [pageRound, setPageRound] = useState(0);
  const roundPage = useRef(page);
  useEffect(() => {
    if (roundPage.current === page) return;
    roundPage.current = page;
    setPageRound((n) => n + 1);
  }, [page]);
  const workBlocks = useMemo(() => tabs.find((tab) => tab.key === 'work')?.blocks ?? [], [tabs]);
  const skillsSuggested = useMemo(() => workBlocks.flatMap((block) => (block.kind === 'can_do'
    ? ((block as ProfileCanDoBlock).skills || []).map((skill) => skill.name || skill.text).filter(Boolean) : [])), [workBlocks]);
  const pinnedCount = (workBlocks.find((block) => block.kind === 'pieces' && block.id === 'pinned') as ProfilePiecesBlock | undefined)?.pieces?.length ?? 0;
  const pieces = useMemo(() => pieceInks(tabs.flatMap((tab) => tab.blocks)), [tabs]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [explainerOpen, setExplainerOpen] = useState(false);
  const [opened, setOpened] = useState<Opened | null>(null);
  const openRound = useRef(0);
  const tabsRef = useRef<HTMLDivElement>(null);
  const shownKey = tabs.some((tab) => tab.key === activeKey) ? activeKey! : tabs[0]?.key ?? null;
  const place = header.place && header.place.label ? header.place : null;
  const sky = skyPicture(place?.sky);
  const softSky = skyPicture(place?.sky, true);
  const top = useCover({ page, own: page.view === 'owner' && !previewAs, owner, firstName, name, ready, onChanged });
  const banded = Boolean(top.shown || sky);
  const clock = useCityClock(place?.time ? place.tz : null, place?.time);
  const placeText = place ? [place.label, clock].filter(Boolean).join(' · ') : null;
  const seenAs = header.seen_as?.trim() || null;
  // The phone hero's seen-as: never on the person's own page ("This is your page"); a preview shows its audience's.
  const heroSeenAs = page.view === 'owner' && !previewAs ? null : seenAs;
  const since = recordSince(header.rings, page.summary?.years ?? 0);
  const recordShown = Boolean(page.summary) && inkParts(page.summary).length > 0;
  // At desktop width the owner's tips sit under the header card; on phones, in the first tab after its opening run.
  const lgUp = useLgUp();
  const tipsInTab = !lgUp && tabs.length > 0;
  const accountName = header.account_name?.trim() && header.account_name.trim() !== name ? header.account_name.trim() : null;
  const asOf = dayText(page.footer?.as_of);
  const contact = (page.actions || []).filter((action) => (action.kind === 'call' && action.phone) || (action.kind === 'email' && action.email));
  const askAction = !inert && !viaLink && viewerId && page.view !== 'owner' ? (page.actions || []).find((action) => action.kind === 'ask') ?? null : null;

  const openTab = useCallback((key: string) => {
    setActiveKey(key);
    requestAnimationFrame(() => {
      tabsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      document.getElementById(`${tabsId}-${key}-tab`)?.focus({ preventScroll: true });
    });
  }, [tabsId]);

  const load = useCallback((what: { kind: 'month'; month: string } | { kind: 'piece'; id: string }, quiet = false) => {
    const round = ++openRound.current;
    pieceLoading.current = what.kind === 'piece' ? what.id : null;
    const options = previewAs ? { as: previewAs } : undefined;
    setOpened({ ...what, state: 'loading' } as Opened);
    const read: Promise<ProfileMonthRead | ProfilePieceRead> = viaLink
      ? (what.kind === 'month'
        ? api.profilePage.getLinkMonth(viaLink.username, viaLink.key, what.month)
        : api.profilePage.getLinkPiece(viaLink.username, viaLink.key, what.id))
      : what.kind === 'month'
        ? api.profilePage.getMonth(personId, what.month, options)
        : api.profilePage.getPiece(personId, what.id, options);
    read.then(
      (value) => { if (round === openRound.current && mountedRef.current) setOpened({ ...what, state: value } as Opened); },
      (err: { statusCode?: number } | null) => {
        // A page that is already gone (a signed-in visit draws the visitor's page for a moment first) does nothing,
        // so it never takes the piece out of the address before the viewer's own page reads it.
        if (round !== openRound.current || !mountedRef.current) return;
        // A piece opened from its address that this viewer may not see: the plain profile, nothing said about it.
        // Opened from its address: whatever stops it (404, a failed read), nothing opens and the address loses ?piece.
        if (quiet) { dropPieceAddress.current(); return; }
        setOpened({ ...what, state: err?.statusCode === 404 ? 'gone' : 'failed' } as Opened);
      },
    );
  }, [personId, previewAs, viaLink]);

  // An opened piece has its own address, `?piece=<id>` on this page (board 8 is a screen of its own on a phone): the
  // browser's Back closes it, a reload opens it again, and the address can be sent. Kept in the browser's own history
  // (opening one asks the server for the piece and nothing else); Back and Forward are followed through `popstate`.
  const pushedPiece = useRef(false);
  const pieceLoading = useRef<string | null>(null);
  const pieceInAddress = () => {
    const id = new URLSearchParams(window.location.search).get('piece');
    return id && /^[0-9a-f-]{8,64}$/i.test(id) ? id : null;
  };
  const addressFor = (id: string | null) => {
    const params = new URLSearchParams(window.location.search);
    if (id) params.set('piece', id); else params.delete('piece');
    const query = params.toString();
    return `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
  };
  const dropPieceAddress = useRef(() => {});
  dropPieceAddress.current = () => {
    openRound.current += 1;
    setOpened(null);
    pushedPiece.current = false;
    pieceLoading.current = null;
    if (pieceInAddress()) window.history.replaceState(window.history.state, '', addressFor(null));
  };
  const openPiece = useCallback((id: string) => {
    if (pieceInAddress() !== id) {
      window.history.pushState(window.history.state, '', addressFor(id));
      pushedPiece.current = true;
    }
    load({ kind: 'piece', id });
  }, [load]);
  const closePiece = useCallback(() => {
    if (pushedPiece.current) { pushedPiece.current = false; window.history.back(); return; }
    dropPieceAddress.current();
  }, []);
  const loadCircle = useCallback((quiet = false) => {
    const round = ++circleRound.current;
    // Open from now on, so the address isn't followed into a second read.
    circleOpen.current = true;
    setCircle('loading');
    const read = viaLink ? api.profilePage.getLinkCircle(viaLink.username, viaLink.key) : api.profilePage.getCircle(personId, previewAs ? { as: previewAs } : undefined);
    Promise.resolve(read).then(
      (value) => { if (round === circleRound.current && mountedRef.current) setCircle(value); },
      () => {
        if (round !== circleRound.current || !mountedRef.current) return;
        // Opened from its address and it doesn't open (404, a failed read): the plain page, the address cleaned.
        if (quiet) { dropCircleAddress(); return; }
        setCircle('failed');
      },
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps -- dropCircleAddress reads only refs and the address
  }, [personId, previewAs, viaLink]);
  const circleInAddress = () => new URLSearchParams(window.location.search).get('circle') === '1';
  const circleAddress = (on: boolean) => {
    const params = new URLSearchParams(window.location.search);
    if (on) params.set('circle', '1'); else params.delete('circle');
    const query = params.toString();
    return `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
  };
  const dropCircleAddress = () => {
    circleRound.current += 1;
    circleOpen.current = false;
    setCircle(null);
    pushedCircle.current = false;
    if (circleInAddress()) window.history.replaceState(window.history.state, '', circleAddress(false));
  };
  const openCircle = useCallback(() => {
    if (!circleInAddress()) {
      window.history.pushState(window.history.state, '', circleAddress(true));
      pushedCircle.current = true;
    }
    loadCircle();
  }, [loadCircle]);
  const closeCircle = () => {
    if (pushedCircle.current) { pushedCircle.current = false; window.history.back(); return; }
    dropCircleAddress();
  };
  const circleOpen = useRef(false);
  if (circle !== null) circleOpen.current = true;
  const loadKnown = useCallback((quiet = false, keep = false) => {
    const round = ++knownRound.current;
    knownOpen.current = true;
    if (!keep) setKnown('loading');
    const lines = viaLink ? api.profilePage.getLinkKnownFor(viaLink.username, viaLink.key) : api.profilePage.getKnownFor(personId, previewAs ? { as: previewAs } : undefined);
    // The person's own list (every line, its state, which are on top) only on their own page, never in a preview.
    const mine = page.view === 'owner' && !previewAs && !viaLink ? api.profilePage.getMyKnownFor() : null;
    Promise.all([lines, mine]).then(
      ([read, own]) => {
        if (round !== knownRound.current || !mountedRef.current) return;
        setKnown({ lines: (read?.lines || []).filter((l) => l?.text), mine: own ? { lines: (own.lines || []).filter((l) => l?.text), on_top: own.on_top || [] } : null });
      },
      () => {
        if (round !== knownRound.current || !mountedRef.current) return;
        if (quiet) { dropKnownAddress(); return; }
        if (!keep) setKnown('failed');
      },
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps -- dropKnownAddress reads only refs and the address
  }, [personId, previewAs, viaLink, page.view]);
  const knownInAddress = () => new URLSearchParams(window.location.search).get('known') === '1';
  const knownAddress = (on: boolean) => {
    const params = new URLSearchParams(window.location.search);
    if (on) params.set('known', '1'); else params.delete('known');
    const query = params.toString();
    return `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
  };
  const dropKnownAddress = () => {
    knownRound.current += 1;
    knownOpen.current = false;
    setKnown(null);
    pushedKnown.current = false;
    if (knownInAddress()) window.history.replaceState(window.history.state, '', knownAddress(false));
  };
  const openKnown = useCallback((writeFirst = false) => {
    setKnownWriteFirst(writeFirst);
    if (!knownInAddress()) {
      window.history.pushState(window.history.state, '', knownAddress(true));
      pushedKnown.current = true;
    }
    loadKnown();
  }, [loadKnown]);
  const closeKnown = () => {
    if (pushedKnown.current) { pushedKnown.current = false; window.history.back(); return; }
    dropKnownAddress();
  };
  if (known !== null) knownOpen.current = true;
  const readCirclePieces = useCallback((userId: string) => (viaLink
    ? api.profilePage.getLinkCirclePieces(viaLink.username, viaLink.key, userId)
    : api.profilePage.getCirclePieces(personId, userId, previewAs ? { as: previewAs } : undefined)), [personId, previewAs, viaLink]);

  const followAddress = useRef(() => {});
  const mountedRef = useRef(false);
  followAddress.current = () => {
    // The circle's address (`?circle=1`), then a piece's.
    if (circleInAddress()) { if (!circleOpen.current) loadCircle(true); } else if (circleOpen.current) { pushedCircle.current = false; circleRound.current += 1; circleOpen.current = false; setCircle(null); }
    if (knownInAddress()) { if (!knownOpen.current) loadKnown(true); } else if (knownOpen.current) { pushedKnown.current = false; knownRound.current += 1; knownOpen.current = false; setKnown(null); }
    const id = pieceInAddress();
    if (id) {
      // Opened from its address (a reload, a sent link, Forward): a piece this viewer may not see opens nothing.
      // One read: not again while the same piece is being read or is open.
      if (pieceLoading.current !== id) load({ kind: 'piece', id }, true);
    } else if (pieceLoading.current) {
      pushedPiece.current = false;
      pieceLoading.current = null;
      openRound.current += 1;
      setOpened(null);
    }
  };
  useEffect(() => {
    mountedRef.current = true;
    const onPop = () => followAddress.current();
    window.addEventListener('popstate', onPop);
    return () => { mountedRef.current = false; window.removeEventListener('popstate', onPop); };
  }, []);
  // `?tab=work` (the notification "asked you to sign" links there): open that tab on arrival, once.
  const tabFromAddress = useRef(false);
  useEffect(() => {
    if (!ready || tabFromAddress.current) return;
    const key = new URLSearchParams(window.location.search).get('tab');
    if (!key) return;
    // Opened and scrolled to, as a tap on the tab would (the arrival is for that tab).
    if (tabs.some((tab) => tab.key === key)) { tabFromAddress.current = true; openTab(key); }
  }, [ready, tabs, openTab]);
  // The address is followed once the page is this viewer's own (`ready`): a signed-in visit draws the visitor's page
  // for a moment first, and that page reads nothing.
  useEffect(() => {
    if (ready) followAddress.current();
  }, [ready]);

  const target = useCallback((link: ProfileLink | null | undefined): Target | null => {
    if (!link || typeof link !== 'object' || typeof link.kind !== 'string') return null;
    const value = (key: string) => {
      const v = (link as Record<string, unknown>)[key];
      return typeof v === 'string' && v ? v : null;
    };
    switch (link.kind) {
      case 'tab': { const tab = value('tab'); return tab && tabs.some((t) => t.key === tab) ? { onClick: () => openTab(tab) } : null; }
      case 'record': return tabs.some((t) => t.key === 'record') ? { onClick: () => openTab('record') } : null;
      case 'month': { const month = value('month'); return month && /^\d{4}-\d{2}$/.test(month) ? { onClick: () => load({ kind: 'month', month }) } : null; }
      case 'piece': {
        const id = value('id');
        if (!id) return null;
        // A piece signed on someone else's work ("With Maria Kovács") opens on its owner's page.
        const who = value('username') ?? value('user_id');
        const owner = value('user_id');
        if (who && (owner ? owner !== personId : value('username') !== header.username)) {
          const path = value('username') ? `/${encodeURIComponent(value('username')!)}` : `/u/${encodeURIComponent(owner!)}`;
          return { href: `${path}?piece=${encodeURIComponent(id)}` };
        }
        return { onClick: () => openPiece(id) };
      }
      case 'business': { const username = value('username'); return username ? { href: `/b/${encodeURIComponent(username)}` } : null; }
      case 'profile': { const who = value('username') ?? value('user_id'); return who ? { href: buildUserProfilePath(who) } : null; }
      case 'plan': { const id = value('id'); return id ? { href: buildPlanPath(id) } : null; }
      case 'gig': { const id = value('id'); return id ? { href: buildGigPath(id) } : null; }
      case 'support_train': { const id = value('id'); return id ? { href: buildSupportTrainPath(id) } : null; }
      case 'posts': {
        const who = header.username || value('user_id');
        // Beside the profile itself, so the app's bar and menu stay around it.
        return who ? { href: `/${encodeURIComponent(who)}/posts` } : null;
      }
      case 'moments': {
        const id = value('user_id');
        // From a link for one purpose, back to the person's main page: its key never rides in another address.
        const back = viaLink ? `/${encodeURIComponent(viaLink.username)}` : window.location.pathname;
        return id ? { onClick: () => router.push(`/app/moments?person=${encodeURIComponent(id)}&returnTo=${encodeURIComponent(back)}`) } : null;
      }
      case 'url': { const url = value('url'); return url && /^https?:\/\//i.test(url) ? { href: url, external: true } : null; }
      case 'circle': return { onClick: () => openCircle() };
      case 'known_for': return { onClick: () => openKnown(false) };
      case 'known_for_write': return inert ? null : { onClick: () => openKnown(true) };
      // The owner's handshakes (P4.3): who they met, to undo or remove one.
      case 'handshakes': return owner ? { onClick: () => setHandshakesOpen(true) } : null;
      default: return null;
    }
  }, [tabs, openTab, load, openPiece, openCircle, openKnown, inert, owner, header.username, personId, router, viaLink]);

  // "You and Maria have met" (P4.3): the viewer's own handshake with this person, read when they open it.
  const openYouMet = useCallback(() => {
    const round = ++youMetRound.current;
    findMetWith(personId).then(
      (met) => {
        if (round !== youMetRound.current || !mountedRef.current) return;
        if (met) setYouMet(met);
        else (onReread ?? onChanged)?.(); // already taken back: the page reads itself again
      },
      () => { if (round === youMetRound.current) toast.error('Couldn’t open it. Check your connection and try again.'); },
    );
  }, [personId, onReread, onChanged]);

  const closeOpened = useCallback(() => { openRound.current += 1; setOpened(null); }, []);
  const personTarget = useCallback(
    (who: { user_id: string | null; username: string | null }) => target({ kind: 'profile', user_id: who.user_id, username: who.username } as ProfileLink),
    [target],
  );

  // Known for (P3.2): what this viewer may write, the writer's own line, and where "Tied to …" opens.
  const firstBlocks = tabs[0]?.blocks ?? [];
  const knownBlock = firstBlocks.find((block) => block.kind === 'known_for') as ProfileKnownForBlock | undefined;
  const knownWriteBlock = firstBlocks.find((block) => block.kind === 'known_for_write') as ProfileKnownForWriteBlock | undefined;
  const knownWrite: ProfileKnownForWrite | null = inert ? null : knownBlock?.write ?? (knownWriteBlock?.text ? knownWriteBlock : null);
  const knownMine = (knownBlock?.lines || []).filter((line) => line?.mine?.take_back);
  const leaveCard = (firstBlocks.find((block) => block.kind === 'open_doors') as ProfileOpenDoorsBlock | undefined)?.leave_card ?? null;
  const tiedTarget = useCallback((line: ProfileKnownForLine): Target | null => {
    const tied = line.tied_to;
    if (!tied?.id) return null;
    if (tied.kind === 'piece') return target({ kind: 'piece', id: tied.id } as ProfileLink);
    if (tied.kind === 'plan') return target({ kind: 'plan', id: tied.id } as ProfileLink);
    if (tied.kind === 'train') return target({ kind: 'support_train', id: tied.id } as ProfileLink);
    return null;
  }, [target]);
  const linesChanged = useCallback(() => {
    (onReread ?? onChanged)?.();
    if (knownOpen.current) loadKnown(false, true);
  }, [onReread, onChanged, loadKnown]);

  const ctx: BlockContext = {
    firstName, personId, viewerId, postsReadable, inert, target, pieces,
    settled: ready,
    rings: header.rings,
    onAddPiece: owner ? () => setEditing({ kind: 'new' }) : null,
    onEditRole: owner ? (role: ProfileRoleLine) => setRoleEdit({ role }) : null,
    onEditShelf: owner ? () => setShelfEdit(true) : null,
    onReread: inert ? null : onReread ?? onChanged,
    onWriteLine: knownWrite ? () => openKnown(true) : null,
    onLinesChanged: inert ? null : linesChanged,
    tiedTarget,
    onEditDoors: owner ? () => setDoorsEdit(true) : null,
    // "Leave your card" opens its sheet here; signed out it goes to sign in first, as every door does.
    onDoor: (door) => {
      if (door.key === 'leave_card' && viewerId && !inert) { setLeaveOpen(true); return; }
      onDoor?.(door);
    },
    onConnect: onConnect ?? (() => {}),
    onYouMet: viewerId && !inert && !viaLink && page.view !== 'owner' ? openYouMet : null,
    openedMonth: opened?.kind === 'month' ? opened.month : null,
  };
  const recordChart = tabs.flatMap((tab) => tab.blocks).find((block) => block.kind === 'record_chart') as ProfileRecordChartBlock | undefined;
  const chartRings = recordChart ? recordRings(recordChart) : null;
  const recordMonths = chartRings ? ringMonths(chartRings).map(ringMonthKey) : [];
  const connectState = (page.actions || []).find((action) => action.kind === 'connect')?.state;

  const moveTab = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = tabs.findIndex((tab) => tab.key === shownKey);
    let next = -1;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    if (next < 0) return;
    event.preventDefault();
    setActiveKey(tabs[next].key);
    document.getElementById(`${tabsId}-${tabs[next].key}-tab`)?.focus();
  };

  const chip = 'inline-flex items-center gap-1.5 min-h-7 py-1 px-2.5 rounded-full text-xs leading-4 font-semibold';
  const openRecord = tabs.length > 1 && tabs.some((t) => t.key === 'record') ? () => openTab('record') : null;
  // Moments open with this page's address to come back to; a link for one purpose keeps its key to itself.
  const wrapPortrait = viaLink ? undefined : (portrait: ReactNode) => <MomentAvatar id={personId} name={name} mark={false}>{portrait}</MomentAvatar>;
  // Phones (below `lg`): one hero, edge to edge, from the sky down to the tab bar, with no card around it (spec 1).
  // Desktop: the bordered card in the left column, as it was.
  const headerCard = (
    <section ref={top.headerRef} aria-label={name} className="relative overflow-hidden flex flex-col bg-surface -mx-5 lg:mx-0 lg:rounded-[1.25rem] lg:border lg:border-app lg:shadow-[0_1px_3px_rgba(0,0,0,0.04)] print:mx-0">
      {banded || placeText || seenAs ? (
        <div className={`relative ${top.shown ? COVER_HEIGHT : sky ? 'h-[120px] lg:h-auto lg:min-h-[132px]' : 'hidden lg:block'}`}>
          {top.shown ? <CoverPicture cover={top.shown} onFail={top.onFail} /> : sky ? (
            <picture>
              {/* Phones: the shorter band with the soft horizon and nothing drawn on it (spec 2). */}
              <source media="(min-width: 1024px)" srcSet={sky} />
              <img src={softSky ?? sky} alt="" aria-hidden="true" className="absolute inset-0 w-full h-full object-cover object-bottom lg:object-center" />
            </picture>
          ) : null}
          {/* Desktop: the two chips share a row and wrap at large text sizes rather than covering each other. */}
          {banded && top.opens ? <CoverDoor add={!top.cover} camera={owner} label={top.label} onOpen={top.open} /> : null}
          <div className={`pointer-events-none relative p-2.5 hidden lg:flex flex-wrap items-start justify-between gap-2 ${banded ? 'pb-[92px]' : ''}`}>
            {placeText ? <span className={`${chip} bg-gray-900 text-white`}>{placeText}</span> : <span />}
            {seenAs ? (
              <span className={`${chip} ${banded ? 'bg-white text-gray-900' : 'bg-app-surface-sunken text-app'}`}>
                <Eye aria-hidden="true" className="w-[13px] h-[13px] shrink-0" strokeWidth={2.2} />{seenAs}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
      {/* No city and no picture: there is no top to tap, so the way in stands beside the portrait. */}
      {owner && !banded ? <CoverStart label={top.label} onOpen={top.open} /> : null}
      {/* Phones: the 140 mark around an 88 portrait, half over the sky; its rings open the record (spec 3). */}
      <div className={`relative self-center lg:hidden ${banded ? '-mt-[70px]' : 'mt-4'}`}>
        <RingMark
          rings={header.rings}
          name={name}
          hasName={Boolean(header.name?.trim())}
          photoUrl={header.portrait_url}
          seed={personId}
          size={140}
          portraitRatio={88 / 140}
          label={recordShown ? `${header.name?.trim() ? `${name}'s` : 'Their'} photo, in rings: on record since ${since}` : undefined}
          onOpen={openRecord}
          openHint="Opens the record"
          wrapPortrait={wrapPortrait}
        />
      </div>
      <div className={`relative self-center hidden lg:block ${banded ? '-mt-[88px]' : placeText || seenAs ? 'mt-1' : 'mt-6'}`}>
        <RingMark
          rings={header.rings}
          name={name}
          hasName={Boolean(header.name?.trim())}
          photoUrl={header.portrait_url}
          seed={personId}
          wrapPortrait={wrapPortrait}
        />
      </div>
      <div className="px-5 pt-1.5 pb-4 flex flex-col items-center gap-0.5 text-center">
        <h1 className="text-[1.625rem] leading-8 lg:text-[1.875rem] lg:leading-9 font-bold tracking-[-0.02em] text-app [overflow-wrap:anywhere]">{name}</h1>
        {header.headline ? <p className="text-[0.9375rem] leading-[1.3125rem] text-app-secondary [overflow-wrap:anywhere]">{header.headline}</p> : null}
        {/* Phones: the city and its clock under the headline, then (for anyone but the owner) the seen-as (spec 4). */}
        {placeText || heroSeenAs ? (
          <div className="lg:hidden mt-1 flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1 text-[0.8125rem] leading-[1.125rem] font-medium text-app-secondary">
            {placeText ? <span>{placeText}</span> : null}
            {placeText && heroSeenAs ? <span aria-hidden="true">·</span> : null}
            {heroSeenAs ? (
              <span className="inline-flex items-center gap-1 py-0.5 px-2 rounded-full bg-app-surface-sunken text-xs leading-4 font-semibold text-app-secondary">
                <Eye aria-hidden="true" className="w-3 h-3 shrink-0" strokeWidth={2.2} />{heroSeenAs}
              </span>
            ) : null}
          </div>
        ) : null}
        {accountName ? (
          <p className="mt-1.5 flex items-start gap-1.5 text-left text-[0.8125rem] leading-[1.125rem] text-app-muted print:hidden">
            <Lock aria-hidden="true" className="mt-0.5 w-3.5 h-3.5 shrink-0" strokeWidth={2} />
            <span>Your account name, {accountName}, stays private.</span>
          </p>
        ) : null}
      </div>
      {actions || contact.length > 0 || askAction ? (
        // Phones: the row follows the place line closely, without the buttons' own top margin.
        <div className="px-4 pb-4 flex flex-col gap-2.5 print:hidden max-lg:[&>:first-child]:mt-0">
          {actions}
          {askAction ? (
            <button
              type="button"
              onClick={() => setAskOpen(true)}
              className="min-h-[3rem] px-4 py-2 rounded-xl inline-flex items-center justify-center gap-2 border border-app-strong bg-surface text-[1.0625rem] font-semibold text-app hover-bg-app focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--color-link)]"
            >
              <Sparkles aria-hidden="true" className="w-[1.125rem] h-[1.125rem] text-violet-600 dark:text-violet-300" />
              {askAction.text?.trim() || 'Ask the record'}
            </button>
          ) : null}
          {contact.length > 0 ? (
            <div className="flex flex-wrap gap-2.5 [&>*]:flex-1 [&>*]:basis-[8rem]">
              {contact.map((action) => (
                <a
                  key={action.kind}
                  href={action.kind === 'call' ? `tel:${String(action.phone).replace(/[^\d+]/g, '')}` : `mailto:${action.email}`}
                  aria-disabled={inert || undefined}
                  tabIndex={inert ? -1 : undefined}
                  onClick={inert ? (e) => e.preventDefault() : undefined}
                  className="min-h-[3rem] px-4 py-2 rounded-xl inline-flex items-center justify-center gap-2 border border-app-strong bg-surface text-[1.0625rem] font-semibold text-app hover-bg-app"
                >
                  {action.kind === 'call' ? <Phone aria-hidden="true" className="w-[1.125rem] h-[1.125rem]" /> : <Mail aria-hidden="true" className="w-[1.125rem] h-[1.125rem]" />}
                  {action.kind === 'call' ? 'Call' : 'Email'}
                </a>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      {page.summary ? (
        <>
          <div className="lg:hidden flex flex-col"><RecordStrip summary={page.summary} since={since} onOpenRecord={openRecord} /></div>
          <div className="hidden lg:block"><SummaryWell summary={page.summary} since={since} onOpenRecord={openRecord} /></div>
        </>
      ) : null}
      {headerLines ? <div className="px-4 pt-3 pb-4 lg:px-5 lg:pt-4 lg:pb-5" inert={inert || undefined}><HeaderLines block={headerLines} ctx={ctx} /></div> : <div className="h-4" />}
    </section>
  );

  return (
    <div className="profile-sources">
      <style>{PRINT_CSS}</style>
      <div className="lg:grid lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:gap-x-10 xl:gap-x-14 lg:items-start">
        <div className="min-w-0 flex flex-col gap-3 lg:sticky lg:top-4">
          {headerCard}
          {tipsInTab ? null : afterHeader}
        </div>
        {/* Phones: the tab bar sits flush under the hero. */}
        <div className="min-w-0">
          {tabs.length > 1 ? (
            <div ref={tabsRef} role="tablist" aria-label={`${firstName}'s profile`} className="scroll-mt-14 lg:scroll-mt-2 flex bg-surface border-y border-app -mx-5 lg:mx-0 lg:rounded-xl lg:border print:hidden">
              {tabs.map((tab) => {
                const active = tab.key === shownKey;
                return (
                  <button
                    key={tab.key}
                    id={`${tabsId}-${tab.key}-tab`}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-controls={`${tabsId}-${tab.key}-panel`}
                    tabIndex={active ? 0 : -1}
                    onClick={() => setActiveKey(tab.key)}
                    onKeyDown={moveTab}
                    className={`flex-1 min-h-[2.75rem] px-2 border-b-2 text-sm font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[color:var(--color-link)] ${active ? 'border-[var(--color-link)] text-app-link' : 'border-transparent text-app-secondary hover:text-app'}`}
                  >
                    {tab.title}
                  </button>
                );
              })}
            </div>
          ) : null}
          {tabs.map((tab, index) => {
            const active = tab.key === shownKey;
            const blocks = tab.blocks;
            // Phones: the owner's tips (or a review owed) sit in the first tab, after its opening run (spec 8).
            const lead = index === 0 ? leadRun(blocks) : 0;
            return (
              <div
                key={tab.key}
                role={tabs.length > 1 ? 'tabpanel' : undefined}
                id={`${tabsId}-${tab.key}-panel`}
                aria-labelledby={tabs.length > 1 ? `${tabsId}-${tab.key}-tab` : undefined}
                className={`${active ? 'flex' : 'hidden print:flex'} flex-col gap-3 pt-3`}
                inert={inert || undefined}
              >
                {tabs.length > 1 ? <h2 className="hidden print:block break-after-avoid text-lg font-bold text-app pt-2">{tab.title}</h2> : null}
                {owner && tab.key === 'work' ? (
                  <OwnerWork
                    round={pageRound}
                    onAdd={() => setEditing({ kind: 'new' })}
                    onOffer={(offer) => setEditing({ kind: 'offer', offer })}
                    onTies={setTiesOn}
                    onAnswered={() => onChanged?.()}
                    onAddRole={() => setRoleEdit({ role: null })}
                  />
                ) : null}
                {index === 0 ? (
                  <>
                    <Blocks blocks={blocks.slice(0, lead)} ctx={ctx} keyPrefix={tab.key} opens={tabs.length > 1} />
                    {tipsInTab && afterHeader ? <div className="contents [&>ul]:mt-0">{afterHeader}</div> : null}
                    <Blocks blocks={blocks.slice(lead)} ctx={ctx} keyPrefix={tab.key} />
                  </>
                ) : owner && tab.key === 'record' ? (
                  <>
                    <Blocks blocks={blocks.filter((block) => block.kind === 'record_chart')} ctx={ctx} keyPrefix={`${tab.key}-chart`} />
                    <SavedRecordCard />
                    <Blocks blocks={blocks.filter((block) => block.kind !== 'record_chart')} ctx={ctx} keyPrefix={tab.key} />
                  </>
                ) : <Blocks blocks={blocks} ctx={ctx} keyPrefix={tab.key} />}
              </div>
            );
          })}
          {page.footer?.text ? (
            <footer className="mt-6 px-4 flex flex-col items-center gap-1.5 text-center">
              <p className="text-[0.8125rem] leading-[1.125rem] text-app">{page.footer.text}</p>
              {asOf ? <p className="text-xs leading-4 text-app-muted">As of {asOf}</p> : null}
              <p className="text-xs leading-4 text-app-muted print:hidden">
                <button type="button" onClick={() => setExplainerOpen(true)} className="min-h-[2.75rem] font-semibold text-app-link hover:underline">What Seen, Signed and Said mean</button>
                {onReport ? (
                  <>
                    {' · '}
                    <button type="button" onClick={onReport} disabled={inert} className="min-h-[2.75rem] font-semibold text-app-link hover:underline disabled:no-underline">Report this page</button>
                  </>
                ) : null}
              </p>
            </footer>
          ) : null}
          {signedOut && onJoin ? (
            <div className="mt-5 flex flex-col items-stretch gap-2 print:hidden">
              <button type="button" onClick={onJoin} disabled={inert} className="min-h-[3rem] rounded-xl bg-primary-600 px-4 text-[1.0625rem] font-semibold text-white hover:bg-primary-700 disabled:opacity-60">
                Make your own profile
              </button>
              <p className="text-center text-xs leading-4 text-app-muted">Free. It starts with your home address.</p>
            </div>
          ) : null}
          {afterPage}
        </div>
      </div>
      <InksExplainer open={explainerOpen} onClose={() => setExplainerOpen(false)} firstName={firstName} />
      <OpenedSheet
        opened={opened?.kind === 'month' ? opened : null}
        months={recordMonths}
        onOpenMonth={(month) => load({ kind: 'month', month })}
        onClose={closeOpened}
        onRetry={() => { if (opened?.kind === 'month') load({ kind: 'month', month: opened.month }); }}
      />
      <PieceView
        state={opened?.kind === 'piece' ? opened.state : null}
        onClose={closePiece}
        onRetry={() => { if (opened?.kind === 'piece') load({ kind: 'piece', id: opened.id }); }}
        firstName={firstName}
        owner={{ name, portraitUrl: header.portrait_url ?? null }}
        target={personTarget}
        onChange={owner ? (piece) => setEditing({ kind: 'edit', piece }) : null}
        viewerId={viewerId}
        onNameOff={() => { if (opened?.kind === 'piece') load({ kind: 'piece', id: opened.id }); (onReread ?? onChanged)?.(); }}
      />
      <KnownForScreen
        open={known !== null}
        state={known}
        onClose={closeKnown}
        onRetry={() => loadKnown()}
        firstName={firstName}
        // The writer's sheet and "Sign and add" live under the username only (P3.2).
        identifier={header.username || personId}
        owner={page.view === 'owner' && !previewAs && !viaLink}
        write={knownWrite}
        writeFirst={knownWriteFirst}
        extraMine={knownMine}
        tiedTarget={tiedTarget}
        onChanged={linesChanged}
      />
      <CircleView
        open={circle !== null}
        state={circle}
        onClose={closeCircle}
        onRetry={() => loadCircle()}
        firstName={firstName}
        center={{ name, portraitUrl: header.portrait_url ?? null }}
        readPieces={readCirclePieces}
        target={target}
      />
      {owner ? (
        <PieceEditor
          start={editing}
          onClose={() => setEditing(null)}
          onSaved={({ id }) => {
            setEditing(null);
            onChanged?.();
            if (opened?.kind === 'piece' && opened.id === id) load({ kind: 'piece', id });
          }}
          onRemoved={(id) => {
            setEditing(null);
            if (opened?.kind === 'piece' && opened.id === id) closePiece();
            onChanged?.();
          }}
          skillsSuggested={skillsSuggested}
          pinnedCount={pinnedCount}
          tiesOn={tiesOn}
        />
      ) : null}
      {owner ? (
        <RoleEditor
          open={Boolean(roleEdit)}
          role={roleEdit?.role ?? null}
          onClose={() => setRoleEdit(null)}
          onSaved={() => { setRoleEdit(null); onChanged?.(); }}
        />
      ) : null}
      <LeaveCardSheet
        open={leaveOpen}
        onClose={() => setLeaveOpen(false)}
        firstName={firstName}
        username={header.username || ''}
        leave={leaveCard}
        viewerId={viewerId}
        onLeft={() => (onReread ?? onChanged)?.()}
      />
      {owner && doorsEdit ? (
        <DoorsEditor
          firstName={firstName}
          onClose={() => setDoorsEdit(false)}
          onSaved={() => { setDoorsEdit(false); onChanged?.(); }}
        />
      ) : null}
      {owner ? (
        <HandshakesScreen
          open={handshakesOpen}
          onClose={() => setHandshakesOpen(false)}
          me={{ name, portraitUrl: header.portrait_url ?? null, seed: personId }}
          onChanged={() => onChanged?.()}
          onChangeWho={onShare ? () => { setHandshakesOpen(false); onShare(); } : null}
        />
      ) : null}
      {askAction ? (
        <AskRecord open={askOpen} onClose={() => setAskOpen(false)} identifier={header.username || personId} firstName={firstName} />
      ) : null}
      <MetSheet
        met={youMet}
        me={viewerFace}
        onClose={() => setYouMet(null)}
        onConnect={connectState === 'none' && onConnect ? () => { setYouMet(null); onConnect(); } : null}
        onRemoved={() => {
          setYouMet(null);
          (onReread ?? onChanged)?.();
          // The line that opened it goes: the focus lands on the page's open tab, never the top of the page.
          window.setTimeout(() => document.querySelector<HTMLElement>('.profile-sources [role="tab"][aria-selected="true"]')?.focus(), 400);
        }}
      />
      {top.dialogs}
      {owner && shelfEdit ? (
        <ShelfEditor
          onClose={() => setShelfEdit(false)}
          onSaved={() => { setShelfEdit(false); onChanged?.(); }}
        />
      ) : null}
    </div>
  );
}
