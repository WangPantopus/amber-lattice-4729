/* eslint-disable @next/next/no-img-element */
'use client';

import { useEffect, useRef, useState, type ChangeEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Camera, SlidersHorizontal, Trash2, X } from 'lucide-react';
import type { ProfileCover } from '@pantopus/api';
import { useTouch } from './CoverEditor';

type View = { scale: number; x: number; y: number };
const REST: View = { scale: 1, x: 0, y: 0 };
const button = 'min-h-[2.75rem] px-3.5 rounded-full inline-flex items-center gap-1.5 text-[0.9375rem] font-semibold text-white hover:bg-white/15 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white';

/**
 * The picture at the top of a profile on the whole screen: all of it, enlarged by a pinch, the wheel, a double click or
 * + and −, and moved around by dragging or the arrow keys. On your own page it can be changed, adjusted or removed.
 */
export default function CoverViewer({ cover, label, busy = false, own = null, onClose }: {
  cover: ProfileCover;
  label: string;
  busy?: boolean;
  own?: { onFile: (file: File) => void; onAdjust: () => void; onRemove: () => void } | null;
  onClose: () => void;
}) {
  const [mounted, setMounted] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const touch = useTouch();
  const [choosing, setChoosing] = useState(false);
  const [view, setView] = useState<View>(REST);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const now = useRef(view);
  now.current = view;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => { setMounted(true); }, []);

  const set = useRef((next: View) => { void next; });
  const larger = (factor: number): View => ({ scale: now.current.scale * factor, x: now.current.x * factor, y: now.current.y * factor });
  useEffect(() => {
    if (!mounted) return undefined;
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const key = (event: KeyboardEvent) => {
      // A dialog or a screen over this one answers its own keys.
      const open = [...document.querySelectorAll('[aria-modal="true"]')];
      if (open[open.length - 1] !== panel.current) return;
      if (event.key === 'Escape') { event.stopPropagation(); closeRef.current(); return; }
      const by: Record<string, () => View> = {
        '+': () => larger(1.4), '=': () => larger(1.4), '-': () => larger(1 / 1.4), 0: () => REST,
        ArrowLeft: () => ({ ...now.current, x: now.current.x + 80 }), ArrowRight: () => ({ ...now.current, x: now.current.x - 80 }),
        ArrowUp: () => ({ ...now.current, y: now.current.y + 80 }), ArrowDown: () => ({ ...now.current, y: now.current.y - 80 }),
      };
      if (by[event.key] && !event.metaKey && !event.ctrlKey) { event.preventDefault(); set.current(by[event.key]()); return; }
      if (event.key !== 'Tab' || !panel.current) return;
      const stops = [...panel.current.querySelectorAll<HTMLElement>('button:not([disabled])')];
      if (!stops.length) return;
      const at = stops.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey ? at <= 0 : at === stops.length - 1) {
        event.preventDefault();
        stops[event.shiftKey ? stops.length - 1 : 0].focus();
      }
    };
    document.addEventListener('keydown', key);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', key);
      document.body.style.overflow = overflow;
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [mounted]);

  /** Enlarged, the picture keeps covering what it can of the window: it can't be dragged out of sight. */
  const settle = (next: View): View => {
    const scale = Math.min(6, Math.max(1, next.scale));
    const box = stage.current?.getBoundingClientRect();
    if (!box || scale === 1) return REST;
    const fit = Math.min(box.width / cover.width, box.height / cover.height, 1e9);
    const mx = Math.max(0, (cover.width * fit * scale - box.width) / 2);
    const my = Math.max(0, (cover.height * fit * scale - box.height) / 2);
    return { scale, x: Math.min(mx, Math.max(-mx, next.x)), y: Math.min(my, Math.max(-my, next.y)) };
  };
  set.current = (next) => setView(settle(next));

  useEffect(() => {
    const el = stage.current;
    if (!el) return undefined;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      set.current(larger(Math.exp(-event.deltaY / 300)));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [mounted]);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const from = useRef<{ view: View; x: number; y: number; spread: number } | null>(null);
  const travelled = useRef(0);
  const fingers = () => {
    const all = [...pointers.current.values()];
    const x = all.reduce((sum, p) => sum + p.x, 0) / all.length;
    const y = all.reduce((sum, p) => sum + p.y, 0) / all.length;
    return { x, y, spread: all.length > 1 ? Math.hypot(all[0].x - all[1].x, all[0].y - all[1].y) : 0 };
  };
  const down = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.size) travelled.current = 0;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    from.current = { view: now.current, ...fingers() };
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId) || !from.current) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const at = fingers();
    travelled.current = Math.max(travelled.current, Math.hypot(at.x - from.current.x, at.y - from.current.y), Math.abs(at.spread - from.current.spread));
    const factor = from.current.spread > 0 && at.spread > 0 ? at.spread / from.current.spread : 1;
    set.current({
      scale: from.current.view.scale * factor,
      x: from.current.view.x * factor + at.x - from.current.x,
      y: from.current.view.y * factor + at.y - from.current.y,
    });
  };
  const up = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    from.current = pointers.current.size ? { view: now.current, ...fingers() } : null;
  };

  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    setChoosing(false);
    if (file) own?.onFile(file);
  };

  if (!mounted) return null;
  return createPortal(
    <div ref={panel} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} data-testid="profileCoverWhole" className="fixed inset-0 z-[100] bg-black outline-none print:hidden">
      <div
        ref={stage}
        className={`absolute inset-0 touch-none select-none ${view.scale > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'}`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onClick={(event) => {
          // A click beside the picture closes it, as in the app's other viewers.
          if (travelled.current > 6 || view.scale > 1 || !stage.current) return;
          const box = stage.current.getBoundingClientRect();
          const fit = Math.min(box.width / cover.width, box.height / cover.height);
          if (Math.abs(event.clientX - box.left - box.width / 2) > (cover.width * fit) / 2 + 8
            || Math.abs(event.clientY - box.top - box.height / 2) > (cover.height * fit) / 2 + 8) onClose();
        }}
        onDoubleClick={(event) => {
          if (view.scale > 1 || !stage.current) { set.current(REST); return; }
          // About the spot that was clicked.
          const box = stage.current.getBoundingClientRect();
          set.current({ scale: 2.5, x: (box.left + box.width / 2 - event.clientX) * 1.5, y: (box.top + box.height / 2 - event.clientY) * 1.5 });
        }}
      >
        {state === 'failed' ? null : (
          <img
            src={cover.url}
            alt={label}
            draggable={false}
            referrerPolicy="no-referrer"
            onLoad={() => setState('ready')}
            onError={() => setState('failed')}
            className="pointer-events-none h-full w-full object-contain"
            style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
          />
        )}
      </div>
      {state === 'ready' ? null : (
        <p role="status" className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center text-[0.9375rem] text-white">
          {state === 'loading' ? 'Opening the picture…' : 'This picture couldn’t be opened. Check your connection.'}
        </p>
      )}
      <button
        type="button"
        onClick={onClose}
        aria-label="Close the picture"
        className="absolute left-3 top-[max(0.75rem,env(safe-area-inset-top))] flex h-11 w-11 items-center justify-center rounded-full border border-white/25 bg-black/50 text-white hover:bg-black/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
      >
        <X aria-hidden="true" className="h-5 w-5" strokeWidth={2.25} />
      </button>
      {own ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] flex justify-center px-4">
          <div className="pointer-events-auto relative flex gap-1 rounded-full border border-white/25 bg-black/60 p-1">
            {choosing ? (
              <div className="absolute bottom-full left-0 mb-2 flex w-56 flex-col rounded-2xl border border-white/25 bg-neutral-900 p-1">
                <button type="button" onClick={() => picker.current?.click()} className={`${button} w-full rounded-xl`}>Choose a picture</button>
                <button type="button" onClick={() => camera.current?.click()} className={`${button} w-full rounded-xl`}>Take a photo</button>
              </div>
            ) : null}
            <button type="button" disabled={busy} onClick={() => (touch ? setChoosing((on) => !on) : picker.current?.click())} aria-expanded={touch ? choosing : undefined} className={button}>
              <Camera aria-hidden="true" className="h-[1.0625rem] w-[1.0625rem]" />Change
            </button>
            <button type="button" disabled={busy} onClick={own.onAdjust} aria-label="Adjust what shows at the top" className={button}>
              <SlidersHorizontal aria-hidden="true" className="h-[1.0625rem] w-[1.0625rem]" />Adjust
            </button>
            <button type="button" disabled={busy} onClick={own.onRemove} className={button}>
              <Trash2 aria-hidden="true" className="h-[1.0625rem] w-[1.0625rem]" />Remove
            </button>
          </div>
          <input ref={picker} type="file" accept="image/*" className="hidden" onChange={pick} aria-hidden="true" tabIndex={-1} data-testid="profileCoverChange" />
          <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={pick} aria-hidden="true" tabIndex={-1} />
        </div>
      ) : null}
    </div>,
    document.body,
  );
}
