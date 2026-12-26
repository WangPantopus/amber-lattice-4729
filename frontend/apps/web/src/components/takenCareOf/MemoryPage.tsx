'use client';

// What Pantopus remembers (docs/product/ai-assistant-phase3-contract-2026-10-22.md §5.7), as the iPhone and Android
// apps have it: the facts the person asked Pantopus to keep, newest first, each to change or forget; "Still right?"
// once a year; and Forget everything. Theirs alone, read from the server each time and never kept on the device.

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, ChevronDown, Lock } from 'lucide-react';
import { ai, type dealLearning } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import TouchedList from '@/components/deals/learn/TouchedList';
import { LEARNING_PATH, preferencePath } from '@/components/deals/learn/paths';
import { MEMORY_PATH, useLearning } from '@/lib/takenCareOf';
import Link from './OnlineLink';
import { CouldNotLoad, FILLED_BUTTON, FOCUS, PageFrame, QUIET_BUTTON, Row, RowList, RowsWaiting, TEXT_BUTTON, useSwitchedPage } from './parts';
import { askFirst } from './useSettling';

export const MEMORY_KEY = ['assistant', 'memory'] as const;
const LONGEST = 280;
const SHORTEST = 3;
const TOPICS: Record<string, string> = { you: 'About you', household: 'Household', home: 'Home', plans: 'Plans', nearby: 'Nearby' };

