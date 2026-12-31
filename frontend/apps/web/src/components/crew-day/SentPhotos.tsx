'use client';

import { useRef, useState } from 'react';
import type { crewDays } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { confirmStore } from '@/components/ui/confirm-store';
import { apiError } from '@/components/money/money';
import PhotoPicker, { type PickedPhoto } from './PhotoPicker';
import { Busy, Photos, Problem, crewButton, quietButton } from './parts';

export interface TakeOut {
  /** As the server says it: which photos may go, and which are the only one of their report. */
  out: crewDays.CrewDayPhotoOut;
  /** Resolves once the page shows the report without it. `instead`: the photo that takes its place. */
  take: (path: string, instead?: string) => Promise<void>;
  /** The crew's alone: a report keeps a photo, so its only one goes when another is added. */
  swap?: { send: (file: File) => Promise<{ path: string }>; forget: (path: string) => Promise<{ deleting: boolean; in_use?: boolean }> };
}

/** The photos of a report that was sent. Somebody saw a face too late: where the server says so, one can be taken out. */
export default function SentPhotos({ photos, label, lead = false, takeOut }: { photos: crewDays.CrewDayPhoto[]; label: string; lead?: boolean; takeOut?: TakeOut | null }) {
  const box = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const [swapping, setSwapping] = useState('');
  const [instead, setInstead] = useState<PickedPhoto[]>([]);
  const [sending, setSending] = useState(false);
  if (!takeOut) return <Photos photos={photos} label={label} lead={lead} />;
  const { out, take, swap } = takeOut;
  const onlyOne = photos.some((photo) => out.only.includes(photo.path));
  const old = photos.find((photo) => photo.path === swapping);
  const run = async (path: string, other?: string) => {
    setBusy(path);
    setProblem('');
    try {
      await take(path, other);
      setSwapping('');
      setInstead([]);
      // The button that was tapped is gone with its photo.
      setTimeout(() => box.current?.focus(), 0);
    } catch (error) { setProblem(apiError(error).message); }
    setBusy('');
  };
  const ask = async (path: string) => {
    setProblem('');
    if (out.only.includes(path)) { setInstead([]); setSwapping(path); return; }
    if (await confirmStore.open({ title: 'Take this photo out of the report?', description: swap ? 'You and the household no longer see it, and older links to it stop working. Only Pantopus keeps it.' : 'The household and the crew no longer see it, and older links to it stop working. Pantopus keeps it.', confirmLabel: 'Take it out', cancelLabel: 'Keep it', variant: 'destructive' })) await run(path);
  };
  const close = () => {
    // Added and not used: it goes again.
    if (instead[0] && swap) void swap.forget(instead[0].path).catch(() => {});
    setInstead([]);
    setProblem('');
    setSwapping('');
  };
  return (
    <div ref={box} tabIndex={-1} className="space-y-2 outline-none">
      <Photos photos={photos} label={label} lead={lead} under={(photo, i) => (out.paths.includes(photo.path) && (swap || !out.only.includes(photo.path))
        ? <button type="button" className={`${quietButton} w-full !px-0`} aria-label={`Take out photo ${i + 1}`} disabled={Boolean(busy)} onClick={() => void ask(photo.path)}>{busy === photo.path ? <Busy on>{''}</Busy> : 'Take out'}</button>
        : null)} />
      {!swap && onlyOne && <p className="text-[0.8125rem] leading-5 text-app-text-secondary">A report keeps at least one photo. To take out its only one, ask the crew to put another in its place.</p>}
      {!swapping && <Problem>{problem}</Problem>}
      {swap && (
        <BottomSheet open={Boolean(old)} onClose={close} title="Take out this photo" tall overTable>
          {old && (
            <div className="space-y-4">
              <p className="text-sm leading-5 text-app-text-strong">A report keeps at least one photo. Add the one that takes its place. You and the household no longer see this one, and only Pantopus keeps it.</p>
              <div className="space-y-1.5"><p className="text-sm font-semibold leading-5 text-app-text">Taking out</p><Photos photos={[old]} label="The photo you take out" /></div>
              <div><p className="text-sm font-semibold leading-5 text-app-text">In its place</p><PhotoPicker label="Add the new one" max={1} photos={instead} onPhotos={setInstead} send={swap.send} forget={swap.forget} disabled={Boolean(busy)} onBusy={setSending} /></div>
              <Problem>{problem}</Problem>
              <button type="button" className={crewButton} disabled={Boolean(busy) || sending || !instead[0]} onClick={() => void run(old.path, instead[0]?.path)}><Busy on={Boolean(busy)}>Swap the photo</Busy></button>
            </div>
          )}
        </BottomSheet>
      )}
    </div>
  );
}
