'use client';

import { useState } from 'react';
import * as api from '@pantopus/api';
import type { businessQuotes } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import SupportLinkedText from '@/components/scheduling/SupportLinkedText';

/**
 * The customer's Cancel job on a job whose visit the business dropped (the quote card, the visit's booking page, the
 * notice): "Cancel job & get refund" while a deposit is held. It asks first with what comes back (`cancel_text`), then
 * the deposit comes back in full and the job is called off, with no yes from the business. A refund that hasn't gone
 * through yet offers Try again, which never refunds twice.
 */
export default function CancelJobButton({ quoteId, label, cancelText, otherSide, className, disabled = false, onCard }: {
  quoteId: string;
  /** The server's `cancel_job_text`; "Cancel job" from a server that doesn't say. */
  label?: string | null;
  /** The server's `cancel_text` ("You get $96.00 back."), for the confirmation. */
  cancelText?: string | null;
  /** Who is told, when the server gives no cancel_text: "Marlow & Co.". */
  otherSide?: string | null;
  className: string;
  disabled?: boolean;
  /** The quote as it is now: after the job is called off, or as a refusal found it. */
  onCard?: (card: businessQuotes.BusinessQuoteCard) => void;
}) {
  const [busy, setBusy] = useState(false);

  const send = async (): Promise<void> => {
    setBusy(true);
    try {
      const result = await api.businessQuotes.cancelQuoteJob(quoteId);
      onCard?.(result.card);
      toast.success('Job cancelled.');
    } catch (error) {
      const problem = apiError(error);
      const data = (error as { data?: { card?: businessQuotes.BusinessQuoteCard; support_url?: string | null } } | null)?.data;
      if (data?.card) onCard?.(data.card);
      const pending = problem.code === 'refund_pending';
      toast.error(data?.support_url ? <SupportLinkedText text={problem.message} url={data.support_url} /> : problem.message,
        pending ? 12_000 : undefined, pending ? { label: 'Try again', onClick: () => void send(), testId: 'quote-refund-retry' } : undefined);
    } finally {
      setBusy(false);
    }
  };

  const ask = async () => {
    if (!(await confirmStore.open({
      title: 'Cancel the job?',
      description: cancelText || (otherSide ? `${otherSide} will be told.` : undefined),
      confirmLabel: 'Cancel the job', cancelLabel: 'Keep it', variant: 'destructive',
    }))) return;
    await send();
  };

  return (
    <button type="button" onClick={() => void ask()} disabled={busy || disabled} data-testid="quote-cancel-job" className={className}>
      {busy ? 'One moment…' : label || 'Cancel job'}
    </button>
  );
}
