'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, LockKeyhole, MessageCircle } from 'lucide-react';
import * as api from '@pantopus/api';
import { clinicalDirectoryMessage } from '@/lib/clinicalDirectory';
import { TaskQuotesButton, TaskQuotesSheet, type Asked } from '@/components/quotes/TaskQuotes';
import { stopId } from './gigStopRecovery';
import {
  HOW_OFTEN, draftQuestion, inquirySlot, requestFor, sameTask, sendQuestion,
  type Business, type Choices, type CleaningScope, type Job, type Preview, type Saved,
} from './taskInquiryDraft';

const card = 'rounded-xl border border-app-border bg-app-surface p-4 sm:p-5';
const secondary = 'text-sm text-app-text-secondary';
const action = 'min-h-11 rounded-lg px-4 py-2 font-semibold text-sm disabled:opacity-60';
const primary = action + ' bg-primary-600 text-white hover:bg-primary-700';
const outline = action + ' border border-app-border text-primary-700';
const time = (value: string) => new Date(value).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const offered = 'Someone has offered to do this task, so you can’t ask more businesses here. Quotes from the ones you asked stay.';
const offeredFirst = 'Someone has offered to do this task, so you can’t ask businesses here.';
const changed = 'This task or business changed. Refresh the task to see who you can ask.';

function marker() {
  try { return localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY); } catch { return undefined; }
}

/** What the poster reads when somebody offered while the page was open, from a fresh read of who can be asked. Else null. */
function stopped(fresh: Choices | null, cause?: unknown): string | null {
  if (fresh) return fresh.asking === false ? offered : null;
  const refusal = cause as { statusCode?: number; code?: string; data?: { code?: string } } | undefined;
  return refusal?.statusCode === 404 && (refusal.data?.code ?? refusal.code) === 'TASK_NOT_ASKING' ? offeredFirst : null;
}

type Editor = { business: Business; scopeVersion: number; saved?: Saved };

export default function TaskInquiry({ job, refreshKey }: { job: Preview; refreshKey: number }) {
  const key = [job.actorId, job.gigId, job.scopeVersion, job.updatedAt].join(':');
  // Kept here: what is below starts over when the Task is read again, and the open comparison shouldn't close with it.
  const [comparing, setComparing] = useState<Asked[] | null>(null);
  return (
    <>
      <Inquiry key={key} initial={job} refreshKey={refreshKey} onCompare={setComparing} />
      {comparing && <TaskQuotesSheet actorId={job.actorId} gigId={job.gigId} asked={comparing} onClose={() => setComparing(null)} />}
    </>
  );
}

