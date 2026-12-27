'use client';

// "Write it with AI" in the Studio (Pulse, reinvented; founder 2026-11-29: "make sure AI is here to help everywhere in
// the process"). Today's composer has the card (`feed/composer/PostAssist.tsx`, unchanged); with the switch on, + opens
// the Studio, which had none. The same request as today's card (`POST /api/ai/draft/post-suggestion`) with
// `studio: true`: a Moment gets a caption (`postType: "moment"`), a "+ Ask / Kind" post its words and details. Only
// while the person's own Pantopus AI is on (CONTRACT 7d; the server answers `403 PANTOPUS_AI_OFF` too). The words go
// into the Studio's own fields for the person to change; Undo puts them back; Post asks "Post this?" once when Pantopus
// AI wrote parts of what goes out (today's composer's rule). Mirrors iOS `MomentsStudioWriteAI.swift` and Android
// `MomentsStudioWriteAI.kt`.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import * as api from '@pantopus/api';
import type { AIPostSuggestion, AIPostSuggestionRequest } from '@pantopus/types';
import { ALERT_KINDS, type StudioKind } from './postKinds';
import { isSwitchedOff, useRereadSwitch } from '../switchOff';

export type StudioWriteState =
  | { kind: 'idle' }
  | { kind: 'writing' }
  | { kind: 'suggested'; note: string | null }
  | { kind: 'failed'; message: string };

/** The Studio's words and the details "Write it with AI" may fill, and how to set them. */
export interface StudioWriteFields {
  /** The words: a text card's, or the caption (a Moment's, or a post's words). */
  words: string;
  setWords(words: string): void;
  /** How long the words may be here: a caption 100, a post 500, a text card 200. */
  limit: number;
  postKind: StudioKind | null;
  eventStart: string;
  setEventStart(value: string): void;
  eventEnd: string;
  setEventEnd(value: string): void;
  eventVenue: string;
  setEventVenue(value: string): void;
  setLostType(value: 'lost' | 'found'): void;
  setAlertKind(value: string): void;
}

interface Before {
  words: string;
  eventStart: string;
  eventEnd: string;
  eventVenue: string;
}

const MAX_EDGE = 1600;
const FALLBACK = 'Couldn’t write it. Try again, or write it yourself.';
const UNREADABLE = 'Couldn’t read that photo here. Try a JPEG or PNG, or write a few words.';

/**
 * A photo as the suggestion reads it: a JPEG of at most 1600 px, drawn on a canvas, which leaves its EXIF (where and
 * when it was taken) behind. Null when this browser can't decode it (HEIC outside Safari). As today's composer does.
 */
async function suggestionPhoto(file: File): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
  } catch {
    return null;
  }
}

function failureMessage(error: unknown): string {
  // The API client's error carries the server's own words ("Pantopus AI is off for you. Turn it on in Settings.").
  return error instanceof Error && error.message ? error.message : FALLBACK;
}

/**
 * The Studio's "Write it with AI" for the picture or words open now. `key` names that picture: a new one starts afresh.
 */
