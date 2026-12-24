import { useEffect, useRef, useState } from 'react';

/** Videos play from the server and are never saved on this device. One that
 * can't load (offline, or its file is gone) says so over the player, at the
 * player's size, instead of looking playable; reconnecting loads it again. */
export default function ChatVideo({ url, label }: { url: string; label: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!failed) return;
    const retry = () => { setFailed(false); video.current?.load(); };
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [failed]);
  return (
    <div className="relative" style={{ width: 'min(100%, 280px)' }}>
      <video ref={video} src={url} controls playsInline preload="metadata" aria-label={label} onError={() => setFailed(true)}
        className="block w-full rounded-lg bg-black" style={{ maxHeight: 'min(220px, 56vw)' }} />
      {failed && (
        <span role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-1 rounded-lg bg-black/70 p-3 text-center text-xs text-white">
          {navigator.onLine ? 'Video unavailable.' : 'Video unavailable offline.'}
          <button type="button" className="underline" onClick={() => { setFailed(false); video.current?.load(); }}>Retry</button>
        </span>
      )}
    </div>
  );
}
