'use client';

// A Moment or a post opened on the map in its own window (PHASE-6 O, the web from 1,024 px): instead of the full-screen
// viewer or the post's page, a window floats on the map, with the map dimmed a little behind it and still in view.
// - A Moment: today's viewer in its own docked form (`wide`, as today's Moments page docks it), the picture 9:16 as tall as
//   fits under the top line (at most 860), and its column (MomentColumn) beside it where the width allows (360 px), else
//   under it with the window scrolling. Today's viewer is used unedited.
// - A post, a pinboard or a kept card: 520 px wide, as tall as its content up to the room under the top line, its own scroll.
// It opens beside the list window, never on top of it where there is room, and always inside the screen (also as its content
// grows); its top bar moves it (a slow drag only moves it; a quick fling down closes it). It closes by its own close button,
// Escape wherever the focus is (after anything inside that takes the Escape first), a click on the map outside it, or that
// fling; the focus goes back to what opened it.

import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';

const GAP = 24;
const MARGIN = 12;
const BAR = 28;
const MAX_H = 860;
const COLUMN = 360;
/** A menu or chooser open inside a window, by its own button: Escape closes it first. */
const OPEN_MENUS = '[aria-haspopup][aria-expanded="true"], button[aria-label="More actions"][aria-expanded="true"], .rl-chip[aria-expanded="true"]';
/** A post's window narrows to the room beside the list window, down to this. */
const POST_MIN_W = 440;
/** Clear of the rail and the map's zoom buttons when nothing can be measured. */
const RIGHT_CLEAR = 64;
/** A fling down on the top bar: this fast at the end (px per ms), this far, and this quick in all. */
const FLING_SPEED = 0.9;
const FLING_DY = 60;
const FLING_MS = 350;

interface Opened {
  opener: HTMLElement | null;
  openedBy: { row: string | null; pin: string | null; label: string | null } | null;
}
/** What opened the outermost window now open (a window opened from inside it takes it over). */
let outerOpened: Opened | null = null;

/** How many windows dim the map now (one at a time as a rule; a count so a closing one never undims another). */
function dim(board: HTMLElement, by: number) {
  const n = Math.max(0, (Number(board.dataset.postwin) || 0) + by);
  if (n) board.dataset.postwin = String(n);
  else delete board.dataset.postwin;
}

