'use client';

import type { Notification } from '@pantopus/types';
import CancelJobButton from './CancelJobButton';

/**
 * "Cancel job & get refund" on a notice that offers it (`metadata.action: "cancel_job"`: the customer's notices while a
 * job's visit is dropped and its deposit held), as on the quote card and the visit's booking page. Its words and its
 * confirmation are the notice's (`cancel_job_text`, `cancel_text`); a refusal (the job was booked again, or is over)
 * shows the server's sentence. Every other notice draws nothing.
 */
export default function NoticeCancelJob({ notif, className = '' }: { notif: Notification; className?: string }) {
  const meta = notif.metadata || {};
  if (meta.action !== 'cancel_job' || typeof meta.quote_id !== 'string') return null;
  return (
    // A row opens its notice on a click; this button's clicks and keys stay its own.
    <div className={className} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <CancelJobButton quoteId={meta.quote_id}
        label={typeof meta.cancel_job_text === 'string' ? meta.cancel_job_text : 'Cancel job & get refund'}
        cancelText={typeof meta.cancel_text === 'string' ? meta.cancel_text : null}
        className="inline-flex h-8 items-center rounded-lg border border-app-border px-3 text-xs font-semibold text-app-text hover:bg-app-hover disabled:opacity-60" />
    </div>
  );
}
