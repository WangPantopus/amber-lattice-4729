'use client';

import { useState, useEffect } from 'react';
import * as api from '@pantopus/api';
import QRCode from '../../ui/QRCode';
import { failureMessage } from './shareFailure';

const lasts = (hours: string) => (Number(hours) < 24 ? `${hours} hour${hours === '1' ? '' : 's'}` : `${Number(hours) / 24} day${hours === '24' ? '' : 's'}`);

/**
 * ScopedShareModal — reusable modal for sharing a single resource
 * (document, event, etc.) via a scoped grant link.
 */
export default function ScopedShareModal({
  open,
  onClose,
  homeId,
  resourceType,
  resourceId,
  resourceLabel,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  homeId: string;
  resourceType: string;
  resourceId: string;
  resourceLabel?: string;
  /** A link was made: its list can be read again. */
  onCreated?: () => void;
}) {
  const [durationHours, setDurationHours] = useState('24');
  const [passcode, setPasscode] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  // Result
  const [token, setToken] = useState('');
  const [copied, setCopied] = useState(false);

  // Reset on open
  useEffect(() => {
    if (open) {
      setDurationHours('24');
      setPasscode('');
      setCreating(false);
      setError('');
      setToken('');
      setCopied(false);
    }
  }, [open]);

  const getShareUrl = (t: string) => {
    if (typeof window !== 'undefined') {
      return `${window.location.origin}/shared/${encodeURIComponent(t)}`;
    }
    return `/shared/${encodeURIComponent(t)}`;
  };

  // A new passcode needs at least 6 characters (the API refuses shorter ones).
  const passcodeTooShort = passcode.trim().length > 0 && passcode.trim().length < 6;

  const handleCreate = async () => {
    if (passcodeTooShort) return;
    setCreating(true);
    setError('');
    try {
      const res = await api.homeIam.createScopedGrant(homeId, {
        resource_type: resourceType,
        resource_id: resourceId,
        duration_hours: Number(durationHours) || 24,
        passcode: passcode.trim() || undefined,
        can_edit: false,
      });
      setToken(res.token);
      onCreated?.();
    } catch (err: unknown) {
      // This client rejects with a plain object, so `instanceof Error` would
      // discard the share API's actual reason for the denial.
      setError(failureMessage(err, 'Failed to create share link'));
    }
    setCreating(false);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(getShareUrl(token));
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {
      // Clipboard not available
    }
  };

  const handleWebShare = async () => {
    const url = getShareUrl(token);
    if (navigator.share) {
      try {
        await navigator.share({
          title: resourceLabel || 'Shared Resource',
          text: `Here's a shared link`,
          url,
        });
      } catch {
        // User cancelled
      }
    }
  };

  if (!open) return null;

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-[60] bg-black/30 backdrop-blur-[2px]"
        onClick={onClose}
      />

      {/* Modal */}
      <div className="fixed inset-0 z-[61] flex items-center justify-center p-4">
        <div
          className="bg-app-surface rounded-2xl shadow-2xl w-full max-w-md overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="px-5 py-4 border-b border-app-border-subtle flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold text-app-text">
                {token ? 'Your link is ready' : 'Share by link'}
              </h3>
              {resourceLabel && (
                <p className="text-xs text-app-text-secondary mt-0.5 truncate">{resourceLabel}</p>
              )}
            </div>
            <button aria-label="Close"
              onClick={onClose}
              className="p-2 hover:bg-app-hover rounded-lg transition text-app-text-secondary hover:text-app-text-strong"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Content */}
          <div className="px-5 py-4 space-y-4">
            {error && <div className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</div>}

            {!token ? (
              <>
                {/* Configure */}
                <div>
                  <label className="block text-xs font-medium text-app-text-secondary mb-1">How long can it be opened?</label>
                  <div className="flex flex-wrap gap-2">
                    {['1', '24', '72', '168', '720'].map((h) => (
                      <button
                        key={h}
                        type="button"
                        aria-pressed={durationHours === h}
                        onClick={() => setDurationHours(h)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                          durationHours === h
                            ? 'bg-gray-900 text-white'
                            : 'bg-app-surface-sunken text-app-text-secondary hover:bg-app-hover'
                        }`}
                      >
                        {lasts(h)}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-app-text-secondary mb-1">Passcode (optional)</label>
                  <input
                    type="text"
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    className="w-full rounded-lg border border-app-border px-3 py-2 text-sm font-mono"
                    placeholder="Leave blank for no passcode"
                  />
                  <p className="text-[10px] text-app-text-muted mt-0.5">At least 6 characters</p>
                </div>

                <p className="text-xs text-app-text-secondary">Anyone with the link can see it until then, without an account. Nobody can change it. You can stop sharing at any time.</p>

                {/* Actions */}
                <div className="flex gap-3 pt-2">
                  <button
                    onClick={onClose}
                    className="flex-1 py-2 rounded-lg border border-app-border text-sm text-app-text-secondary hover:bg-app-hover transition"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleCreate}
                    disabled={creating || passcodeTooShort}
                    className="flex-1 py-2 rounded-lg bg-gray-900 text-white text-sm font-medium hover:bg-gray-800 disabled:opacity-50 transition"
                  >
                    {creating ? 'Creating...' : 'Create Link'}
                  </button>
                </div>
              </>
            ) : (
              <>
                {/* Result */}
                <div className="bg-app-surface-raised rounded-xl p-3 space-y-2">
                  <label className="block text-[10px] font-medium text-app-text-secondary uppercase tracking-wider">Share Link</label>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 text-xs font-mono bg-app-surface border border-app-border rounded-lg px-3 py-2 truncate select-all">
                      {getShareUrl(token)}
                    </code>
                    <button
                      onClick={handleCopy}
                      className="px-3 py-2 rounded-lg bg-gray-900 text-white text-xs font-medium hover:bg-gray-800 transition flex-shrink-0"
                    >
                      {copied ? 'Copied!' : 'Copy'}
                    </button>
                  </div>
                </div>

                {/* QR */}
                <div className="flex justify-center">
                  <div className="bg-app-surface rounded-xl border border-app-border p-3">
                    <QRCode value={getShareUrl(token)} size={160} label="Resource share QR code" />
                  </div>
                </div>

                {/* Share actions */}
                <div className="flex gap-3">
                  {typeof navigator !== 'undefined' && 'share' in navigator && (
                    <button
                      onClick={handleWebShare}
                      className="flex-1 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition flex items-center justify-center gap-2"
                    >
                      <span>📤</span>
                      Share
                    </button>
                  )}
                  <button
                    onClick={onClose}
                    className="flex-1 py-2 rounded-lg border border-app-border text-sm text-app-text-secondary hover:bg-app-hover transition"
                  >
                    Done
                  </button>
                </div>

                {/* Summary */}
                <div className="flex items-center gap-3 text-[10px] text-app-text-muted justify-center">
                  <span>Works for {lasts(durationHours)}</span>
                  {passcode && <span>· Passcode protected</span>}
                  <span>· View only</span>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
