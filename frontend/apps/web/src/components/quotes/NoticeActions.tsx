'use client';

import type { Notification } from '@pantopus/types';
import CancelJobButton from './CancelJobButton';

const ACTION = 'inline-flex h-8 items-center rounded-lg border border-app-border px-3 text-xs font-semibold text-app-text hover:bg-app-hover disabled:opacity-60';

/**
 * What a notice offers besides opening it, from its metadata (CONTRACT §1.5):
 * - `action: "cancel_job"` (the customer's notices while a job's visit is dropped and its deposit held): Cancel job &
 *   get refund, as on the quote card and the visit's booking page, in the notice's own words (`cancel_job_text`) and
 *   with its confirmation (`cancel_text`). A refusal (the job was booked again, or is over) shows the server's sentence.
 * - `support_url` (a refund Pantopus couldn't make, whose words name support): Contact Pantopus support, opening it.
 * Every other notice draws nothing.
 */
export default function NoticeActions({ notif, className = '' }: { notif: Notification; className?: string }) {
  const meta = notif.metadata || {};
  const cancelJob = meta.action === 'cancel_job' && typeof meta.quote_id === 'string';
  const support = typeof meta.support_url === 'string' && /^(mailto:|https:\/\/)/i.test(meta.support_url) ? meta.support_url : null;
  if (!cancelJob && !support) return null;
  return (
    // A row opens its notice on a click; these keep their clicks and keys to themselves.
    <div className={`flex flex-wrap gap-2 ${className}`} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {cancelJob && (
        <CancelJobButton quoteId={meta.quote_id}
          label={typeof meta.cancel_job_text === 'string' ? meta.cancel_job_text : 'Cancel job & get refund'}
          cancelText={typeof meta.cancel_text === 'string' ? meta.cancel_text : null}
          className={ACTION} />
      )}
      {support && <a href={support} data-testid="notice-support-link" className={ACTION}>Contact Pantopus support</a>}
    </div>
  );
}
