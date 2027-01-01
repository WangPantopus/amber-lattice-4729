'use client';

// "What Pulse leaves out", from the new Pulse's Filters: the choices that hold every day, not only for this look (deals,
// safety alerts, political posts, muted topics). The phones' sheet has the same rows (`FeedPreferencesSheet`). The older
// Pulse keeps its own window (PulseScreen).

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { POST_TYPE_CONFIG, getPostTypeConfig } from '@pantopus/ui-utils';
import { useFeedPreferences } from '@/hooks/useFeedPreferences';
import { useDialogFocusTrap } from '@/lib/useDialogFocusTrap';

type TopicMute = NonNullable<Awaited<ReturnType<typeof api.posts.getMutedEntities>>['topic_mutes']>[number];
const MUTES_KEY = ['pulseTopicMutes'];

/** Topics whose name isn't their key's own words (`backend/services/pulse/topics.js`). */
const TOPIC_NAMES: Record<string, string> = { home_repairs: 'Home and repairs', kids_schools: 'Kids and schools', arts_culture: 'Arts and culture', sports: 'Sports and fitness' };
/** A kind of post by its name on Pulse; a topic by its own. */
const muteName = (topic: string) =>
  TOPIC_NAMES[topic] ?? (Object.hasOwn(POST_TYPE_CONFIG, topic) ? getPostTypeConfig(topic).label : topic.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()));

function Row({ title, line, on, onChange }: { title: string; line: string; on: boolean; onChange(on: boolean): void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={title}
      onClick={() => onChange(!on)}
      className="flex w-full items-center justify-between gap-3 border-b border-app-border-subtle py-3 text-left"
    >
      <span className="min-w-0">
        <span className="block text-sm font-medium text-app-text">{title}</span>
        <span className="mt-0.5 block text-xs text-app-text-secondary">{line}</span>
      </span>
      <span className={`relative inline-flex h-6 w-11 flex-shrink-0 rounded-full transition-colors ${on ? 'bg-primary-600' : 'bg-gray-300 dark:bg-gray-600'}`}>
        <span className={`mt-0.5 inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
      </span>
    </button>
  );
}

export default function FeedPreferencesPanel({ onClose, onChanged }: { onClose(): void; /** What Pulse shows is read again. */ onChanged(): void }) {
  const panel = useDialogFocusTrap<HTMLDivElement>(onClose);
  const { prefs, prefsError, retryPrefs, updatePref, actionError } = useFeedPreferences(() => {});
  const client = useQueryClient();
  const mutes = useQuery({ queryKey: MUTES_KEY, queryFn: async () => (await api.posts.getMutedEntities()).topic_mutes ?? [], staleTime: 0 });
  const [unmuting, setUnmuting] = useState(false);
  const [unmuteFailed, setUnmuteFailed] = useState(false);

  const change = async (...choices: [string, boolean][]) => {
    for (const [key, value] of choices) await updatePref(key, value);
    onChanged();
  };
  const unmute = async (mute: TopicMute) => {
    setUnmuting(true);
    setUnmuteFailed(false);
    try {
      await api.posts.unmuteEntity({ entityType: 'topic', entityId: mute.topic, ...(mute.area_id ? { areaId: mute.area_id } : {}) });
      await client.invalidateQueries({ queryKey: MUTES_KEY });
      onChanged();
    } catch {
      setUnmuteFailed(true);
    } finally {
      setUnmuting(false);
    }
  };
  const failed = actionError || (unmuteFailed ? 'Couldn’t unmute that. Try again.' : null);

  if (typeof document === 'undefined') return null;
  // Into the page's body: inside the app's <main> the phone tab bar and the round buttons would lie over it.
  return createPortal(
    <div className="fixed inset-0 z-[1200] flex items-end justify-center sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-black/40" aria-hidden onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="What Pulse leaves out"
        tabIndex={-1}
        className="relative max-h-[85dvh] w-full max-w-sm overflow-y-auto rounded-t-2xl bg-app-surface shadow-2xl outline-none sm:rounded-2xl"
      >
        <div className="flex items-center justify-between border-b border-app-border-subtle py-2 pl-5 pr-2">
          <h2 className="text-base font-semibold text-app-text">What Pulse leaves out</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="flex h-11 w-11 items-center justify-center text-app-text-muted transition hover:text-app-text">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <div className="px-5 pb-6 pt-2">
          {prefs ? (
            <>
              <Row title="Show deals" line="Deals and promotions from local businesses" on={!prefs.hide_deals_place} onChange={(on) => void change(['hideDealsPlace', !on])} />
              <Row title="Show safety alerts" line="Hazards, outages and safety warnings" on={!prefs.hide_alerts_place} onChange={(on) => void change(['hideAlertsPlace', !on])} />
              <Row
                title="Show political content"
                line="Hidden unless you turn it on"
                on={!!prefs.show_politics_place}
                onChange={(on) => void change(['showPoliticsPlace', on], ['showPoliticsConnections', on])}
              />
            </>
          ) : prefsError ? (
            <p className="py-4 text-sm text-app-text-secondary">
              Couldn’t load your choices.{' '}
              <button type="button" onClick={() => void retryPrefs()} className="min-h-[44px] font-semibold text-primary-600">Try again</button>
            </p>
          ) : (
            <div aria-label="Loading" className="space-y-3 py-3">
              {[0, 1, 2].map((i) => <div key={i} className="h-11 animate-pulse rounded-lg bg-app-surface-sunken" />)}
            </div>
          )}
          {failed && <p role="alert" className="pt-3 text-sm text-red-600">{failed}</p>}
          <h3 className="pb-1 pt-5 text-xs font-semibold text-app-text-secondary">Muted topics</h3>
          {mutes.isError ? (
            <p className="py-2 text-sm text-app-text-secondary">
              Couldn’t load your mutes.{' '}
              <button type="button" onClick={() => void mutes.refetch()} className="min-h-[44px] font-semibold text-primary-600">Try again</button>
            </p>
          ) : !mutes.data ? (
            <div aria-label="Loading" className="my-2 h-11 animate-pulse rounded-lg bg-app-surface-sunken" />
          ) : mutes.data.length === 0 ? (
            <p className="py-2 text-sm text-app-text-secondary">No muted topics.</p>
          ) : (
            <ul>
              {mutes.data.map((mute) => (
                <li key={`${mute.topic}:${mute.area_id ?? ''}`} className="flex items-center justify-between gap-3">
                  <span className="min-w-0 text-sm text-app-text">
                    {muteName(mute.topic)}
                    {mute.area_id && <span className="text-app-text-secondary"> · in one area</span>}
                  </span>
                  <button type="button" disabled={unmuting} aria-label={`Unmute ${muteName(mute.topic)}`} onClick={() => void unmute(mute)} className="min-h-[44px] px-2 text-sm font-semibold text-primary-600 disabled:opacity-50">
                    Unmute
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
