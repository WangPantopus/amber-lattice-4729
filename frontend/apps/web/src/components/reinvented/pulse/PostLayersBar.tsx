'use client';

// The quiet Stamp, Play and Illuminate bar in the Post composer (Pulse, reinvented; founder, 2026-11-29). Shown only
// in the composer the new Pulse's "+" opens, while the switch is on, once the post's first attachment is a photo: each
// button opens the Studio's own tools on that photo (PostLayersEditor, loaded only then). What is placed belongs to
// that photo, so taking it out of the post asks first, and anything else that changes the first attachment drops it.

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { BarChart3, Sparkles, Stamp } from 'lucide-react';
import { canCarryLayers, countWords, type PostLayersDraft, type PostLayersTool } from './postLayers';

const PostLayersEditor = dynamic(() => import('./PostLayersEditor'), { ssr: false });

const BUTTONS: { tool: PostLayersTool; label: string; add: string; Icon: typeof Stamp; one: string; many: string; count: keyof PostLayersDraft['counts'] }[] = [
  { tool: 'stamp', label: 'Stamp', add: 'Add a stamp to the photo', Icon: Stamp, one: 'stamp', many: 'stamps', count: 'stamps' },
  { tool: 'play', label: 'Play', add: 'Add a poll or something else to play to the photo', Icon: BarChart3, one: 'thing to play', many: 'things to play', count: 'play' },
  { tool: 'dots', label: 'Illuminate', add: 'Add dots to the photo (Illuminate)', Icon: Sparkles, one: 'dot', many: 'dots', count: 'dots' },
];

export default function PostLayersBar({
  files,
  value,
  onChange,
  point,
  asking,
  onRemovePhoto,
  onKeepPhoto,
  disabled = false,
}: {
  /** The post's attachments, in order. */
  files: readonly File[];
  value: PostLayersDraft | null;
  onChange(next: PostLayersDraft | null): void;
  /** Where the post will show, when it has a place (the stamps read it). */
  point: { latitude: number; longitude: number } | null;
  /** The person pressed × on the first photo while something is placed on it. */
  asking: boolean;
  onRemovePhoto(): void;
  onKeepPhoto(): void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState<PostLayersTool | null>(null);
  const cover = files[0];
  if (!cover) return null;
  if (!canCarryLayers(cover)) {
    // One quiet line, only where it explains a missing bar: the post starts with a video.
    return cover.type.startsWith('video/') ? (
      <p className="px-4 pb-2 text-xs text-app-muted" data-testid="postLayersBar.videoFirst">
        A stamp, a poll or dots go on a post’s first photo. This post starts with a video.
      </p>
    ) : null;
  }
  const held = value?.cover === cover ? value : null;
  const any = !!held && held.counts.stamps + held.counts.play + held.counts.dots > 0;
  return (
    <div className="px-4 pb-2" data-testid="postLayersBar">
      <p className="text-xs text-app-muted">{files.length > 1 ? 'On the first photo' : 'On the photo'}</p>
      {/* Each button is 44 px tall to the finger, the drawn pill smaller; rows that wrap at phone width never overlap. */}
      <div className="flex flex-wrap items-center gap-x-0.5" role="group" aria-label="Add to the first photo">
        {BUTTONS.map(({ tool, label, add, Icon, one, many, count }) => {
          const n = held?.counts[count] ?? 0;
          return (
            <button
              key={tool}
              type="button"
              disabled={disabled}
              onClick={() => setOpen(tool)}
              aria-label={n ? `${label}: ${countWords(n, one, many)} on the photo. Change` : add}
              className="group inline-flex h-11 items-center disabled:opacity-50"
            >
              <span
                className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition ${
                  n
                    ? 'bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-200'
                    : 'text-app-muted group-hover:bg-surface-muted group-hover:text-app'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden />
                {n ? `${label} · ${n}` : `+ ${label}`}
              </span>
            </button>
          );
        })}
        {any && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange(null)}
            className="ml-auto inline-flex h-11 items-center px-2 text-xs font-medium text-app-muted underline-offset-2 transition hover:text-app hover:underline disabled:opacity-50"
          >
            Remove all
          </button>
        )}
      </div>
      {asking && (
        <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
          <span className="min-w-0 flex-1 basis-48">What you placed is on the first photo. Removing that photo removes it too.</span>
          <button type="button" onClick={onKeepPhoto} className="min-h-11 rounded-lg border border-current/30 px-3 py-1.5 font-semibold">
            Keep the photo
          </button>
          <button type="button" onClick={onRemovePhoto} className="min-h-11 rounded-lg bg-amber-600 px-3 py-1.5 font-semibold text-white dark:bg-amber-500 dark:text-black">
            Remove both
          </button>
        </div>
      )}
      {open && (
        <PostLayersEditor
          file={cover}
          value={held}
          start={open}
          point={point}
          onDone={(next) => {
            setOpen(null);
            onChange(next);
          }}
        />
      )}
    </div>
  );
}
