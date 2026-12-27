'use client';

// One discussion (docs/product/deal-agent/05-negotiation-contract.md, section 5): read when it opens, when the window comes back, when
// something on the task changes, after every step and once the time to answer has passed. A step is sent once: its own id is
// kept for a second try of the same tap, and when its answer got lost the page is looked at before anything is said.

import { useCallback, useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { deals, getAuthToken } from '@pantopus/api';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import { useBadges } from '@/contexts/BadgeContext';
import { askingAdult } from '@/lib/askingAdult';
import { COMPARE_KEY, DEAL_KEY, TALKS_KEY, TALK_KEY } from './keys';
import { NOT_CONFIRMED, NOT_SENT, codeOf, isRefusal, reasonOf, statusOf } from './words';

const EVENTS = ['gig:bid-update', 'gig:bid-accepted', 'gig:status-change'];
const again = (count: number, error: unknown) => count < 1 && (statusOf(error) ?? 500) >= 500;

/** Hears of the task for as long as the page is open, whatever is open on it. What is drawn below only listens. */
export function useGigRoom(gigId: string) {
  const { socket } = useBadges();
  useEffect(() => {
    if (!socket) return undefined;
    socket.emit('gig:join', { gigId });
    return () => { socket.emit('gig:leave', { gigId }); };
  }, [socket, gigId]);
}
function useGigChanges(enabled: boolean, onChange: () => void) {
  const { socket } = useBadges();
  useEffect(() => {
    if (!enabled || !socket) return undefined;
    for (const name of EVENTS) socket.on(name, onChange);
    return () => { for (const name of EVENTS) socket.off(name, onChange); };
  }, [enabled, socket, onChange]);
}

export function useTalk(gigId: string, talkId: string | null, enabled = true) {
  const client = useQueryClient();
  const on = enabled && !!talkId && typeof window !== 'undefined' && !!getAuthToken();
  const query = useQuery({ queryKey: [...TALK_KEY, gigId, talkId], queryFn: () => deals.getTalk(gigId, String(talkId)), enabled: on, staleTime: 0, refetchOnWindowFocus: true, retry: again });
  const read = useCallback(() => { void client.invalidateQueries({ queryKey: [...TALK_KEY, gigId, talkId] }); }, [client, gigId, talkId]);
  useGigChanges(on, read);
  const by = query.data?.answer_by ? Date.parse(query.data.answer_by) : null;
  useEffect(() => {
    if (!by || by <= Date.now()) return undefined;
    const timer = setTimeout(read, Math.min(by - Date.now() + 1000, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [by, read]);
  return query;
}

/** A helper's own discussion on a task, and whether one can begin. */
export function useMyTalks(gigId: string, enabled: boolean) {
  const client = useQueryClient();
  const on = enabled && typeof window !== 'undefined' && !!getAuthToken();
  useGigChanges(on, useCallback(() => { void client.invalidateQueries({ queryKey: [...TALKS_KEY, gigId] }); }, [client, gigId]));
  return useQuery({ queryKey: [...TALKS_KEY, gigId], queryFn: () => deals.getTalks(gigId), enabled: on, staleTime: 0, refetchOnWindowFocus: true, retry: again });
}

/** What a step needs to know of the page it is on: a task's discussion, or an item's. */
export interface TalkLike { id: string; revision: number; steps: { mine: boolean; automatic: boolean; revision: number }[] }
/** What became of a step. `words`: why it didn't go. `stale`: the page has moved on, so what was being written is about an older one. */
export interface WentOf<T> { talk: T | null; words: string | null; stale: boolean; /** Another discussion with this person, to open instead. */ other?: string; error?: unknown }
export type Went = WentOf<deals.Talk>;

/** Every page that shows any of it is read again. */
export function useTalkChanged(gigId: string) {
  const client = useQueryClient();
  return useCallback(async (talk: deals.Talk | null) => {
    if (talk) {
      // An answer that was on its way before this one is older.
      await client.cancelQueries({ queryKey: [...TALK_KEY, gigId, talk.id] });
      client.setQueryData([...TALK_KEY, gigId, talk.id], talk);
    }
    void client.invalidateQueries({ queryKey: [...COMPARE_KEY, gigId] });
    void client.invalidateQueries({ queryKey: [...TALKS_KEY, gigId] });
    void client.invalidateQueries({ queryKey: DEAL_KEY });
    needsYouChanged(client);
  }, [client, gigId]);
}

/**
 * Sends one step. `lookUp` finds the discussion when the answer got lost: the one that is open, or, for a first offer, the one
 * it may have begun.
 */
export const useTalkStep = (gigId: string) => useStepOf<deals.Talk>(useTalkChanged(gigId));

/** `changed`: takes the newest page, and has everything else that shows it read again. */
export function useStepOf<T extends TalkLike>(changed: (talk: T | null) => Promise<void>) {
  const kept = useRef<{ what: string; id: string } | null>(null);
  return useCallback(async ({ what, revision = 0, send, lookUp }: { what: unknown; revision?: number; send: (requestId: string) => Promise<T>; lookUp: () => Promise<T | null> }): Promise<WentOf<T>> => {
    const said = JSON.stringify([what, revision]);
    const id = kept.current?.what === said ? kept.current.id : crypto.randomUUID();
    kept.current = { what: said, id };
    try {
      const talk = await askingAdult(() => send(id));
      kept.current = null;
      await changed(talk);
      return { talk, words: null, stale: false };
    } catch (error) {
      if (isRefusal(error)) {
        kept.current = null;
        const data = (error as { data?: { talk?: T | null; talk_id?: string } }).data;
        await changed(data?.talk ?? null);
        return { talk: data?.talk ?? null, words: reasonOf(error), stale: statusOf(error) === 409, other: data?.talk_id, error };
      }
      if (codeOf(error) === 'TALK_UNAVAILABLE') return { talk: null, words: (error as Error).message, stale: false, error };
      // Only the answer was lost, or all of it: what the page says now decides. The same tap keeps its id either way.
      let now: T | null;
      try { now = await lookUp(); } catch { return { talk: null, words: NOT_CONFIRMED, stale: false, error }; }
      if (!now) return { talk: null, words: NOT_SENT, stale: false, error };
      await changed(now);
      // A step of their own Pantopus in between isn't the one they sent.
      if (now.steps.some((step) => step.mine && !step.automatic && step.revision > revision)) { kept.current = null; return { talk: now, words: null, stale: false }; }
      return { talk: now, words: NOT_SENT, stale: now.revision !== revision, error };
    }
  }, [changed]);
}
