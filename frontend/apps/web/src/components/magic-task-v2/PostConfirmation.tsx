'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as api from '@pantopus/api';
import type { AlreadyPosted, MagicPostResponse } from '@pantopus/types';
import { CheckCircle, CircleHelp, ClipboardList, Loader2 } from 'lucide-react';
import { codeOf, isRefusal } from '@/components/deals/words';
import { lostLine, type Known } from '@/components/gigs/PostedOnce';
import { money } from '@/components/gigs/priceWords';
import { DANGER_BUTTON, FILLED_BUTTON, QUIET_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';

type Task = MagicPostResponse['gig'];
type UndoState = 'idle' | 'sending' | 'undone' | 'refused' | 'unknown';

interface PostConfirmationProps {
  gig: Task | null;
  sentAt: number;
  draftTitle?: string;
  onClose: () => void;
  onEdit: () => void;
  onUndoingChange: (busy: boolean) => void;
  /** This form had been posted before. */
  said?: AlreadyPosted;
  /** No answer came, and what the server said when it was asked. */
  known?: Known;
  /** It is going out again, or the server is being asked again. */
  trying?: boolean;
  onAgain: () => void;
  onCheck: () => void;
}

const MAX_UNDO_MS = 10_000;

function undoWindow(gig: Task | null) {
  if (gig?.can_undo !== true || gig.status !== 'open') return 0;
  if (gig.undo_window_ms == null) return MAX_UNDO_MS;
  return Number.isFinite(gig.undo_window_ms) ? Math.min(gig.undo_window_ms, MAX_UNDO_MS) : 0;
}

function undoDeadline(gig: Task | null, sentAt: number) {
  if (!gig) return 0;
  const windowMs = undoWindow(gig);
  if (windowMs <= 0) return 0;
  // A slow response must not start a fresh window. Older responses may only have the duration.
  if (gig.undo_expires_at != null) {
    const expiry = Date.parse(gig.undo_expires_at);
    return Number.isFinite(expiry) ? Math.min(expiry, Date.now() + windowMs) : 0;
  }
  const created = Date.parse(gig.created_at);
  return Math.min(sentAt, Number.isFinite(created) ? created : sentAt) + windowMs;
}

/** The quick composer and the dialog use the same deadline and removal receipt. */
export function usePostUndo({ gig, sentAt, onClose, onUndoingChange, onUndone }: {
  gig: Task | null;
  sentAt: number;
  onClose: () => void;
  onUndoingChange?: (busy: boolean) => void;
  onUndone?: () => void;
}) {
  const requested = useRef(false);
  const [undo, setUndo] = useState<UndoState>('idle');
  const [deadline] = useState(() => undoDeadline(gig, sentAt));
  const [seconds, setSeconds] = useState(() => Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
  const available = undo === 'idle' && seconds > 0;
  const busy = undo === 'sending';
  const removed = undo === 'undone';
  const uncertain = !gig || undo === 'unknown' || undo === 'refused';

  useEffect(() => {
    if (!available) return;
    const tick = () => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSeconds(previous => Math.min(previous, left));
    };
    const timer = window.setInterval(tick, 200);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [available, deadline]);

  const handleUndo = async () => {
    if (!gig || !available || requested.current) return;
    if (Date.now() >= deadline) {
      setSeconds(0);
      return;
    }
    requested.current = true;
    setUndo('sending');
    onUndoingChange?.(true);
    try {
      const receipt = await api.magicTask.undoTask(gig.id);
      if (receipt?.gigId !== gig.id) {
        setUndo('unknown');
        return;
      }
      setUndo('undone');
      onUndone?.();
    } catch (err) {
      if (codeOf(err) === 'AUTH_SESSION_CHANGED') onClose();
      else setUndo(isRefusal(err) ? 'refused' : 'unknown');
    } finally {
      onUndoingChange?.(false);
    }
  };

  return { undo, seconds, available, busy, removed, uncertain, handleUndo };
}

export default function PostConfirmation({ gig, sentAt, draftTitle, onClose, onEdit, onUndoingChange, said, known, trying = false, onAgain, onCheck }: PostConfirmationProps) {
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);
  const { undo, seconds, available, busy, removed, uncertain, handleUndo } =
    usePostUndo({ gig, sentAt, onClose, onUndoingChange });

  useEffect(() => {
    if (!busy) heading.current?.focus();
  }, [busy]);

  const open = (path: string) => {
    router.push(path);
    onClose();
  };

  const title = trying ? 'One moment…'
    : said ? 'Already posted'
    : !gig ? 'We couldn’t confirm your post'
    : busy ? 'Undoing your post…'
    : removed ? 'Task removed'
    : undo === 'unknown' ? 'We couldn’t confirm Undo'
    : undo === 'refused' ? 'Undo isn’t available'
    : 'Task received';
  const hint = said ? said.notice
    : !gig ? lostLine(known)
    : removed ? 'You can edit the draft here. Closing this window discards it.'
    : uncertain ? 'Check the task or My tasks before posting again.'
    : available ? 'Closing this window won’t undo your post.'
    : 'Open the task to check its status.';

  return (
    <div className="h-full overflow-y-auto bg-app-bg px-4 pb-6 pt-5 sm:p-8">
      <h2 ref={heading} tabIndex={-1} className="mb-6 pr-14 text-2xl font-bold text-app-text outline-none">
        Your task
      </h2>
      <div className="grid gap-4 md:grid-cols-2 md:items-start">
        <div className="flex flex-col items-center gap-4 rounded-2xl border border-app-border bg-app-surface p-5 text-center">
          {available ? (
            <div className="relative grid h-28 w-28 place-items-center" role="timer">
              <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90" aria-hidden>
                <circle cx="50" cy="50" r="46" fill="none" stroke="currentColor" strokeWidth="6" className="text-app-border" />
                <circle cx="50" cy="50" r="46" fill="none" stroke="currentColor" strokeWidth="6" className="text-app-link"
                  pathLength="100" strokeDasharray="100" strokeDashoffset={100 * (1 - seconds / Math.ceil(undoWindow(gig) / 1000))} strokeLinecap="round" />
              </svg>
              <span className="text-3xl font-bold tabular-nums">{seconds}<span className="block text-xs font-normal"> {seconds === 1 ? 'second' : 'seconds'} left</span></span>
            </div>
          ) : busy || trying ? <Loader2 aria-hidden className="h-8 w-8 text-app-link motion-safe:animate-spin" />
            : uncertain ? <CircleHelp aria-hidden className="h-8 w-8 text-app-warning" />
            : <CheckCircle aria-hidden className="h-8 w-8 text-app-success" />}
          <h3 role="status" className="text-xl font-bold">{title}</h3>
          {available && (
            <button type="button" className={`w-full ${QUIET_BUTTON}`} onClick={handleUndo}>Undo</button>
          )}
          {!busy && !trying && <p className="text-sm text-app-text-secondary">{hint}</p>}
        </div>

        <div className="min-w-0 space-y-3">
          <div className="flex items-start gap-3 rounded-2xl border border-app-border bg-app-surface p-4">
            <ClipboardList aria-hidden className="h-6 w-6 shrink-0 text-app-link" />
            <div className="min-w-0 flex-1 break-words">
              <p className="font-semibold">{gig?.title || draftTitle || 'Your task'}</p>
              {gig?.category && <p className="mt-1 text-sm text-app-text-secondary">{gig.category}</p>}
            </div>
            {gig?.pay_type === 'fixed' && gig.price > 0 && (
              <span className="font-bold tabular-nums text-app-success">{money(gig.price)}</span>
            )}
          </div>

          {removed ? (
            <>
              <button type="button" className={`w-full ${FILLED_BUTTON}`} onClick={onEdit}>Edit the draft</button>
              <button type="button" className={`w-full ${DANGER_BUTTON}`} onClick={onClose}>Discard draft</button>
            </>
          ) : !busy && !trying && (
            <>
              {!gig && known === 'safe' && <button type="button" className={`w-full ${FILLED_BUTTON}`} onClick={onAgain}>Try again</button>}
              {gig && said?.can_edit && (
                <button type="button" className={`w-full ${FILLED_BUTTON}`} onClick={() => open(`/app/gigs/${encodeURIComponent(gig.id)}/edit`)}>Edit task</button>
              )}
              {gig && (
                <button type="button" className={`w-full ${said?.can_edit ? QUIET_BUTTON : FILLED_BUTTON}`} onClick={() => open(`/app/gigs/${encodeURIComponent(gig.id)}`)}>
                  View task
                </button>
              )}
              {uncertain && (
                <button type="button" className={`w-full justify-center ${gig ? TEXT_BUTTON : known === 'safe' ? QUIET_BUTTON : FILLED_BUTTON}`} onClick={() => open('/app/my-gigs')}>
                  Go to My tasks
                </button>
              )}
              {!gig && !known && <button type="button" className={`w-full ${QUIET_BUTTON}`} onClick={onCheck}>Check again</button>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
