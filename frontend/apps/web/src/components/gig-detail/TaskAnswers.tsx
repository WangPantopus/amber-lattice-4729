import { Lock } from 'lucide-react';
import type { GigAnswer } from '@pantopus/types';

/** What the poster filled in for this kind of task, in the server's own words. A lock marks what only they and the helper they pick read. */
export default function TaskAnswers({ answers, note, showLocks }: { answers?: GigAnswer[] | null; note?: string | null; showLocks: boolean }) {
  if (!answers?.length && !note) return null;
  return (
    <section aria-labelledby="task-answers" data-testid="gig-answers" className="rounded-xl border border-app-border bg-app-surface p-6">
      <h2 id="task-answers" className="text-xl font-semibold text-app-text">Good to know</h2>
      {answers?.length ? (
        <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3">
          {answers.map((one) => (
            <div key={one.key} className={`min-w-0 ${one.value.length > 60 ? 'col-span-2' : one.value.length > 24 ? 'col-span-2 sm:col-span-1' : ''}`}>
              <dt className="flex items-center gap-1 text-sm text-app-text-secondary">
                {one.label}
                {showLocks && one.helper_only ? <Lock aria-label="Only you and the helper you pick read this" className="h-3 w-3" /> : null}
              </dt>
              <dd className="mt-0.5 whitespace-pre-line break-words text-sm font-medium text-app-text">{one.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {note ? <p className="mt-3 text-xs text-app-text-secondary">{note}</p> : null}
    </section>
  );
}
