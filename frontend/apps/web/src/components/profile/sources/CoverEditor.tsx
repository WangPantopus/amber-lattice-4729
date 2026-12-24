/* eslint-disable @next/next/no-img-element */
'use client';

import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';
import { Camera, Image as ImageIcon, ImagePlus } from 'lucide-react';
import * as api from '@pantopus/api';
import type { ProfileCover } from '@pantopus/api';
import { extractApiError } from '@/lib/auth-utils';
import { confirmStore } from '@/components/ui/confirm-store';
import Screen from './Screen';
import { MAX_ZOOM, changeCrop, cropPart, cropShowing, frameShape, partStyle, type CoverCrop } from './cover';

/** As the server keeps it: at most this many pixels on the long side. */
const LONG_SIDE = 2400;
const START: CoverCrop = { zoom: 1, x: 0.5, y: 0.5 };

/** A phone or a tablet: it is touched, and has a camera to take a photo with. */
export function useTouch(): boolean {
  const [touch, setTouch] = useState(false);
  useEffect(() => { setTouch(window.matchMedia?.('(pointer: coarse)').matches ?? false); }, []);
  return touch;
}

type Picture = { url: string; ratio: number; file: File | null };

function open(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => (image.naturalWidth > 0 ? resolve(image) : reject(new Error('empty')));
    image.onerror = () => reject(new Error('unreadable'));
    image.src = url;
  });
}

/** The picture no larger than the server keeps, so a big one from a camera is never refused for its size. */
async function toSend(url: string): Promise<File> {
  const image = await open(url);
  const shrink = Math.min(1, LONG_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * shrink));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * shrink));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('canvas');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, 'image/jpeg', 0.9); });
  if (!blob) throw new Error('encode');
  return new File([blob], 'cover.jpg', { type: 'image/jpeg' });
}

/**
 * "Picture at the top" of your own profile: choose a picture, then drag and enlarge it in a window of the top's own
 * shape, with your portrait where it will stand. `file` is one already chosen; `current` is the picture there now.
 */