export default function PostWindow({
  label,
  onClose,
  kind = 'moment',
  topInset = 0,
  column,
  children,
}: {
  label: string;
  onClose(): void;
  /** A Moment: today's docked viewer and its column. A picture or video post: its picture and its column (today's card and
   *  thread), sized as a Moment's. A post (also a pinboard or a kept card): 520 px wide, as tall as its content. */
  kind?: 'moment' | 'picture' | 'post';
  /** The top line's height over the board (and its pill): the window's top stays 12 px under it. */
  topInset?: number;
  /** A Moment's column (who, words, signals, replies, Send, More), or a picture post's (today's card and its thread). */
  column?: ReactNode;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  // What opened it, read once as the window is first drawn, before any effect of its own has moved the focus (in development
  // React runs each effect twice, and the second read saw the window's own dock: round 21, the focus went to the page). By
  // its row, pin or name too, since the element itself may be drawn again while the window is open.
  // A window opened from inside another one (a board's piece, the board again after it) takes over what opened that one, so
  // the focus goes back to the board's row at the end (the last walk: it went to the list's "No place").
  const [{ opener, openedBy }] = useState((): Opened => {
    const a = typeof document === 'undefined' ? null : document.activeElement;
    if (a instanceof HTMLElement && a.closest('.rp-postwin')) return outerOpened ?? { opener: null, openedBy: null };
    const o = a instanceof HTMLElement && a !== document.body ? a : null;
    outerOpened = {
      opener: o,
      openedBy: o
        ? {
            row: o.closest('[data-row]')?.getAttribute('data-row') ?? null,
            pin: (o.closest<HTMLElement>('[data-pin]') ?? o.querySelector<HTMLElement>('[data-pin]'))?.dataset.pin ?? null,
            // A strip card's name changes once its Moments are seen ("…, 2 new"): its first part finds it again.
            label: o.getAttribute('aria-label')?.split(',')[0] || null,
          }
        : null,
    };
    return outerOpened;
  });
  const at = useRef<{ x: number; y: number } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const dragOffRef = useRef<(() => void) | null>(null);
  useEffect(() => () => dragOffRef.current?.(), []);
  // 12 px under the top line, as the list window (topInset runs 8 px below the line; round 20: the window sat 20 and 32 under).
  const top = topInset + 4;
  const hasColumn = kind !== 'post' && !!column;

  const boardOf = () => box.current?.closest<HTMLElement>('.rp-board') ?? null;
  /** How far from the board's right edge it keeps clear: the rail and the map's zoom buttons, with a margin. */
  const rightClear = (board: HTMLElement) => {
    const b = board.getBoundingClientRect();
    const lefts = ['.rp-rail', '.leaflet-top.leaflet-right', '.mapboxgl-ctrl-top-right']
      .map((q) => board.querySelector<HTMLElement>(q)?.getBoundingClientRect())
      .filter((r): r is DOMRect => !!r && r.width > 0)
      .map((r) => r.left);
    return lefts.length ? Math.max(MARGIN, b.right - Math.min(...lefts) + MARGIN) : RIGHT_CLEAR;
  };
  /** The list window's span over the board, when it is out. */
  const listSpan = (board: HTMLElement) => {
    const r = board.querySelector<HTMLElement>('.rp-sheet[data-float]:not([data-folded])')?.getBoundingClientRect();
    if (!r || !r.width) return null;
    const b = board.getBoundingClientRect();
    return { left: r.left - b.left, right: r.right - b.left };
  };
  /** While moved: its bar never leaves the board, at least 120 px of it stays in view, never over the top line. */
  const keepOn = (x: number, y: number) => {
    const el = box.current,
      board = boardOf();
    if (!el || !board) return { x, y };
    const W = board.clientWidth,
      H = board.clientHeight;
    return {
      x: Math.min(W - 120, Math.max(120 - el.offsetWidth, x)),
      y: Math.min(H - BAR - MARGIN, Math.max(top, y)),
    };
  };
  /** Wholly inside the board under the top line (on opening, and as its content grows): its bottom never leaves the screen. */
  const inside = (x: number, y: number) => {
    const el = box.current,
      board = boardOf();
    if (!el || !board) return { x, y };
    const W = board.clientWidth,
      H = board.clientHeight;
    return {
      x: Math.min(Math.max(MARGIN, W - el.offsetWidth - rightClear(board)), Math.max(MARGIN, x)),
      y: Math.max(top, Math.min(H - MARGIN - el.offsetHeight, y)),
    };
  };
  const draw = (p: { x: number; y: number }) => {
    const el = box.current;
    if (!el) return;
    at.current = p;
    el.style.left = `${Math.round(p.x)}px`;
    el.style.top = `${Math.round(p.y)}px`;
  };

  // Its size from the board, and its place beside the list window.
  useLayoutEffect(() => {
    const el = box.current,
      board = boardOf();
    if (!el || !board) return undefined;
    const size = () => {
      const W = board.clientWidth,
        H = board.clientHeight,
        room = H - top - MARGIN;
      if (kind === 'post') {
        // 520 px, or the room beside the list window down to 440 px, so it need not lie over it (round 20 p1: 56 px over at
        // 1,024); with less room than that it keeps 440 and stands where it overlaps least.
        const list = listSpan(board),
          clear = rightClear(board);
        const beside = list ? Math.max(W - clear - list.right - GAP, list.left - GAP - MARGIN) : W - 2 * MARGIN;
        el.style.width = `${Math.round(Math.min(520, W - 2 * MARGIN, Math.max(POST_MIN_W, beside)))}px`;
        el.style.maxHeight = `${Math.max(240, Math.min(room, H - 4 * MARGIN))}px`;
        return;
      }
      const h = Math.max(320, Math.min(MAX_H, room));
      const pic = Math.round(((h - BAR) * 9) / 16);
      // Beside the picture where the board leaves room for both beside the list window; else under it, scrolling.
      const list = listSpan(board),
        clear = rightClear(board);
      const free = list ? Math.max(W - clear - list.right - GAP, list.left - GAP - MARGIN) : W - clear - MARGIN;
      const side = hasColumn && free >= pic + COLUMN;
      el.dataset.column = hasColumn ? (side ? 'side' : 'under') : 'none';
      el.style.setProperty('--rp-pic-w', `${pic}px`);
      el.style.setProperty('--rp-pic-h', `${h - BAR}px`);
      el.style.height = `${h}px`;
      el.style.width = `${side ? pic + COLUMN : pic}px`;
    };
    size();
    const W = board.clientWidth,
      w = el.offsetWidth,
      clear = rightClear(board);
    const list = listSpan(board);
    let x = (W - w) / 2;
    if (list) {
      const right = list.right + GAP,
        left = list.left - GAP - w;
      // Beside the list window, on the side with room (the right first); else on the side with more room.
      if (right + w <= W - clear) x = right;
      else if (left >= MARGIN) x = left;
      else x = W - clear - list.right >= list.left ? right : left;
    }
    draw(inside(x, top));
    // Today's viewer takes its arrow keys inside its dock: the focus goes there (a post's: its own body).
    el.querySelector<HTMLElement>('.mo-viewer-dock, .rp-postwin-body, .rp-postwin-pane')?.focus({ preventScroll: true });
    dim(board, 1);
    const fit = () => {
      size();
      if (at.current) draw(inside(at.current.x, at.current.y));
    };
    // The board resizing, or its own content growing (a thread loading, "Pass it on" opening): kept inside the screen.
    const watch = new ResizeObserver(fit);
    watch.observe(board);
    watch.observe(el);
    return () => {
      watch.disconnect();
      dim(board, -1);
      // The focus back on what opened it, after the click that closed it has run its course, and once more a moment later if
      // the map or the page took it meanwhile (round 20 d2, p3: it went to "Map" or to the page).
      // If that row or pin is gone, the list's header.
      const focusable = (e: HTMLElement | null | undefined): HTMLElement | null =>
        !e ? null : e.matches('button, a[href], input, textarea, select, [tabindex]:not([tabindex="-1"])') ? e : e.querySelector<HTMLElement>('[role="button"][tabindex], button, a[href], [tabindex]:not([tabindex="-1"])');
      const back = () => {
        const by = openedBy;
        const at =
          (opener?.isConnected ? focusable(opener) ?? focusable(opener.closest<HTMLElement>('[data-row]')) : null) ??
          (by?.row ? focusable(board.querySelector<HTMLElement>(`[data-row="${CSS.escape(by.row)}"]`)) : null) ??
          (by?.pin ? (board.querySelector<HTMLElement>(`[data-pin="${CSS.escape(by.pin)}"]`)?.closest<HTMLElement>('[tabindex]') ?? null) : null) ??
          (by?.label ? board.querySelector<HTMLElement>(`button[aria-label^="${CSS.escape(by.label)}"]`) : null) ??
          focusable(board.querySelector<HTMLElement>('.rp-sheet-head'));
        at?.focus({ preventScroll: true });
        return at;
      };
      setTimeout(() => {
        // Still open (in development React runs the effect again on the same window), or another window took over (a board's
        // piece, the board after it): that window has the focus, nothing to give back yet.
        if (el.isConnected || document.querySelector('.rp-postwin')) return;
        outerOpened = null;
        const at = back();
        setTimeout(() => {
          const now = document.activeElement;
          if (at && now !== at && (!now || now === document.body || now.closest('.rp-map-layer'))) back();
        }, 150);
      }, 0);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- a window keeps its kind while open

  // Escape closes it wherever the focus is, once anything inside has had the key (the viewer closing a sheet of its own, a
  // menu): those mark it handled. In a field with words in it, Escape first leaves the field, keeping the words.
  useEffect(() => {
    // Before anything else has the key: in a field of this window with words in it, Escape only leaves the field and the
    // words stay (nothing inside sees that Escape, so no field clears itself; round 20 p3: the first Escape closed the window
    // and dropped the words).
    // A dialog open over the page from here (Report, Edit, "Delete this post?") has the key first: it closes, and the
    // window stays. Read as the key comes down, before that dialog has gone.
    let under = false;
    const onField = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target;
      const el = box.current;
      if (!el) return;
      under = [...document.querySelectorAll('[aria-modal="true"]')].some((d) => !el.contains(d));
      if (under) return;
      // The topmost thing first: a menu or chooser open inside the window (today's card's "More actions" has no Escape of its
      // own) closes by its own button, which keeps the focus, and the window stays (the last walk: Escape closed both).
      const opened = [...el.querySelectorAll<HTMLElement>(OPEN_MENUS)].pop();
      if (opened) {
        e.stopPropagation();
        e.preventDefault();
        opened.click();
        opened.focus({ preventScroll: true });
        return;
      }
      if (!(t instanceof HTMLElement) || !el.contains(t)) return;
      const words = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement ? t.value.trim() : t.isContentEditable ? (t.textContent || '').trim() : '';
      if (!words) return;
      e.stopPropagation();
      e.preventDefault();
      t.blur();
      el.querySelector<HTMLElement>('.mo-viewer-dock, .rp-postwin-body, .rp-postwin-pane')?.focus({ preventScroll: true });
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.altKey || e.ctrlKey || e.metaKey || under) return;
      setTimeout(() => {
        if (e.defaultPrevented || !box.current?.isConnected) return;
        closeRef.current();
      }, 0);
    };
    window.addEventListener('keydown', onField, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onField, true);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  // A click on the map outside it closes it (a drag of the map does not).
  useEffect(() => {
    const map = boardOf()?.querySelector<HTMLElement>('.rp-map-layer');
    if (!map) return undefined;
    let down: { x: number; y: number } | null = null;
    const press = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY });
    const lift = (e: PointerEvent) => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) closeRef.current();
      down = null;
    };
    map.addEventListener('pointerdown', press, true);
    map.addEventListener('pointerup', lift, true);
    return () => {
      map.removeEventListener('pointerdown', press, true);
      map.removeEventListener('pointerup', lift, true);
    };
  }, []);

  // The top bar moves it with no React render. A slow drag (down too) only moves it; a quick fling down closes it: far
  // enough, quick in all, and still fast over its last 100 ms.
  const onBarDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const from = at.current;
    if (!from || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    const id = e.pointerId,
      x0 = e.clientX,
      y0 = e.clientY,
      t0 = e.timeStamp;
    const trail: { y: number; t: number }[] = [{ y: y0, t: t0 }];
    const el = box.current;
    if (el) el.dataset.dragging = '';
    const detach = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (el) delete el.dataset.dragging;
      if (dragOffRef.current === detach) dragOffRef.current = null;
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      trail.push({ y: ev.clientY, t: ev.timeStamp });
      if (trail.length > 12) trail.shift();
      draw(keepOn(from.x + ev.clientX - x0, from.y + ev.clientY - y0));
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      detach();
      if (ev.type === 'pointercancel') return;
      const dy = ev.clientY - y0,
        dx = ev.clientX - x0,
        total = ev.timeStamp - t0;
      const since = trail.find((p) => ev.timeStamp - p.t <= 100) ?? trail[trail.length - 1];
      const speed = (ev.clientY - since.y) / Math.max(1, ev.timeStamp - since.t);
      if (dy > FLING_DY && dy > Math.abs(dx) * 2 && total <= FLING_MS && speed > FLING_SPEED) {
        draw(from);
        closeRef.current();
        return;
      }
      // Let go, it rests wholly inside the screen where it fits (the last walk: let go with only 240 x 40 px in view, or 8 px
      // below the bottom with its reply bar cut): the iPhone's rule of #5354.
      if (at.current) draw(inside(at.current.x, at.current.y));
    };
    dragOffRef.current?.();
    dragOffRef.current = detach;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  return (
    <div ref={box} className={kind === 'moment' ? 'mo-board rp-postwin' : 'rp-postwin'} data-kind={kind} role="dialog" aria-label={label}>
      <div className="rp-postwin-bar" onPointerDown={onBarDown} title="Drag to move · fling down to close">
        <span aria-hidden />
      </div>
      {kind === 'post' ? (
        <div className="rp-postwin-body" tabIndex={-1}>
          {children}
        </div>
      ) : kind === 'picture' ? (
        <div className="rp-postwin-dock rp-postwin-pane" tabIndex={-1}>
          <div className="rp-postwin-pic">{children}</div>
          {hasColumn && <div className="rp-postwin-col">{column}</div>}
        </div>
      ) : (
        <aside className="mo-viewer-dock rp-postwin-dock" aria-label={label} tabIndex={-1}>
          <div className="rp-postwin-pic">{children}</div>
          {hasColumn && <div className="rp-postwin-col">{column}</div>}
        </aside>
      )}
    </div>
  );
}
