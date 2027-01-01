import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Play } from 'lucide-react';
import { lengthText } from './MediaGrid';
import type { MediaItem } from './mediaItems';

/** A video in its bubble: its first frame and length, playing where it is on a tap. It plays from the server and is
 * never saved on this device. One that can't load (offline, or its file is gone) says so over the player, at the
 * player's size, instead of looking playable; reconnecting loads it again. */
export default function ChatVideo({ item, style }: { item: MediaItem; style: CSSProperties }) {
  const video = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!failed) return;
    const retry = () => { setFailed(false); video.current?.load(); };
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [failed]);
  const label = item.name ? `Video: ${item.name}` : 'Video';
  return (
    <div className="relative overflow-hidden rounded-xl bg-black" style={style}>
      <video ref={video} src={item.url} poster={item.stillUrl ?? undefined} controls={started} playsInline preload={item.stillUrl ? 'none' : 'metadata'} aria-label={label}
        onError={() => setFailed(true)} className="block h-full w-full object-contain" />
      {!started && !failed && (
        <button type="button" aria-label={`Play ${label.toLowerCase()}`} onClick={() => { setStarted(true); void video.current?.play().catch(() => {}); }}
          className="absolute inset-0 flex items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-black/55 text-white"><Play className="h-6 w-6 fill-current" aria-hidden /></span>
          {item.durationMs ? <span className="absolute bottom-2 right-2 rounded bg-black/60 px-1.5 text-xs font-medium tabular-nums text-white">{lengthText(item.durationMs)}</span> : null}
        </button>
      )}
      {failed && (
        <span role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/70 p-3 text-center text-xs text-white">
          {navigator.onLine ? 'This video can’t play here.' : 'Video unavailable offline.'}
          <span className="flex gap-3">
            <button type="button" className="underline" onClick={() => { setFailed(false); video.current?.load(); }}>Retry</button>
            {/* A format this browser can't decode still opens in another player. */}
            {navigator.onLine && <a href={item.url} download={item.name || 'video'} className="underline">Download</a>}
          </span>
        </span>
      )}
    </div>
  );
}
