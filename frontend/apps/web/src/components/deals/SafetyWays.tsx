'use client';

// "Block Maya · Report Maya", beside "In danger? Call 911." (17-founder-review.md, 2.4): the two ways that exist, from where somebody says that they don't feel safe.

import { useState } from 'react';
import { blocks, users } from '@pantopus/api';
import ReportModal from '@/components/ui/ReportModal';
import { TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { toast } from '@/components/ui/toast-store';
import { NOT_CONFIRMED, isRefusal, reasonOf } from './words';

export default function SafetyWays({ safety, personId, task = false }: { safety: { block: string; report: string }; personId: string | null; /** It is said while calling a task off: the block doesn't do that by itself. */ task?: boolean }) {
  const [reporting, setReporting] = useState(false);
  const [blocked, setBlocked] = useState(false);
  if (!personId) return null;
  const block = async () => {
    if (!(await askFirst({ title: `${safety.block}?`, description: task ? 'They can’t write to you or see your things, and they aren’t told. This task goes on until you call it off below.'
      : 'They can’t write to you or see your things. A hold on a card between you is released like a cancellation, and they read only “This was canceled.”', confirmLabel: safety.block, cancelLabel: 'Not now', variant: 'destructive' }))) return;
    try { await blocks.blockUser(personId); setBlocked(true); toast.success('Blocked.'); } catch (error) { toast.error(isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED); }
  };
  return (
    <span className="flex flex-wrap gap-x-3">
      <button type="button" onClick={() => { void block(); }} disabled={blocked} className={`-ml-2 ${TEXT_BUTTON}`} data-testid="safety.block">{blocked ? 'Blocked' : safety.block}</button>
      <button type="button" onClick={() => setReporting(true)} className={TEXT_BUTTON} data-testid="safety.report">{safety.report}</button>
      {reporting ? <ReportModal open onClose={() => setReporting(false)} onSubmit={async (reason, details) => { await users.reportUser(personId, reason, details); setReporting(false); toast.success('Reported. Somebody at Pantopus looks at it.'); }} entityType="user" /> : null}
    </span>
  );
}
