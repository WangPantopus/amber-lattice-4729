'use client';

// The list as a sheet over the map (Pulse, reinvented, PHASE-6 A3 and D). At a phone's width it rests at three heights:
// peek (its header and one line), half (about 45% of the board) and full (up to under the top line). Its header is
// dragged, flung or tapped to move it both ways, and it never closes by itself. Scrolling the list inside never moves it,
// but with `listOpens` (Pulse; founder, 2026-12-21) a swipe up in the small list opens it, and then scrolls (listPull.ts).
// While a finger drags it, it follows the finger with no React render (the list's rows and the map's pins are not
// built again); on release it springs to the rest the finger's speed points at. At 700 px wide or more (PHASE-6 E) it is
// a floating panel at the left of the map instead, 380 px wide, with a tab on its right edge that folds it to a 28 px peek.
// From 1,024 px wide (PHASE-6 M, the web) it is a window on the map: moved anywhere by its header, kept on the screen and
// settling against an edge or a corner, its place and height kept on the device, made shorter by a handle at its bottom, and
// put away to a 28 px tab with the count (or by L), which brings it back.

import { useCallback, useEffect, useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { pullList } from './listPull';

export type Rest = 'peek' | 'half' | 'full';

const UP: Record<Rest, Rest> = { peek: 'half', half: 'full', full: 'full' };
const DOWN: Record<Rest, Rest> = { full: 'half', half: 'peek', peek: 'peek' };
/** What a tap on the header does: peek to half, half to full; at full it goes back to half. */
const TAP: Record<Rest, Rest> = { peek: 'half', half: 'full', full: 'half' };

/** The header's height at peek (grabber and one line), and the share of the board the sheet takes at half. */
const PEEK_PX = 64;
const HALF_SHARE = 0.45;
/** Movement before a press on the header counts as a drag rather than a tap. */
const SLOP_PX = 6;
/** How far ahead a fling is projected, in milliseconds of its release speed. */
const FLING_MS = 220;
/** The list window (PHASE-6 M): its margin from the edges, how near an edge it settles against it, what stays in view. */
const WIN_MARGIN = 12;
const WIN_SNAP = 24;
const WIN_SEEN = 120;
const WIN_HEAD = 48;
/** The shortest it goes: its header and about three rows. */
const WIN_MIN_H = 260;
/** Its top sits 12 px under the top line (topInset runs 8 px below the line). */
const WIN_TOP = 4;
/** Clear of the rail and the map's zoom buttons at the right when they cannot be measured: as measured on the map (round 19:
 *  the window's right edge 12 px left of the zoom buttons, 104 px from the board's right). */
const WIN_RIGHT_CLEAR = 104;
/** More than this isn't their clearance: before the map's stylesheet is in, its buttons stand at the map's left, and a window
 *  kept clear of them there would be off the screen. */
const MOST_CLEAR = 400;
/** The zoom buttons' clearance as last measured, kept on the device, for the first draw before the map has drawn them. */
const ZOOM_CLEAR_KEY = 'pantopus.pulse.zoomclear';
let zoomClear = 0;
function keptZoomClear(): number {
  if (zoomClear) return zoomClear;
  try {
    const v = Number(window.localStorage.getItem(ZOOM_CLEAR_KEY));
    if (Number.isFinite(v) && v > 0 && v < MOST_CLEAR) zoomClear = v;
  } catch {
    /* storage blocked: the fallback stands */
  }
  return zoomClear;
}
function keepZoomClear(v: number) {
  if (Math.abs(v - zoomClear) < 0.5) return;
  zoomClear = v;
  try {
    window.localStorage.setItem(ZOOM_CLEAR_KEY, String(Math.round(v)));
  } catch {
    /* storage blocked: kept for this visit only */
  }
}
interface Win {
  x: number;
  y: number;
  /** Its height; null runs it from its top to 12 px above the bottom. */
  h: number | null;
  /** The edge it rests against, so a wider or narrower window finds it there again (round 18: a window left at the right
   *  edge at 1,024 sat in the middle at 1,440). None: where it was let go. */
  edge?: 'left' | 'right';
}

interface Props {
  rest: Rest;
  onRest(rest: Rest): void;
  /** At half, a swipe up (or a wheel down) on the list opens it. Off, only the header moves the sheet (the business map). */
  listOpens?: boolean;
  /** A hand chose this rest: a swipe in the list, or the header (its drag, its tap, its keys, a screen reader). */
  onHand?(rest: Rest, by: 'swipe' | 'header'): void;
  /** Where the sheet rests isn't known yet (whose it is hasn't been read): it waits below the screen, where it comes from. */
  hold?: boolean;
  /** A floating panel at the left (the board is 700 px wide or more). */
  wide: boolean;
  folded: boolean;
  onFold(folded: boolean): void;
  /** Where full stops: the bottom of the top line, in pixels from the board's top. */
  topInset: number;
  /** The header's one line ("23 here · Tonight"). */
  line: ReactNode;
  /** Small controls at the header's right (they stay buttons: a tap on them is theirs, a drag from them still moves the sheet). */
  tools?: ReactNode;
  /** The "+" that rides the sheet on a phone: 12 px above its top edge, and in its header at full. */
  create?: ReactNode;
  scrollerRef: Ref<HTMLDivElement>;
  onScroll?(top: number): void;
  busy?: boolean;
  /** A window that moves (PHASE-6 M, 1,024 px wide and more): where it was left is kept under this key on the device. */
  float?: boolean;
  storeKey?: string;
  /** The window was let go somewhere else, sized, sent home or put away: the map reads what it covers again. */
  onPlaced?(): void;
  /** The count on the put-away tab. */
  count?: string;
  /** The Filters card is open at the right (PHASE-6 N): the window stands aside of it while it is, and goes back after. */
  aside?: boolean;
  /** What the sheet is called to a screen reader ("Pulse list" unless another map uses it). */
  label?: string;
  children: ReactNode;
}

export default function PulseSheet({
  rest,
  onRest,
  listOpens = false,
  onHand,
  hold = false,
  wide,
  folded,
  onFold,
  topInset,
  line,
  tools,
  create,
  scrollerRef,
  onScroll,
  busy,
  float = false,
  storeKey,
  onPlaced,
  count,
  aside = false,
  label = 'Pulse list',
  children,
}: Props) {
  const sheet = useRef<HTMLElement>(null);
  // The board's height, read by a ResizeObserver; the rests are measured from it.
  const boardH = useRef(0);
  const drag = useRef<{ id: number; y0: number; d0: number; moved: boolean; trail: { y: number; t: number }[] } | null>(null);
  const restRef = useRef(rest);
  restRef.current = rest;
  /** The finger or the wheel has the sheet by its list. */
  const pulling = useRef(false);
  const handed = useRef({ onRest, onHand });
  handed.current = { onRest, onHand };
  const byHand = useCallback((to: Rest, by: 'swipe' | 'header') => {
    handed.current.onRest(to);
    handed.current.onHand?.(to, by);
  }, []);

  /** How far below full each rest sits, in pixels (full is 0). */
  const offsets = useCallback((): Record<Rest, number> => {
    const H = boardH.current;
    const tall = Math.max(0, H - topInset);
    return {
      full: 0,
      half: Math.max(0, tall - Math.round(H * HALF_SHARE)),
      peek: Math.max(0, tall - PEEK_PX),
    };
  }, [topInset]);

  const place = useCallback(
    (d: number, animate: boolean) => {
      const el = sheet.current;
      if (!el || wide) return;
      if (animate) delete el.dataset.dragging;
      else el.dataset.dragging = '';
      el.style.transform = `translate3d(0, ${Math.round(d)}px, 0)`;
    },
    [wide],
  );

  // The list keeps room at its end for the part of the sheet below the board's edge, so its last rows can be reached at
  // every rest. Set once a rest is reached, never while dragging.
  const settle = useCallback(() => {
    const el = sheet.current;
    if (!el) return;
    if (wide) {
      el.style.transform = '';
      el.style.removeProperty('--rp-sheet-below');
      delete el.dataset.half;
      return;
    }
    // What the sheet leaves of the map once it is small, for the map behind an open one (PulseMap).
    if (listOpens) el.dataset.half = `${offsets().half}`;
    if (hold) return;
    const d = offsets()[restRef.current];
    place(d, true);
    el.style.setProperty('--rp-sheet-below', `${d}px`);
  }, [offsets, place, wide, hold, listOpens]);

  useLayoutEffect(() => {
    const el = sheet.current?.parentElement;
    if (!el) return undefined;
    boardH.current = el.clientHeight;
    settle();
    const watch = new ResizeObserver(() => {
      if (boardH.current === el.clientHeight) return;
      boardH.current = el.clientHeight;
      if (!drag.current && !pulling.current) settle();
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [settle]);
  useEffect(() => {
    if (!drag.current && !pulling.current) settle();
  }, [rest, settle]);

  /** The rest the sheet goes to, let go `now` pixels below open at `v` px per ms (down is positive): the nearest, or where a
   *  fling points. */
  const restFrom = useCallback(
    (now: number, v: number, rests: Rest[]): Rest => {
      const o = offsets();
      const aim = now + v * FLING_MS;
      const to = rests.reduce((best, r) => (Math.abs(o[r] - aim) < Math.abs(o[best] - aim) ? r : best), rests[0]);
      // A clear fling never stays where it started.
      const on = to === restRef.current && Math.abs(v) > 0.5 ? (v < 0 ? UP[to] : DOWN[to]) : to;
      return rests.includes(on) ? on : to;
    },
    [offsets],
  );

  // ── The small list opens by a swipe up (listPull.ts). Only the header lowers it further than half. ──
  const list = useRef<HTMLDivElement | null>(null);
  const setList = useCallback(
    (el: HTMLDivElement | null) => {
      list.current = el;
      if (typeof scrollerRef === 'function') scrollerRef(el);
      else if (scrollerRef) scrollerRef.current = el;
    },
    [scrollerRef],
  );
  const pull = useRef<ReturnType<typeof pullList> | null>(null);
  useEffect(() => {
    const el = list.current;
    if (!el || !listOpens || wide) return undefined;
    const pulled = pullList(el, {
      from: () => (restRef.current === 'half' && !drag.current ? offsets().half : null),
      place: (d) => {
        pulling.current = true;
        place(d, false);
      },
      letGo: (d, v) => {
        pulling.current = false;
        const to = d <= 0 ? 'full' : restFrom(d, v, ['full', 'half']);
        if (to === restRef.current) settle();
        else byHand(to, 'swipe');
      },
    });
    pulled.arm(restRef.current === 'half');
    pull.current = pulled;
    return () => {
      pulled.off();
      pull.current = null;
      pulling.current = false;
    };
  }, [listOpens, wide, offsets, place, settle, restFrom, byHand]);
  useEffect(() => pull.current?.arm(rest === 'half'), [rest]);

  // ── The list window (PHASE-6 M) ──
  const win = useRef<Win | null>(null);
  const winKey = storeKey ? `pantopus.pulse.window.${storeKey}` : null;
  const home = useCallback((): Win => ({ x: WIN_MARGIN, y: topInset + WIN_TOP, h: null }), [topInset]);
  /** How far from the board's right edge the window keeps clear: the rail and the map's zoom buttons, with a margin. Before
   *  the map has drawn its zoom buttons (just after a reload), the clearance last measured with them stands in, so a window
   *  resting at the right is drawn in its place from the start (round 19: 48 px too far right, over them, for seconds). */
  const clearOf = useCallback((q: string): number => {
    const board = sheet.current?.parentElement;
    const r = board?.querySelector<HTMLElement>(q)?.getBoundingClientRect();
    if (!board || !r || r.width <= 0) return 0;
    const clear = Math.max(WIN_MARGIN, board.getBoundingClientRect().right - r.left + WIN_MARGIN);
    return clear < MOST_CLEAR ? clear : 0;
  }, []);
  /** The zoom buttons' own; 0 until they are drawn where they belong. */
  const zoomClearNow = useCallback(() => Math.max(clearOf('.leaflet-top.leaflet-right'), clearOf('.mapboxgl-ctrl-top-right')), [clearOf]);
  const rightClear = useCallback((): number => {
    const zoom = zoomClearNow();
    if (zoom) keepZoomClear(zoom);
    return Math.max(clearOf('.rp-rail'), zoom || keptZoomClear() || WIN_RIGHT_CLEAR);
  }, [clearOf, zoomClearNow]);
  /** Kept on the board: its header never leaves it and at least 120 px of it stays in view. */
  const kept = useCallback(
    (w: Win): Win => {
      const el = sheet.current,
        board = el?.parentElement;
      if (!el || !board) return w;
      const W = board.clientWidth,
        H = board.clientHeight,
        ww = el.offsetWidth || 380;
      const h = w.h == null ? null : Math.max(WIN_MIN_H, Math.min(w.h, H - topInset - 2 * WIN_MARGIN));
      // Never under the rail or the zoom buttons at the right (round 17); at the left it may go partly off the board. One
      // resting against an edge stays against it at any width.
      const right = W - ww - rightClear();
      const x = w.edge === 'right' ? right : w.edge === 'left' ? WIN_MARGIN : Math.min(right, Math.max(WIN_SEEN - ww, w.x));
      // Running to the bottom, it keeps at least its smallest height.
      const y = Math.min(H - (h == null ? WIN_MIN_H : WIN_HEAD) - WIN_MARGIN, Math.max(topInset + WIN_TOP, w.y));
      return { x, y, h, ...(w.edge ? { edge: w.edge } : {}) };
    },
    [topInset, rightClear],
  );
  /** Within 24 px of an edge or a corner it settles against it, 12 px in. */
  const snapped = useCallback(
    (w: Win): Win => {
      const el = sheet.current,
        board = el?.parentElement;
      if (!el || !board) return w;
      const W = board.clientWidth,
        H = board.clientHeight,
        ww = el.offsetWidth || 380,
        wh = w.h ?? H - w.y - WIN_MARGIN;
      let { x, y } = w;
      let edge: Win['edge'];
      const right = W - ww - rightClear();
      if (Math.abs(x - WIN_MARGIN) < WIN_SNAP) {
        x = WIN_MARGIN;
        edge = 'left';
      } else if (Math.abs(right - x) < WIN_SNAP) {
        x = right;
        edge = 'right';
      }
      if (Math.abs(y - topInset - WIN_TOP) < WIN_SNAP) y = topInset + WIN_TOP;
      else if (w.h != null && Math.abs(H - y - wh - WIN_MARGIN) < WIN_SNAP) y = H - wh - WIN_MARGIN;
      return { x, y, h: w.h, ...(edge ? { edge } : {}) };
    },
    [topInset, rightClear],
  );
  const draw = useCallback((w: Win) => {
    const el = sheet.current;
    if (!el) return;
    el.style.left = `${Math.round(w.x)}px`;
    el.style.top = `${Math.round(w.y)}px`;
    el.style.height = w.h == null ? `calc(100% - ${Math.round(w.y)}px - ${WIN_MARGIN}px)` : `${Math.round(w.h)}px`;
    const board = el.parentElement;
    el.dataset.side = board && w.x + (el.offsetWidth || 380) / 2 > board.clientWidth / 2 ? 'right' : 'left';
  }, []);
  const save = useCallback(
    (w: Win) => {
      if (!winKey) return;
      try {
        window.localStorage.setItem(winKey, JSON.stringify(w));
      } catch {
        /* storage blocked: the window opens at home next time */
      }
    },
    [winKey],
  );
  const placeWin = useCallback(
    (w: Win, keep = true) => {
      const next = kept(w);
      win.current = next;
      draw(next);
      if (keep) save(next);
      onPlaced?.();
    },
    [kept, draw, save, onPlaced],
  );
  const wasFloat = useRef(false);
  useLayoutEffect(() => {
    const el = sheet.current;
    if (!el) return undefined;
    if (!float) {
      // Only on leaving the window's form, and only what it set: the phone's sheet keeps the top React gives it (round 17:
      // clearing it here on every mount lifted the 375 sheet off the board).
      if (wasFloat.current) {
        el.style.left = el.style.height = '';
        if (wide) el.style.top = '';
        else el.style.top = `${topInset}px`;
        delete el.dataset.side;
      }
      wasFloat.current = false;
      win.current = null;
      return undefined;
    }
    wasFloat.current = true;
    let first = home();
    try {
      const was = winKey ? (JSON.parse(window.localStorage.getItem(winKey) || 'null') as Win | null) : null;
      if (was && Number.isFinite(was.x) && Number.isFinite(was.y))
        first = {
          x: was.x,
          y: was.y,
          h: typeof was.h === 'number' ? was.h : null,
          ...(was.edge === 'left' || was.edge === 'right' ? { edge: was.edge } : {}),
        };
    } catch {
      /* nothing kept */
    }
    placeWin(first, false);
    // A smaller window keeps it on the screen.
    const board = el.parentElement;
    const watch = new ResizeObserver(() => win.current && placeWin(win.current, false));
    if (board) watch.observe(board);
    // The map draws its zoom buttons a moment after the page: placed again the moment they are there (and their clearance
    // differs from the one it was placed by), for the first ten seconds.
    let clear = rightClear(),
      tries = 0;
    const settleClear = window.setInterval(() => {
      const now = rightClear();
      if (now !== clear && win.current) placeWin(win.current, false);
      clear = now;
      if (zoomClearNow() || ++tries > 40) window.clearInterval(settleClear);
    }, 250);
    return () => {
      watch.disconnect();
      window.clearInterval(settleClear);
    };
  }, [float, winKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // While the Filters card is open at the right, the window stands aside of it (not kept); then it goes back.
  useLayoutEffect(() => {
    const el = sheet.current,
      board = el?.parentElement,
      w = win.current;
    if (!float || !el || !board || !w) return;
    if (!aside) {
      draw(w);
      // Back where it was: the map is told, as when it stood aside (it kept the insets of the window's place beside
      // the Filters card, so pins and the centre were worked out for a window that had moved back).
      onPlaced?.();
      return;
    }
    const zone = rightClear() + 360 + WIN_MARGIN;
    const ww = el.offsetWidth || 380;
    if (w.x + ww > board.clientWidth - zone) draw({ ...w, x: Math.max(WIN_MARGIN, board.clientWidth - zone - ww) });
    onPlaced?.();
  }, [aside, float]); // eslint-disable-line react-hooks/exhaustive-deps
  // Its header moves it (and only its header: scrolling inside never does); a double click sends it home.
  const winDrag = useRef<{ id: number; x0: number; y0: number; from: Win; moved: boolean } | null>(null);
  const onWinDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const from = win.current;
    if (!from || (e.pointerType === 'mouse' && e.button !== 0)) return;
    follow.current?.();
    const el = sheet.current;
    // Carried as it is: one that runs to the bottom still does (round 18: the first drag fixed a full window's height 8 px
    // shorter and kept it); it leaves the edge it rested against until it is let go near one.
    const start: Win = { x: from.x, y: from.y, h: from.h };
    winDrag.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, from: start, moved: false };
    const move = (ev: PointerEvent) => {
      const g = winDrag.current;
      if (!g || g.id !== ev.pointerId) return;
      const dx = ev.clientX - g.x0,
        dy = ev.clientY - g.y0;
      if (!g.moved) {
        if (Math.hypot(dx, dy) < SLOP_PX) return;
        g.moved = true;
        if (el) el.dataset.dragging = '';
      }
      if (ev.pointerType === 'mouse') window.getSelection()?.removeAllRanges();
      // Follows the pointer with no React render.
      draw(kept({ x: g.from.x + dx, y: g.from.y + dy, h: g.from.h }));
    };
    const up = (ev: PointerEvent) => {
      const g = winDrag.current;
      if (!g || g.id !== ev.pointerId) return;
      stop();
      winDrag.current = null;
      if (el) delete el.dataset.dragging;
      if (!g.moved) return;
      swallow.current = true;
      window.setTimeout(() => (swallow.current = false), 300);
      placeWin(snapped(kept({ x: g.from.x + ev.clientX - g.x0, y: g.from.y + ev.clientY - g.y0, h: g.from.h })));
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      follow.current = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    follow.current = stop;
  };
  // The sizing drag in progress, let go when the sheet leaves the page mid-drag (its listeners are on the window).
  const sizing = useRef<(() => void) | null>(null);
  useEffect(() => () => sizing.current?.(), []);
  // Its height: the handle at its bottom drags it shorter (to its header and three rows) or back; a double click: full.
  const onSizeDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const from = win.current,
      el = sheet.current;
    if (!from || !el || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    e.stopPropagation();
    // A click on it gives it the focus, so its arrow keys work after.
    e.currentTarget.focus({ preventScroll: true });
    const h0 = el.offsetHeight,
      y0 = e.clientY,
      id = e.pointerId;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      draw(kept({ ...from, h: h0 + ev.clientY - y0 }));
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      off();
      const board = el.parentElement;
      const h = h0 + ev.clientY - y0;
      // Dragged down to the bottom: it runs to the bottom again.
      placeWin(board && from.y + h >= board.clientHeight - WIN_MARGIN - 4 ? { ...from, h: null } : { ...from, h });
    };
    const off = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      sizing.current = null;
    };
    sizing.current?.();
    sizing.current = off;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const onSizeKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const from = win.current,
      el = sheet.current;
    if (!from || !el || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    placeWin({ ...from, h: el.offsetHeight + (e.key === 'ArrowUp' ? -40 : 40) });
  };

  // ── The header is the handle ──
  const swallow = useRef(false);
  // The press is the sheet's from the moment it lands on the header: its moves and its release are followed on the window,
  // so a mouse whose first move leaves the header still drags the sheet (LEAD-7's look, 04:50). Followed on the window
  // rather than by pointer capture so a tap on one of the header's buttons stays that button's click.
  const follow = useRef<(() => void) | null>(null);
  useEffect(() => () => follow.current?.(), []);
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (float) return onWinDown(e);
    if (wide || (e.pointerType === 'mouse' && e.button !== 0)) return;
    follow.current?.();
    drag.current = { id: e.pointerId, y0: e.clientY, d0: offsets()[restRef.current], moved: false, trail: [{ y: e.clientY, t: e.timeStamp }] };
    const move = (ev: PointerEvent) => onMove(ev);
    const up = (ev: PointerEvent) => {
      stop();
      onUp(ev);
    };
    const cancel = (ev: PointerEvent) => {
      stop();
      onCancel(ev);
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      follow.current = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    follow.current = stop;
  };
  const onMove = (e: PointerEvent) => {
    const g = drag.current;
    if (!g || g.id !== e.pointerId) return;
    const dy = e.clientY - g.y0;
    if (!g.moved) {
      if (Math.abs(dy) < SLOP_PX) return;
      // From here the drag is the sheet's, even if it started on one of the header's buttons.
      g.moved = true;
    }
    // A mouse drag never selects the page's text.
    if (e.pointerType === 'mouse') window.getSelection()?.removeAllRanges();
    const o = offsets();
    // Past full or below peek it gives a little, then stops.
    let d = g.d0 + dy;
    if (d < 0) d = d / 4;
    if (d > o.peek) d = o.peek + (d - o.peek) / 4;
    place(d, false);
    g.trail.push({ y: e.clientY, t: e.timeStamp });
    if (g.trail.length > 6) g.trail.shift();
  };
  const onUp = (e: PointerEvent) => {
    const g = drag.current;
    if (!g || g.id !== e.pointerId) return;
    drag.current = null;
    if (!g.moved) return; // a tap: handled by the click (on a button, the button's own; elsewhere, the header's)
    // Swallow the click that follows a drag that began on one of the header's buttons.
    swallow.current = true;
    window.setTimeout(() => (swallow.current = false), 300);
    const first = g.trail[0], last = g.trail[g.trail.length - 1];
    const v = last.t > first.t ? (last.y - first.y) / (last.t - first.t) : 0; // px per ms, down is positive
    const now = Math.min(offsets().peek, Math.max(0, g.d0 + (e.clientY - g.y0)));
    const to = restFrom(now, v, ['full', 'half', 'peek']);
    if (to === restRef.current) settle();
    else byHand(to, 'header');
  };
  const onCancel = (e: PointerEvent) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    settle();
  };
  const onClickCapture = (e: ReactMouseEvent) => {
    if (!swallow.current) return;
    swallow.current = false;
    e.stopPropagation();
    e.preventDefault();
  };
  const onHeaderClick = (e: ReactMouseEvent) => {
    if (wide) return;
    // A tap on one of the header's own controls is that control's.
    if ((e.target as HTMLElement).closest('button, a, input, label, [role="switch"]')) return;
    byHand(TAP[restRef.current], 'header');
  };
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      byHand(UP[restRef.current], 'header');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      byHand(DOWN[restRef.current], 'header');
    }
  };

  return (
    <section
      ref={sheet}
      className="rp-sheet"
      aria-label={label}
      data-rest={wide ? undefined : rest}
      data-wide={wide ? '' : undefined}
      data-folded={wide && folded ? '' : undefined}
      data-float={float ? '' : undefined}
      style={wide ? undefined : { top: topInset }}
    >
      {!wide && create}
      <div
        className="rp-sheet-head"
        onPointerDown={onDown}
        onClickCapture={onClickCapture}
        onClick={onHeaderClick}
        onDoubleClick={
          float
            ? (e) => {
                if ((e.target as HTMLElement).closest('button, a, input, label, [role="switch"]')) return;
                placeWin(home());
              }
            : undefined
        }
        title={float ? 'Drag to move the list · double-click to put it back' : undefined}
      >
        {!wide && (
          <button
            type="button"
            className="rp-grabber"
            aria-label={rest === 'full' ? 'Show more of the map' : 'Show more of the list'}
            aria-keyshortcuts="ArrowUp ArrowDown"
            onClick={(e) => {
              e.stopPropagation();
              byHand(TAP[rest], 'header');
            }}
            onKeyDown={onKey}
          >
            <span aria-hidden />
          </button>
        )}
        <div className="rp-sheet-line">
          <p role="status">{line}</p>
          {tools && <div className="rp-sheet-tools">{tools}</div>}
        </div>
      </div>
      <div
        ref={setList}
        className="rp-list"
        aria-busy={busy || undefined}
        aria-hidden={(!wide && rest === 'peek') || (wide && folded) || undefined}
        onScroll={onScroll ? (e) => onScroll(e.currentTarget.scrollTop) : undefined}
      >
        {children}
      </div>
      {float && !folded && (
        <div
          className="rp-win-size"
          role="separator"
          aria-orientation="horizontal"
          aria-label="The list's height"
          aria-keyshortcuts="ArrowUp ArrowDown"
          tabIndex={0}
          onPointerDown={onSizeDown}
          onKeyDown={onSizeKey}
          onDoubleClick={() => win.current && placeWin({ ...win.current, h: null })}
        />
      )}
      {wide && (
        <button
          type="button"
          className="rp-fold"
          aria-label={folded ? `Show the list${count ? ` (${count})` : ''}` : float ? 'Put the list away' : 'Fold the list away'}
          aria-expanded={!folded}
          aria-keyshortcuts={float ? 'L' : undefined}
          onClick={() => {
            onFold(!folded);
            if (float) window.setTimeout(() => onPlaced?.(), 0);
          }}
        >
          {float && folded && count ? <span className="rp-fold-count">{count}</span> : null}
          {(float ? sheet.current?.dataset.side === 'right' : false) !== folded ? <ChevronRight size={16} aria-hidden /> : <ChevronLeft size={16} aria-hidden />}
        </button>
      )}
    </section>
  );
}
