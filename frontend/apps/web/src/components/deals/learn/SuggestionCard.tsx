'use client';

// A suggestion (drawing 67; contract 10, section 4): where it comes from, what it would do and what it never does stand before
// the buttons. The three look alike, and none is chosen: only "Remember" keeps anything.

import { useState } from 'react';
import { dealLearning } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { QUIET_BUTTON } from '@/components/takenCareOf/parts';
import { toast } from '@/components/ui/toast-store';
import { InfoCard } from '../parts';
import { OFFLINE_NOT_SENT, codeOf, isRefusal, reasonOf } from '../words';
import { CHECK_MEMORY, NOTHING_CHANGED, NOT_AGAIN, REMEMBERED, useLearningChanged } from './learning';

/** Nobody knows whether it went. */
class Lost extends Error {}

export default function SuggestionCard({ suggestion, onAnswered, onStale }: {
  suggestion: dealLearning.Suggestion;
  /** What they chose, once it is saved. "once" keeps nothing: a sheet sets its own field. */
  onAnswered?: (answer: 'remember' | 'once' | 'no') => void;
  /** It isn't what the server would suggest now: the sheet reads it again. */
  onStale?: () => void;
}) {
  const offline = !useOnlineStatus().isOnline;
  const changed = useLearningChanged();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  if (gone === suggestion.seen) return null;
  const answer = async (choice: 'remember' | 'once' | 'no') => {
    if (busy) return;
    setBusy(choice); setProblem(null);
    try {
      await dealLearning.answerSuggestion({ id: suggestion.id, seen: suggestion.seen, answer: choice }).catch(async (error) => {
        if (isRefusal(error)) throw error;
        // Only the answer may have got lost: the lists say whether it went. What is suggested there can be about something else, so
        // its absence says nothing; "Just this time" keeps nothing either way.
        const now = await dealLearning.getLearning().catch(() => null);
        if (!now) throw new Lost();
        const went = choice === 'remember' ? now.preferences.some((one) => one.id === suggestion.id) : choice === 'no' ? now.declined.some((one) => one.id === suggestion.id) : now.suggestion?.id !== suggestion.id;
        if (!went) throw error;
      });
      toast.success(choice === 'remember' ? REMEMBERED : choice === 'no' ? NOT_AGAIN : 'Just this time. Nothing was kept.');
      setGone(suggestion.seen);
      onAnswered?.(choice);
      await changed();
    } catch (error) {
      // It says something else by now: the new words come with the next reading.
      if (codeOf(error) === 'SUGGESTION_CHANGED') { onStale?.(); await changed(); }
      setProblem(isRefusal(error) ? reasonOf(error) : error instanceof Lost ? CHECK_MEMORY : NOTHING_CHANGED);
    } finally {
      setBusy(null);
    }
  };
  return (
    <section aria-label="A suggestion" className="space-y-3 rounded-2xl border border-primary-200 bg-primary-50 p-4 dark:border-primary-800" data-testid="suggestion" data-id={suggestion.id}>
      <div className="space-y-1">
        <p className="text-[13px] font-bold uppercase tracking-wide text-app-text-secondary">A suggestion</p>
        <h3 className="break-words text-[17px] font-bold leading-6 text-app-text">{suggestion.title}</h3>
        <p className="text-[15px] leading-6 text-app-text-secondary">{suggestion.source_line}</p>
        <p className="text-[15px] leading-6 text-app-text">{suggestion.does}</p>
        <p className="text-[15px] leading-6 text-app-text-secondary">{suggestion.note}</p>
      </div>
      {problem ? <InfoCard tone="warn" title={problem} status testId="suggestion.problem" /> : null}
      {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
      <div className="flex flex-wrap gap-2">{suggestion.actions.map((one) => <button key={one.answer} type="button" onClick={() => { void answer(one.answer); }} disabled={busy !== null || offline} className={`flex-1 basis-28 ${QUIET_BUTTON}`} data-testid={`suggestion.${one.answer}`}>{busy === one.answer ? 'Saving…' : one.label}</button>)}</div>
    </section>
  );
}
