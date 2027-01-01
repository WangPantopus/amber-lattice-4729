'use client';

// Today's long brief (founder, 2026-12-04) in At home's top card, in place of the one-line summary: the day in groups,
// each line one fetched fact with its source (an Around you line links to its page). The once-only question, "What should
// your brief watch for?", shows under it while the server says to ask, and opens again from the card's last line.
import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { hub } from '@pantopus/api';
import type { BriefInterests, HubDayBrief } from '@pantopus/types';
import { setNotificationPreferences } from '@/lib/me';

type Choice = NonNullable<HubDayBrief['question']>['choices'][number];

/** The chosen chips as the answer PUT /api/hub/preferences takes. */
function answerOf(choices: Choice[], chosen: Set<string>): BriefInterests {
  const kids = choices.filter((c) => chosen.has(c.id) && c.id.startsWith('kids:')).map((c) => c.id.slice(5)) as BriefInterests['kids'];
  const roads = choices.filter((c) => chosen.has(c.id) && c.id.startsWith('roads:')).map((c) => c.id.slice(6));
  return {
    kids,
    roads,
    outdoors: chosen.has('outdoors'),
    pets: chosen.has('pets'),
    government: chosen.has('government'),
  };
}

function BriefQuestion({ choices, onDone }: { choices: Choice[]; onDone: (saved: boolean) => void }) {
  const [chosen, setChosen] = useState(() => new Set(choices.filter((c) => c.selected).map((c) => c.id)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(answer: BriefInterests) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await hub.updateHubPreferences({ brief_interests: answer });
      setNotificationPreferences(saved.preferences);
      onDone(true);
    } catch {
      setError('Couldn’t save that. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="border-t border-app-border/50 bg-surface-muted px-5 py-4" data-testid="todayBriefQuestion">
      <h3 className="text-[15px] font-bold text-app-text">What should your brief watch for?</h3>
      <p className="mt-0.5 text-xs text-app-text-secondary">Asked once. You can change it here any time.</p>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="What your brief watches for">
        {choices.map((choice) => {
          const on = chosen.has(choice.id);
          return (
            <button
              key={choice.id}
              type="button"
              aria-pressed={on}
              data-testid={`todayBriefChoice_${choice.id}`}
              onClick={() => setChosen((now) => {
                const next = new Set(now);
                if (next.has(choice.id)) next.delete(choice.id); else next.add(choice.id);
                return next;
              })}
              className={`min-h-[36px] rounded-full border px-3 text-sm font-semibold transition ${on
                ? 'border-primary-600 bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300'
                : 'border-app bg-surface text-app-text hover-bg-app dark:bg-surface-dark'}`}
            >
              {choice.label}
            </button>
          );
        })}
      </div>
      {error ? <p className="mt-2 text-xs font-semibold text-red-600" role="alert">{error}</p> : null}
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => { void save({}); }}
          className="min-h-[44px] flex-1 rounded-xl border border-app bg-surface text-sm font-semibold text-app-text disabled:opacity-50 dark:bg-surface-dark"
        >
          Not now
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => { void save(answerOf(choices, chosen)); }}
          className="min-h-[44px] flex-1 rounded-xl bg-primary-600 text-sm font-semibold text-white disabled:opacity-50"
        >
          Save
        </button>
      </div>
    </div>
  );
}

export default function TodayDayBrief({ brief, onSaved }: { brief: HubDayBrief; onSaved: () => void }) {
  const question = brief.question;
  const [open, setOpen] = useState(false);
  // Answered here: hidden at once, before Today's next read says so.
  const [answered, setAnswered] = useState(false);
  const asking = !!question && (open || (question.ask && !answered));
  const day = new Date(`${brief.date}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'short', day: 'numeric' });

  return (
    <>
      <section className="mx-5 mb-4 border-t border-app-border/50 pt-3" aria-labelledby="today-day-brief" data-testid="todayDayBrief">
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="today-day-brief" className="text-[11px] font-extrabold uppercase tracking-wider text-app-text-secondary">{brief.title}</h2>
          <span className="text-[11px] text-app-text-muted">{day}</span>
        </div>
        {brief.groups.map((group) => (
          <div key={group.id} className="mt-3" data-testid={`todayBriefGroup_${group.id}`}>
            <h3 className="text-xs font-bold text-app-text">{group.title}</h3>
            <ul className="mt-1 space-y-1.5">
              {group.lines.map((line, index) => (
                <li key={line.id} className="text-[15px] leading-relaxed text-app-text">
                  {line.text}{' '}
                  {/* A source without a page is named once, after the last of its lines in a row. */}
                  {!line.source.url && group.lines[index + 1] && !group.lines[index + 1].source.url
                    && group.lines[index + 1].source.label === line.source.label ? null : line.source.url ? (
                    <a
                      href={line.source.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center whitespace-nowrap text-xs font-semibold text-primary-600 hover:underline dark:text-primary-400"
                    >
                      {line.source.label}<ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                    </a>
                  ) : (
                    <span className="whitespace-nowrap text-xs text-app-text-muted">{line.source.label}</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
        {question && !asking ? (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="mt-3 min-h-[44px] text-xs font-semibold text-primary-600 hover:underline dark:text-primary-400"
          >
            Choose what your brief watches for
          </button>
        ) : null}
      </section>
      {question && asking ? (
        <BriefQuestion
          key={question.choices.map((c) => `${c.id}${c.selected ? '+' : ''}`).join('|')}
          choices={question.choices}
          onDone={() => { setOpen(false); setAnswered(true); onSaved(); }}
        />
      ) : null}
    </>
  );
}