export function useStudioWrite({
  on,
  key,
  photo,
  audience,
  place,
  fields,
  busy,
}: {
  /** The switch and the person's Pantopus AI are on, and something is open in the Studio. */
  on: boolean;
  key: unknown;
  /** The photo to read, or null (a video or a text card). */
  photo: File | null;
  audience: 'nearby' | 'connections';
  /** The place the words may name: a venue or where it was taken; at home or on a plain street only the town. Never a street address. */
  place: string | null;
  fields: StudioWriteFields;
  busy: boolean;
}) {
  const [state, setState] = useState<StudioWriteState>({ kind: 'idle' });
  const [before, setBefore] = useState<Before | null>(null);
  // The words Pantopus AI put in, and whether it wrote any part of this picture's words (it stays after edits).
  const [wrote, setWrote] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const thenPost = useRef<(() => void) | null>(null);
  const latest = useRef(fields);
  latest.current = fields;
  const round = useRef(0);
  const rereadSwitch = useRereadSwitch();

  useEffect(() => {
    round.current += 1;
    setState({ kind: 'idle' });
    setBefore(null);
    setWrote(null);
    setTouched(false);
    setConfirmed(null);
    setAsking(null);
    thenPost.current = null;
  }, [key]);

  const offered = on && (!!photo || !!fields.words.trim());
  const canUndo = before !== null && wrote !== null && fields.words === wrote;

  const write = useCallback(async () => {
    if (state.kind === 'writing' || busy) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setState({ kind: 'failed', message: 'You’re offline. Try again when you’re back online.' });
      return;
    }
    const f = latest.current;
    // "Try again" right after a suggestion starts over from what the person wrote, not from the suggestion.
    const written = (canUndo && before ? before.words : f.words).trim();
    const request: AIPostSuggestionRequest & { studio: string } = {
      postType: f.postKind ?? 'moment',
      audience,
      studio: 'true',
      ...(written ? { body: written } : {}),
      ...(f.postKind === 'event' && f.eventVenue.trim() ? { eventVenue: f.eventVenue.trim() } : {}),
      ...(place ? { place } : {}),
    };
    if (!photo && !written) {
      setState({ kind: 'failed', message: 'Add a photo or a few words first.' });
      return;
    }
    const mine = round.current;
    setState({ kind: 'writing' });
    const jpeg = photo ? await suggestionPhoto(photo) : null;
    if (photo && !jpeg && !written) {
      setState({ kind: 'failed', message: UNREADABLE });
      return;
    }
    try {
      const response = await api.ai.suggestPost(request as AIPostSuggestionRequest, jpeg ? [jpeg] : []);
      // The person moved on to another picture: these words are not theirs to fill now.
      if (round.current !== mine) return;
      const now = latest.current;
      const keep = canUndo && before ? before : { words: now.words, eventStart: now.eventStart, eventEnd: now.eventEnd, eventVenue: now.eventVenue };
      const words = apply(now, response.suggestion);
      setBefore(keep);
      setWrote(words);
      setTouched(true);
      setState({ kind: 'suggested', note: response.note ?? null });
    } catch (error) {
      if (round.current !== mine) return;
      // The switch is off for this person now (CONTRACT 1): read it again, so the Studio goes back to today's screens.
      if (isSwitchedOff(error)) void rereadSwitch();
      setState({ kind: 'failed', message: failureMessage(error) });
    }
  }, [state.kind, busy, canUndo, before, audience, place, photo, rereadSwitch]);

  const undo = useCallback(() => {
    if (!canUndo || !before) return;
    const f = latest.current;
    f.setWords(before.words);
    if (f.postKind === 'event') {
      f.setEventStart(before.eventStart);
      f.setEventEnd(before.eventEnd);
      f.setEventVenue(before.eventVenue);
    }
    setBefore(null);
    setWrote(null);
    setTouched(false);
    setState({ kind: 'idle' });
  }, [canUndo, before]);

  /** Post: when Pantopus AI wrote parts of what goes out and these words weren't confirmed yet, asks first. */
  const asksFirst = useCallback(
    (post: () => void) => {
      const words = latest.current.words;
      if (!touched || !words.trim() || words === confirmed) return false;
      thenPost.current = post;
      setAsking(words.trim());
      return true;
    },
    [touched, confirmed],
  );

  const confirm = useCallback(() => {
    setConfirmed(latest.current.words);
    setAsking(null);
    const post = thenPost.current;
    thenPost.current = null;
    post?.();
  }, []);

  const keepEditing = useCallback(() => {
    setAsking(null);
    thenPost.current = null;
  }, []);

  return { offered, state, canUndo, write, undo, asking, asksFirst, confirm, keepEditing, audience };
}

