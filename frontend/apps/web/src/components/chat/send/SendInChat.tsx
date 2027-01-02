'use client';

import Link from 'next/link';
import { useMemo, useState, useSyncExternalStore } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Copy, Search, Share2, Users } from 'lucide-react';
import * as api from '@pantopus/api';
import { getInitials } from '@pantopus/ui-utils';
import { chosenUsername } from '@pantopus/utils';
import { toast } from '@/components/ui/toast-store';
import { ItemThumb } from '../items/ItemCard';
import { ChatDialog } from '../items/ItemPickers';
import { isServerBehind } from '@/lib/optionalRead';
import { shareStore, type SharedThing } from './share-store';

interface Recipient { id: string; name: string; avatar?: string | null; group?: boolean }

/** The people someone is connected to, and the group chats they are in, most recent first. */
function useRecipients(enabled: boolean) {
  const connections = useQuery({ queryKey: ['share', 'connections'], queryFn: () => api.relationships.getConnections({ limit: 200 }), enabled, staleTime: 60_000 });
  const chats = useQuery({ queryKey: ['share', 'chats'], queryFn: () => api.chat.getUnifiedConversations({ limit: 50 }), enabled, staleTime: 30_000 });
  const list = useMemo<Recipient[]>(() => {
    const rows = (chats.data?.conversations ?? []) as unknown as Record<string, any>[];
    const order = new Map(rows.map((row, index) => [String(row.other_participant_id), index]));
    const people = (connections.data?.relationships ?? []).flatMap((link) => {
      const user = (link as unknown as { other_user?: Record<string, any> }).other_user;
      return user?.id ? [{ id: String(user.id), avatar: user.profile_picture_url,
        name: user.name || [user.first_name, user.last_name].filter(Boolean).join(' ') || chosenUsername(user.username) || 'Pantopus member' }] : [];
    }).sort((a, b) => (order.get(a.id) ?? 1e6) - (order.get(b.id) ?? 1e6));
    const groups = rows.filter((row) => row._type === 'room' && row.room_type === 'group' && row.is_active !== false).map((row) => ({ id: String(row.id), name: String(row.room_name || 'Group chat'), group: true }));
    return [...people, ...groups];
  }, [connections.data, chats.data]);
  return { list, loading: connections.isPending || chats.isPending, failed: connections.isError, retry: () => { void connections.refetch(); } };
}

const NOT_YET = 'This can’t be sent in a chat just now. Please try again in a little while.';

/** What the sender says with a business or a person. */
interface Said { words?: string; had_job?: true; job?: SharedThing['job'] }

function Row({ thing, to, shut, linkOnly, said }: { thing: SharedThing; to: Recipient; shut: boolean; linkOnly: () => Promise<boolean>; said: Said }) {
  // A group takes what some of its people can't open; its sender hears who before it goes.
  const [missing, setMissing] = useState<string | null>(null);
  const send = useMutation({
    mutationFn: async () => {
      if (await linkOnly()) {
        if (!thing.url || (thing.mayLink && !await thing.mayLink())) throw new Error(NOT_YET);
        const { roomId } = to.group ? { roomId: to.id } : await api.chat.createDirectChat(to.id);
        await api.chat.sendMessage({ roomId, messageText: [thing.title, thing.url].filter(Boolean).join(': '), clientMessageId: crypto.randomUUID() });
        return true;
      }
      if (to.group && !missing) {
        const [first, ...more] = (await api.chatItems.checkItem({ kind: thing.kind, id: thing.id }, { roomId: to.id })).cannot_see;
        if (first) { setMissing(more.length ? `${first.name} and ${more.length} more` : first.name); return false; }
      }
      const roomId = to.group ? to.id : (await api.chat.createDirectChat(to.id)).roomId;
      await api.chat.sendMessage({ roomId, messageText: thing.title || 'Shared from Pantopus', metadata: { item: { kind: thing.kind, id: thing.id, ...said } }, clientMessageId: crypto.randomUUID() });
      return true;
    },
    onSuccess: (sent) => { if (sent) thing.onShared?.(); },
  });
  const failure = send.error as { message?: string } | null;
  return (
    <li className="flex items-center gap-3 px-5 py-2">
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary-600 text-xs font-semibold text-white ${shut ? 'opacity-50' : ''}`}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a small avatar from the store it was uploaded to */}
        {to.avatar ? <img src={to.avatar} alt="" className="h-full w-full object-cover" /> : to.group ? <Users className="h-5 w-5" aria-hidden /> : getInitials(to.name)}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-sm font-medium ${shut ? 'text-app-text-secondary' : 'text-app-text'}`}>{to.name}</span>
        {missing && !send.data && !failure && <span className="block text-xs text-app-text-secondary" role="status">{missing} can&rsquo;t open this. They&rsquo;ll only see that something was sent.</span>}
        {(shut || failure) && <span className={`block text-xs ${shut ? 'text-app-text-secondary' : 'text-red-600'}`} role={failure ? 'alert' : undefined}>{shut ? 'Can’t open this' : failure?.message || 'It wasn’t sent. Try again.'}</span>}
      </span>
      {send.data ? (
        <Link href={to.group ? `/app/chat/${to.id}` : `/app/chat/conversation/${to.id}`} onClick={() => shareStore.close()}
          className="flex min-h-9 items-center rounded-full px-3 text-xs font-semibold text-primary-700 hover:underline">Sent · Open chat</Link>
      ) : (
        <button type="button" disabled={shut || send.isPending} onClick={() => send.mutate()} aria-label={`Send to ${to.name}`}
          className="min-h-9 rounded-full bg-primary-600 px-4 text-xs font-semibold text-white hover:bg-primary-700 disabled:bg-app-surface-sunken disabled:text-app-text-muted">{send.isPending ? 'Sending…' : missing ? 'Send anyway' : 'Send'}</button>
      )}
    </li>
  );
}

