import type * as api from '@pantopus/api';

/**
 * The support cases of a task, as one of its two people may read them: the number, how it stands, by when support answers, and how it ended.
 * The words come from the server (backend/services/gigCases.js), for both sides.
 */
export default function TaskCases({ items }: { items: api.gigs.TaskCase[] }) {
  return items.map((one) => {
    const open = one.state === 'open';
    return (
      <section key={one.id} aria-label={`Support case ${one.case_no}`} data-testid="task-case" data-state={one.state}
        className={`rounded-xl border p-5 space-y-2 ${open ? 'border-amber-200 bg-amber-50' : 'border-app-border bg-app-surface'}`}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h3 className={`font-semibold ${open ? 'text-amber-900' : 'text-app-text'}`}>Support case {one.case_no}</h3>
          <p className={`text-sm font-medium ${open ? 'text-amber-900' : 'text-app-text-secondary'}`}>{one.leg_text ? `${one.leg_text} · ` : ''}{one.state_text}</p>
        </div>
        <p className={`break-words text-sm ${open ? 'text-amber-900' : 'text-app-text'}`}>{one.line}</p>
        {one.mine && one.said ? <p className={`break-words text-sm ${open ? 'text-amber-900' : 'text-app-text-secondary'}`}>You wrote: “{one.said}”</p> : null}
      </section>
    );
  });
}
