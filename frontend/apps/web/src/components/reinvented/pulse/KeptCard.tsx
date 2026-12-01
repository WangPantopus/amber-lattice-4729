'use client';

// Someone's kept Moment opened from its pin once it has ended (LEAD-9, 13:28, for the three apps): it is shown as the list's
// row shows it (picture, words, author, "Kept · stays"), from what the map's answer already carries; the live viewer only
// while the Moment is live, since an ended Moment's own read answers 410.

import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import MomentRow from './MomentRow';
import type { ListMoment, Point } from './listApi';

export default function KeptCard({
  moment,
  now,
  onClose,
  onPlace,
  framed = false,
}: {
  moment: ListMoment;
  now: number;
  onClose(): void;
  onPlace(p: Point): void;
  /** Inside the new Pulse's floating window (PHASE-6 O, the web from 1,024 px): no scrim, no keys or focus of its own. */
  framed?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (framed) return undefined;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    box.current?.focus({ preventScroll: true });
    return () => {
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, [framed]);
  useEffect(() => {
    if (framed) return undefined;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, framed]);
  const card = (
      <div
        ref={box}
        className="rp-kept-card"
        role={framed ? 'group' : 'dialog'}
        aria-modal={framed ? undefined : true}
        aria-label={`${moment.author?.name || 'Someone'}’s kept Moment`}
        tabIndex={-1}
      >
        <button type="button" className="rp-kept-close" aria-label="Close" onClick={onClose}>
          <X size={18} aria-hidden />
        </button>
        <div className="rp-post rp-kept">
          <div className="rp-post-status">
            <span className="rp-status" data-tone="kept">
              Kept · stays
            </span>
          </div>
          <MomentRow
            moment={moment}
            look="lead"
            now={now}
            onOpen={() => undefined}
            onPlace={(p) => {
              onClose();
              onPlace(p);
            }}
            kept
            playable
          />
        </div>
      </div>
  );
  return framed ? (
    card
  ) : (
    <div className="rp-atlas-scrim" data-covers-shell="" onClick={(e) => e.target === e.currentTarget && onClose()}>
      {card}
    </div>
  );
}
