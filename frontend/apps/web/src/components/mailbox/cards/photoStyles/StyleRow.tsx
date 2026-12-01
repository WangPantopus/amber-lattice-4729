'use client';

// The photo-card studio's STYLE row (photo-styles contract, section 4): one row that scrolls sideways, of still
// previews with each one's name under it: Photo only's three frames first, then the styles by family, in the server's
// order. Gilded Word's three words are one tile (its word is picked under the studio's preview). The chosen one is
// ringed, as the studio's chips are.

import { useEffect, useRef, type ReactNode } from 'react';
import type { CardFrame } from '@pantopus/api';
import PhotoCardFront, { FRAME_NAMES } from '../PhotoCardFront';
import { styleOf } from './kit';
import type { PhotoStyle } from './types';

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
      className="group flex w-[84px] flex-none snap-start flex-col items-center gap-1.5 rounded-xl p-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d8b76f]"
    >
      <span className={`block w-[72px] overflow-hidden rounded-[3px] transition ${on ? 'shadow-[0_0_0_2px_#2a2320,0_0_0_4px_#f6ecd9]' : 'shadow-[0_3px_8px_rgba(0,0,0,0.45)] group-hover:brightness-105'}`}>
        {children}
      </span>
      <span className={`block w-full text-center text-[11px] font-semibold leading-[13px] ${on ? 'text-[#f6ecd9]' : 'text-[#f6ecd9]/70'}`} aria-hidden="true">{label}</span>
    </button>
  );
}

export default function StyleRow({ frames, styles, pick, gildedWord, year, photo, aspect, onPick }: {
  frames: CardFrame[];
  /** The server's `photo_card.styles`, in its order; ids this build doesn't know are left out. */
  styles: string[];
  pick: StylePick;
  /** Which of Gilded Word's ids its tile stands for (the last one picked). */
  gildedWord: string;
  year: number;
  /** The chosen photo, whole (null before one is chosen): each preview shows it in its window. */
  photo: string | null;
  aspect: number;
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

  const face = (front: { frame: CardFrame; style: string | null }) => (
    <PhotoCardFront
      front={{ design: 'studio-row', frame: front.frame, style: front.style, caption: null, aspect, src: photo, small: true, alt: null }}
      year={year}
    />
  );
  const label = 'text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#f6ecd9]/60 pl-1';
  return (
    <div
      ref={row}
      className="-mx-4 mt-2 flex snap-x gap-4 overflow-x-auto px-4 pb-2 [scrollbar-width:thin]"
      role="radiogroup"
      aria-label="Style"
      data-testid="photoCardStyleRow"
    >
      <div className="flex flex-none flex-col gap-1">
        <span className={label} aria-hidden="true">Photo only</span>
        <div className="flex gap-1">
          {frames.map((f) => (
            <Tile key={f} on={!pick.style && pick.frame === f} label={FRAME_NAMES[f] ?? f} onPick={() => onPick({ frame: f, style: null })} testId={`photoCardFrame.${f}`}>
              {face({ frame: f, style: null })}
            </Tile>
          ))}
        </div>
      </div>
      {groups.map((g) => (
        <div key={g.family} className="flex flex-none flex-col gap-1">
          <span className={label} aria-hidden="true">{FAMILY_LABEL[g.family] ?? g.family}</span>
          <div className="flex gap-1">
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
