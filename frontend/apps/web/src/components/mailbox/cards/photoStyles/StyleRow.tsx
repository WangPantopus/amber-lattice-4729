'use client';

// The photo-card studio's STYLE row (photo-styles contract, section 4): one row that scrolls sideways, of still
// previews with each one's name under it: Photo only's three frames first, then the styles by family, in the server's
// order. Gilded Word's three words are one tile (its word is picked under the studio's preview). The chosen one is
// ringed, as the studio's chips are.

import { useEffect, useRef, type ReactNode } from 'react';
import type { CardFrame } from '@pantopus/api';
import { styleOf } from './kit';
import type { PhotoStyle } from './types';
import css from './StyleRow.module.css';

export type StylePick = { frame: CardFrame; style: string | null };

const FAMILY_LABEL: Record<string, string> = { More: 'Carols' };

function Tile({ on, label, onPick, testId, children }: { on: boolean; label: string; onPick: () => void; testId: string; children: ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      aria-label={label}
      onClick={onPick}
      data-testid={testId}
      data-on={on || undefined}
      className={css.tile}
    >
      <span className={css.face}>{children}</span>
      <span className={css.name} aria-hidden="true">{label}</span>
    </button>
  );
}

export default function StyleRow({ frames, frameNames, styles, pick, gildedWord, face, onPick }: {
  frames: CardFrame[];
  frameNames: Record<string, string>;
  /** The server's `photo_card.styles`, in its order; ids this build doesn't know are left out. */
  styles: string[];
  pick: StylePick;
  /** Which of Gilded Word's ids its tile stands for (the last one picked). */
  gildedWord: string;
  /** A small still preview of a frame or a style with the chosen photo (the studio draws it: PhotoCardFront). */
  face: (pick: StylePick) => ReactNode;
  onPick: (pick: StylePick) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  // Tiles: the frames, then each family's styles; Gilded Word once, where its first word stands.
  const known = styles.map((id) => styleOf(id)).filter((s): s is PhotoStyle => Boolean(s));
  const groups: { family: string; items: PhotoStyle[] }[] = [];
  for (const s of known) {
    if (s.group === 'gilded' && s.id !== known.find((k) => k.group === 'gilded')?.id) continue;
    const shown = s.group === 'gilded' ? styleOf(gildedWord) ?? s : s;
    const last = groups[groups.length - 1];
    if (last && last.family === s.family) last.items.push(shown); else groups.push({ family: s.family, items: [shown] });
  }
  const chosenStyle = styleOf(pick.style);

  // The chosen tile in view (a draft that comes back with a style far along the row).
  useEffect(() => {
    row.current?.querySelector<HTMLElement>('[data-on]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, []);

  return (
    <div
      ref={row}
      className={css.row}
      role="radiogroup"
      aria-label="Style"
      data-testid="photoCardStyleRow"
    >
      <div className={css.group}>
        <span className={css.family} aria-hidden="true">Photo only</span>
        <div>
          {frames.map((f) => (
            <Tile key={f} on={!pick.style && pick.frame === f} label={frameNames[f] ?? f} onPick={() => onPick({ frame: f, style: null })} testId={`photoCardFrame.${f}`}>
              {face({ frame: f, style: null })}
            </Tile>
          ))}
        </div>
      </div>
      {groups.map((g) => (
        <div key={g.family} className={css.group}>
          <span className={css.family} aria-hidden="true">{FAMILY_LABEL[g.family] ?? g.family}</span>
          <div>
            {g.items.map((s) => {
              const on = s.group === 'gilded' ? chosenStyle?.group === 'gilded' : pick.style === s.id;
              return (
                <Tile key={s.group ?? s.id} on={on} label={s.groupName ?? s.name} onPick={() => onPick({ frame: s.fallback, style: s.id })} testId={`photoCardStyle.${s.group ?? s.id}`}>
                  {face({ frame: s.fallback, style: s.id })}
                </Tile>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
