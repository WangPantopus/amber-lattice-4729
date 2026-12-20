'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { dispatch as dispatchApi } from '@pantopus/api';
import { requestId } from '@/components/money/money';

export type PickedPhoto = { key: string; file: File; preview: string; id?: string };

/**
 * Photos picked on this device for a request or a job's proof (POST /api/files/upload as `dispatch_photo`). Each has a
 * key of its own (the same file picked twice is two photos), each is uploaded once: its id is kept the moment its
 * upload finishes, so a retry after a failure sends only the ones not yet up. Previews are let go when a photo is
 * removed, when the list is cleared and when the form goes away.
 */
export function usePhotoUploads(max: number) {
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const current = useRef<PickedPhoto[]>([]);
  current.current = photos;
  useEffect(() => () => { current.current.forEach((p) => URL.revokeObjectURL(p.preview)); }, []);

  const add = useCallback((files: FileList | null) => {
    if (!files) return;
    // Copied now: the input is cleared right after this call, which empties its live FileList.
    const picked = [...files].filter((file) => file.type.startsWith('image/'));
    setPhotos((now) => [
      ...now,
      ...picked.slice(0, Math.max(0, max - now.length)).map((file) => ({ key: requestId(), file, preview: URL.createObjectURL(file) })),
    ]);
  }, [max]);

  const remove = useCallback((key: string) => setPhotos((now) => {
    const gone = now.find((p) => p.key === key);
    if (gone) URL.revokeObjectURL(gone.preview);
    return now.filter((p) => p.key !== key);
  }), []);

  /** Uploads the ones not yet up, keeping each id as it lands; answers every id in order. Throws on a failed upload. */
  const upload = useCallback(async (): Promise<string[]> => {
    const ids: string[] = [];
    for (const photo of current.current) {
      if (photo.id) { ids.push(photo.id); continue; }
      const id = (await dispatchApi.uploadPhoto(photo.file)).file.id;
      ids.push(id);
      setPhotos((now) => now.map((p) => (p.key === photo.key ? { ...p, id } : p)));
    }
    return ids;
  }, []);

  const clear = useCallback(() => {
    setPhotos((now) => { now.forEach((p) => URL.revokeObjectURL(p.preview)); return []; });
  }, []);

  return { photos, add, remove, upload, clear };
}