export default function CoverEditor({ current, file, top, portrait, name, asks, onClose, onSaved }: {
  current: ProfileCover | null;
  file: File | null;
  /** The top on this page: its width over its height, and how much of its width the mark around the portrait takes. */
  top: { shape: number; mark: number };
  /** The portrait, this many pixels wide. */
  portrait: (size: number) => ReactNode;
  name: string;
  /** Set while the window is open: called when Back would leave it, true when it holds something and is now asking. */
  asks: RefObject<(() => boolean) | null>;
  onClose: () => void;
  onSaved: (cover: ProfileCover) => void;
}) {
  const hintId = useId();
  const picker = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const touch = useTouch();
  const [shape] = useState(() => frameShape(top.shape));
  // The preview's own width, so the portrait covers as much of the picture here as it will on the page.
  // Kept as state: the screen around it is drawn a moment after this window is.
  const [preview, setPreview] = useState<HTMLDivElement | null>(null);
  const [room, setRoom] = useState(358);
  const mark = Math.round(room * top.mark);
  useEffect(() => {
    if (!preview) return undefined;
    setRoom(preview.clientWidth);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => setRoom(preview.clientWidth));
    observer.observe(preview);
    return () => observer.disconnect();
  }, [preview]);
  const [picture, setPicture] = useState<Picture | null>(null);
  const [crop, setCrop] = useState<CoverCrop>(START);
  const opened = useRef<CoverCrop>(START);
  const [reading, setReading] = useState(Boolean(current || file));
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const round = useRef(0);
  const live = useRef(true);

  /** The picture at the top now, placed as it stands there; said once it can't be opened, unless something was said. */
  const there = useRef(current);
  const openCurrent = useCallback((said: string | null = null) => {
    const now = there.current;
    if (!now) { setReading(false); setProblem(said); return; }
    const mine = ++round.current;
    setReading(true);
    open(now.url).then(
      () => {
        if (!live.current || mine !== round.current) return;
        const placed = cropShowing(now, shape);
        opened.current = placed;
        setPicture({ url: now.url, ratio: now.width / now.height, file: null });
        setCrop(placed);
        setReading(false);
        setProblem(said);
      },
      () => {
        if (!live.current || mine !== round.current) return;
        setProblem(said ?? 'Couldn’t open your picture. Check your connection, or choose another one.');
        setReading(false);
      },
    );
  }, [shape]);
  const holds = useRef(false);
  const choose = useCallback((chosen: File) => {
    const mine = ++round.current;
    const url = URL.createObjectURL(chosen);
    setReading(true);
    setProblem(null);
    open(url).then(
      (image) => {
        if (!live.current || mine !== round.current) { URL.revokeObjectURL(url); return; }
        setPicture({ url, ratio: image.naturalWidth / image.naturalHeight, file: chosen });
        setCrop(START);
        setReading(false);
      },
      () => {
        URL.revokeObjectURL(url);
        if (!live.current || mine !== round.current) return;
        const said = 'This picture can’t be opened here. Choose a JPEG or PNG.';
        // The one before it stays: the picture already in the window, or the one at the top now.
        if (holds.current) { setProblem(said); setReading(false); } else openCurrent(said);
      },
    );
  }, [openCurrent]);

  const start = useRef({ current, file });
  useEffect(() => {
    live.current = true;
    if (start.current.file) choose(start.current.file); else openCurrent();
    return () => { live.current = false; };
  }, [choose, openCurrent]);
  useEffect(() => () => { if (picture?.file) URL.revokeObjectURL(picture.url); }, [picture]);

  const holdsWork = Boolean(picture && (picture.file || JSON.stringify(crop) !== JSON.stringify(opened.current)));
  holds.current = Boolean(picture);
  const asking = useRef(false);
  const leaving = useRef(false);
  const close = async () => {
    // Escape reaches this screen too while its own question is open.
    if (saving || asking.current) return;
    if (holdsWork) {
      asking.current = true;
      const leave = await confirmStore.open({
        title: 'Leave without saving your picture?', confirmLabel: 'Leave without saving', cancelLabel: 'Keep changing', variant: 'destructive',
      });
      asking.current = false;
      if (!leave) return;
      leaving.current = true;
    }
    onClose();
  };
  useEffect(() => {
    const mine = () => {
      if (leaving.current || (!saving && !holdsWork)) return false;
      void close();
      return true;
    };
    asks.current = mine;
    return () => { if (asks.current === mine) asks.current = null; };
  });

  const save = async () => {
    if (!picture || saving) return;
    setSaving(true);
    setProblem(null);
    try {
      const frame = cropPart(crop, picture.ratio, shape);
      const { cover } = picture.file ? await api.profilePage.uploadCover(await toSend(picture.url), frame) : await api.profilePage.moveCover(frame);
      // Opened before the page draws it, so the top never shows an empty band.
      if (picture.file) await open(cover.url).catch(() => null);
      leaving.current = true;
      onSaved(cover);
    } catch (err) {
      if (!live.current) return;
      setProblem(extractApiError(err, 'Couldn’t save your picture. Check your connection and try again.'));
      setSaving(false);
    }
  };

  const onPick = (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0];
    event.target.value = '';
    if (chosen) choose(chosen);
  };

  return (
    <Screen
      open
      onClose={() => { void close(); }}
      close="close"
      z="z-[110]"
      title="Picture at the top"
      footer={picture ? (
        <button type="button" onClick={() => { void save(); }} disabled={saving || reading || !holdsWork} className="w-full min-h-[3rem] rounded-xl bg-primary-600 px-4 text-[1.0625rem] font-semibold text-white hover:bg-primary-700 disabled:opacity-60">
          {saving ? 'Saving…' : 'Save'}
        </button>
      ) : undefined}
    >
      <div
        className="px-4 sm:px-6 py-4 flex flex-col gap-4"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const dropped = Array.from(e.dataTransfer.files).find((f) => f.type.startsWith('image/'));
          if (dropped && !saving) choose(dropped);
        }}
      >
        <div ref={setPreview} className="overflow-hidden rounded-[1.25rem] border border-app bg-surface flex flex-col items-center">
          <div className="relative w-full overflow-hidden bg-app-surface-sunken" style={{ aspectRatio: String(shape) }}>
            {picture ? (
              <CropWindow picture={picture} shape={shape} crop={crop} onCrop={setCrop} disabled={saving} hintId={hintId} />
            ) : (
              <button type="button" onClick={() => picker.current?.click()} disabled={reading} className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-app-secondary hover-bg-app focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[color:var(--color-link)]" style={{ paddingBottom: mark / 2 }}>
                <ImageIcon aria-hidden="true" className="h-7 w-7" strokeWidth={1.8} />
                <span className="text-sm font-medium">{reading ? 'Opening the picture…' : 'No picture yet'}</span>
              </button>
            )}
          </div>
          {/* Your portrait where it stands on the page, so nothing you want seen ends up behind it. */}
          <div aria-hidden="true" className="pointer-events-none relative flex items-center justify-center rounded-full bg-surface" style={{ width: mark, height: mark, marginTop: -mark / 2 }}>{portrait(Math.round(mark * 0.6))}</div>
          <p aria-hidden="true" className="-mt-2 px-4 pb-4 text-center text-xl font-bold text-app [overflow-wrap:anywhere]">{name}</p>
        </div>
        {picture ? (
          <div className="flex flex-col gap-1.5">
            <p id={hintId} className="text-sm leading-5 text-app">
              Only this part shows at the top. A tap shows the whole picture, including what you leave out here.
            </p>
            <p className="text-sm leading-5 text-app-secondary">{touch ? 'Drag to move it. Pinch or use the slider to make it larger.' : 'Drag to move it. Scroll or use the slider to make it larger.'}</p>
            <label className="flex items-center gap-3 text-app-secondary">
              <span className="sr-only">How large the picture is</span>
              <ImageIcon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              <input
                type="range" min={1} max={MAX_ZOOM} step={0.01} value={crop.zoom} disabled={saving}
                onChange={(e) => setCrop(changeCrop(crop, picture.ratio, shape, { scale: Number(e.target.value) / crop.zoom }))}
                className="h-11 w-full accent-primary-600"
              />
              <ImageIcon aria-hidden="true" className="h-[1.375rem] w-[1.375rem] shrink-0" />
            </label>
          </div>
        ) : null}
        {problem ? <p role="alert" className="text-[0.875rem] leading-5 text-app-error">{problem}</p> : null}
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => picker.current?.click()}
            disabled={saving || reading}
            className={`min-h-[3rem] flex-1 basis-[12rem] rounded-xl flex items-center justify-center gap-2 px-4 text-[1.0625rem] font-semibold disabled:opacity-60 ${picture ? 'border border-app-strong text-app hover-bg-app' : 'bg-primary-600 text-white hover:bg-primary-700'}`}
          >
            <ImagePlus aria-hidden="true" className="h-5 w-5" />
            {picture ? 'Choose another picture' : 'Choose a picture'}
          </button>
          {touch ? (
            <button
              type="button"
              onClick={() => camera.current?.click()}
              disabled={saving || reading}
              className="min-h-[3rem] flex-1 basis-[10rem] rounded-xl flex items-center justify-center gap-2 border border-app-strong px-4 text-[1.0625rem] font-semibold text-app hover-bg-app disabled:opacity-60"
            >
              <Camera aria-hidden="true" className="h-5 w-5" />
              Take a photo
            </button>
          ) : null}
        </div>
        <input ref={picker} type="file" accept="image/*" className="hidden" onChange={onPick} aria-hidden="true" tabIndex={-1} data-testid="profileCoverFile" />
        <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={onPick} aria-hidden="true" tabIndex={-1} />
        {picture ? null : (
          <p className="text-[0.8125rem] leading-[1.125rem] text-app-secondary">
            Anyone who opens your profile sees it at the top, and a tap shows them the whole picture.
          </p>
        )}
      </div>
    </Screen>
  );
}

