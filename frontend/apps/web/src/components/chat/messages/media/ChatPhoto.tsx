import { ImageOff } from 'lucide-react';
import { useChatMedia } from '@/hooks/useChatMedia';

/** A photo, or a video's first frame, filling the box it is given. */
export default function ChatPhoto({ url, accountId, roomId, messageId, alt }: { url: string | null; accountId?: string | null; roomId: string; messageId: string; alt: string }) {
  const media = useChatMedia(url, accountId, roomId, messageId);
  if (!url) return <span className="block h-full w-full bg-neutral-800" />;
  if (!media.url) {
    return (
      <span role="status" className={`flex h-full w-full items-center justify-center p-3 text-center text-xs text-app-text-secondary ${media.loading ? 'animate-pulse' : ''}`}>
        {media.loading ? <span className="sr-only">Loading photo…</span> : <><ImageOff className="mr-1.5 h-4 w-4 shrink-0" aria-hidden />Photo unavailable. Open to retry.</>}
      </span>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element -- a private file read with the person's sign-in, as a blob
  return <img src={media.url} onError={media.rejectMedia} alt={alt} className="h-full w-full object-cover" loading="lazy" decoding="async" />;
}
