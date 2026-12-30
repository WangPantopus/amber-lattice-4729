'use client';

import { useState } from 'react';
import type { crewDays } from '@pantopus/api';
import PhotoPicker, { type PickedPhoto } from './PhotoPicker';
import { Busy, Card, Problem, primaryButton, quietButton, secondaryButton } from './parts';

type Ask = crewDays.CrewDayAsk;
const look = (action: crewDays.CrewDayAction) => (action.style === 'primary' ? primaryButton : action.style === 'secondary' ? secondaryButton : `${quietButton} w-full`);
/** Another day that was asked for and isn't settled: it waits for an answer, or for the bank. */
export const openDateAsk = (asks: Ask[] | null | undefined) => asks?.find((ask) => ask.kind === 'date' && ['open', 'offered', 'moving'].includes(ask.state)) ?? null;
export const openAsk = (asks: Ask[] | null | undefined, kind: Ask['kind']) => asks?.find((ask) => ask.kind === kind && ask.state === 'open') ?? null;

/** How the last one of a kind ended, in the server's words. */
export function AskEnded({ asks }: { asks: Ask[] | null | undefined }) {
  const ended = (asks ?? []).filter((ask) => !['open', 'offered', 'moving'].includes(ask.state) && ask.answer_text);
  if (!ended.length) return null;
  return <ul className="space-y-1">{ended.map((ask) => <li key={ask.id} className="text-sm leading-5 text-app-text-secondary">{ask.answer_text}{ask.kind === 'date' && ask.state === 'answered' && ask.crew_note && <span className="block whitespace-pre-wrap break-words text-app-text-strong">“{ask.crew_note}”</span>}</li>)}</ul>;
}

/** What the crew asked for while it works out a price: one more photo, or the address. Every answer is the household's own tap. */
export function AskedOfHome({ ask, had, busy, problem, onAnswer, onTakeOut, upload, forget }: { ask: Ask; /** The photos the crew has already. */ had: PickedPhoto[]; busy: string; problem: string; onAnswer: (action: string, photos?: string[]) => void; /** A photo the crew had is gone at once, whatever is answered after: what it still has. */ onTakeOut: (left: string[], covered: boolean) => Promise<boolean>; forget: (path: string) => Promise<{ deleting: boolean; in_use?: boolean }>; upload: (file: File) => Promise<{ path: string }> }) {
  const [photos, setPhotos] = useState<PickedPhoto[]>(had);
  const [missing, setMissing] = useState('');
  const [adding, setAdding] = useState(false);
  const fresh = photos.some((photo) => !had.some((one) => one.path === photo.path));
  const press = (key: string) => {
    if (key === 'send_photo') {
      if (!fresh) { setMissing(photos.length >= 3 ? 'Leave one out first, then add the new one.' : 'Add the new photo first.'); return; }
      onAnswer(key, photos.map((photo) => photo.path));
      return;
    }
    onAnswer(key);
  };
  return (
    <Card title={ask.title}><div className="space-y-4">
      {ask.note && <p className="whitespace-pre-wrap break-words text-sm leading-5 text-app-text-strong">“{ask.note}”</p>}
      {ask.text && <p className="text-sm leading-5 text-app-text-secondary">{ask.text}</p>}
      {ask.kind === 'photo' && ask.actions.length > 0 && <PhotoPicker label="Add a photo" max={3} photos={photos} onBusy={setAdding} send={upload} forget={forget} onPhotos={(next, covered) => {
        setMissing('');
        const theirs = (path?: string) => had.some((one) => one.path === path);
        if (had.every((one) => next.some((photo) => photo.path === one.path))) { setPhotos(next); return undefined; }
        // A covered one takes the place of the photo the crew had, at once: nobody has to send it, and the crew isn't left without.
        const instead = theirs(covered) ? next[photos.findIndex((photo) => photo.path === covered)]?.path : undefined;
        return onTakeOut(next.map((photo) => photo.path).filter((path) => theirs(path) || path === instead), Boolean(instead)).then((saved) => { if (saved) setPhotos(next); return saved; });
      }} />}
      {ask.ends_text && <p className="text-[0.8125rem] leading-5 text-app-text-secondary">{ask.ends_text}</p>}
      <Problem>{missing || problem}</Problem>
      {ask.actions.length > 0 && <div className="space-y-2.5">{ask.actions.map((action) => <button key={action.key} type="button" className={look(action)} disabled={Boolean(busy) || (adding && action.key === 'send_photo')} onClick={() => press(action.key)}><Busy on={busy === `ask_${action.key}`}>{action.label}</Busy></button>)}</div>}
    </div></Card>
  );
}
