'use client';

import { useRef, useState } from 'react';
import { Camera, X } from 'lucide-react';
import { apiError } from '@/components/money/money';
import { Busy, Problem } from './parts';

export interface PickedPhoto { path: string; url: string }

/** Photos sent one at a time as they are picked. */
export default function PhotoPicker({ photos, onPhotos, max, send, label, disabled }: {
  photos: PickedPhoto[]; onPhotos: (photos: PickedPhoto[]) => void; max: number; send: (file: File) => Promise<{ path: string }>; label: string; disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    setProblem('');
    let next = photos;
    try {
      for (const file of Array.from(files).slice(0, max - photos.length)) {
        const { path } = await send(file);
        next = [...next, { path, url: URL.createObjectURL(file) }];
        onPhotos(next);
      }
    } catch (error) { setProblem(apiError(error).message); }
    setBusy(false);
    if (input.current) input.current.value = '';
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-4 pt-2">
        {photos.map((photo, i) => (
          <span key={photo.path} className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photo.url} alt={`${label} ${i + 1}`} className="h-20 w-20 rounded-xl border border-app-border object-cover" />
            <button type="button" aria-label={`Remove photo ${i + 1}`} disabled={disabled || busy} onClick={() => onPhotos(photos.filter((p) => p.path !== photo.path))}
              className="absolute -right-3.5 -top-3.5 grid h-11 w-11 place-items-center"><span className="grid h-7 w-7 place-items-center rounded-full border border-app-border bg-app-surface text-app-text shadow-sm"><X className="h-4 w-4" aria-hidden /></span></button>
          </span>
        ))}
        {photos.length < max && (
          <button type="button" disabled={disabled || busy} onClick={() => input.current?.click()} className="grid h-20 min-w-20 place-items-center gap-1 rounded-xl border border-dashed border-app-border-strong px-3 text-xs font-semibold text-app-text-secondary hover:bg-app-hover disabled:opacity-50">
            <span className="grid place-items-center gap-1">{busy ? <Busy on>{''}</Busy> : <Camera className="h-5 w-5" aria-hidden />}{busy ? 'Adding' : photos.length ? 'Add more' : label}</span></button>
        )}
      </div>
      <input ref={input} type="file" accept="image/*" multiple className="hidden" tabIndex={-1} aria-hidden onChange={(e) => void add(e.target.files)} />
      <Problem>{problem}</Problem>
    </div>
  );
}
