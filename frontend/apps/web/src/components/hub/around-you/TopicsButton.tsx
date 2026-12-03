'use client';

// Around you's Topics (2026-12-02): every local topic is on by default; politics, crime and sports (the ones the server
// marks `mutable`) can be muted here, and a mute also applies to the Morning and Evening Briefings. Muted topics leave
// the chips, the lead, the stories, the shelves and the Briefings (the server filters; this page reads again).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Settings2 } from 'lucide-react';
import * as api from '@pantopus/api';
import type { AroundYouMagazine, StoryTopicId } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { queryKeys } from '@/lib/query-keys';

/** The person's muted topics with a change being saved shown at once, and the way to change one. */
export function useTopicMutes(magazine: Pick<AroundYouMagazine, 'muted_topics' | 'topics'> | null) {
  const queryClient = useQueryClient();
  const [override, setOverride] = useState<StoryTopicId[] | null>(null);
  const saving = useRef(false);
  const muted = override ?? magazine?.muted_topics ?? [];
  const latest = useRef(muted);
  latest.current = muted;

  const setMuted = useCallback(async (topic: StoryTopicId, mute: boolean): Promise<boolean> => {
    if (saving.current) return false;
    const before = latest.current;
    const next = mute ? [...new Set([...before, topic])] : before.filter((id) => id !== topic);
    saving.current = true;
    setOverride(next);
    try {
      await api.aroundYou.updatePreferences(next);
      // The magazine, its lists and Today's briefing rows all leave the topic out from the next read.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['hub', 'around'] }),
        queryClient.invalidateQueries({ queryKey: ['hub', 'around-prefs'] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.hubToday() }),
      ]);
      return true;
    } catch {
      toast.error('Couldn’t update your topics. Please try again.');
      return false;
    } finally {
      saving.current = false;
      setOverride(null);
    }
  }, [queryClient]);

  return { muted, setMuted };
}

/** The topics that may be muted, with their names. */
export function mutableTopics(magazine: Pick<AroundYouMagazine, 'topics'> | null) {
  return (magazine?.topics ?? []).filter((topic) => topic.mutable && topic.id !== 'all' && topic.id !== 'talked');
}

/** "Topics ⚙" or "Topics · 2 muted", and the panel that mutes them. */
export default function TopicsButton({ magazine }: { magazine: AroundYouMagazine }) {
  const [open, setOpen] = useState(false);
  const { muted, setMuted } = useTopicMutes(magazine);
  const mutables = mutableTopics(magazine);
  const panelRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const mutedCount = muted.length;

  useEffect(() => {
    if (!open) return undefined;
    panelRef.current?.querySelector<HTMLButtonElement>('button[data-topic]')?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!panelRef.current?.contains(target) && !buttonRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', onPointer);
    };
  }, [open]);

  if (!mutables.length && !mutedCount) return null;
  return (
    // On a phone the button sits left of Refresh, so the panel hangs from the Today header's right edge (the header row
    // is the positioned box there); from 640 px it hangs from the button itself.
    <div className="sm:relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={mutedCount ? `Topics, ${mutedCount} muted` : 'Topics'}
        data-testid="aroundYouTopics"
        className="flex h-9 items-center gap-1.5 rounded-xl border border-app bg-surface px-3 text-xs font-semibold text-app-text-strong transition hover-bg-app"
      >
        <span>Topics</span>
        {mutedCount ? (
          <span className="rounded-full bg-primary-600 px-1.5 py-0.5 text-[10px] font-bold text-white">{mutedCount} muted</span>
        ) : (
          <Settings2 className="h-3.5 w-3.5 text-app-text-muted" aria-hidden="true" />
        )}
      </button>
      {open ? (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Around you topics"
          // Tabbing out of the panel closes it, as a click elsewhere does.
          onBlur={(event) => {
            const to = event.relatedTarget as Node | null;
            if (to && !event.currentTarget.contains(to) && !buttonRef.current?.contains(to)) setOpen(false);
          }}
          className="absolute right-0 top-full z-40 mt-2 w-[min(22rem,calc(100vw-2rem))] rounded-2xl border border-app bg-surface p-4 shadow-xl"
          data-testid="aroundYouTopicsPanel"
        >
          <div className="mb-3 flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-app-text">Around you topics</h2>
              <p className="mt-0.5 text-xs leading-relaxed text-app-text-secondary">
                Every local topic is on until you mute it. Mutes also apply to your Morning and Evening Briefings.
              </p>
            </div>
            <button
              type="button"
              onClick={() => { setOpen(false); buttonRef.current?.focus(); }}
              className="-mr-1 -mt-1 flex-shrink-0 rounded-lg px-2 py-1 text-xs font-bold text-primary-600 hover-bg-app"
              data-testid="aroundYouTopicsDone"
            >
              Done
            </button>
          </div>
          <ul className="space-y-2">
            {mutables.map((topic) => {
              const isMuted = muted.includes(topic.id);
              return (
                <li key={topic.id}>
                  <button
                    type="button"
                    data-topic={topic.id}
                    role="switch"
                    aria-checked={!isMuted}
                    onClick={() => { void setMuted(topic.id, !isMuted); }}
                    data-testid={`aroundYouMute_${topic.id}`}
                    className={`flex w-full items-center justify-between rounded-xl border border-app px-3 py-2.5 text-left text-sm font-semibold text-app-text transition hover-bg-app ${
                      isMuted ? 'bg-surface-muted' : 'bg-surface'
                    }`}
                  >
                    <span>{topic.label}</span>
                    {/* The switch itself says on or off; the word is for the eye. */}
                    <span aria-hidden="true" className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                      isMuted ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-600'
                    }`}>
                      {isMuted ? 'Muted' : 'On'}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
