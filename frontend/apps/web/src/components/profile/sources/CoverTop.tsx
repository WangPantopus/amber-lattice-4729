/* eslint-disable @next/next/no-img-element */
'use client';

import { useLayoutEffect, useRef, useState, useEffect } from 'react';
import { Camera } from 'lucide-react';
import type { ProfileCover } from '@pantopus/api';
import { partHolding, partStyle } from './cover';

const useLayout = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/**
 * The person's own picture across the top of their profile. The server draws it around the middle of the chosen part;
 * once the page knows the top's shape it shows exactly the smallest part of that shape which holds the chosen one.
 */
export function CoverPicture({ cover, onFail }: { cover: ProfileCover; onFail: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const [shape, setShape] = useState<number | null>(null);
  useLayout(() => {
    const el = box.current;
    if (!el) return undefined;
    const measure = () => { if (el.clientHeight > 0) setShape(el.clientWidth / el.clientHeight); };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // A picture that failed before this page was listening says nothing later.
  const failed = useRef(onFail);
  failed.current = onFail;
  useEffect(() => { if (image.current?.complete && image.current.naturalWidth === 0) failed.current(); }, [cover.url]);
  const { frame } = cover;
  return (
    <div ref={box} className="absolute inset-0 overflow-hidden bg-app-surface-sunken" data-testid="profileCover">
      <img
        ref={image}
        src={cover.url}
        alt=""
        aria-hidden="true"
        referrerPolicy="no-referrer"
        onError={onFail}
        className={shape ? 'absolute max-w-none' : 'absolute inset-0 h-full w-full object-cover'}
        style={shape ? partStyle(partHolding(cover, shape))
          : { objectPosition: `${(frame.x + frame.width / 2) * 100}% ${(frame.y + frame.height / 2) * 100}%` }}
      />
    </div>
  );
}

/**
 * The whole top is one button: it opens the picture there, or, on your own page without one, setting it up. On your own
 * page a camera in the corner says so.
 */
export function CoverDoor({ label, add, camera, onOpen }: { label: string; add: boolean; camera: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={label}
      title={label}
      data-testid={add ? 'profileCoverAdd' : 'profileCoverOpen'}
      // The focus line is light with a dark edge: it lies on any sky and any picture.
      className="group print:hidden absolute inset-0 flex items-end justify-end p-2.5 outline-none focus-visible:shadow-[inset_0_0_0_3px_#fff,inset_0_0_0_5px_#111827]"
    >
      {camera ? (
        <span className="flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-black/50 text-white transition group-hover:bg-black/70">
          <Camera aria-hidden="true" className="h-[1.125rem] w-[1.125rem]" strokeWidth={2} />
        </span>
      ) : null}
    </button>
  );
}

/** The same way in on your own page with no city and no picture, where nothing is drawn at the top. */
export function CoverStart({ label, onOpen }: { label: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={label}
      data-testid="profileCoverAdd"
      className="print:hidden absolute right-2 top-3 z-10 flex w-[4.5rem] flex-col items-center gap-1 rounded-xl p-1.5 text-app-secondary hover-bg-app focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--color-link)] lg:top-12"
    >
      <span className="flex h-9 w-9 items-center justify-center rounded-full border border-app-strong bg-surface text-app">
        <Camera aria-hidden="true" className="h-[1.125rem] w-[1.125rem]" strokeWidth={2} />
      </span>
      <span className="text-[0.6875rem] font-semibold leading-[0.875rem]">Add a picture</span>
    </button>
  );
}
