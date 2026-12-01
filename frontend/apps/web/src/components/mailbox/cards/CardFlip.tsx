'use client';

// ============================================================
// A card you can turn over: the picture side, and the back laid over it at
// the same size. Turning takes half a second; with Reduce Motion the sides
// swap without turning. Spread, the two sides lie side by side instead (the
// send flow on a wide window), both in sight and nothing to turn.
// ============================================================

import type { ReactNode } from 'react';
import styles from './CardFlip.module.css';

export default function CardFlip({
  front,
  back,
  showBack,
  leaf = null,
  className = '',
  spread = false,
}: {
  front: ReactNode;
  back: ReactNode;
  showBack: boolean;
  /** A long note's first leaf (mail-cards-experience Part 9), lying on the back; it places itself and lifts with this depth. */
  leaf?: ReactNode;
  className?: string;
  /**
   * Both sides at once, side by side (big-screens build): the parent sets the columns (`--flip-cols`), the gap
   * (`--flip-gap`) and how the front lies (`--flip-front`). Both sides are read; there is nothing to turn.
   */
  spread?: boolean;
}) {
  if (spread) {
    return (
      <div className={`${styles.spread} ${className}`} data-testid="cardFlipSpread">
        <div className={styles.front}>{front}</div>
        <div className={styles.back}>{back}{leaf}</div>
      </div>
    );
  }
  return (
    <div className={`[perspective:1600px] ${className}`}>
      <div
        className="relative transition-transform duration-500 ease-out [transform-style:preserve-3d] motion-reduce:transition-none"
        style={{ transform: showBack ? 'rotateY(180deg)' : 'none' }}
      >
        <div className="[backface-visibility:hidden]" aria-hidden={showBack}>{front}</div>
        <div className="absolute inset-0 [backface-visibility:hidden] [transform:rotateY(180deg)]" aria-hidden={!showBack}>{back}</div>
        {leaf}
      </div>
    </div>
  );
}