/** Puts a suggestion in the Studio's own fields: the words are replaced; a venue or a time already set stays. */
function apply(f: StudioWriteFields, suggestion: AIPostSuggestion): string {
  const words = (suggestion.body || '').trim().slice(0, f.limit);
  if (words) f.setWords(words);
  if (f.postKind === 'event') {
    if (!f.eventStart && suggestion.eventDate) f.setEventStart(suggestion.eventDate);
    if (!f.eventEnd && suggestion.eventEndDate && (!f.eventStart || suggestion.eventEndDate > f.eventStart)) {
      f.setEventEnd(suggestion.eventEndDate);
    }
    if (!f.eventVenue.trim() && suggestion.eventVenue) f.setEventVenue(suggestion.eventVenue.slice(0, 200));
  }
  if (f.postKind === 'lost_found' && (suggestion.lostFoundType === 'lost' || suggestion.lostFoundType === 'found')) {
    f.setLostType(suggestion.lostFoundType);
  }
  if (f.postKind === 'alert' && suggestion.safetyAlertKind && ALERT_KINDS.some(([k]) => k === suggestion.safetyAlertKind)) {
    f.setAlertKind(suggestion.safetyAlertKind);
  }
  return words || f.words;
}

type StudioWrite = ReturnType<typeof useStudioWrite>;

/** The chip under the caption: "Write it with AI", then Try again and Undo, with Pantopus AI's note. */
export function StudioWriteChip({ w, moment }: { w: StudioWrite; moment: boolean }) {
  if (!w.offered) return null;
  const { state } = w;
  const line = state.kind === 'suggested' ? state.note : state.kind === 'failed' ? state.message : null;
  return (
    <div className="st-kind-row st-write-row" role="group" aria-label="Write it with AI">
      <span className="st-write">
        <button
          type="button"
          className="st-write-main"
          data-testid="moments.studio.writeAI"
          disabled={state.kind === 'writing'}
          onClick={() => void w.write()}
          title="Pantopus AI suggests the words from your photo and what you wrote. You check them before posting."
        >
          {state.kind === 'writing' ? <Loader2 size={15} className="st-spin" aria-hidden="true" /> : <Sparkles size={15} aria-hidden="true" />}
          {state.kind === 'writing'
            ? 'Writing…'
            : state.kind === 'idle'
              ? moment
                ? 'Write a caption with AI'
                : 'Write it with AI'
              : 'Try again'}
        </button>
        {state.kind === 'suggested' && w.canUndo && (
          <button type="button" className="st-write-undo" data-testid="moments.studio.writeAI.undo" onClick={w.undo}>
            Undo
          </button>
        )}
      </span>
      {line && (
        <span className="st-write-note" data-testid="moments.studio.writeAI.note" role={state.kind === 'failed' ? 'alert' : undefined}>
          {line}
        </span>
      )}
    </div>
  );
}

/** "Post this?" before words Pantopus AI wrote go out. */
export function StudioPostThis({ w }: { w: StudioWrite }) {
  if (w.asking === null) return null;
  return (
    <div className="st-panel" role="alertdialog" aria-modal="true" aria-labelledby="st-postthis-title" aria-describedby="st-postthis-body">
      <h3 id="st-postthis-title">Post this?</h3>
      <p id="st-postthis-body">
        {w.audience === 'connections'
          ? 'Pantopus AI wrote parts of this. Check that it’s right before your friends see it.'
          : 'Pantopus AI wrote parts of this. Check that it’s right before others see it.'}
      </p>
      <blockquote className="st-write-quote">{w.asking}</blockquote>
      <div className="st-pending-actions">
        <button type="button" className="st-chip" autoFocus onClick={w.keepEditing}>
          Keep editing
        </button>
        <button type="button" className="st-post" data-testid="moments.studio.writeAI.post" onClick={w.confirm}>
          Post
        </button>
      </div>
    </div>
  );
}
