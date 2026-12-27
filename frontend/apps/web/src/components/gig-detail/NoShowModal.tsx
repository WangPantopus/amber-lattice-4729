'use client';

import { AlertTriangle } from 'lucide-react';
import ModalShell from '@/components/ui/ModalShell';

const MAX_NOTE_LENGTH = 1000;

interface NoShowCheck {
  can_report: boolean;
  reason?: string;
  minutes_overdue?: number;
  hours_since_accept?: number;
  expected_start?: string;
  can_report_after?: string;
  /** Whether a time was agreed: without one there is no fee and no mark. */
  agreed_time?: boolean;
  /** What a report leads to, in the server's words. */
  consequences?: string[];
}

interface NoShowModalProps {
  open: boolean;
  isOwner: boolean;
  noShowCheck: NoShowCheck | null;
  noShowDescription: string;
  onChangeDescription: (text: string) => void;
  reportingNoShow: boolean;
  onSubmit: () => void;
  onClose: () => void;
}

export default function NoShowModal({
  open,
  isOwner,
  noShowCheck,
  noShowDescription,
  onChangeDescription,
  reportingNoShow,
  onSubmit,
  onClose,
}: NoShowModalProps) {
  return (
    <ModalShell
      open={open}
      onClose={onClose}
      icon={AlertTriangle}
      iconColor="#ea580c"
      iconBgColor="#fff7ed"
      title="Report No-Show"
      subtitle={
        isOwner
          ? "Your helper didn’t come or start as agreed."
          : 'The poster is unresponsive and the task cannot proceed.'
      }
      cancelLabel="Go Back"
      onCancel={onClose}
      cancelDisabled={reportingNoShow}
      submitLabel="Report No-Show"
      onSubmit={onSubmit}
      submitDisabled={reportingNoShow}
      submitting={reportingNoShow}
    >
      {/* Consequences info */}
      <div className="rounded-lg bg-orange-50 border border-orange-200 p-4 mb-4">
        <p className="text-sm font-medium text-orange-900 mb-2">What happens when you report:</p>
        <ul className="space-y-1 text-sm text-orange-800">
          {(noShowCheck?.consequences ?? ['The task is called off.']).map((line) => <li key={line}>&bull; {line}</li>)}
        </ul>
      </div>

      {/* When it was agreed for, or since when nobody answers. Without an agreed time nobody is late. */}
      {noShowCheck && ((noShowCheck.agreed_time !== false && noShowCheck.expected_start) || (noShowCheck.hours_since_accept ?? 0) > 0) ? (
        <div className="rounded-lg bg-app-surface-sunken p-4 mb-4 space-y-1">
          {noShowCheck.agreed_time !== false && noShowCheck.expected_start ? (
            <p className="text-sm text-app-text-secondary">
              Agreed for {new Date(noShowCheck.expected_start).toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
            </p>
          ) : null}
          {(noShowCheck.hours_since_accept ?? 0) > 0 ? <p className="text-sm text-app-text-secondary">Picked {noShowCheck.hours_since_accept} hours ago, no answer since.</p> : null}
        </div>
      ) : null}

      {/* Description input */}
      <div>
        <label className="block text-sm font-medium text-app-text-strong mb-1.5">
          Additional details (optional)
        </label>
        <textarea
          value={noShowDescription}
          onChange={(e) => onChangeDescription(e.target.value)}
          placeholder="Describe what happened..."
          maxLength={MAX_NOTE_LENGTH}
          disabled={reportingNoShow}
          rows={3}
          className="w-full px-3 py-2 border border-app-border rounded-lg text-sm text-app-text placeholder:text-app-text-muted focus:outline-none focus:ring-2 focus:ring-orange-400 focus:border-orange-400 disabled:opacity-50 resize-none"
        />
        <p className="text-xs text-app-text-muted mt-1 text-right">
          {noShowDescription.length}/{MAX_NOTE_LENGTH}
        </p>
      </div>
    </ModalShell>
  );
}
