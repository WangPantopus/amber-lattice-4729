'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, Car, ChevronLeft, ChevronRight, House, MapPinOff, SquareDashed, Trash2, UserX, X } from 'lucide-react';
import BottomSheet from '@/components/ui/BottomSheet';
import { confirmStore } from '@/components/ui/confirm-store';
import CoverPhoto from './CoverPhoto';
import { apiError } from '@/components/money/money';
import { Busy, Fact, Problem, primaryButton, quietButton, secondaryButton } from './parts';

export interface PickedPhoto { path: string; url: string }
const NOT_SAVED = "We couldn't save that. The photo is as it was. Please try again.";
const NOT_ADDED = "We couldn't save the new photo. The others stand.";
/** Picked, and only on this device until it was looked at. `path` is a name of its own here. */
type Waiting = PickedPhoto & { file: File };
let names = 0;
const waitingFor = (file: File): Waiting => ({ path: `new-${names += 1}`, url: URL.createObjectURL(file), file });
const letLoose = (list: Waiting[]) => list.forEach((one) => URL.revokeObjectURL(one.url));
/** The second tap of a double tap on "Next photo" isn't one on the button that took its place. */
const READ_MS = 500;
const askToLeave = (description: string, count = 1) => confirmStore.open({ title: count === 1 ? 'Leave this photo out?' : `Leave these ${count} photos out?`, description, confirmLabel: `Leave ${count === 1 ? 'it' : 'them'} out`, cancelLabel: `Keep ${count === 1 ? 'it' : 'them'}`, variant: 'destructive' });
const NOT_SENT = "It hasn't been sent. A photo you just took is nowhere else.";
/** One that is on the server already. */
const SENT = 'It goes out of this list. A photo you just took may be nowhere else.';

