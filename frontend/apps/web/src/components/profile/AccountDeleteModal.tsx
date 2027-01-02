'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import * as api from '@pantopus/api';

// Trains the person is the primary organizer of that are live. When their account
// is deleted, each one with a co-organizer passes to them and the others are removed
// (support train organizer migration 20260930134000).
const LIVE_TRAIN_STATUSES = new Set(['published', 'active', 'paused']);

function organizerNotice(count: number): string {
  if (count === 1) {
    return "You organize an active Support Train. If it has a co-organizer, it passes to them. If not, it's removed with your account, along with its schedule and signups. To keep it going, add a co-organizer first.";
  }
  return `You organize ${count} active Support Trains. Each one with a co-organizer passes to them. The others are removed with your account, along with their schedules and signups. To keep a train going, add a co-organizer first.`;
}

// Said when the memberships can't be read: money is involved, so it isn't left out.
const MEMBERSHIPS_UNREAD = "We couldn't check whether you have a paid membership. If you do, it ends today, and the rest of the time you paid for isn't paid back.";

interface AccountDeleteModalProps {
  open: boolean;
  /** Why the last try didn't go through, in the server's words. */
  problem?: { text: string; code?: string } | null;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}

export default function AccountDeleteModal({ open, problem = null, onClose, onConfirm }: AccountDeleteModalProps) {
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [organizedTrains, setOrganizedTrains] = useState(0);
  const [ending, setEnding] = useState<string[]>([]);
  const titleId = useId();
  const descriptionId = useId();
  const confirmInputId = useId();

  // Best effort: a failed read leaves the organizer paragraph out and never blocks
  // or delays the deletion.
  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    api.supportTrains
      .listMySupportTrains({ role: 'organizer', limit: 50 })
      .then((res) => {
        if (cancelled) return;
        const live = (res?.support_trains || []).filter(
          (t) => t.my_role === 'organizer' && LIVE_TRAIN_STATUSES.has(t.status),
        );
        setOrganizedTrains(live.length);
      })
      .catch(() => {
        if (!cancelled) setOrganizedTrains(0);
      });
    api.users
      .getAccountLeaving()
      .then((res) => { if (!cancelled) setEnding(res?.notices || []); })
      .catch(() => { if (!cancelled) setEnding([MEMBERSHIPS_UNREAD]); });
    return () => {
      cancelled = true;
      // However it closed, the next time DELETE is typed anew.
      setConfirmText('');
    };
  }, [open]);

  const handleClose = useCallback(() => {
    if (deleting) return;
    onClose();
  }, [deleting, onClose]);

  // Escape closes the dialog, as Cancel does.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') handleClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, handleClose]);

  // On document.body: AppShell's <main> is its own stacking context (relative z-0), so from inside it the
  // backdrop could not cover the header and sidebar, which stayed clickable behind the dialog.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // Back after a refusal: the reason is read first.
  const problemRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open && problem) problemRef.current?.focus();
  }, [open, problem]);

  if (!open || !mounted) return null;

  const isConfirmed = confirmText === 'DELETE';

  const handleDelete = async () => {
    if (!isConfirmed) return;
    setDeleting(true);
    try {
      await onConfirm();
    } finally {
      setDeleting(false);
    }
  };

  return createPortal(
    <>
      <div className="fixed inset-0 z-[80] bg-black/50 backdrop-blur-[2px]" onClick={handleClose} />

      <div className="fixed inset-0 z-[81] flex items-center justify-center p-4">
        <div
          className="bg-surface rounded-2xl shadow-2xl w-full max-w-md max-h-full overflow-y-auto"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={descriptionId}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-6 pt-8 pb-6 text-center">
            {/* Warning icon */}
            <div className="mx-auto w-14 h-14 rounded-full bg-red-100 dark:bg-red-900/30 flex items-center justify-center mb-5">
              <svg className="w-7 h-7 text-red-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z"
                />
              </svg>
            </div>

            <h2 id={titleId} className="text-xl font-bold text-app mb-2">Delete your account?</h2>

            {problem && (
              <div ref={problemRef} role="alert" tabIndex={-1} className="focus:outline-none mb-4 rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-900/20 px-4 py-3 text-left text-sm text-red-700 dark:text-red-300">
                <p>{problem.text}</p>
                {problem.code === 'WALLET_NOT_EMPTY' && (
                  <Link href="/app/wallet" className="mt-1.5 inline-block font-medium underline underline-offset-2">Open your wallet</Link>
                )}
              </div>
            )}

            <p id={descriptionId} className="text-sm text-app-secondary mb-4">
              This will permanently delete your account, including:
            </p>

            <ul className="text-sm text-app-secondary text-left space-y-1.5 mb-5 pl-4">
              <li className="flex items-start gap-2">
                <span className="text-red-500 mt-0.5">•</span>
                <span>Your profile and all personal data</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-red-500 mt-0.5">•</span>
                <span>Your task history and reviews</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-red-500 mt-0.5">•</span>
                <span>Your home memberships</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-red-500 mt-0.5">•</span>
                <span>Your messages and connections</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-red-500 mt-0.5">•</span>
                <span>Your upcoming bookings and waitlist requests, which are canceled</span>
              </li>
            </ul>

            <p className="text-sm text-app-secondary mb-4">
              Before deleting your account, close your businesses or transfer ownership and leave each business. Things other people rely on, like bills, tasks and documents in a shared home, stay with them without your name.
            </p>

            {ending.map((notice, index) => (
              <p key={index} className="text-sm text-app-secondary mb-4">{notice}</p>
            ))}

            {organizedTrains > 0 && (
              <p className="text-sm text-app-secondary mb-4">{organizerNotice(organizedTrains)}</p>
            )}

            <p className="text-sm font-semibold text-red-600 mb-6">
              This action cannot be undone.
            </p>

            {/* Typed confirmation */}
            <div className="text-left mb-6">
              <label htmlFor={confirmInputId} className="block text-sm font-medium text-app-strong mb-1.5">
                Type <span className="font-mono font-bold text-red-600">DELETE</span> to confirm
              </label>
              <input
                id={confirmInputId}
                type="text"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="DELETE"
                disabled={deleting}
                className="w-full px-4 py-2.5 border border-app rounded-lg text-sm text-app bg-surface focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500 disabled:opacity-50 font-mono"
                autoComplete="off"
                spellCheck={false}
              />
            </div>

            {/* Buttons */}
            <div className="flex gap-3">
              <button
                type="button"
                onClick={handleClose}
                disabled={deleting}
                className="flex-1 px-4 py-2.5 border border-app rounded-lg text-sm font-medium text-app-strong hover:bg-surface-raised transition disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={!isConfirmed || deleting}
                className="flex-1 px-4 py-2.5 bg-red-600 text-white rounded-lg text-sm font-semibold hover:bg-red-700 transition disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {deleting ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    Deleting…
                  </>
                ) : (
                  'Delete My Account'
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </>,
    document.body,
  );
}
