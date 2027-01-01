'use client';

// Someone who lives here told Pantopus this person moved out (homeMovedOutService). They keep their access while Pantopus
// looks into it, and can say they still live here, or leave the home.
import Link from 'next/link';
import { useState } from 'react';
import * as api from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { failureMessage } from '@/components/home/share/shareFailure';
import { removalLink } from '@/components/home/member-removals/removalModel';

export default function MovedOutNotice({ homeId, report, onChanged }: {
  homeId: string;
  report: NonNullable<api.homeOwnership.MovedOutReports['about_you']>;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const stillHere = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api.homeOwnership.answerMovedOutReport(homeId, report.id);
      toast.success('Thanks. Pantopus will see that you still live here.');
      onChanged();
    } catch (err: unknown) {
      toast.error(failureMessage(err, 'Your answer wasn’t saved. Please try again.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-labelledby="moved-out-heading" className="mb-4 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl p-4">
      <h2 id="moved-out-heading" className="text-sm font-semibold text-amber-900 dark:text-amber-200">Do you still live here?</h2>
      <p className="text-xs text-amber-800 dark:text-amber-300 mt-1">
        Someone who lives here told Pantopus you moved out. You keep your access while Pantopus looks into it.
        {report.answered && ' You said you still live here.'}
      </p>
      <div className="flex flex-wrap items-center gap-3 mt-3">
        {!report.answered && (
          <button type="button" disabled={busy} onClick={() => void stillHere()}
            className="px-3 py-1.5 text-sm font-semibold rounded-lg bg-amber-700 text-white hover:bg-amber-800 disabled:opacity-50">
            {busy ? '…' : 'I still live here'}
          </button>
        )}
        <Link href={removalLink(homeId, 'self')} className="text-sm font-medium underline text-amber-900 dark:text-amber-200">I moved out</Link>
      </div>
    </section>
  );
}
