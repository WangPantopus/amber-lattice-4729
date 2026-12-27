'use client';

import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Download, Share2, X, ZoomIn, ZoomOut } from 'lucide-react';
import LivePhotoTile from '@/components/feed/LivePhotoTile';
import { toast } from '@/components/ui/toast-store';
import { useChatMedia } from '@/hooks/useChatMedia';
import { useDialogFocusTrap } from '@/lib/useDialogFocusTrap';
import type { MediaItem } from './mediaItems';

export interface MediaSource { accountId?: string | null; roomId: string; messageId: string }

const MAX_ZOOM = 5;
const SWIPE_PX = 60;
const between = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

interface View { zoom: number; x: number; y: number }
const WHOLE: View = { zoom: 1, x: 0, y: 0 };

/** One photo: a pinch, the wheel, a double tap or the buttons zoom it; zoomed, a drag moves it. */
function ZoomedPhoto({ item, source, view, setView, onSwipe, onFile }: {
  item: MediaItem; source: MediaSource; view: View; setView: (next: (now: View) => View) => void; onSwipe: (by: 1 | -1) => void; onFile: (url: string | null) => void;
}) {
  const media = useChatMedia(item.url, source.accountId, source.roomId, source.messageId);
  const small = useChatMedia(media.url ? null : item.stillUrl, source.accountId, source.roomId, source.messageId);
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const start = useRef<{ x: number; y: number; apart: number; view: View } | null>(null);
  const [drag, setDrag] = useState(0);
  useEffect(() => { onFile(media.url ?? null); }, [media.url, onFile]);

  const middle = () => {
    const at = [...fingers.current.values()];
    return { x: at.reduce((sum, one) => sum + one.x, 0) / at.length, y: at.reduce((sum, one) => sum + one.y, 0) / at.length,
      apart: at.length > 1 ? Math.hypot(at[0].x - at[1].x, at[0].y - at[1].y) : 0 };
  };
  const down = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    start.current = { ...middle(), view };
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (!fingers.current.has(event.pointerId) || !start.current) return;
    fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const now = middle();
    const from = start.current;
    if (fingers.current.size > 1 && from.apart) {
      setView(() => ({ zoom: between(from.view.zoom * (now.apart / from.apart), 1, MAX_ZOOM), x: from.view.x + now.x - from.x, y: from.view.y + now.y - from.y }));
    } else if (from.view.zoom > 1) setView((at) => ({ ...at, x: from.view.x + now.x - from.x, y: from.view.y + now.y - from.y }));
    else setDrag(now.x - from.x);
  };
  const up = (event: PointerEvent<HTMLDivElement>) => {
    fingers.current.delete(event.pointerId);
    if (view.zoom <= 1) {
      setView(() => WHOLE);
      if (Math.abs(drag) > SWIPE_PX) onSwipe(drag < 0 ? 1 : -1);
    }
    setDrag(0);
    start.current = fingers.current.size ? { ...middle(), view } : null;
  };
  const shown = media.url || small.url;
  if (!shown) {
    return (
      <p role="status" className="text-sm text-white/80">{media.loading ? 'Loading photo…' : <>This photo is unavailable. <button type="button" className="underline" onClick={media.retry}>Retry</button></>}</p>
    );
  }
  return (
    <div className="flex h-full w-full touch-none select-none items-center justify-center overflow-hidden" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      onDoubleClick={() => setView((now) => (now.zoom > 1 ? WHOLE : { zoom: 2.5, x: 0, y: 0 }))}
      onWheel={(event) => setView((now) => { const zoom = between(now.zoom * (event.deltaY < 0 ? 1.15 : 1 / 1.15), 1, MAX_ZOOM); return zoom === 1 ? WHOLE : { ...now, zoom }; })}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a private file read with the person's sign-in, as a blob */}
      <img src={shown} onError={media.url ? media.rejectMedia : undefined} alt={item.alt} draggable={false} className="max-h-full max-w-full object-contain"
        style={{ transform: `translate(${view.x + drag}px, ${view.y}px) scale(${view.zoom})`, cursor: view.zoom > 1 ? 'grab' : 'zoom-in' }} />
    </div>
  );
}

