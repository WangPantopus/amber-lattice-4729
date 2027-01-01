'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { type crewDays, onTokenChange } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { confirmStore, type ConfirmOptions } from '@/components/ui/confirm-store';
import { apiError } from '@/components/money/money';
import { askingAs, isPerson, personOf } from './lostTap';
import PhotoPicker, { type PickedPhoto } from './PhotoPicker';
import { Busy, Photos, Problem, crewButton, quietButton } from './parts';

export interface TakeOut {
  /** As the server says it: which photos may go, and which are the only one of their report. */
  out: crewDays.CrewDayPhotoOut;
  id: string;
  read: () => Promise<crewDays.CrewDayHomePage | crewDays.AdminCrewDayVisit | undefined>;
  reload: () => void;
  /** Apply the result only while this same report is on screen. */
  take: (path: string, instead?: string) => Promise<() => void>;
  /** The crew's alone: a report keeps a photo, so its only one goes when another is added. */
  swap?: { send: (file: File, purpose: 'done' | 'answer') => Promise<{ path: string }>; forget: (path: string) => Promise<{ deleting: boolean; in_use?: boolean }> };
}

type Report = { photos: crewDays.CrewDayPhoto[]; label: string; lead?: boolean; returning?: boolean };
const paths = (list: string[]) => Array.isArray(list) && list.every((p) => typeof p === 'string' && p && p === p.trim()) && new Set(list).size === list.length;

// Unreadable photos can be named by the server without a signed image. A single named path must be marked
// as the last one. With more paths, the server also checks for a readable survivor on the same report.
function permission(photos: Report['photos'], out?: crewDays.CrewDayPhotoOut | null) {
  if (!Array.isArray(photos)) return null;
  const shown = photos.map((photo) => photo?.path);
  if (!shown.length || !paths(shown) || !out || !paths(out.paths) || !paths(out.only) ||
    !shown.every((path) => out.paths.includes(path)) || !out.only.every((path) => out.paths.includes(path)) ||
    (out.paths.length === 1 && !out.only.includes(shown[0]))) return null;
  return JSON.stringify([shown, out.paths, out.only]);
}

export default function SentPhotos({ takeOut, ...report }: Report & { takeOut?: TakeOut | null }) {
  const allowed = permission(report.photos, takeOut?.out);
  if (!takeOut?.id || !allowed) return <Photos photos={report.photos} label={report.label} lead={report.lead} />;
  const key = JSON.stringify([takeOut.id, report.returning, Boolean(takeOut.swap), allowed]);
  return <EditablePhotos key={key} {...report} takeOut={takeOut} allowed={allowed} />;
}

