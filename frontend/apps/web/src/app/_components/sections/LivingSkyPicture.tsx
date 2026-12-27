'use client';

// ─────────────────────────────────────────────────────────────────────────────
// The Home & Day sandbox's picture: the Today sky's own scene and painter (components/sky) for the sample home at the
// scrubber's hour. Its own chunk, which HomeDaySandbox loads when the section comes near, so the homepage's first
// scripts never carry the painter.
//
// SkyCanvas keeps the ambient motion at ~30 fps only while the picture is on screen, stops when the tab is hidden,
// and paints still frames with Reduce Motion. The picture is decoration to a screen reader: the reading, the
// scrubber's value and the buttons below it say everything it shows. It tells the sandbox where the house's mailbox,
// door note and bins stand (houseSpots, as Today's buttons use), so the rings sit on them.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useMemo, useRef, useState } from 'react';
import SkyCanvas from '@/components/sky/SkyCanvas';
import { houseSpots } from '@/components/sky/houseSpots';
import { todaySkyScene, type TodaySkyInput } from '@/components/sky/todaySky';
import { todaySkyPainter } from '@/components/sky/todaySkyPainter';
import styles from './homeDay.module.css';

/** Where the house's things stand, in CSS px from the picture's top left. */
export interface LivingSkySpots {
  mail: [number, number];
  note: [number, number];
  /** Null while the bins aren't at the curb. */
  bins: [number, number] | null;
  /** The roof's left edge: the reading stays left of it. */
  left: number;
}

export interface LivingSkyPictureProps {
  input: TodaySkyInput;
  now: number;
  onSpots: (spots: LivingSkySpots | null) => void;
}

export default function LivingSkyPicture({ input, now, onSpots }: LivingSkyPictureProps) {
  const scene = useMemo(() => {
    try {
      return todaySkyScene(input, now);
    } catch {
      // A picture never takes the page down: the plain gradient stays.
      return null;
    }
  }, [input, now]);
  const draw = useMemo(todaySkyPainter, []);

  const box = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => setSize((was) => (was && was.w === el.clientWidth && was.h === el.clientHeight ? was : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const watch = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(read) : null;
    watch?.observe(el);
    return () => watch?.disconnect();
  }, []);

  const spots = useMemo(() => (scene && size && size.w > 0 ? houseSpots(size.w, size.h, scene) : null), [scene, size]);
  useEffect(() => {
    if (!spots || !scene) {
      onSpots(null);
      return;
    }
    onSpots({
      mail: [Math.round(spots.mailbox.centre[0]), Math.round(spots.mailbox.centre[1])],
      note: [Math.round(spots.note[0]), Math.round(spots.note[1])],
      bins: scene.bins.length ? [Math.round(spots.bins[0]), Math.round(spots.bins[1])] : null,
      left: Math.round(spots.left),
    });
  }, [spots, scene, onSpots]);

  // Fades in over the plain gradient (the page's Reduce Motion rule removes the fade).
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div ref={box} aria-hidden="true" style={{ position: 'absolute', inset: 0, opacity: shown ? 1 : 0, transition: 'opacity .4s ease' }}>
      {scene ? (
        <SkyCanvas
          className={styles.canvas}
          label="The sky over a sample home"
          draw={draw}
          options={scene}
          hour={0}
          rise={false}
        />
      ) : null}
    </div>
  );
}
