'use client';

// A private match before it goes up (drawing 39; contract 08, section 7). Every row is the server's reading of the form, and nothing is stored before the button. The
// button does the server's steps in order and stops at the first refusal; the same steps again finish what stopped and never make two.

import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { dispatch as dispatchApi, privateItems } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { FILLED_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { Caption, Choice, InfoCard, Lines, SheetButtons } from '../parts';
import { useHeld } from '../useHeld';
import { NOT_CONFIRMED, NOT_LOADED, OFFLINE_NOT_SENT, codeOf, isRefusal, reasonOf } from '../words';
import PrivateLabel from './PrivateLabel';
import { PRIVATE_KEY } from './usePrivate';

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

function Body({ id, form, files, onUp, onClose }: { id: string; form: Omit<privateItems.PrivateForm, 'photo_file_ids'>; files: File[]; onUp: (dispatchId: string) => void; onClose: () => void }) {
  const client = useQueryClient();
  const offline = !useOnlineStatus().isOnline;
  const [read, setRead] = useState<privateItems.PrivateReview | null>(null);
  const [adding, setAdding] = useState(files.length > 0);
  const [failed, setFailed] = useState<{ words: string; photos: boolean } | null>(null);
  const [runner, setRunner] = useState(false);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  /** What the steps have made, so that pressing again goes on where it stopped. */
  const made = useRef<string | null>(null);
  const held = useHeld(read ? 'read' : 'loading');
  useEffect(() => {
    let current = true;
    setFailed(null);
    (async () => {
      let photos: string[];
      try { photos = await idsOf(files); } catch (error) { if (current) setFailed({ words: isRefusal(error) ? reasonOf(error) : 'One photo couldn’t be added.', photos: true }); return; }
      if (current) setAdding(false);
      try {
        const next = await privateItems.previewPrivate({ ...form, photo_file_ids: photos, allow_runner: runner });
        if (current) setRead(next);
      } catch (error) { if (current) setFailed({ words: isRefusal(error) ? reasonOf(error) : NOT_LOADED, photos: false }); }
    })();
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the form stands still under this sheet
  }, [runner, round]);
  const up = async () => {
    if (!read || working || held || !read.steps.length) return;
    setWorking(true); setProblem(null);
    try {
      for (const step of read.steps) {
        const path = step.path.replace('{{response.dispatch.id}}', made.current ?? '');
        const answer = await privateItems.sendAnswer<{ dispatch?: { id?: string } } | undefined>({ ...step, path });
        if (answer?.dispatch?.id) made.current = answer.dispatch.id;
      }
      void client.invalidateQueries({ queryKey: PRIVATE_KEY });
      void client.invalidateQueries({ queryKey: ['dispatch'] });
      if (made.current) onUp(made.current);
    } catch (error) {
      setProblem(isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED);
      if (codeOf(error) === 'AUDIENCE_CHANGED') setRound((n) => n + 1);
    } finally {
      setWorking(false);
    }
  };
  const [first] = read?.problems ?? [];
  return (
    <div className="space-y-4" data-testid="privateReview">
      <div>
        {read ? <PrivateLabel>{read.audience_line}</PrivateLabel> : null}
        <h2 id={id} tabIndex={-1} className="break-words pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{read?.title ?? form.title}</h2>
      </div>
      {failed ? <InfoCard tone="warn" title={failed.words} status testId="privateReview.failed"><button type="button" onClick={() => setRound((n) => n + 1)} className={`-ml-2 ${TEXT_BUTTON}`}>Try again</button></InfoCard>
        : !read ? <p role="status" className="text-[15px] text-app-text-secondary">{adding ? 'Adding your photos…' : 'Reading it back…'}</p> : (
          <>
            {/* What was chosen on the form, beside the server's reading of the rest. */}
            <Lines rows={read.rows.flatMap((row) => (row.label === 'Pickup' ? [row, { label: 'How they get it', value: form.access_kind === 'person_present' ? 'You hand it over' : 'Left on the porch' }] : [row]))} testId="privateReview.rows" />
            {read.facts.length ? <section aria-label="What you confirmed" className="space-y-2"><Caption>What you confirmed</Caption><Lines rows={read.facts.map((fact) => ({ label: fact.label, value: fact.text }))} /></section> : null}
            <Choice on={runner} title="Someone nearby may collect it for the buyer" line={read.runner_note ?? 'Off: only the buyer collects it.'} disabled={working} onChange={setRunner} testId="privateReview.runner" />
            <InfoCard title="What others see" line={read.others_see} testId="privateReview.others" />
          </>
        )}
      <SheetButtons after>
        {read?.ends.length ? <InfoCard tone="warn" title="What ends" testId="privateReview.ends"><ul className="mt-1 space-y-1 text-[14px] leading-5 text-app-text">{read.ends.map((line) => <li key={line}>{line}</li>)}</ul></InfoCard> : null}
        {first ? <InfoCard tone="warn" title={first.line} status testId="privateReview.problem" /> : null}
        {problem ? <InfoCard tone="warn" title={problem} status testId="privateReview.refused" /> : null}
        {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
        <button type="button" onClick={() => { void up(); }} disabled={!read?.steps.length || working || offline || held} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="privateReview.go">{working ? 'Saving…' : read?.button ?? 'Put it up privately'}</button>
        <button type="button" onClick={onClose} disabled={working} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="privateReview.back">Change something</button>
      </SheetButtons>
    </div>
  );
}

export default function PrivateReview({ open, ...rest }: { open: boolean; form: Omit<privateItems.PrivateForm, 'photo_file_ids'>; files: File[]; onUp: (dispatchId: string) => void; onClose: () => void }) {
  return <DecisionSheet onClose={rest.onClose} opened={open ? { kind: 'other', name: 'private-review', body: (id) => <Body id={id} {...rest} /> } : null} />;
}