/** One photo as large as the window allows, before it goes along with anything: what to look for, and the way to leave it out. */
function LookAtPhoto({ before = null, photos, at, adding, said, onAgain, onAt, onLeaveOut, onCover, onClose }: { /** What became of a photo that was covered. */ said: string; /** The first one couldn't be deleted: once more. */ onAgain: (() => Promise<void>) | null; /** A new picture in place of this photo. */ onCover: (path: string, photo: File) => Promise<void>; photos: PickedPhoto[]; at: number; /** More are on their way up: the list can't be changed yet. */ adding: boolean; onAt: (at: number) => void; onLeaveOut: () => void; onClose: () => void; /** Nothing was sent yet: the way on, once each of them was in front. */ before?: { unseen: string | null; onUse: () => void } | null;
}) {
  const [unseen, setUnseen] = useState('');
  const [covering, setCovering] = useState('');
  const photo = photos[at];
  const which = photos.length > 1 ? `Photo ${at + 1} of ${photos.length}` : 'Your photo';
  const box = useRef<HTMLDivElement>(null);
  const turned = useRef(0);
  const show = (next: number) => { turned.current = performance.now(); onAt(next); };
  const turn = (by: number) => show((at + by + photos.length) % photos.length);
  const leaving = useRef<(() => void) | null>(null);
  const shownPath = photo?.path;
  // The next one starts at the top, however far this one was scrolled.
  useEffect(() => { box.current?.parentElement?.scrollTo({ top: 0 }); }, [shownPath]);
  const goOn = () => {
    if (!before || adding || performance.now() - turned.current < READ_MS) return;
    const next = photos.findIndex((one) => one.path === before.unseen);
    if (next >= 0) show(next); else before.onUse();
  };
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  // Only while this sheet is the one on top; the focus may still be on the sheet itself.
  keys.current = (e) => {
    if (photos.length < 2 || !['ArrowLeft', 'ArrowRight'].includes(e.key) || !Array.from(document.querySelectorAll('[aria-modal="true"]')).pop()?.contains(box.current)) return;
    e.preventDefault();
    turn(e.key === 'ArrowLeft' ? -1 : 1);
  };
  const open = Boolean(photo);
  const covers = open && covering === photo?.path;
  useEffect(() => {
    // The arrows move a box while a part is covered.
    if (!open || covers) return undefined;
    const press = (e: KeyboardEvent) => keys.current(e);
    document.addEventListener('keydown', press);
    return () => document.removeEventListener('keydown', press);
  }, [open, covers]);
  const arrow = 'grid h-12 w-12 flex-none place-items-center rounded-xl border border-app-border-strong bg-app-surface text-app-text hover:bg-app-hover';
  return (
    <BottomSheet open={open} onClose={() => { if (covers) leaving.current?.(); else onClose(); }} title={covers ? 'Cover a part' : before && photos.length > 1 ? 'Check these photos' : 'Check this photo'} overTable tall>
      {photo && covers && <CoverPhoto key={photo.path} url={photo.url} leaving={leaving} onBack={() => setCovering('')} onUse={async (file) => { await onCover(photo.path, file); setCovering(''); }} />}
      {photo && !covers && (
        <div ref={box} className="space-y-4">
          {unseen === photo.path ? <p className="grid min-h-40 place-items-center rounded-2xl bg-app-surface-sunken p-4 text-center text-sm leading-5 text-app-text-strong">This browser can&apos;t show this kind of photo.</p>
            // eslint-disable-next-line @next/next/no-img-element
            : <img src={photo.url} alt={`${which}, in full`} onError={() => setUnseen(photo.path)} className="max-h-[48dvh] w-full rounded-2xl bg-app-surface-sunken object-contain" />}
          {photos.length > 1 && (
            <div className="flex items-center justify-between gap-3"><button type="button" aria-label="Photo before" className={arrow} onClick={() => turn(-1)}><ChevronLeft className="h-5 w-5" aria-hidden /></button>
              <p role="status" className="text-sm font-semibold tabular-nums text-app-text">{which}</p>
              <button type="button" aria-label="Photo after" className={arrow} onClick={() => turn(1)}><ChevronRight className="h-5 w-5" aria-hidden /></button></div>
          )}
          {said && <p role="status" className="rounded-xl bg-app-surface-sunken p-3 text-sm leading-5 text-app-text-strong">{said}{onAgain && <button type="button" className={`${quietButton} -my-2`} disabled={adding} onClick={() => void onAgain()}>Try again</button>}</p>}
          <button type="button" className={secondaryButton} disabled={adding} onClick={() => setCovering(photo.path)}><SquareDashed className="h-4 w-4 flex-none" aria-hidden />Cover a part</button>
          <div className="space-y-2"><p className="text-sm font-semibold leading-5 text-app-text">Make sure it shows</p>
            <ul className="space-y-2"><Fact icon={UserX}>No faces</Fact><Fact icon={Car}>No license plates</Fact><Fact icon={House}>No house numbers or mail</Fact></ul>
            <p className="flex gap-2.5 text-[0.8125rem] leading-5 text-app-text-secondary"><MapPinOff className="mt-0.5 h-4 w-4 flex-none" aria-hidden />We remove the saved location.{before && ' Nothing is sent before you use it.'}</p></div>
          {before ? (
            <><button type="button" className={secondaryButton} onClick={onLeaveOut}><Trash2 className="h-4 w-4 flex-none" aria-hidden />Leave it out</button>
              <div className="sticky -bottom-4 -mx-4 -mb-4 border-t border-app-border bg-app-surface p-4"><button type="button" className={primaryButton} onClick={goOn}>{before.unseen ? 'Next photo' : photos.length === 1 ? 'Use this photo' : `Use these ${photos.length} photos`}</button></div></>
          ) : <div className="grid grid-cols-2 gap-2.5">{/* It keeps the focus while the list is saved. */}<button type="button" className={`${secondaryButton} aria-disabled:opacity-50`} aria-disabled={adding} onClick={() => { if (!adding) onLeaveOut(); }}><Trash2 className="h-4 w-4 flex-none" aria-hidden />Leave it out</button><button type="button" className={secondaryButton} onClick={onClose}>Keep it</button></div>}
        </div>
      )}
    </BottomSheet>
  );
}