function Inquiry({ initial, refreshKey, onCompare }: { initial: Preview; refreshKey: number; onCompare: (asked: Asked[] | null) => void }) {
  const [preview] = useState(initial);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [view, setView] = useState<Choices | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [text, setText] = useState('');
  const [scope, setScope] = useState<CleaningScope>({ rooms: '', often: '' });
  const [error, setError] = useState('');
  const [all, setAll] = useState(false);
  // Somebody offered: nothing more is sent, and the list is read again once the message is closed.
  const [ended, setEnded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [cycle, setCycle] = useState(0);
  const current = useRef<() => boolean>(() => false);
  const working = useRef(false);
  const start = useRef<HTMLHeadingElement>(null);
  // The message being written, or one without a receipt yet. An offer that arrives meanwhile doesn’t take it away.
  const writing = useRef<Editor | null>(null);
  useEffect(() => { writing.current = editor && !editor.business.sentAt ? editor : null; }, [editor]);
  const reread = useRef<() => void>(() => {});

  // Classic Tasks can omit scope_version from detail. Only a fresh private read
  // for this exact actor, Task and update can supply the missing version.
  const job: Job | null = view ? { ...preview, scopeVersion: view.scopeVersion } : null;

  useEffect(() => {
    let live = true;
    const token = api.getAuthToken();
    const origin = api.getApiBaseUrl();
    const session = marker();
    const valid = () => live && !!token && session !== undefined && marker() === session
      && api.getApiBaseUrl() === origin && api.getAuthToken() === token;
    current.current = valid;
    function retire() {
      live = false;
      setLoading(false);
      setBusy(false);
      setView(null);
      setEditor(null);
      setError('');
      setText('');
      onCompare(null);
    }
    function storage(event: StorageEvent) {
      if (event.key === null || event.key === api.AUTH_SESSION_CHANGE_KEY) retire();
    }
    function check() {
      if (!valid()) retire();
      else if (!working.current && !document.hidden) void read();
    }
    reread.current = check;
    window.addEventListener('storage', storage);
    window.addEventListener('focus', check);
    window.addEventListener('pageshow', check);
    document.addEventListener('visibilitychange', check);
    let revision = 0;
    async function read() {
      const version = ++revision;
      const active = () => valid() && version === revision && !working.current;
      // A message without a receipt keeps its own words: it may have been sent before the offer came.
      const end = (words: string) => { if (!writing.current?.saved?.value.attempt) { setError(words); setEnded(true); } };
      if (!writing.current) { setLoading(true); setError(''); }
      try {
        const result = await api.gigs.getGigOutreach(preview.gigId);
        if (!active()) return;
        const held = writing.current;
        if (held && !result.businesses.some(b => b.businessId === held.business.businessId)) {
          const words = stopped(result);
          if (words) { end(words); return; }
        }
        if (!sameTask(preview, result)) { retire(); return; }
        const reviewed = { ...preview, scopeVersion: result.scopeVersion };
        const labels: Record<string, string> = {};
        await Promise.all(result.businesses.map(async business => {
          if (business.sentAt) return;
          const saved = await inquirySlot(reviewed, business.businessId).load().catch(() => null);
          if (saved) labels[business.businessId] = saved.value.attempt ? 'Check' : 'Draft';
        }));
        if (!active()) return;
        setDrafts(labels);
        setView(result);
        setEnded(false);
        if (writing.current) setError('');
        setEditor(old => {
          if (!old || old.scopeVersion !== result.scopeVersion) return null;
          const business = result.businesses.find(b => b.businessId === old.business.businessId);
          if (!business || business.name !== old.business.name) return null;
          return old.business.sentAt === business.sentAt ? old : { ...old, business };
        });
      } catch (cause) {
        if (!active()) return;
        if (writing.current) {
          const words = stopped(null, cause);
          if (words) end(words);
          return;
        }
        setView(null);
        if ((cause as { statusCode?: number })?.statusCode !== 404) {
          setError('We couldn’t check for local businesses. Your task hasn’t changed.');
        }
      } finally {
        if (live && version === revision) {
          if (valid()) setLoading(false);
          else retire();
        }
      }
    }
    if (valid()) void read();
    else setLoading(false);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('storage', storage);
      window.removeEventListener('focus', check);
      window.removeEventListener('pageshow', check);
    };
  }, [preview, cycle, onCompare]);

  // An offer came or went while the page is open.
  const refreshed = useRef(refreshKey);
  useEffect(() => {
    if (refreshed.current === refreshKey) return;
    refreshed.current = refreshKey;
    reread.current();
  }, [refreshKey]);

  useEffect(() => {
    if (editor && !loading) start.current?.focus();
  }, [editor, loading]);

  const run = async (work: (valid: () => boolean) => Promise<void>) => {
    const valid = current.current;
    if (!valid() || working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      await work(valid);
    } catch {
      if (valid()) setError('We couldn’t check the saved request. Reopen the task before trying again.');
    } finally {
      working.current = false;
      if (valid()) setBusy(false);
    }
  };

  const open = (business: Business) => run(async valid => {
    if (!view || !job) return;
    if (business.sentAt) { setEditor({ business, scopeVersion: job.scopeVersion }); return; }
    const saved = await inquirySlot(job, business.businessId).load();
    if (!valid()) return;
    setEditor({ business, scopeVersion: job.scopeVersion, saved: saved || undefined });
    setText(saved?.value.text ?? draftQuestion(job, view.service, scope));
    if (saved && saved.value.updatedAt !== view.updatedAt && !saved.value.attempt) {
      setError('This draft was written before the last change. Check the details before sending.');
    }
  });

  const close = () => {
    setError(''); setEditor(null); setText('');
    if (ended) { setEnded(false); setBusy(false); setCycle(n => n + 1); }
  };
  const stop = (words: string) => { setError(words); setEnded(true); };
  const finish = async (entry: Editor, sentAt: string, valid: () => boolean) => {
    if (!valid() || !job) return;
    const sent = { ...entry.business, sentAt };
    setEditor({ business: sent, scopeVersion: job.scopeVersion });
    setView(old => old && ({ ...old, businesses: old.businesses.map(b => b.businessId === sent.businessId ? sent : b) }));
    setText('');
    // A different tab may already have cleared the draft. Its receipt is still valid.
    if (entry.saved) await inquirySlot(job, sent.businessId).clear(entry.saved, valid).catch(() => {});
  };

  const save = (discard: boolean) => run(async valid => {
    if (!job || !editor || editor.saved?.value.attempt) return;
    const slot = inquirySlot(job, editor.business.businessId);
    if (!discard && text.trim()) await slot.retain({ text, updatedAt: job.updatedAt }, valid, editor.saved);
    else if (editor.saved) await slot.clear(editor.saved, valid);
    if (valid()) {
      setDrafts(old => ({ ...old, [editor.business.businessId]: discard ? '' : 'Draft' }));
      close();
    }
  });

  const send = () => run(async valid => {
    if (!job || !view || !editor || editor.saved?.value.attempt || !text.trim()) return;
    const businessId = editor.business.businessId;
    const message = text.trim();
    const directory = clinicalDirectoryMessage(message);
    if (directory) { setError(directory); return; }
    let refusal: unknown;
    const fresh = await api.gigs.getGigOutreach(job.gigId).catch(cause => { refusal = cause; return null; });
    if (!valid()) return;
    if (!fresh) {
      const words = stopped(null, refusal);
      if (words) { stop(words); return; }
      setError('We couldn’t recheck the task. Nothing was sent. Try again when you’re connected.');
      return;
    }
    const match = fresh.businesses.find(b => b.businessId === businessId);
    if (!sameTask(job, fresh, view.sessionScope) || !match || match.name !== editor.business.name) {
      const words = stopped(fresh);
      if (words) stop(words);
      else setError(changed);
      return;
    }
    if (match.sentAt) return finish(editor, match.sentAt, valid);
    const room = await api.gigs.openTaskInquiryRoom(businessId).catch(() => null);
    const roomId = room?.roomId;
    if (!valid()) return;
    if (!stopId(roomId)) { setError('We couldn’t open this conversation. Your message hasn’t been sent.'); return; }
    const attempt = { roomId, clientMessageId: crypto.randomUUID() };
    const slot = inquirySlot(job, businessId);
    const saved = await slot.retain({ text: message, updatedAt: job.updatedAt, attempt }, valid, editor.saved);
    if (!valid()) return;
    const retained = { ...editor, saved };
    setEditor(retained);
    setDrafts(old => ({ ...old, [businessId]: 'Check' }));
    let accepted;
    try {
      accepted = await sendQuestion(job, businessId, message, attempt);
    } catch (cause) {
      if (!valid()) return;
      const rejection = cause as { statusCode?: number; code?: string; data?: { code?: string } };
      if (rejection.statusCode === 409 && (rejection.data?.code ?? rejection.code) === 'QUOTE_REQUEST_CHANGED') {
        const draft = await slot.retain({ text: message, updatedAt: job.updatedAt }, valid, saved);
        if (valid()) {
          setEditor({ ...editor, saved: draft });
          setDrafts(old => ({ ...old, [businessId]: 'Draft' }));
          setError('Check the work and business again. We saved your draft. Leave out addresses and access details.');
        }
        const again = await api.gigs.getGigOutreach(job.gigId).then(now => stopped(now), cause => stopped(null, cause));
        if (again && valid()) stop(again);
      }
      return;
    }
    if (!valid()) return;
    // A message can be accepted while a separate Task receipt is unavailable.
    // Retain this exact operation until both refer to the same message.
    try {
      const receipt = await api.chat.getTaskInquiryReceipt(
        attempt.roomId, attempt.clientMessageId, requestFor(job, businessId),
      );
      if (receipt.sent === true && receipt.messageId === accepted.id && receipt.sentAt === accepted.created_at) {
        return finish(retained, receipt.sentAt, valid);
      }
    } catch { /* Check the existing message again without resending. */ }
    if (valid()) setError('The conversation accepted this message. We couldn’t confirm the task receipt yet.');
  });

  const checkAgain = () => run(async valid => {
    const attempt = editor?.saved?.value.attempt;
    if (!job || !editor || !attempt) return;
    try {
      const receipt = await api.chat.getTaskInquiryReceipt(
        attempt.roomId, attempt.clientMessageId, requestFor(job, editor.business.businessId),
      );
      if (receipt.sent === true && stopId(receipt.messageId) && Number.isFinite(Date.parse(receipt.sentAt))) {
        return finish(editor, receipt.sentAt, valid);
      }
    } catch { /* A missing receipt can't establish that sending failed. */ }
    if (valid()) setError('We still can’t confirm this message. Check the conversation before doing anything else.');
  });

  if (loading) return <div className={card} role="status">Checking for local businesses…</div>;
  if (!view) return error ? (
    <section className={card}>
      <p role="alert">{error}</p>
      <button className={outline + ' mt-3'} onClick={() => setCycle(n => n + 1)}>Try again</button>
    </section>
  ) : null;

  const asked = view.businesses.filter((b) => b.sentAt);
  const closed = view.asking === false;
  const returnTo = encodeURIComponent(`/app/gigs/${preview.gigId}`);
  const business = editor?.business;
  const pending = !!editor?.saved?.value.attempt;
  // These rewrite the message, so they're offered only until the person changes it by hand.
  const asksScope = view.service === 'Cleaning' && !!job && text === draftQuestion(job, view.service, scope);
  const say = (change: Partial<CleaningScope>) => {
    if (!job) return;
    const next = { ...scope, ...change };
    setScope(next);
    setText(draftQuestion(job, view.service, next));
  };
  const warning = error && <p role="alert" className="text-sm text-app-text">{error}</p>;
  if (business) return (
    <section className={card + ' space-y-4'} aria-label="Business inquiry">
      <h2 ref={start} tabIndex={-1} className="break-words text-lg font-bold text-app-text">
        {business.sentAt ? 'Asked ' : pending ? 'Your message to ' : 'Ask '}{business.name}
      </h2>
      {business.sentAt || pending ? (
        <>
          {business.sentAt ? (
            <p role="status" className="flex items-start gap-2">
              <Check size={20} aria-hidden className="shrink-0 text-primary-600" />
              Sent {time(business.sentAt)}. Asking for a quote leaves your task open.
            </p>
          ) : (
            <>
              <p role="status">We’re missing a receipt. We saved the original on this device. Checking again won’t send another copy.</p>
              <blockquote className="whitespace-pre-wrap [overflow-wrap:anywhere] rounded-lg bg-app-surface-sunken p-3">{text}</blockquote>
              <button className={primary} disabled={busy} onClick={checkAgain}>{busy ? 'Checking…' : 'Check again'}</button>
            </>
          )}
          {warning}
          <Link href={`/app/chat/conversation/${encodeURIComponent(business.businessId)}?returnTo=${returnTo}`} className="flex min-h-11 items-center gap-2 text-sm font-semibold text-primary-700">
            <MessageCircle size={17} aria-hidden /> Open conversation
          </Link>
          <button className={outline} disabled={busy} onClick={close}>Back to businesses</button>
        </>
      ) : (
        <>
          {asksScope && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm font-medium">
                What to clean
                <input value={scope.rooms} maxLength={200} disabled={busy} onChange={e => say({ rooms: e.target.value })}
                  placeholder="Kitchen and two bathrooms" autoComplete="off"
                  className="mt-2 block min-h-11 w-full rounded-lg border border-app-border bg-app-surface px-3 text-base font-normal text-app-text" />
              </label>
              <label className="block text-sm font-medium">
                How often
                <select value={scope.often} disabled={busy} onChange={e => say({ often: e.target.value })}
                  className="mt-2 block min-h-11 w-full rounded-lg border border-app-border bg-app-surface px-3 text-base font-normal text-app-text">
                  <option value="">Not decided</option>
                  {HOW_OFTEN.map(choice => <option key={choice}>{choice}</option>)}
                </select>
              </label>
              <p className={secondary + ' sm:col-span-2'}>These go in the message below. You can change any of it.</p>
            </div>
          )}
          <label className="block text-sm font-medium">
            Your message to {business.name}
            <textarea value={text} rows={5} maxLength={1000} disabled={busy} onChange={e => setText(e.target.value)}
              className="mt-2 block w-full resize-y rounded-lg border border-app-border bg-app-surface p-3 text-base font-normal text-app-text" />
          </label>
          <p className={secondary}>Review the message before sending. Leave out your address and access instructions.</p>
          <div className="flex items-start gap-2 rounded-lg bg-app-surface-sunken p-3 text-sm">
            <LockKeyhole size={17} aria-hidden className="mt-0.5 shrink-0" />
            <p>Only {business.name} gets this message. We won’t add your address, access notes or other replies. Your task stays open. Nothing is booked.</p>
          </div>
          {warning}
          <button onClick={send} disabled={busy || ended || !text.trim()} className={primary + ' w-full break-words'}>
            {busy ? 'Working…' : 'Send to ' + business.name}
          </button>
          <div className="flex flex-wrap justify-between gap-2">
            <button className={outline} disabled={busy || !text.trim()} onClick={() => save(false)}>Save draft</button>
            <button className={action} disabled={busy} onClick={() => save(true)}>Discard draft</button>
          </div>
        </>
      )}
    </section>
  );

  return (
    <section className={card + ' space-y-3'} aria-label={closed ? 'Businesses you asked' : 'Local businesses you can ask'}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-app-text">{closed ? 'Businesses you asked' : all ? 'Who to ask' : 'Your task is live'}</h2>
        {view.businesses.length > 2 && <button className="flex min-h-11 items-center gap-1 text-sm font-semibold text-primary-700" onClick={() => setAll(!all)}>
          {all ? <><ArrowLeft size={16} aria-hidden />Back</> : 'See all'}
        </button>}
      </div>
      {view.businesses.length === 0 ? (
        <p className={secondary}>We couldn’t find a local business to suggest for this task. Your task stays open.</p>
      ) : (
        <>
          <p className={secondary}>{closed ? 'Someone has offered to do this task, so you can’t ask more businesses here. Quotes from the ones you asked stay.'
            : `These local businesses list ${view.service.toLowerCase()}. Ask each one about availability and the full price.`}</p>
          <ul className="divide-y divide-app-border">
            {view.businesses.slice(0, all ? undefined : 2).map(b => (
              <li key={b.businessId} className="flex flex-wrap items-center gap-3 py-3">
                <span aria-hidden className="flex h-10 w-10 items-center justify-center rounded-full bg-primary-50 font-semibold text-primary-700">
                  {b.name.trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase()}
                </span>
                <div className="min-w-0 flex-1 basis-32 break-words">
                  <h3 className="text-sm font-semibold">{b.name}</h3>
                  <p className={secondary}>{b.rating != null && b.reviewCount
                    ? `${b.rating.toFixed(1)} · ${b.reviewCount} ${b.reviewCount === 1 ? 'review' : 'reviews'}` : 'New here'} · {b.distance}</p>
                  {b.licenseVerified && <p className={secondary}>License checked</p>}
                  {b.sentAt && <p className={secondary}>Asked {time(b.sentAt)}</p>}
                </div>
                <button className={outline} disabled={busy} onClick={() => open(b)}>
                  {b.sentAt ? 'View' : drafts[b.businessId] || 'Ask'}<span className="sr-only"> {b.name}</span>
                </button>
              </li>
            ))}
          </ul>
          <TaskQuotesButton actorId={preview.actorId} gigId={preview.gigId} asked={asked} onOpen={() => onCompare(asked)} />
        </>
      )}
      {!closed && <Link className={outline + ' flex items-center justify-center'} href={`/app/gigs/new?editGigId=${encodeURIComponent(preview.gigId)}&quiet=1`}>
        Change the day or time
      </Link>}
      {warning}
    </section>
  );
}