/** The picture in the top's window: dragged, pinched, scrolled, or moved with the arrow keys and + and −. */
function CropWindow({ picture, shape, crop, onCrop, disabled, hintId }: {
  picture: Picture; shape: number; crop: CoverCrop; onCrop: (next: CoverCrop) => void; disabled: boolean; hintId: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const from = useRef<{ crop: CoverCrop; spread: number; x: number; y: number } | null>(null);
  const now = useRef(crop);
  now.current = crop;
  const fingers = () => {
    const all = [...pointers.current.values()];
    const x = all.reduce((sum, p) => sum + p.x, 0) / all.length;
    const y = all.reduce((sum, p) => sum + p.y, 0) / all.length;
    return { x, y, spread: all.length > 1 ? Math.hypot(all[0].x - all[1].x, all[0].y - all[1].y) : 0 };
  };
  const begin = () => { from.current = { crop: now.current, ...fingers() }; };
  const down = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    begin();
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId) || !from.current || !box.current) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const rect = box.current.getBoundingClientRect();
    const at = fingers();
    onCrop(changeCrop(from.current.crop, picture.ratio, shape, {
      scale: from.current.spread > 0 && at.spread > 0 ? at.spread / from.current.spread : 1,
      dx: (at.x - from.current.x) / rect.width,
      dy: (at.y - from.current.y) / rect.height,
    }));
  };
  const up = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size) begin(); else from.current = null;
  };
  const change = useRef((next: { scale?: number; dx?: number; dy?: number }) => { void next; });
  change.current = (next) => { if (!disabled) onCrop(changeCrop(now.current, picture.ratio, shape, next)); };
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      change.current({ scale: Math.exp(-event.deltaY / 400) });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, { scale?: number; dx?: number; dy?: number }> = {
      ArrowLeft: { dx: 0.05 }, ArrowRight: { dx: -0.05 }, ArrowUp: { dy: 0.05 }, ArrowDown: { dy: -0.05 },
      '+': { scale: 1.1 }, '=': { scale: 1.1 }, '-': { scale: 1 / 1.1 },
    };
    if (!moves[event.key]) return;
    event.preventDefault();
    change.current(moves[event.key]);
  };
  return (
    <div
      ref={box}
      // A group the arrow keys move, named with what they do.
      role="group"
      tabIndex={0}
      aria-label="Your picture. The arrow keys move it, plus and minus make it larger or smaller."
      aria-describedby={hintId}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onKeyDown={key}
      data-testid="profileCoverCrop"
      className="absolute inset-0 cursor-grab touch-none select-none active:cursor-grabbing focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[color:var(--color-link)]"
    >
      <img src={picture.url} alt="" draggable={false} className="pointer-events-none absolute max-w-none" style={partStyle(cropPart(crop, picture.ratio, shape))} />
    </div>
  );
}
