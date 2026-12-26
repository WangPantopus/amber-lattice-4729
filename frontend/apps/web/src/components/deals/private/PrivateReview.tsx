'use client';

// A private match before it goes up (drawing 39; contract 08, section 7). Every row is the server's reading of the form, and nothing is stored before the button. The
// button does the server's steps in order and stops at the first refusal; the same steps again finish what stopped and never make two. What a press began and
// nobody could confirm is looked up before anything new is read, also after this sheet was closed.

import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { dispatch as dispatchApi, dispatchGoods, listings, privateItems } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { FILLED_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { Caption, Choice, InfoCard, Lines, SheetButtons } from '../parts';
import { useHeld } from '../useHeld';
import { NOT_CONFIRMED, NOT_LOADED, OFFLINE_NOT_SENT, codeOf, isRefusal, reasonOf, statusOf } from '../words';
import PrivateLabel from './PrivateLabel';
import { PRIVATE_KEY } from './usePrivate';
import { CHANGE_OFF, isChangeOff } from './replacing';
import { WAYS } from './WhoCanSee';

/** A clear no to this very step. Signed out, or too many tries: the server never looked, so an earlier press may still have gone through. */
const saidNo = (error: unknown) => isRefusal(error) && ![401, 429].includes(statusOf(error) ?? 0);

/** Each picture is added once, however often the review is opened. */
const added = new WeakMap<File, string>();
async function idsOf(files: File[]): Promise<string[]> {
  const ids: string[] = [];
  for (const file of files) {
    const known = added.get(file) ?? (await dispatchApi.uploadPhoto(file)).file.id;
    added.set(file, known);
    ids.push(known);
  }
  return ids;
}
export const MOST_PRIVATE_PHOTOS = 6;

/** A press of the button until its end is known. The form keeps it, so closing this sheet doesn't forget it. */
export interface Begun { steps: privateItems.Send[]; id: string | null; replaces: string | null; ended?: Promise<{ id: string; postLeft: boolean } | null> }
const send = (step: privateItems.Send, id: string) => privateItems.sendAnswer<{ dispatch?: { id?: string } } | undefined>({ ...step, path: step.path.replace('{{response.dispatch.id}}', id) });
/** What comes after it is up: the posts that shared its listing. True when one couldn't be deleted; one that is gone already is fine. */
async function clearPosts(steps: privateItems.Send[], id: string): Promise<boolean> {
  let left = false;
  for (const step of steps) await send(step, id).catch((error) => { if (statusOf(error) !== 404) left = true; });
  return left;
}
/** How a press ended: the thing that is up, or null when nothing of it is left. Throws while that can't be read. */
async function endOf(begun: Begun): Promise<{ id: string; postLeft: boolean } | null> {
  const [create, publish, ...posts] = begun.steps;
  if (!begun.id) {
    // The same request again answers with what it made the first time.
    try { begun.id = (await send(create, ''))?.dispatch?.id ?? null; } catch (error) { if (saidNo(error)) return null; throw error; }
  }
  const { id } = begun;
  if (!id) return null;
  const { status } = (await dispatchGoods.getItem(id)).dispatch;
  if (status === 'cancelled') return null;
  if (status === 'drafting') {
    // Its listing is closed already: only going on is left, or it would be neither. Otherwise nothing has changed for anybody, and the unfinished one goes.
    const closed = !!begun.replaces && (await listings.getListing(begun.replaces)).listing.status !== 'active';
    const goesOn = closed && await send(publish, id).then(() => true, (error) => { if (saidNo(error)) return false; throw error; });
    if (!goesOn) { await dispatchGoods.unpublish(id); return null; }
  }
  return { id, postLeft: await clearPosts(posts, id) };
}

interface Props {
  form: Omit<privateItems.PrivateForm, 'photo_file_ids'>;
  files: File[];
  begun: MutableRefObject<Begun | null>;
  onUp: (dispatchId: string, postLeft: boolean) => void;
  onClose: () => void;
  /** What it takes the place of changed: reads again what ends. True when that is something else now. */
  onStale: () => Promise<boolean>;
  /** The switch is off: back to the form, which says so and what can be done. */
  onGone: () => void;
  /** To the part of the form a problem is about. */
  onFix: (field: string) => void;
}

function Body({ id, form, files, begun, busy, onUp, onClose, onStale, onGone, onFix }: Props & { id: string; busy: MutableRefObject<boolean> }) {
  const client = useQueryClient();
  const offline = !useOnlineStatus().isOnline;
  /** `of`: what was asked, so that the button never does what an earlier answer said. */
  const [got, setGot] = useState<{ of: string; review: privateItems.PrivateReview } | null>(null);
  const [doing, setDoing] = useState('Reading it back…');
  const [failed, setFailed] = useState<{ words: string } | null>(null);
  const [runner, setRunner] = useState(false);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const asked = JSON.stringify([runner, round, form.replaces?.review_key ?? null]);
  const read = got?.review ?? null;
  const settled = got?.of === asked && !failed;
  const held = useHeld(read ? `read:${read.ends.join('|')}` : 'loading');
  const finish = (up: { id: string; postLeft: boolean }) => {
    begun.current = null;
    void client.invalidateQueries({ queryKey: PRIVATE_KEY });
    void client.invalidateQueries({ queryKey: ['dispatch'] });
    onUp(up.id, up.postLeft);
  };
  useEffect(() => {
    let current = true;
    setFailed(null);
    (async () => {
      const before = begun.current;
      if (before) {
        setDoing('Checking what went up…');
        before.ended ??= endOf(before);
        try {
          const up = await before.ended;
          if (!current) return;
          if (up) { finish(up); return; }
          begun.current = null;
        } catch {
          before.ended = undefined;
          if (current) setFailed({ words: NOT_CONFIRMED });
          return;
        }
      }
      let photos: string[];
      if (files.length) setDoing('Adding your photos…');
      try { photos = await idsOf(files); } catch (error) { if (current) setFailed({ words: isRefusal(error) ? reasonOf(error) : 'One photo couldn’t be added.' }); return; }
      if (!current) return;
      setDoing('Reading it back…');
      try {
        const review = await privateItems.previewPrivate({ ...form, photo_file_ids: photos, allow_runner: runner });
        if (!current) return;
        const stale = review.problems.find((one) => one.needs === 'review');
        if (stale) { setProblem(stale.line); if (await onStale()) return; }
        if (current) setGot({ of: asked, review });
      } catch (error) {
        if (!current) return;
        if (isChangeOff(error) && !form.replaces) { onGone(); return; }
        setFailed({ words: isChangeOff(error) ? CHANGE_OFF : isRefusal(error) ? reasonOf(error) : NOT_LOADED });
      }
    })();
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the form stands still under this sheet, but for what it replaces
  }, [asked]);
  const up = async () => {
    if (!read || !settled || working || held || !read.steps.length) return;
    // An earlier press that nobody could confirm: these are its steps, and what it made is still its.
    const before = begun.current;
    const now: Begun = { steps: read.steps, id: before?.id ?? null, replaces: form.replaces?.listing_id ?? null };
    begun.current = now;
    busy.current = true;
    setWorking(true); setProblem(null);
    try {
      const [create, publish, ...posts] = now.steps;
      now.id ??= (await send(create, ''))?.dispatch?.id ?? null;
      if (!now.id) throw new Error('No id');
      await send(publish, now.id);
      finish({ id: now.id, postLeft: await clearPosts(posts, now.id) });
    } catch (error) {
      setProblem(isChangeOff(error) ? CHANGE_OFF : saidNo(error) || (isRefusal(error) && !before && !now.id) ? reasonOf(error) : NOT_CONFIRMED);
      // A clear no: what it had begun is taken away, and the review is read once more. Without an answer the same press again finishes it.
      if (saidNo(error)) {
        if (!now.id) begun.current = null;
        if (codeOf(error) === 'AUDIENCE_CHANGED') await onStale();
        setRound((n) => n + 1);
      }
    } finally {
      busy.current = false;
      setWorking(false);
    }
  };
  return (
    <div className="space-y-4" data-testid="privateReview">
      <div>
        {read ? <PrivateLabel>{read.audience_line}</PrivateLabel> : null}
        <h2 id={id} tabIndex={-1} className="break-words pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{read?.title ?? form.title}</h2>
      </div>
      {failed ? <InfoCard tone="warn" title={failed.words} status testId="privateReview.failed"><button type="button" onClick={() => setRound((n) => n + 1)} className={`-ml-2 ${TEXT_BUTTON}`}>Try again</button></InfoCard>
        : !read ? <p role="status" className="text-[15px] text-app-text-secondary">{doing}</p> : (
          <div aria-busy={!settled} className={`space-y-4 ${settled ? '' : 'opacity-60'}`}>
            {/* What was chosen on the form, beside the server's reading of the rest. */}
            <Lines rows={read.rows.flatMap((row) => (row.label === 'Pickup' ? [row, { label: 'How they get it', value: form.access_kind === 'person_present' ? 'You hand it over' : 'Left on the porch' }] : [row]))} testId="privateReview.rows" />
            {read.facts.length ? <section aria-label="Confirmed details" className="space-y-2"><Caption>Confirmed details</Caption><Lines rows={read.facts.map((fact) => ({ label: fact.label, value: fact.text }))} /></section> : null}
            <Choice on={runner} title="Someone nearby may collect it for the buyer" line={read.runner_note ?? 'Off: only the buyer collects it.'} disabled={working} onChange={(on) => { setProblem(null); setRunner(on); }} testId="privateReview.runner" />
            <InfoCard title="What others see" line={read.others_see} testId="privateReview.others" />
          </div>
        )}
      <SheetButtons after>
        {problem ? <InfoCard tone="warn" title={problem} status testId="privateReview.refused" /> : null}
        {read?.ends.length ? <InfoCard tone="warn" title="What ends" testId="privateReview.ends"><ul className="mt-1 space-y-1 text-[14px] leading-5 text-app-text">{read.ends.map((line) => <li key={line}>{line}</li>)}</ul></InfoCard> : null}
        {settled && read?.problems.length ? (
          <div role="status" className="space-y-2" data-testid="privateReview.problem">
            {read.problems.map((one) => (one.needs && WAYS[one.needs] ? <InfoCard key={one.line} tone="warn" title={one.line} line={WAYS[one.needs].label} href={WAYS[one.needs].href} />
              : one.field && one.field !== 'replaces' ? <InfoCard key={one.line} tone="warn" title={one.line} onPress={() => onFix(one.field ?? '')} testId={`privateReview.fix.${one.field}`} />
                : <InfoCard key={one.line} tone="warn" title={one.line} />))}
          </div>
        ) : null}
        {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
        <button type="button" onClick={() => { void up(); }} disabled={!read?.steps.length || !settled || working || offline || held} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="privateReview.go">{working ? 'Saving…' : read?.button ?? 'Put it up privately'}</button>
        <button type="button" onClick={onClose} disabled={working} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="privateReview.back">Change something</button>
      </SheetButtons>
    </div>
  );
}

export default function PrivateReview({ open, ...rest }: Props & { open: boolean }) {
  /** While it is being put up, nothing closes this: its answer would be told to nobody. */
  const busy = useRef(false);
  const close = () => { if (!busy.current) rest.onClose(); };
  return <DecisionSheet onClose={close} opened={open ? { kind: 'other', name: 'private-review', body: (id) => <Body id={id} {...rest} onClose={close} busy={busy} /> } : null} />;
}
