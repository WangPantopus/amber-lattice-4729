'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { mapsApps, type MapsPlace } from '@/lib/mapsApps';

const WIDTH = 208;
const GAP = 6;
const EDGE = 8;

/** "Open in": Apple Maps or Google Maps, at the button (or the spot on a map) that asked. */
export function MapsMenu({ place, at, onClose }: { place: MapsPlace; at: HTMLElement | { x: number; y: number }; onClose: () => void }) {
  const menu = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<{ top: number; left: number } | null>(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; }, [onClose]);

  useLayoutEffect(() => {
    const box = at instanceof HTMLElement ? at.getBoundingClientRect() : new DOMRect(at.x, at.y, 0, 0);
    const height = menu.current?.offsetHeight ?? 0;
    const below = box.bottom + GAP;
    setSpot({
      top: below + height > window.innerHeight - EDGE ? Math.max(EDGE, box.top - GAP - height) : below,
      left: Math.max(EDGE, Math.min(box.left + box.width / 2 - WIDTH / 2, window.innerWidth - WIDTH - EDGE)),
    });
  }, [at]);

  useEffect(() => {
    if (spot) menu.current?.querySelector('a')?.focus({ preventScroll: true });
  }, [spot]);

  useEffect(() => {
    const back = () => {
      close.current();
      if (at instanceof HTMLElement && at.isConnected) at.focus({ preventScroll: true });
    };
    const keys = (event: KeyboardEvent) => {
      const links = Array.from(menu.current?.querySelectorAll('a') ?? []);
      const now = links.indexOf(document.activeElement as HTMLAnchorElement);
      if (event.key === 'Escape' || event.key === 'Tab') back();
      else if (event.key === 'ArrowDown') links[(now + 1) % links.length]?.focus();
      else if (event.key === 'ArrowUp') links[(now - 1 + links.length) % links.length]?.focus();
      else return;
      // The sheet or the page under the menu keeps its own Escape and arrows for later.
      event.preventDefault();
      event.stopPropagation();
    };
    const moved = () => close.current();
    window.addEventListener('keydown', keys, true);
    window.addEventListener('scroll', moved, true);
    window.addEventListener('resize', moved);
    return () => {
      window.removeEventListener('keydown', keys, true);
      window.removeEventListener('scroll', moved, true);
      window.removeEventListener('resize', moved);
    };
  }, [at]);

  return createPortal(
    // The sheet or panel the button may be in is at z 1000. The clear layer takes the press outside that closes the menu,
    // so the same press doesn't open it again. In React a click here also reaches what the button lies in (a card or a
    // map with a click of its own): it stops here.
    <div className="fixed inset-0 z-[1100]" onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) onClose(); }}>
      <div
        ref={menu}
        role="menu"
        aria-label="Open in"
        data-testid="maps-menu"
        className="fixed rounded-xl border border-app-border bg-app-surface p-1.5 text-left shadow-xl"
        style={{ width: WIDTH, top: spot?.top ?? 0, left: spot?.left ?? 0, visibility: spot ? undefined : 'hidden' }}
      >
        <p className="px-3 pb-1 pt-1.5 text-xs font-medium text-app-text-secondary" aria-hidden>Open in</p>
        {mapsApps(place).map((app) => (
          <a
            key={app.key}
            role="menuitem"
            tabIndex={-1}
            href={app.href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onClose}
            className="flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-app-text outline-none hover:bg-app-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-600"
          >
            {app.label}<span className="sr-only"> (opens in a new tab)</span>
          </a>
        ))}
      </div>
    </div>,
    document.body,
  );
}

/** A button that leads out to a map: it asks which app. */
export default function MapsButton({ place, className, label, onPress, children, ...data }: {
  place: MapsPlace;
  className?: string;
  /** What it is called, where its words alone don't say. */
  label?: string;
  /** Before the question: counts the tap. */
  onPress?: () => void;
  children: ReactNode;
  'data-testid'?: string;
  'data-first'?: boolean;
}) {
  const [at, setAt] = useState<HTMLElement | null>(null);
  return (
    <>
      <button
        type="button"
        className={className}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={!!at}
        {...data}
        onClick={(event) => {
          event.stopPropagation();
          if (!at) onPress?.();
          setAt(at ? null : event.currentTarget);
        }}
      >
        {children}
      </button>
      {at ? <MapsMenu place={place} at={at} onClose={() => setAt(null)} /> : null}
    </>
  );
}
