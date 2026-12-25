'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LogOut, Pencil, UserPlus, XCircle } from 'lucide-react';
import * as api from '@pantopus/api';
import type { GroupPerson } from '@pantopus/api/endpoints/chat';
import type { ChatRoomWithDetails } from '@pantopus/types';
import { usernameHandle } from '@pantopus/utils';
import { chatPersonAvatar, chatPersonHandle, chatPersonHref, chatPersonName } from '@/hooks/useChatMessages';
import { confirmStore } from '@/components/ui/confirm-store';
import { queryKeys } from '@/lib/query-keys';
import { ChatDialog } from '../items/ItemPickers';
import { GROUP_NAME_LIMIT } from './NewGroupDialog';
import GroupFace from './GroupFace';
import { matchesTyped } from '@/lib/searchText';
import PeoplePicker, { PeopleSearch, PersonFace, useGroupPeople } from './PeoplePicker';

/** From this many people on, the list has a search. */
const SEARCH_FROM = 20;

const people = (count: number) => `${count} ${count === 1 ? 'person' : 'people'}`;

/** A group's own page, over its conversation: its name, who is in it, and what this person may do about either. */
export default function GroupDialog({ room, currentUserId, onClose, onGone }: {
  room: ChatRoomWithDetails;
  currentUserId: string;
  onClose: () => void;
  /** They left: the conversation is no longer on their list. */
  onGone: () => void;
}) {
  const client = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const editing = name !== null;
  useEffect(() => { if (editing) nameField.current?.select(); }, [editing]);
  const [typed, setTyped] = useState('');
  /** What just happened, for a screen reader: the button that did it is often gone. */
  const [said, setSaid] = useState('');
  const page = useRef<HTMLHeadingElement>(null);
  const toPeople = () => page.current?.focus({ preventScroll: true });

  const may = room.group;
  const closed = room.is_active === false;
  const title = room.name || 'Group chat';
  const members = useMemo(() => (room.participants || []).filter((member) => member.is_active !== false)
    .map((member) => ({ id: String(member.user_id), owner: member.role === 'owner', name: chatPersonName(member.user) || 'Pantopus member',
      avatar: chatPersonAvatar(member.user), handle: usernameHandle(chatPersonHandle(member.user)), href: chatPersonHref(member.user) }))
    // You first, then the owner, then everyone by name.
    .sort((a, b) => Number(b.id === currentUserId) - Number(a.id === currentUserId) || Number(b.owner) - Number(a.owner) || a.name.localeCompare(b.name)), [room.participants, currentUserId]);
  const shown = typed ? members.filter((member) => matchesTyped(typed, member.name, member.handle)) : members;
  const full = Boolean(may && !closed && members.length >= may.limit);

  // The group's line in the chat tells everyone else's page; this one reads it again itself.
  const refresh = () => Promise.all([
    client.invalidateQueries({ queryKey: ['chat', 'room', room.id] }), client.invalidateQueries({ queryKey: queryKeys.conversations() }),
  ]);
  const act = useMutation({ mutationFn: (what: () => Promise<unknown>) => what(), onSettled: refresh });
  const failure = act.error as Error | null;

  const rename = async () => {
    const next = (name ?? '').trim();
    if (!next || next === title) { setName(null); return; }
    await act.mutateAsync(() => api.chat.updateChatRoom(room.id, { roomName: next })).then(() => { setName(null); setSaid(`The group is now called ${next}`); toPeople(); }, () => {});
  };
  const remove = async (member: { id: string; name: string }) => {
    if (!(await confirmStore.open({ title: `Remove ${member.name}?`, description: 'They won’t get new messages, but keep the earlier ones. Only you can add them back.', confirmLabel: 'Remove', variant: 'destructive' }))) return;
    act.mutate(() => api.chat.removeParticipant(room.id, member.id), { onSuccess: () => { setSaid(`${member.name} was removed`); toPeople(); } });
  };
  const leave = async () => {
    const asks = closed ? { title: `Take “${title}” off your list?`, description: 'You won’t find it in Messages any more.', confirmLabel: 'Take it off' }
      : { title: `Leave “${title}”?`, confirmLabel: 'Leave', description: `You won’t get its messages any more, and it goes off your list.${
        may?.role === 'owner' && members.length > 1 ? ' Whoever has been in it longest becomes its owner.' : ''}` };
    if (!(await confirmStore.open({ ...asks, variant: 'destructive' }))) return;
    await act.mutateAsync(() => api.chat.removeParticipant(room.id, currentUserId)).then(onGone, () => {});
  };
  const close = async () => {
    if (!(await confirmStore.open({ title: `Close “${title}” for everyone?`, description: 'Nobody can write in it any more. Its people can still read it. This can’t be undone.', confirmLabel: 'Close group', variant: 'destructive' }))) return;
    act.mutate(() => api.chat.closeGroupChat(room.id), { onSuccess: () => { setSaid('The group is closed'); toPeople(); } });
  };

  if (adding && may?.can_add) return <AddPeople room={room} onClose={onClose} onBack={() => setAdding(false)} onAdded={(count) => { setAdding(false); setSaid(`${people(count)} added`); void refresh(); }} />;

  const rowAction = 'flex min-h-12 w-full items-center gap-3 px-5 text-left text-sm font-medium hover:bg-app-hover disabled:opacity-60';
  return (
    <ChatDialog title="Group" onClose={onClose}>
      <p role="status" className="sr-only">{said}</p>
      {failure && <p role="alert" className="border-b border-app-border px-5 py-3 text-sm text-red-600">{failure.message || 'That didn’t work. Try again.'}</p>}
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        <div className="flex items-center gap-3 px-5 py-4">
          <GroupFace size="h-12 w-12" />
          {editing ? (
            <form className="flex min-w-0 flex-1 items-center gap-2" onSubmit={(event) => { event.preventDefault(); void rename(); }}>
              <input ref={nameField} value={name} onChange={(event) => setName(event.target.value)} maxLength={GROUP_NAME_LIMIT} aria-label="Group name" disabled={act.isPending}
                onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setName(null); } }}
                className="min-h-11 min-w-0 flex-1 rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text focus:border-primary-600 focus:outline-none sm:text-sm" />
              <button type="submit" disabled={act.isPending || !name.trim()} className="min-h-11 rounded-xl bg-primary-600 px-4 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-60">Save</button>
            </form>
          ) : (
            <>
              <div className="min-w-0 flex-1">
                <p className="text-base font-semibold text-app-text [overflow-wrap:anywhere]">{title}</p>
                <p className="text-sm text-app-text-secondary">{closed ? 'Closed' : full ? `${people(members.length)} · Full` : people(members.length)}</p>
              </div>
              {may?.can_rename && (
                <button type="button" onClick={() => { act.reset(); setName(title); }} className="flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-primary-700 hover:bg-app-hover">
                  <Pencil className="h-4 w-4" aria-hidden /> Rename
                </button>
              )}
            </>
          )}
        </div>
        <h3 ref={page} tabIndex={-1} className="border-t border-app-border px-5 pb-1 pt-4 text-xs font-semibold text-app-text-secondary focus:outline-none">{closed ? 'Who was in it' : 'People'}</h3>
        {members.length > SEARCH_FROM && <PeopleSearch value={typed} onChange={setTyped} />}
        {may?.can_add && (
          <button type="button" onClick={() => { act.reset(); setAdding(true); }} className={`${rowAction} text-primary-700`}>
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary-50"><UserPlus className="h-5 w-5" aria-hidden /></span> Add people
          </button>
        )}
        <ul>
          {shown.map((member) => {
            const you = member.id === currentUserId;
            const who = (
              <>
                <PersonFace name={member.name} avatar={member.avatar} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-app-text">{you ? 'You' : member.name}</span>
                  <span className="block truncate text-xs text-app-text-secondary">{member.owner ? 'Owner' : you ? member.name : member.handle}</span>
                </span>
              </>
            );
            return (
              <li key={member.id} className="flex items-center pr-3 [contain-intrinsic-size:auto_56px] [content-visibility:auto]">
                {member.href && !you ? <Link href={member.href} className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-5 py-2 hover:bg-app-hover">{who}</Link>
                  : <span className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-5 py-2">{who}</span>}
                {may?.can_remove && !you && (
                  <button type="button" disabled={act.isPending} onClick={() => void remove(member)} aria-label={`Remove ${member.name}`}
                    className="min-h-11 rounded-full px-3 text-xs font-semibold text-app-text-secondary hover:bg-app-hover hover:text-red-600 disabled:opacity-60">Remove</button>
                )}
              </li>
            );
          })}
          {!shown.length && <li className="px-5 py-8 text-center text-sm text-app-text-secondary">Nobody in the group by that name.</li>}
        </ul>
      </div>
      {(may?.can_leave || may?.can_close) && (
        <div className="border-t border-app-border py-1">
          {may?.can_leave && (
            <button type="button" disabled={act.isPending} onClick={() => void leave()} className={`${rowAction} ${closed ? 'text-app-text' : 'text-red-600'}`}>
              <LogOut className="h-5 w-5" aria-hidden /> {closed ? 'Take it off my list' : 'Leave group'}
            </button>
          )}
          {may?.can_close && (
            <button type="button" disabled={act.isPending} onClick={() => void close()} className={`${rowAction} text-red-600`}>
              <XCircle className="h-5 w-5" aria-hidden /> Close group for everyone
            </button>
          )}
        </div>
      )}
    </ChatDialog>
  );
}

