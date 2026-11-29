'use client';

// A Moment opened on the map in its own window (PHASE-6 O, the web from 1,024 px): instead of the full-screen viewer, today's
// viewer in its own docked form (`wide`, as today's Moments page docks it) floats on the map, with the map dimmed a little
// behind it and still in view. It opens beside the list window, never on top of it where there is room; its top bar moves it
// (as the list window's header does); it closes by the viewer's own close button, Escape (the viewer's), a click on the map
// outside it, or a fling down on its top bar; the focus goes back to what opened it. Today's viewer is used unedited.

import { useEffect, useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';

const GAP = 24;
const MARGIN = 12;
const BAR = 28;
const MAX_H = 860;
/** A fling down on the top bar this fast (px per ms) closes the window. */
const FLING = 0.9;

export default function PostWindow({
  label,
  onClose,
  kind = 'moment',
  children,
}: {
  label: string;
  onClose(): void;
  /** A Moment: today's docked viewer, its picture 9:16 as tall as fits. A post: 520 px wide, as tall as its content. */
  kind?: 'moment' | 'post';
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const at = useRef<{ x: number; y: number } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const keepOn = (x: number, y: number) => {
    const el = box.current,
      board = el?.closest<HTMLElement>('.rp-board');
    if (!el || !board) return { x, y };
    const W = board.clientWidth,
      H = board.clientHeight;
    return {
      x: Math.min(W - 120, Math.max(120 - el.offsetWidth, x)),
      y: Math.min(H - BAR - MARGIN, Math.max(MARGIN, y)),
    };
  };
  const draw = (p: { x: number; y: number }) => {
    const el = box.current;
    if (!el) return;
    at.current = p;
    el.style.left = `${Math.round(p.x)}px`;
    el.style.top = `${Math.round(p.y)}px`;
  };

  // Its size from the board (the picture 9:16 as tall as fits, at most 860), and its place beside the list window.
  useLayoutEffect(() => {
    const el = box.current,
      board = el?.closest<HTMLElement>('.rp-board');
    if (!el || !board) return undefined;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const size = () => {
      const H = board.clientHeight;
      if (kind === 'post') {
        el.style.width = `${Math.min(520, board.clientWidth - 2 * MARGIN)}px`;
        el.style.maxHeight = `${H - 4 * MARGIN}px`;
        return;
      }
      const h = Math.min(MAX_H, H - 2 * MARGIN);
      el.style.height = `${h}px`;
      el.style.width = `${Math.round(((h - BAR) * 9) / 16)}px`;
    };
    size();
    const b = board.getBoundingClientRect();
    const list = board.querySelector<HTMLElement>('.rp-sheet[data-float]:not([data-folded])')?.getBoundingClientRect();
    const w = el.offsetWidth,
      H = board.clientHeight;
    const y = Math.max(MARGIN, (H - el.offsetHeight) / 2);
    let x = (b.width - w) / 2;
    if (list) {
      const right = list.right - b.left + GAP,
        left = list.left - b.left - GAP - w;
      // Beside the list window, on the side with room (the right first), else the middle.
      if (right + w <= b.width - 56) x = right;
      else if (left >= MARGIN) x = left;
    }
    draw(keepOn(x, y));
    // Today's viewer takes its arrow keys inside its dock: the focus goes there (a post's: its own body).
    el.querySelector<HTMLElement>('.mo-viewer-dock, .rp-postwin-body')?.focus({ preventScroll: true });
    board.dataset.postwin = '';
    const watch = new ResizeObserver(() => {
      size();
      if (at.current) draw(keepOn(at.current.x, at.current.y));
    });
    watch.observe(board);
    return () => {
      watch.disconnect();
      delete board.dataset.postwin;
      const back = opener.current;
      if (back?.isConnected) back.focus({ preventScroll: true });
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- a window keeps its kind while open

  // A post's window closes by Escape too (a Moment's viewer has its own); an Escape a field inside it takes is that field's.
  useEffect(() => {
    if (kind !== 'post') return undefined;
    const el = box.current;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) closeRef.current();
    };
    el?.addEventListener('keydown', onKey);
    return () => el?.removeEventListener('keydown', onKey);
  }, [kind]);

  // A click on the map outside it closes it (a drag of the map does not).
  useEffect(() => {
    const map = box.current?.closest('.rp-board')?.querySelector<HTMLElement>('.rp-map-layer');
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

  // The top bar moves it with no React render; a fling down closes it.
  const onBarDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const from = at.current;
    if (!from || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    const id = e.pointerId,
      x0 = e.clientX,
      y0 = e.clientY,
      t0 = e.timeStamp;
    const el = box.current;
    if (el) el.dataset.dragging = '';
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      draw(keepOn(from.x + ev.clientX - x0, from.y + ev.clientY - y0));
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (el) delete el.dataset.dragging;
      const dy = ev.clientY - y0,
        dx = ev.clientX - x0,
        dt = Math.max(1, ev.timeStamp - t0);
      if (dy > 60 && dy > Math.abs(dx) * 2 && dy / dt > FLING) closeRef.current();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  return (
    <div ref={box} className={kind === 'post' ? 'rp-postwin' : 'mo-board rp-postwin'} data-kind={kind} role="dialog" aria-label={label}>
      <div className="rp-postwin-bar" onPointerDown={onBarDown} title="Drag to move · fling down to close">
        <span aria-hidden />
      </div>
      {kind === 'post' ? (
        <div className="rp-postwin-body" tabIndex={-1}>
          {children}
        </div>
      ) : (
        <aside className="mo-viewer-dock rp-postwin-dock" aria-label={label} tabIndex={-1}>
          {children}
        </aside>
      )}
    </div>
  );
}