function ShareDialog({ thing }: { thing: SharedThing }) {
  const signedIn = Boolean(api.getAuthToken());
  const [typed, setTyped] = useState('');
  const [words, setWords] = useState('');
  const [sayJob, setSayJob] = useState(false);
  const people = useRecipients(signedIn);
  const wanted = typed.trim().toLowerCase();
  const shown = people.list.filter((one) => !wanted || one.name.toLowerCase().includes(wanted)).slice(0, 40);
  const asked = shown.filter((one) => !one.group).slice(0, 20).map((one) => one.id);
  // Who can't open it, before anything is sent.
  const check = useQuery({
    queryKey: ['share', 'check', thing.kind, thing.id, thing.job?.id ?? null, asked.join()], enabled: signedIn && !people.loading,
    queryFn: () => api.chatItems.checkItem({ kind: thing.kind, id: thing.id }, { userIds: asked }, thing.job), staleTime: 60_000, retry: false,
    placeholderData: (before) => before,
  });
  // A server not updated yet can't put a card in a chat: only the title would arrive, with nothing to open. Its link goes
  // instead, and what has no link waits.
  const behind = isServerBehind(check.error);
  const gone = check.isError && (check.error as { code?: string }).code === 'NOT_AVAILABLE';
  // Not known yet, or the asking itself failed: asked again, and nothing goes before there is an answer.
  const linkOnly = async () => {
    const { error } = check.isPending || (check.isError && !behind && !gone) ? await check.refetch({ cancelRefetch: false }) : check;
    const status = (error as { statusCode?: number } | null)?.statusCode;
    if (error && (!status || status === 429 || status >= 500)) throw error;
    return isServerBehind(error);
  };
  // Only with a business or a person, and only from a server that keeps what is said with them.
  const recommend = check.data?.recommend ?? null;
  const said: Said = recommend ? {
    ...(words.trim() ? { words: words.trim() } : {}), ...(sayJob && recommend.had_job ? { had_job: true as const, ...(thing.job ? { job: thing.job } : {}) } : {}),
  } : {};
  const shut = new Set((check.data?.cannot_see ?? []).map((one) => one.id));
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const allowed = async () => !thing.mayLink || await thing.mayLink().catch(() => false);
  const copy = async () => {
    if (!await allowed()) { toast.error('This can’t be shared outside Pantopus.'); return; }
    try { await navigator.clipboard.writeText(thing.url!); toast.success('Link copied'); thing.onShared?.(); } catch { toast.error('The link couldn’t be copied.'); }
  };
  const elsewhere = async () => {
    if (!await allowed()) { toast.error('This can’t be shared outside Pantopus.'); return; }
    try { await navigator.share({ title: thing.title, text: thing.text, url: thing.url }); thing.onShared?.(); shareStore.close(); } catch { /* they changed their mind */ }
  };
  return (
    <ChatDialog title={signedIn ? 'Send in a chat' : 'Share'} onClose={() => shareStore.close()}>
      {check.data?.card && (
        <div className="flex items-center gap-3 border-b border-app-border px-5 py-3">
          <ItemThumb card={check.data.card} />
          <span className="min-w-0"><span className="block truncate text-sm font-semibold text-app-text">{check.data.card.title}</span>
            <span className="block truncate text-xs text-app-text-secondary">{check.data.card.detail || check.data.card.label}</span></span>
        </div>
      )}
      {signedIn && (gone || (behind && !thing.url) ? <p className="px-5 py-10 text-center text-sm text-app-text-secondary">{gone ? 'This isn’t available any more.' : NOT_YET}</p> : (
        <>
          {recommend && (
            <div className="space-y-2 border-b border-app-border px-5 py-3">
              <label className="block text-sm font-medium text-app-text">
                Say why you recommend them <span className="font-normal text-app-text-secondary">(optional)</span>
                <textarea value={words} onChange={(e) => setWords(e.target.value)} maxLength={recommend.words_max} rows={2} data-testid="recommend-words"
                  className="mt-1.5 block w-full resize-none rounded-xl bg-app-surface-sunken px-3.5 py-2.5 text-base font-normal text-app-text focus:outline-none focus:ring-2 focus:ring-primary-500 sm:text-sm" />
              </label>
              {recommend.had_job && (
                <label className="flex min-h-9 cursor-pointer items-start gap-2.5 py-1 text-sm text-app-text">
                  <input type="checkbox" checked={sayJob} onChange={(e) => setSayJob(e.target.checked)} data-testid="recommend-job" className="mt-0.5 h-4 w-4 shrink-0 accent-primary-600" />
                  <span>Say that they did a job for me
                    <span className="block text-xs text-app-text-secondary">It won&rsquo;t say what the job was, when it was or what it cost.</span></span>
                </label>
              )}
            </div>
          )}
          <div className="px-5 pb-1 pt-4">
            <label className="relative block">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-app-text-muted" aria-hidden />
              <input autoCorrect="off" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search people and groups" aria-label="Search people and groups"
                className="w-full rounded-xl bg-app-surface-sunken py-2.5 pl-10 pr-4 text-base text-app-text focus:outline-none focus:ring-2 focus:ring-primary-500 sm:text-sm" />
            </label>
          </div>
          <div className="min-h-[10rem] flex-1 overflow-y-auto py-1">
            {people.loading ? <div className="space-y-3 px-5 py-3" role="status" aria-label="Loading">{[0, 1, 2].map((i) => <div key={i} className="h-10 animate-pulse rounded-xl bg-app-surface-sunken" />)}</div>
              : people.failed ? <p className="px-5 py-8 text-center text-sm text-app-text-secondary">We couldn&rsquo;t load your people. <button type="button" className="font-semibold text-primary-700 underline" onClick={people.retry}>Try again</button></p>
                : shown.length === 0 ? <p className="px-5 py-8 text-center text-sm text-app-text-secondary">{wanted ? `Nobody called “${typed.trim()}”.` : 'People you’re connected to show here.'}</p>
                  : <ul>{shown.map((to) => <Row key={to.id} thing={thing} to={to} shut={shut.has(to.id)} linkOnly={linkOnly} said={said} />)}</ul>}
          </div>
        </>
      ))}
      {thing.url && (
        <div className="flex gap-2 border-t border-app-border px-5 py-3">
          <button type="button" onClick={() => { void copy(); }} className="flex min-h-10 flex-1 items-center justify-center gap-2 rounded-full border border-app-border-strong text-sm font-medium text-app-text hover:bg-app-hover"><Copy className="h-4 w-4" aria-hidden />Copy link</button>
          {canShare && <button type="button" onClick={() => { void elsewhere(); }} className="flex min-h-10 flex-1 items-center justify-center gap-2 rounded-full border border-app-border-strong text-sm font-medium text-app-text hover:bg-app-hover"><Share2 className="h-4 w-4" aria-hidden />Another app</button>}
        </div>
      )}
    </ChatDialog>
  );
}

/** The one share dialog, mounted once for every screen. `shareStore.open({ kind, id, … })` shows it. */
export default function SendInChat() {
  const thing = useSyncExternalStore(shareStore.subscribe, shareStore.snapshot, () => null);
  return thing ? <ShareDialog key={`${thing.kind}:${thing.id}`} thing={thing} /> : null;
}