function AddPeople({ room, onClose, onBack, onAdded }: { room: ChatRoomWithDetails; onClose: () => void; onBack: () => void; onAdded: (count: number) => void }) {
  const list = useGroupPeople(room.id);
  const [chosen, setChosen] = useState<GroupPerson[]>([]);
  const add = useMutation({ mutationFn: () => api.chat.addParticipants(room.id, chosen.map((person) => person.id)), onSuccess: ({ added }) => onAdded(added.length) });
  const taken = room.group?.member_count ?? 0;
  return (
    <ChatDialog title="Add people" onClose={onClose} onBack={add.isPending ? undefined : onBack}>
      <div className="flex min-h-0 flex-1 flex-col sm:h-[60vh]">
        <PeoplePicker people={list} chosen={chosen} onChange={(next) => { add.reset(); setChosen(next); }} room={Math.max(0, (list.data?.limit ?? taken) - taken)} disabled={add.isPending} />
        <div className="border-t border-app-border px-5 py-3">
          {add.error ? <p role="alert" className="mb-2 text-sm text-red-600">{(add.error as Error).message || 'They weren’t added. Try again.'}</p>
            : <p className="mb-2 text-xs text-app-text-secondary">New people see only what’s said after they join.</p>}
          <button type="button" disabled={!chosen.length || add.isPending} onClick={() => add.mutate()}
            className="min-h-11 w-full rounded-xl bg-primary-600 px-4 text-sm font-semibold text-white hover:bg-primary-700 disabled:bg-app-surface-sunken disabled:text-app-text-secondary">
            {add.isPending ? 'Adding…' : !chosen.length ? 'Choose who to add' : `Add ${chosen.length === 1 ? chosen[0].name : people(chosen.length)}`}
          </button>
        </div>
      </div>
    </ChatDialog>
  );
}