/** "October 22", or "October 22, 2025" in another year. */
function dayOf(iso: string): string {
  const at = new Date(iso);
  return at.toLocaleDateString('en-US', { month: 'long', day: 'numeric', ...(at.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
}

/** "Home · Maple St · From a chat on October 22", in the words the apps use. */
function captionOf(item: ai.MemoryItem): string {
  return [
    item.kind === 'plan_alert' ? 'Plans you’d like' : TOPICS[item.topic] ?? 'Other',
    item.home?.label,
    item.from ? `From a chat on ${dayOf(item.from.at)}` : `Saved ${dayOf(item.created_at)}`,
  ].filter(Boolean).join(' · ');
}

const isGone = (error: unknown) => (error as { statusCode?: number } | null)?.statusCode === 404;

/** The server's own words when it said no ("Pantopus doesn't keep passwords, PINs or codes."), else what to do. */
function wordsFor(error: unknown, fallback: string): string {
  const { statusCode, message } = (error as { statusCode?: number; message?: string } | null) ?? {};
  if (!statusCode) return 'Can’t reach Pantopus. Check your connection.';
  return statusCode < 500 && message ? message : fallback;
}

const GONE = 'That item is gone. It may have been deleted on another device.';

function Fact({ item, open, onToggle, onSaved, onForget, forgetting }: {
  item: ai.MemoryItem; open: boolean; onToggle: () => void;
  /** Closes this one, if it is still the one open. */
  onSaved: () => void; onForget: () => void; forgetting: boolean;
}) {
  const client = useQueryClient();
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(item.fact);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (open) field.current?.focus(); }, [open]);
  // Changed on another device: the new words, unless other ones are being typed here. Those stay until saved or put back.
  const saved = useRef(item.fact);
  useEffect(() => {
    setText((was) => (was === saved.current ? item.fact : was));
    saved.current = item.fact;
  }, [item.fact]);
  const row = useRef<HTMLButtonElement>(null);
  const words = text.replace(/\s+/g, ' ').trim();
  const canSave = !saving && !forgetting && words.length >= SHORTEST && words.length <= LONGEST && words !== item.fact;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSave) return;
    setSaving(true);
    setError('');
    try {
      await ai.editMemory(item.id, words);
      saved.current = text;
      toast.success('Saved');
      await client.invalidateQueries({ queryKey: MEMORY_KEY });
      onSaved();
      row.current?.focus({ preventScroll: true });
    } catch (failure) {
      if (isGone(failure)) {
        toast.error(GONE);
        void client.invalidateQueries({ queryKey: MEMORY_KEY });
      } else setError(wordsFor(failure, 'Couldn’t save it. Try again.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <li>
      <button ref={row} type="button" aria-expanded={open} aria-controls={id} onClick={onToggle} data-testid={`memory.item.${item.id}`}
        className="flex min-h-[64px] w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-500">
        <span className="min-w-0 flex-1">
          <span className="block break-words text-[15px] font-semibold leading-5 text-app-text">{item.fact}</span>
          <span className="mt-0.5 block text-[14px] leading-5 text-app-text-secondary">{captionOf(item)}</span>
          {!open && words !== item.fact ? <span className="mt-0.5 block text-[14px] font-semibold leading-5 text-app-warning">Your change isn’t saved yet</span> : null}
          {item.in_use ? null : <span className="mt-0.5 block text-[14px] leading-5 text-app-warning">Not used: you’re no longer in this home</span>}
        </span>
        <ChevronDown aria-hidden className={`h-4 w-4 shrink-0 text-app-text-muted transition motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} strokeWidth={2.25} />
      </button>
      <div id={id} hidden={!open} className="px-4 pb-4">
        {item.kind === 'fact' ? (
          <form onSubmit={(event) => { void save(event); }}>
            <label htmlFor={`${id}-words`} className="sr-only">What Pantopus should remember</label>
            <textarea ref={field} id={`${id}-words`} rows={3} value={text} onChange={(event) => { setText(event.target.value); setError(''); }}
              aria-invalid={!!error || words.length > LONGEST} aria-describedby={`${id}-count${error ? ` ${id}-error` : ''}`} data-testid="memory.editor.field"
              className={`w-full resize-y rounded-xl border bg-app-surface px-3 py-2 text-[16px] leading-6 text-app-text ${error || words.length > LONGEST ? 'border-red-500' : 'border-app-border-strong'} ${FOCUS}`} />
            <div className="mt-1 flex items-start justify-between gap-3 text-[13px]">
              <p id={`${id}-error`} role="alert" className="text-red-600">{error}</p>
              <p id={`${id}-count`} className={`shrink-0 tabular-nums ${words.length > LONGEST ? 'font-semibold text-red-600' : 'text-app-text-muted'}`}>{words.length}/{LONGEST}</p>
            </div>
            <div className="mt-3 flex flex-wrap gap-2.5">
              <button type="submit" disabled={!canSave} data-testid="memory.editor.save" className={`flex-1 ${FILLED_BUTTON}`}>{saving ? 'Saving…' : 'Save'}</button>
              <button type="button" onClick={onForget} disabled={saving || forgetting} data-testid="memory.forget" className={`flex-1 ${QUIET_BUTTON}`}>{forgetting ? 'Forgetting…' : 'Forget it'}</button>
            </div>
          </form>
        ) : (
          <>
            <p className="text-[14px] leading-5 text-app-text-secondary">Pantopus tells you when one is posted near you. To change it, forget it and ask Pantopus again.</p>
            <button type="button" onClick={onForget} disabled={forgetting} data-testid="memory.forget" className={`mt-3 w-full sm:w-auto ${QUIET_BUTTON}`}>{forgetting ? 'Forgetting…' : 'Forget it'}</button>
          </>
        )}
      </div>
    </li>
  );
}

export default function MemoryPage() {
  const allowed = useSwitchedPage(MEMORY_PATH, '/app/profile/settings');
  const client = useQueryClient();
  const learning = useLearning(allowed).on;
  const memory = useQuery({ queryKey: [...MEMORY_KEY, learning], queryFn: () => ai.getMemory(learning), enabled: allowed, staleTime: 0, refetchOnWindowFocus: true, retry: 1 });
  const [openId, setOpenId] = useState<string | null>(null);
  const [forgetting, setForgetting] = useState<string | 'all' | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [touched, setTouched] = useState<dealLearning.Touched[]>([]);
  const items = memory.data?.items ?? [];
  const alerts = items.some((item) => item.kind === 'plan_alert');
  const reviewDue = items.length > 0 && !!memory.data?.review_due_at && Date.parse(memory.data.review_due_at) <= Date.now();
  // What Taken care of lists comes partly from here (plan alerts).
  const readAgain = () => client.invalidateQueries({ queryKey: ['assistant'] });

  const forget = async (item: ai.MemoryItem) => {
    const yes = await askFirst({
      title: 'Forget this?',
      description: item.kind === 'plan_alert' ? `“${item.fact}” Pantopus stops telling you about these. This can’t be undone.` : `“${item.fact}” This can’t be undone.`,
      confirmLabel: 'Forget it', variant: 'destructive',
    });
    if (!yes) return;
    setForgetting(item.id);
    try {
      await ai.forgetMemory(item.id).catch((error) => { if (!isGone(error)) throw error; });
      toast.success('Forgotten');
      setOpenId(null);
      await readAgain();
    } catch (error) {
      toast.error(wordsFor(error, 'Couldn’t forget it. Try again.'));
    } finally {
      setForgetting(null);
    }
  };

  const forgetAll = async () => {
    const yes = await askFirst({
      title: items.length === 1 ? 'Forget the 1 thing Pantopus remembers?' : `Forget all ${items.length} things?`,
      description: `${alerts ? 'Your plan alerts stop too. ' : ''}Plans and reminders you set up keep going until you stop them.${learning ? ' A search that was filled in from one of these waits until you’ve read it again. Things you said No thanks to stay on the list, so I don’t ask again.' : ''} This can’t be undone.`,
      confirmLabel: 'Forget everything', variant: 'destructive',
    });
    if (!yes) return;
    setForgetting('all');
    try {
      const gone = await ai.forgetAllMemory(learning).catch(async (error) => {
        // Only its answer may have got lost: what is remembered now decides.
        const left = isGone(error) ? 0 : (error as { statusCode?: number })?.statusCode ? null : await ai.getMemory(learning).then((now) => now.items.length, () => null);
        if (left !== 0) throw error;
        return null;
      });
      setTouched(gone?.touched ?? []);
      toast.success('Pantopus forgot everything');
      await readAgain();
    } catch (error) {
      toast.error(wordsFor(error, 'Couldn’t forget them. Try again.'));
      void readAgain();
    } finally {
      setForgetting(null);
    }
  };

  const looksRight = async () => {
    setConfirming(true);
    try {
      await ai.confirmMemory();
      await client.invalidateQueries({ queryKey: MEMORY_KEY });
    } catch (error) {
      toast.error(wordsFor(error, 'Couldn’t save that. Try again.'));
    } finally {
      setConfirming(false);
    }
  };

  const privacy = (
    <p className="mb-4 flex items-start gap-2 px-1 text-[14px] leading-5 text-app-text-secondary">
      <Lock aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
      <span>Pantopus uses these only for you. Your household doesn’t see them.</span>
    </p>
  );

  return (
    <PageFrame title="What Pantopus remembers" back="/app/taken-care-of" testId="memory.screen">
      {privacy}
      {learning ? <div className="mb-4"><RowList><Row title="What I can learn from" line="Choose what I may use to suggest a preference" href={LEARNING_PATH} testId="memory.learning" /></RowList></div> : null}
      {touched.length ? <div role="status" className="mb-4"><TouchedList touched={touched} /></div> : null}
      {!allowed || (memory.isPending && !memory.isError) ? <RowsWaiting rows={4} label="Loading what Pantopus remembers" />
        : memory.data === undefined ? (
          <CouldNotLoad title="Couldn’t load what Pantopus remembers" body="Check your connection and try again. Nothing was changed." trying={memory.isFetching} onRetry={() => { void memory.refetch(); }} testId="memory.error" />
        ) : items.length === 0 ? (
          <div className="rounded-2xl border border-app-border bg-app-surface px-6 py-10 text-center" data-testid="memory.empty">
            <Bookmark aria-hidden className="mx-auto mb-3 h-7 w-7 text-violet-700 dark:text-violet-300" />
            <h2 className="text-[17px] font-bold text-app-text">Nothing yet</h2>
            <p className="mt-1 text-[15px] leading-6 text-app-text-secondary">Ask Pantopus to remember something, like your furnace filter size.</p>
          </div>
        ) : (
          <>
            {memory.isError ? <p role="status" className="mb-3 px-1 text-[14px] text-app-text-secondary">Couldn’t refresh. This may be out of date.</p> : null}
            {reviewDue ? (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-app-border bg-app-surface px-4 py-3" data-testid="memory.review">
                <p className="text-[15px] font-semibold text-app-text">It’s been a year. Still right?</p>
                <button type="button" onClick={() => { void looksRight(); }} disabled={confirming} data-testid="memory.lookRight" className={QUIET_BUTTON}>{confirming ? 'Saving…' : 'Looks right'}</button>
              </div>
            ) : null}
            <p className="mb-2 px-1 text-[14px] text-app-text-secondary">Pick one to change it or forget it.</p>
            <ul className="divide-y divide-app-border-subtle overflow-hidden rounded-2xl border border-app-border bg-app-surface" data-testid="memory.list">
              {items.map((item) => (item.kind === 'preference' && item.preference ? (
                <li key={item.id}>
                  <Link href={preferencePath(item.id)} className="flex min-h-[64px] w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-500" data-testid={`memory.preference.${item.id}`}>
                    <span className="min-w-0 flex-1"><span className="block break-words text-[15px] font-semibold leading-5 text-app-text">{item.preference.title}</span><span className={`mt-0.5 block text-[14px] leading-5 ${item.preference.state === 'held' ? 'text-app-warning' : 'text-app-text-secondary'}`}>{item.preference.state_line}</span></span>
                    <ChevronDown aria-hidden className="h-4 w-4 shrink-0 -rotate-90 text-app-text-muted" strokeWidth={2.25} />
                  </Link>
                </li>
              ) : (
                <Fact key={item.id} item={item} open={openId === item.id} onToggle={() => setOpenId((was) => (was === item.id ? null : item.id))} onSaved={() => setOpenId((was) => (was === item.id ? null : was))}
                  onForget={() => { void forget(item); }} forgetting={forgetting === item.id || forgetting === 'all'} />
              )))}
            </ul>
            <div className="mt-4 text-center">
              <button type="button" onClick={() => { void forgetAll(); }} disabled={forgetting !== null} data-testid="memory.forgetAll" className={TEXT_BUTTON}>{forgetting === 'all' ? 'Forgetting…' : 'Forget everything'}</button>
            </div>
          </>
        )}
    </PageFrame>
  );
}
