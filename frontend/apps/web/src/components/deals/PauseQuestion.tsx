'use client';

// "Pause automatic work?" (screen 08A): what will stop, in the server's words, before anything does. Success is shown only
// once the server confirmed it; otherwise it says so, with a way to try again. Pausing never waits for the preview.

import { useEffect, useState } from 'react';
import { deals } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { FILLED_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { webPathForAppLink } from '@/lib/appLinks';
import { InfoCard, Note, SheetButtons, toneOf } from './parts';
import { OFFLINE_NOT_SENT } from './words';

export const NOT_PAUSED = 'I couldn’t confirm the pause. Check your active deals.';

export default function PauseQuestion({ open, onClose, onPause }: { open: boolean; onClose: () => void; /** The words for a pause that isn't confirmed, or null. */ onPause: () => Promise<string | null> }) {
  const offline = !useOnlineStatus().isOnline;
  const [preview, setPreview] = useState<deals.PausePreview | null>(null);
  const [lost, setLost] = useState(false);
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return undefined;
    let current = true;
    setPreview(null); setLost(false); setFailure(null);
    deals.getPausePreview().then((next) => { if (current) setPreview(next); }, () => { if (current) setLost(true); });
    return () => { current = false; };
  }, [open]);
  const pause = async () => {
    if (working) return;
    setWorking(true); setFailure(null);
    const problem = await onPause();
    setWorking(false);
    if (problem) setFailure(problem); else onClose();
  };
  return (
    <DecisionSheet onClose={() => { if (!working) onClose(); }} opened={open ? {
      kind: 'other', name: 'pause', body: (id) => (
        <div className="space-y-3.5" data-testid="pauseQuestion">
          <h2 id={id} tabIndex={-1} className="break-words pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{preview?.title ?? 'Pause automatic work?'}</h2>
          {preview ? <>{preview.cards.map((card) => <InfoCard key={card.title} tone={toneOf(card.tone)} title={card.title} line={card.line} href={webPathForAppLink(card.link)} />)}<Note>{preview.note}</Note></>
            : lost ? <Note>Everything Pantopus does by itself stops until you resume. Briefings stay on.</Note> : <p role="status" className="text-[15px] text-app-text-secondary">Checking what will pause…</p>}
          {failure ? <InfoCard tone="warn" title={failure} status testId="pauseQuestion.failure" /> : null}
          {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
          <SheetButtons>
            <button type="button" onClick={() => { void pause(); }} disabled={working || offline} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="pauseQuestion.yes">{working ? 'Pausing…' : failure ? 'Try again' : preview?.yes ?? 'Pause all now'}</button>
            <button type="button" onClick={onClose} disabled={working} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="pauseQuestion.no">{preview?.no ?? 'Keep running'}</button>
          </SheetButtons>
        </div>
      ),
    } : null} />
  );
}
