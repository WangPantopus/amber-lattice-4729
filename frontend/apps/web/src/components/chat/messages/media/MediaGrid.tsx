import { Play } from 'lucide-react';
import ChatPhoto from './ChatPhoto';
import ChatVideo from './ChatVideo';
import type { MediaItem } from './mediaItems';

/** How many show before "+3" stands for the rest. */
const MOST = 4;

/** "0:07", "1:02:30" */
export function lengthText(ms: number): string {
  const total = Math.max(1, Math.round(ms / 1000));
  const [h, m, s] = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60];
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s).padStart(2, '0')}`;
}

/** The box a single photo or video takes: its own shape, within what a bubble holds. */
function boxOf({ width, height }: MediaItem) {
  const ratio = width && height ? Math.min(1.9, Math.max(0.6, width / height)) : 4 / 3;
  const wide = ratio >= 1 ? 280 : Math.round(300 * ratio);
  return { width: wide, maxWidth: '100%', aspectRatio: String(ratio) };
}

/**
 * The photos and videos of a message in one neat group: one keeps its own shape, two sit side by side, three put the
 * first over two, four make a square and more say how many. A tap opens them all full screen, at the one tapped; a
 * video alone plays where it is.
 */
export default function MediaGrid({ items, accountId, roomId, messageId, onOpen }: {
  items: MediaItem[]; accountId?: string | null; roomId: string; messageId: string; onOpen: (index: number) => void;
}) {
  if (items.length === 1 && items[0].kind === 'video') return <ChatVideo item={items[0]} style={boxOf(items[0])} />;
  const shown = items.slice(0, MOST);
  const more = items.length - shown.length;
  const alone = items.length === 1;
  return (
    <div className={alone ? '' : 'grid w-[280px] max-w-full grid-cols-2 gap-0.5 overflow-hidden rounded-xl'} style={alone ? boxOf(items[0]) : undefined}>
      {shown.map((item, index) => (
        <button key={item.key} type="button" onClick={() => onOpen(index)}
          aria-label={`Open ${item.kind === 'video' ? 'video' : 'photo'}${alone ? '' : ` ${index + 1} of ${items.length}`}`}
          className={`relative block h-full w-full overflow-hidden bg-app-surface-sunken focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500 ${alone ? 'rounded-xl' : 'aspect-square'} ${shown.length === 3 && index === 0 ? 'col-span-2 !aspect-[2/1]' : ''}`}>
          {/* A video sent without a still shows its own first frame. */}
          {item.kind === 'video' && !item.stillUrl
            ? <video src={item.url} preload="metadata" muted playsInline tabIndex={-1} aria-hidden className="h-full w-full bg-black object-cover" />
            : <ChatPhoto url={item.stillUrl} accountId={accountId} roomId={roomId} messageId={messageId} alt={item.kind === 'video' ? 'Video' : item.alt} />}
          {item.kind === 'video' && (
            <span className="absolute inset-0 flex items-center justify-center" aria-hidden>
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white"><Play className="h-5 w-5 fill-current" /></span>
              {item.durationMs ? <span className="absolute bottom-1.5 right-1.5 rounded bg-black/60 px-1 text-[11px] font-medium tabular-nums text-white">{lengthText(item.durationMs)}</span> : null}
            </span>
          )}
          {item.liveUrl && <span className="absolute left-1.5 top-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white">LIVE</span>}
          {more > 0 && index === shown.length - 1 && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-xl font-semibold text-white">+{more}</span>
          )}
        </button>
      ))}
    </div>
  );
}
