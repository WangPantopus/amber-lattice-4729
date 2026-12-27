'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import * as api from '@pantopus/api';
import TaskAttachmentList from './TaskAttachmentList';
import { recurrenceStatusText, validAutomaticTaskRecurrence, type AutomaticTaskRecurrence } from './tasks/homeTaskModel';
import { RETURN_REFRESH_MS, transientFailure } from './returnRefresh';
import { fetchMe } from '@/lib/me';
import { myHomesQuery } from '@/lib/myHomes';
import { NEEDS_YOU_KEY } from '../takenCareOf/keys';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const statuses: Record<string, string> = { open: 'Open', in_progress: 'In progress', done: 'Done', canceled: 'Canceled' };
type Task = { id: string; home_id: string; title: string; status: string; description?: string | null;
  due_at?: string | null; task_type?: string; recurrence_rule?: string | null; automatic_recurrence?: AutomaticTaskRecurrence | null };
type Response = { task: Task; task_session: api.HomeTaskSessionScope };
const ignoreAttachmentAccess = (_allowed: boolean) => {};

/** A notification identifies a task; only a new authorized read exposes its content. */
export default function HomeTaskNotificationDetail({ homeId, taskId }: { homeId: string; taskId: string }) {
  const [task, setTask] = useState<Task | null>(null);
  const [scope, setScope] = useState<api.HomeTaskSessionScope | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retired, setRetired] = useState(false);
  const reload = useRef<() => void>(() => {});
  const latest = useRef({ homeId, taskId }); latest.current = { homeId, taskId };

  useEffect(() => {
    setTask(null); setScope(null); setError(''); setRetired(false); setLoading(true);
    let mounted = true;
    let invalidated = false;
    let generation = 0;
    let working = false;
    let lastRead = 0, shown = false;
    let actorId: string | null = null;
    let bound: api.HomeTaskSessionScope | null = null;
    const token = api.getAuthToken();
    const origin = api.getApiBaseUrl();
    let marker: string | null | undefined;
    try { marker = localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY); } catch { /* A missing storage proof retires this view. */ }
    const retire = () => {
      invalidated = true; generation++;
      if (mounted) { setTask(null); setScope(null); setLoading(false); setRetired(true); setError(''); }
    };
    const current = () => {
      if (!mounted || invalidated) return false;
      try {
        if (!token || marker === undefined || api.getAuthToken() !== token || api.getApiBaseUrl() !== origin
          || localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY) !== marker
          || latest.current.homeId !== homeId || latest.current.taskId !== taskId) {
          retire(); return false;
        }
      } catch { retire(); return false; }
      return true;
    };
    const active = (ticket: number) => current() && ticket === generation;
    // A background re-read (coming back to the page) keeps the task on screen until the newer answer arrives.
    const load = async (background = false) => {
      if (working || !current()) return;
      if (!uuid.test(homeId) || !uuid.test(taskId)) {
        setTask(null); setLoading(false); setError('This task link is invalid.'); return;
      }
      const ticket = ++generation;
      working = true; lastRead = Date.now();
      if (!background) { shown = false; setTask(null); setScope(null); setLoading(true); setError(''); }
      try {
        if (!actorId) {
          const profile = await fetchMe();
          if (!active(ticket)) return;
          if (!uuid.test(profile.id)) throw new Error('Invalid current account');
          actorId = profile.id;
        }
        const result = await api.get<Response>(`/api/homes/${homeId}/tasks/${taskId}`, undefined,
          { headers: api.taskSessionHeaders(bound || undefined) });
        if (!active(ticket)) return;
        const proof = result.task_session;
        if (!proof || proof.actor_id !== actorId || proof.home_id !== homeId || !/^[a-f0-9]{64}$/.test(proof.session_scope)
          || (bound && proof.session_scope !== bound.session_scope)) { retire(); return; }
        if (!result.task || result.task.id !== taskId || result.task.home_id !== homeId
          || !validAutomaticTaskRecurrence(result.task.automatic_recurrence)
          || typeof result.task.title !== 'string' || !result.task.title.trim()
          || ['description', 'due_at', 'recurrence_rule'].some(key => {
            const value = result.task[key as keyof Task];
            return value != null && typeof value !== 'string';
          })
          || !Object.hasOwn(statuses, result.task.status)) throw new Error('Invalid task response');
        bound = { ...proof };
        shown = true; setTask(result.task); setScope(bound); setError('');
      } catch (failure) {
        if (!active(ticket)) return;
        const response = failure as { statusCode?: number; code?: string; data?: { code?: string } };
        if (response?.statusCode === 401 || response?.code === 'SESSION_SCOPE_CHANGED' || response?.data?.code === 'SESSION_SCOPE_CHANGED') retire();
        else if (background && transientFailure(failure)) return;
        else {
          shown = false; setTask(null); setScope(null);
          setError(response?.statusCode === 403 || response?.statusCode === 404
            ? 'This task is unavailable or your access has changed.' : 'This task could not be loaded. Try again.');
        }
      } finally {
        working = false;
        if (mounted && !invalidated && ticket === generation) setLoading(false);
      }
    };
    reload.current = () => { void load(); };
    // Coming back keeps the task and re-reads it behind the scenes at most every 30 s: a network or server
    // blip keeps it, a refusal shows why. An account or session change retires the page.
    const visibility = () => {
      if (document.visibilityState === 'hidden' || working || Date.now() - lastRead < RETURN_REFRESH_MS) return;
      void load(shown);
    };
    const sessionChanged = (event: StorageEvent) => {
      if (event.key === null || event.key === api.AUTH_SESSION_CHANGE_KEY) retire();
    };
    const unsubscribe = api.onTokenChange(retire);
    window.addEventListener('storage', sessionChanged);
    document.addEventListener('visibilitychange', visibility);
    void load();
    return () => {
      mounted = false; generation++;
      unsubscribe();
      window.removeEventListener('storage', sessionChanged);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [homeId, taskId]);

  const retry = useCallback(() => reload.current(), []);

  // Which home it is for: somebody with two reads it here, since Today and a notice open this page directly.
  const homes = useQuery(myHomesQuery());
  const homeName = homes.data?.homes?.find((home) => home.id === homeId)?.name || null;
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const setStatus = async (status: 'done' | 'open') => {
    if (!task || !scope || saving) return;
    setSaving(true); setSaveError('');
    try {
      await api.homeProfile.updateHomeTask(homeId, taskId, { status }, scope);
      if (latest.current.homeId !== homeId || latest.current.taskId !== taskId) return;
      setTask((shownTask) => (shownTask && shownTask.id === taskId ? { ...shownTask, status } : shownTask));
      void queryClient.invalidateQueries({ queryKey: NEEDS_YOU_KEY });
    } catch (failure) {
      setSaveError((failure as { statusCode?: number })?.statusCode === 403
        ? 'You can’t change this task. Ask whoever manages the home.' : 'That didn’t save. Try again.');
    } finally { setSaving(false); }
  };
  const dueDate = task?.due_at ? new Date(task.due_at) : null;
  return <main className="mx-auto max-w-3xl space-y-5 px-4 py-8">
    <Link href={uuid.test(homeId) ? `/app/homes/${homeId}/dashboard?tab=tasks` : '/app/notifications'}
      className="text-sm text-app-text-secondary underline">{homeName ? `Back to tasks for ${homeName}` : 'Back to Home tasks'}</Link>
    {retired ? <section role="alert" className="rounded-xl border border-app-border p-5">
      <p>Your signed-in session changed. Reload this task to continue.</p>
      <button type="button" className="mt-3 underline" onClick={() => window.location.reload()}>Reload task</button>
    </section> : <>
      {loading && <p role="status">Loading task…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !task && <button type="button" className="rounded-lg border border-app-border px-4 py-2" onClick={retry}>Retry task</button>}
      {task && scope && <>
        <section aria-label="Home task details" className="space-y-4 rounded-2xl border border-app-border bg-app-surface p-6">
          <div className="flex items-start justify-between gap-4">
            <h1 className="break-words text-2xl font-semibold">{task.title}</h1>
            <span className="shrink-0 rounded-full border border-app-border px-3 py-1 text-sm">{statuses[task.status]}</span>
          </div>
          {task.description && <p className="whitespace-pre-wrap break-words">{task.description}</p>}
          {homeName && <p className="text-sm text-app-text-secondary">For {homeName}</p>}
          {dueDate && Number.isFinite(dueDate.getTime()) && <p className="text-sm text-app-text-secondary">Due {dueDate.toLocaleString()}</p>}
          {recurrenceStatusText(task.automatic_recurrence, task.recurrence_rule) && <p className="text-sm text-app-text-secondary">{recurrenceStatusText(task.automatic_recurrence, task.recurrence_rule)}</p>}
          {(task.status === 'open' || task.status === 'in_progress') && <button type="button" disabled={saving} onClick={() => void setStatus('done')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
            <Check className="h-4 w-4" aria-hidden="true" /> {saving ? 'Saving…' : 'Mark as done'}</button>}
          {task.status === 'done' && <p role="status" className="text-sm text-app-text-secondary">Done.{' '}
            <button type="button" disabled={saving} onClick={() => void setStatus('open')} className="underline disabled:opacity-50">Undo</button></p>}
          {saveError && <p role="alert" className="text-sm text-red-600">{saveError}</p>}
        </section>
        <TaskAttachmentList key={`${homeId}:${taskId}:${scope.session_scope}`} homeId={homeId} taskId={taskId}
          openingScope={scope} onAccess={ignoreAttachmentAccess} />
      </>}
    </>}
  </main>;
}