/** A message's photos and videos full screen: swipe or arrows between them, zoom, save, share. */
export default function MediaViewer({ items, startAt, accountId, roomId, messageId, onClose }: MediaSource & { items: MediaItem[]; startAt: number; onClose: () => void }) {
  const [at, setAt] = useState(startAt);
  const [view, setView] = useState<View>(WHOLE);
  const [file, setFile] = useState<string | null>(null);
  const trap = useDialogFocusTrap<HTMLDivElement>(onClose);
  const item = items[Math.min(at, items.length - 1)];
  const source = { accountId, roomId, messageId };
  const go = useCallback((by: number) => {
    setAt((now) => between(now + by, 0, items.length - 1));
    setView(WHOLE);
    setFile(null);
  }, [items.length]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'ArrowRight') go(1); else if (event.key === 'ArrowLeft') go(-1); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go]);

  const name = item.name || (item.kind === 'video' ? 'video.mp4' : 'photo.jpg');
  const isPhoto = item.kind === 'photo';
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const share = async () => {
    try {
      const bytes = await (await fetch(file || item.url, { credentials: 'same-origin' })).blob();
      const picture = new File([bytes], name, { type: bytes.type });
      if (!navigator.canShare?.({ files: [picture] })) throw new Error('unsupported');
      await navigator.share({ files: [picture] });
    } catch (error) {
      if ((error as Error).name !== 'AbortError') toast.error("This can’t be shared from here. Save it, then share it.");
    }
  };
  const button = 'flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-white';
  // Rendered into document.body, over the app's header and sidebar.
  return createPortal(
    <div ref={trap} role="dialog" aria-modal="true" aria-label={isPhoto ? 'Photo' : 'Video'} tabIndex={-1} className="fixed inset-0 z-[100] flex flex-col bg-black focus:outline-none" data-testid="chat-media-viewer">
      <div className="flex items-center gap-2 px-3 py-3 text-white">
        <p className="min-w-0 flex-1 truncate pl-1 text-sm" aria-live="polite">{items.length > 1 ? `${at + 1} of ${items.length}` : item.name || ''}</p>
        {isPhoto && !item.liveUrl && <>
          <button type="button" aria-label="Zoom out" disabled={view.zoom <= 1} className={`${button} hidden sm:flex`} onClick={() => setView((now) => (now.zoom <= 1.5 ? WHOLE : { ...now, zoom: now.zoom / 1.5 }))}><ZoomOut className="h-5 w-5" aria-hidden /></button>
          <button type="button" aria-label="Zoom in" disabled={view.zoom >= MAX_ZOOM} className={`${button} hidden sm:flex`} onClick={() => setView((now) => ({ ...now, zoom: Math.min(MAX_ZOOM, now.zoom * 1.5) }))}><ZoomIn className="h-5 w-5" aria-hidden /></button>
        </>}
        <a href={file || item.url} download={name} aria-label="Save" className={button}><Download className="h-5 w-5" aria-hidden /></a>
        {canShare && <button type="button" aria-label="Share" className={button} onClick={() => { void share(); }}><Share2 className="h-5 w-5" aria-hidden /></button>}
        <button type="button" aria-label="Close" className={button} onClick={onClose}><X className="h-5 w-5" aria-hidden /></button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center pb-[env(safe-area-inset-bottom)]">
        {!isPhoto ? (
          <video key={item.key} src={item.url} poster={item.stillUrl ?? undefined} controls autoPlay playsInline className="max-h-full max-w-full" aria-label={item.name || 'Video'} />
        ) : item.liveUrl ? (
          <LivePhotoTile key={item.key} stillUrl={item.url} videoUrl={item.liveUrl} privateMedia fit="contain" showsReplayPill showsDot={false} className="h-full w-full" />
        ) : <ZoomedPhoto key={item.key} item={item} source={source} view={view} setView={setView} onSwipe={go} onFile={setFile} />}
        {items.length > 1 && <>
          <button type="button" aria-label="Previous" disabled={at === 0} onClick={() => go(-1)} className={`${button} absolute left-3 top-1/2 -translate-y-1/2 disabled:invisible`}><ChevronLeft className="h-6 w-6" aria-hidden /></button>
          <button type="button" aria-label="Next" disabled={at === items.length - 1} onClick={() => go(1)} className={`${button} absolute right-3 top-1/2 -translate-y-1/2 disabled:invisible`}><ChevronRight className="h-6 w-6" aria-hidden /></button>
        </>}
      </div>
    </div>,
    document.body,
  );
}
