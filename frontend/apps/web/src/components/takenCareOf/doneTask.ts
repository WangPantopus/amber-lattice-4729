'use client';

// "Done" on a household task in Needs you. It leaves the list at once, with Undo. The server hears when the Undo time
// ends or the person leaves the page, not before: telling it notifies whoever made the task, and that can't be undone.

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { NEEDS_YOU_KEY } from './keys';

export const UNDO_MS = 5000;

export interface DoneTask { itemId: string; homeId: string; taskId: string; title: string }

interface State {
  /** The one that can still be undone. */
  undo: DoneTask | null;
  /** Off the list, by item: null until the server has it, then when it had it. A list read before that still names it. */
  gone: ReadonlyMap<string, number | null>;
}

let state: State = { undo: null, gone: new Map() };
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const EMPTY: State = { undo: null, gone: new Map() };

function set(next: State): void {
  state = next;
  listeners.forEach((listener) => listener());
}

function goneWith(id: string, told: number | null): ReadonlyMap<string, number | null> {
  return new Map(state.gone).set(id, told);
}

function without(id: string): ReadonlyMap<string, number | null> {
  const gone = new Map(state.gone);
  gone.delete(id);
  return gone;
}

/** Tells the server about the one waiting. `closing`: the page is going away, so the request has to outlive it. */
function send(client: QueryClient, closing = false): void {
  const task = state.undo;
  if (!task) return;
  if (timer) clearTimeout(timer);
  timer = null;
  set({ ...state, undo: null });
  const told = closing
    ? fetch(`${api.getApiBaseUrl()}/api/homes/${task.homeId}/tasks/${task.taskId}`, {
      method: 'PUT', keepalive: true, credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...api.fetchAuthHeaders('PUT') }, body: JSON.stringify({ status: 'done' }),
    }).then((response) => { if (!response.ok) throw new Error(String(response.status)); })
    : api.homeProfile.updateHomeTask(task.homeId, task.taskId, { status: 'done' });
  told.then(
    () => {
      set({ ...state, gone: goneWith(task.itemId, Date.now()) });
      void client.invalidateQueries({ queryKey: NEEDS_YOU_KEY });
    },
    () => {
      set({ ...state, gone: without(task.itemId) });
      toast.error('That didn’t save. Try again.');
      void client.invalidateQueries({ queryKey: NEEDS_YOU_KEY });
    },
  );
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** For the pages that show Needs you. Leaving one tells the server about the task that was waiting. `onDone`: the person acted. */
export function useDoneTask(onDone?: () => void) {
  const client = useQueryClient();
  const now = useSyncExternalStore(subscribe, () => state, () => EMPTY);
  const done = useCallback((task: DoneTask) => {
    onDone?.();
    send(client); // The one before it can't be undone any more.
    set({ undo: task, gone: goneWith(task.itemId, null) });
    timer = setTimeout(() => send(client), UNDO_MS);
  }, [client, onDone]);
  const undo = useCallback(() => {
    if (!state.undo) return;
    if (timer) clearTimeout(timer);
    timer = null;
    set({ undo: null, gone: without(state.undo.itemId) });
  }, []);
  useEffect(() => {
    const leaving = () => send(client, true);
    // A phone's browser can be closed from the background without another word.
    const hidden = () => { if (document.visibilityState === 'hidden') leaving(); };
    window.addEventListener('pagehide', leaving);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pagehide', leaving);
      document.removeEventListener('visibilitychange', hidden);
      send(client);
    };
  }, [client]);
  return { ...now, done, undoIt: undo };
}