/** Photos that are looked at first, each of them, and sent one at a time after that. */
export default function PhotoPicker({ photos, onPhotos, max, send, forget, label, disabled, onBusy }: { /** Has a photo that isn't wanted any more deleted. */ forget: (path: string) => Promise<{ deleting: boolean; in_use?: boolean }>;
  photos: PickedPhoto[]; /** `covered`: the photo whose place a covered one took. A list that is saved at once answers whether it was: until then, and if not, everything here stays as it is. */ onPhotos: (photos: PickedPhoto[], covered?: string) => void | Promise<boolean>; max: number; send: (file: File) => Promise<{ path: string }>; label: string; disabled?: boolean; /** While photos are on their way up. */ onBusy?: (busy: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const row = useRef<HTMLDivElement>(null);
  // By their place on the server: the one looked at, and which comes into view once that is out of the list.
  const [looking, setLooking] = useState<string[]>([]);
  const inView = looking.find((path) => photos.some((photo) => photo.path === path));
  const at = photos.findIndex((photo) => photo.path === inView);
  /** After waiting for something: not when the sheet was closed meanwhile. */
  const lookOn = (paths: string[]) => setLooking((now_) => (now_.length ? paths : now_));
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const [said, setSaid] = useState('');
  const [keptFirst, setKeptFirst] = useState('');
  // Picked and not sent: all of them are looked at first. Those whose sending broke off wait for another try.
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [shown, setShown] = useState('');
  const [seen, setSeen] = useState<string[]>([]);
  const [left, setLeft] = useState<Waiting[]>([]);
  const front = Math.max(0, waiting.findIndex((one) => one.path === shown));
  const frontPath = waiting[front]?.path;
  if (frontPath && !seen.includes(frontPath)) setSeen([...seen, frontPath]);
  /** The first one after this that nobody saw yet, from the start again at the end. */
  const unseen = [...waiting.slice(front + 1), ...waiting.slice(0, front)].find((one) => !seen.includes(one.path))?.path ?? null;
  const mine = useRef<Waiting[]>([]);
  mine.current = [...waiting, ...left];
  useEffect(() => () => letLoose(mine.current), []);
  // As it is now: a photo may have come or gone while another was on its way.
  const now = useRef(photos);
  now.current = photos;
  /** Whether the new list stands. */
  const keep = async (next: PickedPhoto[], covered?: string) => {
    const saved = onPhotos(next, covered);
    if (!saved) return true;
    setSaving(true);
    try { return await saved; } finally { setSaving(false); }
  };
  const letGo = (path: string) => { void forget(path).catch(() => {}); };
  /** Out of the list first. It is deleted some minutes later, and stays if a record names it by then. */
  const drop = async (path: string) => {
    if (saving) return false;
    setProblem('');
    const out = await keep(photos.filter((photo) => photo.path !== path));
    if (out) letGo(path); else setProblem(NOT_SAVED);
    return out;
  };
  /** The first one of a covered photo. Said as it is: without a clear yes nobody is told that it is gone. */
  const deleteFirst = async (path: string) => {
    const { deleting, in_use: used = false } = await forget(path).catch(() => ({ deleting: null, in_use: false }));
    setKeptFirst(deleting === null ? path : '');
    setSaid(deleting ? (used ? 'Covered. The first photo is deleted once this visit no longer uses it.' : 'Covered. The first photo is deleted within an hour.') : deleting === null ? "The covered photo is in. The first one couldn't be deleted yet."
      : "The covered photo is in. The first one can't be deleted from here: it was sent some time ago, or by somebody else.");
  };
  const cover = async (old: string, file: File) => {
    setBusy(true);
    onBusy?.(true);
    setSaid('');
    try {
      const { path } = await send(file).catch((error) => { throw new Error(`${apiError(error).message} The photo is as it was.`); });
      setLooking([old, path]);
      if (!await keep(now.current.map((photo) => (photo.path === old ? { path, url: URL.createObjectURL(file) } : photo)), old)) {
        letGo(path);
        lookOn([old]);
        throw new Error(NOT_SAVED);
      }
      lookOn([path]);
      await deleteFirst(old);
    } finally { setBusy(false); onBusy?.(false); }
  };
  const pick = (files: FileList | null) => {
    const list = Array.from(files ?? []).slice(0, Math.max(0, max - photos.length - left.length)).map(waitingFor);
    if (input.current) input.current.value = '';
    if (!list.length) return;
    setProblem('');
    setSaid('');
    setSeen([]);
    setShown(list[0].path);
    setWaiting(list);
  };
  /** One after the other. What didn't get through stays here, to be tried again. */
  const sendAll = async (list: Waiting[]) => {
    setBusy(true);
    onBusy?.(true);
    setProblem('');
    let next = now.current;
    let rest = list;
    try {
      for (const one of list) {
        const { path } = await send(one.file);
        const more = [...next, { path, url: one.url }];
        if (!await keep(more)) { letGo(path); setProblem(NOT_ADDED); break; }
        next = more;
        rest = rest.slice(1);
      }
    } catch (error) { setProblem(apiError(error).message); }
    setLeft(rest);
    setBusy(false);
    onBusy?.(false);
  };
  const useThem = () => { const list = [...left, ...waiting]; setWaiting([]); setLeft([]); backTo(-1); void sendAll(list); };
  const leaveThemOut = async () => {
    const count = waiting.length;
    if (!await askToLeave(count === 1 ? NOT_SENT : "They haven't been sent. A photo you just took is nowhere else.", count)) return;
    letLoose(waiting);
    setWaiting([]);
    backTo(-1);
  };
  const leaveOneOut = async (one: Waiting) => {
    if (!await askToLeave(NOT_SENT)) return;
    const others = waiting.filter((other) => other.path !== one.path);
    letLoose([one]);
    setShown(others[Math.min(front, others.length - 1)]?.path ?? '');
    setWaiting(others);
    if (!others.length) backTo(-1);
  };
  const coverWaiting = async (path: string, file: File) => {
    const made = waitingFor(file);
    letLoose(waiting.filter((one) => one.path === path));
    setShown(made.path);
    setWaiting(waiting.map((one) => (one.path === path ? made : one)));
    setSaid('Covered.');
  };
  /** The picture that opened the sheet may be gone, or another one is in view by now: back to that one, or to the place for a new one. */
  const backTo = (place: number) => setTimeout(() => (row.current?.querySelector<HTMLElement>(`[data-photo="${place}"]`) ?? row.current?.querySelector<HTMLElement>('[data-add]'))?.focus(), 0);
  const leaveOut = async () => {
    if (!inView || !await askToLeave(SENT)) return;
    const left = photos.filter((photo) => photo.path !== inView);
    const next = left[Math.min(at, left.length - 1)]?.path;
    setSaid('');
    setLooking(next ? [inView, next] : [inView]);
    const out = await drop(inView);
    lookOn(out ? (next ? [next] : []) : [inView]);
    if (!out) setSaid(NOT_SAVED);
    else if (!next) backTo(-1);
  };
  return (
    <div className="space-y-2">
      <div ref={row} className="flex flex-wrap gap-4 pt-2">
        {photos.map((photo, i) => (
          <span key={photo.path} className="relative">
            <button type="button" data-photo={i} aria-label={`Look at photo ${i + 1} of ${photos.length} in full`} disabled={disabled} onClick={() => { setSaid(''); setLooking([photo.path]); }} className="block rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo.url} alt="" className="h-20 w-20 rounded-xl border border-app-border object-cover" /></button>
            <button type="button" aria-label={`Remove photo ${i + 1}`} disabled={disabled || busy || saving} onClick={() => void askToLeave(SENT).then((yes) => { if (yes) void drop(photo.path); })}
              className="absolute -right-3.5 -top-3.5 grid h-11 w-11 place-items-center"><span className="grid h-7 w-7 place-items-center rounded-full border border-app-border bg-app-surface text-app-text shadow-sm"><X className="h-4 w-4" aria-hidden /></span></button>
          </span>
        ))}
        {photos.length + left.length < max && (
          <button data-add type="button" disabled={disabled} aria-disabled={busy || saving || undefined} onClick={() => { if (!busy && !saving) input.current?.click(); }} className="grid h-20 min-w-20 place-items-center gap-1 rounded-xl border border-dashed border-app-border-strong px-3 text-xs font-semibold text-app-text-secondary hover:bg-app-hover disabled:opacity-50 aria-disabled:opacity-50">
            <span className="grid place-items-center gap-1">{busy ? <Busy on>{''}</Busy> : <Camera className="h-5 w-5" aria-hidden />}{busy ? 'Adding' : photos.length ? 'Add more' : label}</span></button>
        )}
      </div>
      <input ref={input} type="file" accept="image/*" multiple className="hidden" tabIndex={-1} aria-hidden onChange={(e) => pick(e.target.files)} />
      <Problem>{problem}</Problem>
      {left.length > 0 && !busy && <div className="flex flex-wrap items-center gap-x-4"><p className="text-sm leading-5 text-app-text-strong">{left.length === 1 ? "1 photo wasn't sent." : `${left.length} photos weren't sent.`}</p><button type="button" className={quietButton} onClick={() => void sendAll(left)}>Try again</button><button type="button" className={quietButton} onClick={() => void askToLeave(left.length === 1 ? NOT_SENT : "They haven't been sent. A photo you just took is nowhere else.", left.length).then((yes) => { if (yes) { letLoose(left); setLeft([]); setProblem(''); } })}>Leave {left.length === 1 ? 'it' : 'them'} out</button></div>}
      <p role="status" className="sr-only">{photos.length ? `${photos.length} ${photos.length === 1 ? 'photo' : 'photos'} in the list.` : ''}</p>
      <LookAtPhoto photos={waiting} at={waiting.length ? front : -1} adding={false} said={said} onAgain={null} before={{ unseen, onUse: useThem }} onAt={(next) => { setSaid(''); setShown(waiting[next].path); }} onLeaveOut={() => void leaveOneOut(waiting[front])} onCover={coverWaiting} onClose={() => void leaveThemOut()} />
      <LookAtPhoto photos={photos} at={at} adding={busy || saving} said={said} onAgain={keptFirst ? () => deleteFirst(keptFirst) : null} onAt={(next) => { setSaid(''); setLooking([photos[next].path]); }} onLeaveOut={() => void leaveOut()} onCover={cover} onClose={() => { setLooking([]); backTo(at); }} />
    </div>
  );
}
