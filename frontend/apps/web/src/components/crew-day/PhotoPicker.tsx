'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, Car, ChevronLeft, ChevronRight, House, MapPinOff, Trash2, UserX, X } from 'lucide-react';
import BottomSheet from '@/components/ui/BottomSheet';
import { apiError } from '@/components/money/money';
import { Busy, Fact, Problem, secondaryButton } from './parts';

export interface PickedPhoto { path: string; url: string }

/** One photo as large as the window allows, before it goes along with anything: what to look for, and the way to leave it out. */
function LookAtPhoto({ photos, at, adding, onAt, onLeaveOut, onClose }: { photos: PickedPhoto[]; at: number; /** More are on their way up: the list can't be changed yet. */ adding: boolean; onAt: (at: number) => void; onLeaveOut: () => void; onClose: () => void }) {
  const [unseen, setUnseen] = useState('');
  const photo = photos[at];
  const which = photos.length > 1 ? `Photo ${at + 1} of ${photos.length}` : 'Your photo';
  const turn = (by: number) => onAt((at + by + photos.length) % photos.length);
  const box = useRef<HTMLDivElement>(null);
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  // Only while this sheet is the one on top; the focus may still be on the sheet itself.
  keys.current = (e) => {
    if (photos.length < 2 || !['ArrowLeft', 'ArrowRight'].includes(e.key) || !Array.from(document.querySelectorAll('[aria-modal="true"]')).pop()?.contains(box.current)) return;
    e.preventDefault();
    turn(e.key === 'ArrowLeft' ? -1 : 1);
  };
  const open = Boolean(photo);
  useEffect(() => {
    if (!open) return undefined;
    const press = (e: KeyboardEvent) => keys.current(e);
    document.addEventListener('keydown', press);
    return () => document.removeEventListener('keydown', press);
  }, [open]);
  const arrow = 'grid h-12 w-12 flex-none place-items-center rounded-xl border border-app-border-strong bg-app-surface text-app-text hover:bg-app-hover';
  return (
    <BottomSheet open={open} onClose={onClose} title="Check this photo" overTable tall>
      {photo && (
        <div ref={box} className="space-y-4">
          {unseen === photo.path ? <p className="grid min-h-40 place-items-center rounded-2xl bg-app-surface-sunken p-4 text-center text-sm leading-5 text-app-text-strong">This browser can&apos;t show this kind of photo.</p>
            // eslint-disable-next-line @next/next/no-img-element
            : <img src={photo.url} alt={`${which}, in full`} onError={() => setUnseen(photo.path)} className="max-h-[48dvh] w-full rounded-2xl bg-app-surface-sunken object-contain" />}
          {photos.length > 1 && (
            <div className="flex items-center justify-between gap-3"><button type="button" aria-label="Photo before" className={arrow} onClick={() => turn(-1)}><ChevronLeft className="h-5 w-5" aria-hidden /></button>
              <p role="status" className="text-sm font-semibold tabular-nums text-app-text">{which}</p>
              <button type="button" aria-label="Next photo" className={arrow} onClick={() => turn(1)}><ChevronRight className="h-5 w-5" aria-hidden /></button></div>
          )}
          <div className="space-y-2"><p className="text-sm font-semibold leading-5 text-app-text">Make sure it shows</p>
            <ul className="space-y-2"><Fact icon={UserX}>No faces</Fact><Fact icon={Car}>No license plates</Fact><Fact icon={House}>No house numbers or mail</Fact></ul>
            <p className="flex gap-2.5 text-[0.8125rem] leading-5 text-app-text-secondary"><MapPinOff className="mt-0.5 h-4 w-4 flex-none" aria-hidden />We remove the saved location.</p></div>
          <div className="grid grid-cols-2 gap-2.5"><button type="button" className={secondaryButton} disabled={adding} onClick={onLeaveOut}><Trash2 className="h-4 w-4 flex-none" aria-hidden />Leave it out</button><button type="button" className={secondaryButton} onClick={onClose}>Keep it</button></div>
        </div>
      )}
    </BottomSheet>
  );
}

/** Photos sent one at a time as they are picked. */
export default function PhotoPicker({ photos, onPhotos, max, send, label, disabled, onBusy }: {
  photos: PickedPhoto[]; onPhotos: (photos: PickedPhoto[]) => void; max: number; send: (file: File) => Promise<{ path: string }>; label: string; disabled?: boolean; /** While photos are on their way up. */ onBusy?: (busy: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const row = useRef<HTMLDivElement>(null);
  // By its place on the server: the list may change while one is looked at.
  const [looking, setLooking] = useState<string | null>(null);
  const at = photos.findIndex((photo) => photo.path === looking);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    onBusy?.(true);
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
    onBusy?.(false);
    if (input.current) input.current.value = '';
  };
  /** The picture that opened the sheet may be gone, or another one is in view by now: back to that one, or to the place for a new one. */
  const backTo = (place: number) => setTimeout(() => (row.current?.querySelector<HTMLElement>(`[data-photo="${place}"]`) ?? row.current?.querySelector<HTMLElement>('[data-add]'))?.focus(), 0);
  const leaveOut = () => {
    const left = photos.filter((photo) => photo.path !== looking);
    onPhotos(left);
    setLooking(left[Math.min(at, left.length - 1)]?.path ?? null);
    if (!left.length) backTo(-1);
  };
  return (
    <div className="space-y-2">
      <div ref={row} className="flex flex-wrap gap-4 pt-2">
        {photos.map((photo, i) => (
          <span key={photo.path} className="relative">
            <button type="button" data-photo={i} aria-label={`Look at photo ${i + 1} of ${photos.length} in full`} disabled={disabled} onClick={() => setLooking(photo.path)} className="block rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo.url} alt="" className="h-20 w-20 rounded-xl border border-app-border object-cover" /></button>
            <button type="button" aria-label={`Remove photo ${i + 1}`} disabled={disabled || busy} onClick={() => onPhotos(photos.filter((p) => p.path !== photo.path))}
              className="absolute -right-3.5 -top-3.5 grid h-11 w-11 place-items-center"><span className="grid h-7 w-7 place-items-center rounded-full border border-app-border bg-app-surface text-app-text shadow-sm"><X className="h-4 w-4" aria-hidden /></span></button>
          </span>
        ))}
        {photos.length < max && (
          <button data-add type="button" disabled={disabled || busy} onClick={() => input.current?.click()} className="grid h-20 min-w-20 place-items-center gap-1 rounded-xl border border-dashed border-app-border-strong px-3 text-xs font-semibold text-app-text-secondary hover:bg-app-hover disabled:opacity-50">
            <span className="grid place-items-center gap-1">{busy ? <Busy on>{''}</Busy> : <Camera className="h-5 w-5" aria-hidden />}{busy ? 'Adding' : photos.length ? 'Add more' : label}</span></button>
        )}
      </div>
      <input ref={input} type="file" accept="image/*" multiple className="hidden" tabIndex={-1} aria-hidden onChange={(e) => void add(e.target.files)} />
      <Problem>{problem}</Problem>
      <LookAtPhoto photos={photos} at={at} adding={busy} onAt={(next) => setLooking(photos[next].path)} onLeaveOut={leaveOut} onClose={() => { setLooking(null); backTo(at); }} />
    </div>
  );
}
