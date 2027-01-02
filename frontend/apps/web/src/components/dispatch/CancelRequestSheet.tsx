'use client';

import { useState } from 'react';
import type { dispatch } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';

// The words tasks use for the same reasons.
const REASONS: Array<{ key: dispatch.DispatchCancelReason; label: string }> = [
  { key: 'changed_plans', label: 'Changed plans' },
  { key: 'found_someone_else', label: 'Found someone else' },
  { key: 'too_expensive', label: 'Too expensive' },
  { key: 'other', label: 'Other reason' },
];

/** Asks before a request is called off, and why, for who wants to say: only they read it again. */
export default function CancelRequestSheet({ line, onClose, onCancel }: {
  line: string; onClose: () => void; onCancel: (reason: dispatch.DispatchCancelReason | null) => void;
}) {
  const [reason, setReason] = useState<dispatch.DispatchCancelReason | null>(null);
  return (
    <BottomSheet open onClose={onClose} title="Cancel this request?" footer={(
      <div className="flex flex-col-reverse gap-2 sm:flex-row">
        <button type="button" onClick={onClose} className="min-h-[44px] flex-1 rounded-xl border border-app-border px-4 text-[15px] font-semibold text-app-text hover:bg-app-hover">Keep it</button>
        <button type="button" data-testid="dispatch.cancel.yes" onClick={() => onCancel(reason)}
          className="min-h-[44px] flex-1 rounded-xl bg-red-600 px-4 text-[15px] font-semibold text-white hover:bg-red-700">Cancel request</button>
      </div>
    )}>
      <p className="text-[15px] text-app-text">{line}</p>
      <fieldset className="mt-3">
        <legend className="text-sm text-app-text-secondary">Why, if you’d like to say. Only you see it here.</legend>
        {REASONS.map((r) => (
          <label key={r.key} className="flex min-h-[44px] cursor-pointer items-center gap-3 text-[15px] text-app-text">
            {/* Pressed again, a chosen one is taken back: none is needed. */}
            <input type="radio" name="dispatch-cancel-reason" value={r.key} checked={reason === r.key} onChange={() => setReason(r.key)}
              onClick={() => { if (reason === r.key) setReason(null); }} className="h-4 w-4 accent-primary-600" />
            {r.label}
          </label>
        ))}
      </fieldset>
    </BottomSheet>
  );
}
