'use client';

import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { GroupPerson } from '@pantopus/api/endpoints/chat';
import { queryKeys } from '@/lib/query-keys';
import { ChatDialog } from '../items/ItemPickers';
import PeoplePicker, { useGroupPeople } from './PeoplePicker';

export const GROUP_NAME_LIMIT = 100;

/** Starting a group: its name and who is in it. `onBack` returns to "Start new chat". */
export default function NewGroupDialog({ onClose, onBack, onStarted }: { onClose: () => void; onBack: () => void; onStarted: (roomId: string) => void }) {
  const client = useQueryClient();
  const people = useGroupPeople();
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState<GroupPerson[]>([]);
  // One id per group asked for: trying again after a lost answer finds the group that was made, not a second one.
  const asked = useRef<{ what: string; id: string } | null>(null);
  const start = useMutation({
    mutationFn: async () => {
      const participantIds = chosen.map((person) => person.id);
      const what = JSON.stringify([name.trim(), [...participantIds].sort()]);
      if (asked.current?.what !== what) asked.current = { what, id: crypto.randomUUID() };
      return api.chat.createGroupChat({ id: asked.current.id, roomName: name.trim(), participantIds });
    },
    onSuccess: ({ room }) => {
      void client.invalidateQueries({ queryKey: queryKeys.conversations() });
      onStarted(room.id);
    },
  });
  const ready = Boolean(name.trim()) && chosen.length > 0;

  return (
    <ChatDialog title="New group" onClose={() => { if (!start.isPending) onClose(); }} onBack={start.isPending ? undefined : onBack}>
      <form className="flex min-h-0 flex-1 flex-col sm:h-[60vh]" onSubmit={(event) => { event.preventDefault(); if (ready && !start.isPending) start.mutate(); }}>
        <label className="block px-5 pt-4">
          <span className="mb-1 block text-xs font-semibold text-app-text-secondary">Group name</span>
          <input type="text" value={name} onChange={(event) => setName(event.target.value)} maxLength={GROUP_NAME_LIMIT} disabled={start.isPending}
            placeholder="Block party, Book club…" autoComplete="off"
            className="min-h-11 w-full rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text placeholder:text-app-text-muted focus:border-primary-600 focus:outline-none sm:text-sm" />
        </label>
        <PeoplePicker people={people} chosen={chosen} onChange={setChosen} room={Math.max(0, (people.data?.limit ?? 1) - 1)} disabled={start.isPending} />
        <div className="border-t border-app-border px-5 py-3">
          {start.error && <p role="alert" className="mb-2 text-sm text-red-600">{(start.error as Error).message || 'The group wasn’t started. Try again.'}</p>}
          <button type="submit" disabled={!ready || start.isPending}
            className="min-h-11 w-full rounded-xl bg-primary-600 px-4 text-sm font-semibold text-white hover:bg-primary-700 disabled:bg-app-surface-sunken disabled:text-app-text-secondary">
            {start.isPending ? 'Starting…' : !chosen.length ? 'Choose who’s in it' : !name.trim() ? 'Give it a name' : `Start group with ${chosen.length === 1 ? chosen[0].name : `${chosen.length} people`}`}
          </button>
        </div>
      </form>
    </ChatDialog>
  );
}
