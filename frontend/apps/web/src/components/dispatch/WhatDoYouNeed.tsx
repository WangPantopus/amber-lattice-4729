'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, ImagePlus, Sparkles, X } from 'lucide-react';
import { dispatch as dispatchApi } from '@pantopus/api';
import { apiError, requestId } from '@/components/money/money';
import { dispatchErrorText, dispatchKeys, dispatchPath } from '@/lib/dispatch';

const MAX_PROMPT = 1000;
const MAX_PHOTOS = 6;

type Photo = { key: string; file: File; preview: string; id?: string };

/**
 * "What do you need?" (Track A spec §4 2A, step 1): the person says it in their own words, with photos if they like;
 * the server drafts it and nothing is sent to anyone until they approve whom it goes to on the next page. Drawn only
 * while dispatch is on for them (the caller checks). On Today it is a card; in Pantopus AI it opens the welcome.
 */
export default function WhatDoYouNeed({ homeId, variant = 'today', onGone }: {
  /** The person's home, when the ask is about it: the server reads its allowed facts (never the street). */
  homeId?: string | null;
  variant?: 'today' | 'assistant';
  /** The server said it isn't on (an older server, or switched off since): the caller stops drawing it. */
  onGone?: () => void;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [prompt, setPrompt] = useState('');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; verify?: boolean } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // The same words and photos sent again (a retry after no answer) are the same draft.
  const sent = useRef<{ key: string; id: string } | null>(null);

  const addPhotos = (files: FileList | null) => {
    if (!files) return;
    const room = MAX_PHOTOS - photos.length;
    const added = [...files].filter((file) => file.type.startsWith('image/')).slice(0, Math.max(0, room))
      .map((file) => ({ key: `${file.name}-${file.size}-${file.lastModified}`, file, preview: URL.createObjectURL(file) }));
    setPhotos((now) => [...now, ...added]);
    setProblem(null);
  };
  const removePhoto = (key: string) => setPhotos((now) => {
    const gone = now.find((p) => p.key === key);
    if (gone) URL.revokeObjectURL(gone.preview);
    return now.filter((p) => p.key !== key);
  });

  const submit = async () => {
    const text = prompt.trim();
    if (text.length < 3 || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      // Each photo is uploaded once, even when the draft is sent again.
      const uploaded: Photo[] = [];
      for (const photo of photos) {
        uploaded.push(photo.id ? photo : { ...photo, id: (await dispatchApi.uploadPhoto(photo.file)).file.id });
      }
      setPhotos(uploaded);
      const ids = uploaded.map((p) => p.id as string);
      const key = JSON.stringify([text, ids, homeId ?? null]);
      if (!sent.current || sent.current.key !== key) sent.current = { key, id: requestId() };
      const answer = await dispatchApi.draft({
        prompt: text,
        ...(homeId ? { home_id: homeId } : {}),
        ...(ids.length ? { photo_file_ids: ids } : {}),
        client_request_id: sent.current.id,
      });
      const id = answer.dispatch?.id;
      if (!id) throw new Error('Something went wrong. Please try again.');
      queryClient.setQueryData(dispatchKeys.one(id), answer);
      router.push(dispatchPath(id));
    } catch (error) {
      const e = apiError(error);
      if (e.status === 404) { onGone?.(); return; }
      setProblem({ text: dispatchErrorText(e.code, e.message), verify: e.code === 'VERIFIED_HOME_REQUIRED' });
      setBusy(false);
    }
  };

  const box = variant === 'today'
    ? 'rounded-2xl border border-app bg-surface p-5 dark:bg-surface-dark'
    : 'w-full max-w-md rounded-xl border border-violet-200 bg-gradient-to-br from-violet-50/80 to-app-surface p-4 text-left dark:border-violet-800 dark:from-violet-950/40';

  return (
    <section data-testid={`dispatch.ask.${variant}`} aria-labelledby={`dispatch-ask-${variant}`} className={box}>
      <h2 id={`dispatch-ask-${variant}`} className="flex items-center gap-2 text-[17px] font-bold leading-6 text-app-text">
        <Sparkles aria-hidden className="h-4 w-4 text-violet-600 dark:text-violet-300" />
        What do you need?
      </h2>
      <p className="mt-1 text-[13px] leading-[18px] text-app-text-secondary">
        Say it in your own words. You choose who hears about it before anything is sent.
      </p>
      <form className="mt-3" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <label htmlFor={`dispatch-ask-input-${variant}`} className="sr-only">What do you need?</label>
        <textarea
          id={`dispatch-ask-input-${variant}`}
          data-testid="dispatch.ask.input"
          value={prompt}
          maxLength={MAX_PROMPT}
          rows={2}
          disabled={busy}
          onChange={(event) => { setPrompt(event.target.value); setProblem(null); }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit(); }
          }}
          placeholder="My gutters are overflowing, I need someone this week"
          className="w-full resize-none rounded-xl border border-app-border bg-app-surface px-3.5 py-2.5 text-base text-app-text placeholder:text-app-text-muted focus:border-violet-400 focus:outline-none focus:ring-2 focus:ring-violet-500/30 disabled:opacity-60 md:text-sm"
        />
        {photos.length > 0 ? (
          <ul className="mt-2 flex gap-2 overflow-x-auto" aria-label="Photos to send">
            {photos.map((photo, index) => (
              <li key={photo.key} className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-app-surface-sunken">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photo.preview} alt={`Photo ${index + 1}`} className="h-full w-full object-cover" />
                {!busy ? (
                  <button type="button" onClick={() => removePhoto(photo.key)} aria-label={`Remove photo ${index + 1}`}
                    className="absolute right-0.5 top-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80">
                    <X aria-hidden className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {problem ? (
          <p role="alert" className="mt-2 text-[13px] text-red-600 dark:text-red-400">
            {problem.text}
            {problem.verify ? <> <Link href="/app/place" className="font-semibold underline">Go to Place</Link></> : null}
          </p>
        ) : null}
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <button type="submit" data-testid="dispatch.ask.submit" disabled={busy || prompt.trim().length < 3}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-primary-600 px-4 text-[15px] font-semibold text-white hover:bg-primary-700 disabled:opacity-50 sm:flex-none">
            {busy ? 'Looking…' : <>Find help <ArrowRight aria-hidden className="h-4 w-4" /></>}
          </button>
          {photos.length < MAX_PHOTOS ? (
            <>
              <button type="button" data-testid="dispatch.ask.photo" disabled={busy} onClick={() => fileInput.current?.click()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-app-border px-3.5 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">
                <ImagePlus aria-hidden className="h-4 w-4" /> Add photos
              </button>
              <input ref={fileInput} type="file" accept="image/*" multiple hidden data-testid="dispatch.ask.photoInput"
                onChange={(event) => { addPhotos(event.target.files); event.target.value = ''; }} />
            </>
          ) : null}
        </div>
      </form>
    </section>
  );
}