function EditablePhotos({ photos, label, lead, returning, takeOut, allowed }: Report & { takeOut: TakeOut; allowed: string }) {
  const [actor] = useState(() => personOf(null));
  const active = useRef(false);
  const prompt = useRef<ConfirmOptions | null>(null);
  const [changed, setChanged] = useState(false);
  useLayoutEffect(() => {
    active.current = true;
    // The confirmation lives outside the report. Never close a newer question from another screen.
    const retire = () => {
      active.current = false;
      if (prompt.current && confirmStore.getSnapshot()?.options === prompt.current) confirmStore.close(false);
      prompt.current = null;
    };
    const check = () => { if (!isPerson(null, actor)) { retire(); setChanged(true); } };
    const unsubscribe = onTokenChange(check);
    window.addEventListener('storage', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      retire();
      unsubscribe();
      window.removeEventListener('storage', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [actor]);
  const current = () => active.current && isPerson(null, actor);
  const ours = <T,>(ask: () => Promise<T>) => askingAs(current)(ask);
  const box = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const [swapping, setSwapping] = useState('');
  const [instead, setInstead] = useState<PickedPhoto[]>([]);
  const [sending, setSending] = useState(false);
  const pending = useRef(false);
  // The server can find a listed sibling unreadable. This component is scoped to the actor, visit, report and permissions.
  const [lastReadable, setLastReadable] = useState<Set<string>>(() => new Set());
  if (changed || !actor) return <Problem>Sign-in changed. Reload this page to see the report.</Problem>;
  const { out, take, swap } = takeOut;
  const needsPhoto = (path: string) => out.only.includes(path) || lastReadable.has(path);
  const onlyOne = photos.some((photo) => needsPhoto(photo.path));
  const sameReport = async () => {
    const fresh = await ours(takeOut.read);
    const back = fresh && ('day' in fresh ? fresh.problem : fresh.case)?.return;
    const report = returning ? back?.status === 'reported' && back.photos : fresh?.photos;
    return fresh && fresh.id === takeOut.id && report && permission(report, fresh.photo_out) === allowed;
  };
  const old = photos.find((photo) => photo.path === swapping);
  const validSwap = (path?: string) => swap && old && instead.length === 1 && path && path === instead[0].path && paths([path]) && !out.paths.includes(path);
  const run = async (path: string, other?: string) => {
    if (pending.current || !current() || !out.paths.includes(path) || !photos.some((p) => p.path === path)) return;
    if (needsPhoto(path) ? !other || !validSwap(other) || old?.path !== path : other !== undefined) return;
    pending.current = true;
    setBusy(path);
    setProblem('');
    try {
      if (!await sameReport()) {
        setInstead([]);
        setSwapping('');
        setProblem('The report changed. Check its photos again.');
        takeOut.reload();
        return;
      }
      const apply = await ours(() => take(path, other));
      if (!current()) return;
      apply();
      setSwapping('');
      setInstead([]);
      // The button that was tapped is gone with its photo.
      setTimeout(() => box.current?.focus(), 0);
    } catch (error) {
      if (!current()) { if (active.current) setChanged(true); return; }
      const { code, message } = apiError(error);
      if (code === 'LAST_PHOTO') setLastReadable((before) => new Set(before).add(path));
      if (code === 'PHOTO_GONE' || code === 'LAST_PHOTO' || code === 'PHOTO_NOT_IN_REPORT') {
        setInstead([]);
        setSwapping('');
        takeOut.reload();
      }
      setProblem(message);
    } finally {
      pending.current = false;
      if (active.current) setBusy('');
    }
  };
  const ask = async (path: string) => {
    if (pending.current || !current() || !out.paths.includes(path)) return;
    setProblem('');
    if (needsPhoto(path)) {
      if (!swap) return;
      if (lastReadable.has(path)) {
        pending.current = true;
        setBusy(path);
        try {
          if (!await sameReport()) { setProblem('The report changed. Check its photos again.'); takeOut.reload(); return; }
        } catch (error) {
          if (current()) setProblem(apiError(error).message);
          return;
        } finally {
          pending.current = false;
          if (active.current) setBusy('');
        }
      }
      if (current()) { setInstead([]); setSwapping(path); }
      return;
    }
    const question: ConfirmOptions = { title: 'Take this photo out of the report?', description: swap ? 'You and the household no longer see it, and older links to it stop working. Both sides will see that a photo was removed. Only Pantopus keeps it. You can’t put it back.' : 'The household and the crew no longer see it, and older links to it stop working. Both sides will see that a photo was removed. Pantopus keeps it. You can’t put it back.', confirmLabel: 'Take it out', cancelLabel: 'Keep it', variant: 'destructive' };
    prompt.current = question;
    const yes = await confirmStore.open(question);
    if (prompt.current !== question) return;
    prompt.current = null;
    if (yes && current()) await run(path);
  };
  const close = () => {
    if (pending.current || sending || !current()) return;
    // Added and not used: it goes again.
    if (swap && validSwap(instead[0]?.path)) void ours(() => swap.forget(instead[0].path)).catch(() => {});
    setInstead([]);
    setProblem('');
    setSwapping('');
  };
  return (
    <div ref={box} tabIndex={-1} className="space-y-2 outline-none">
      <Photos photos={photos} label={label} lead={lead} under={(photo, i) => (out.paths.includes(photo.path) && (swap || !needsPhoto(photo.path))
        ? <button type="button" className={`${quietButton} w-full !px-0`} aria-label={`Take out photo ${i + 1}`} disabled={Boolean(busy)} onClick={() => void ask(photo.path)}>{busy === photo.path ? <Busy on>{''}</Busy> : 'Take out'}</button>
        : null)} />
      {!swap && onlyOne && <p className="text-[0.8125rem] leading-5 text-app-text-secondary">A report needs a readable photo. Ask the crew to replace its last readable photo.</p>}
      {!swapping && <Problem>{problem}</Problem>}
      {swap && (
        <BottomSheet open={Boolean(old)} onClose={close} title="Take out this photo" tall overTable>
          {old && (
            <div className="space-y-4">
              <p className="text-sm leading-5 text-app-text-strong">A report keeps at least one photo. Add the one that takes its place. You and the household no longer see this one, and only Pantopus keeps it. Both sides will see that a photo was removed. You can’t put it back.</p>
              <div className="space-y-1.5"><p className="text-sm font-semibold leading-5 text-app-text">Taking out</p><Photos photos={[old]} label="The photo you take out" /></div>
              <div><p className="text-sm font-semibold leading-5 text-app-text">In its place</p><PhotoPicker label="Add the new one" max={1} photos={instead} onPhotos={setInstead} send={(file) => ours(() => swap.send(file, returning ? 'answer' : 'done'))} forget={(path) => ours(() => swap.forget(path))} disabled={Boolean(busy)} onBusy={setSending} /></div>
              <Problem>{problem}</Problem>
              <button type="button" className={crewButton} disabled={Boolean(busy) || sending || !validSwap(instead[0]?.path)} onClick={() => void run(old.path, instead[0]?.path)}><Busy on={Boolean(busy)}>Swap the photo</Busy></button>
            </div>
          )}
        </BottomSheet>
      )}
    </div>
  );
}
