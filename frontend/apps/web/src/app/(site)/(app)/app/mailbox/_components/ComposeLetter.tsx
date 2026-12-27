'use client';

// The Mailbox menu's "Write a letter": a letter to a person (WriteLetter). Mail for one of your own homes is the form
// the old list page offered (ComposeMailModal), opened from there; it needs who you are and those homes. The result
// shows as a toast.

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMe } from '@/lib/me';
import { myHomesQuery } from '@/lib/myHomes';
import { mailboxKeys } from '@/lib/mailbox-queries';
import { toast } from '@/components/ui/toast-store';
import ComposeMailModal from './ComposeMailModal';
import WriteLetter from './WriteLetter';
import type { AvailableHome } from './mailbox-types';
import type { LetterChatDraft } from '@pantopus/types';

export default function ComposeLetter({ onClose, letter = null }: {
  onClose: () => void;
  /** A letter Pantopus AI wrote in the assistant's chat: the composer opens with it filled in. */
  letter?: LetterChatDraft | null;
}) {
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const { data: homesReply } = useQuery(myHomesQuery());
  const availableHomes: AvailableHome[] = (homesReply?.homes ?? [])
    .filter((home) => home.has_home_access === true && home.id)
    .map((home) => {
      const addressParts = [home.address, home.city, home.state, home.zipcode].filter(Boolean).join(', ');
      const homeName = (home as unknown as Record<string, string>).name || '';
      return {
        id: home.id,
        label: addressParts || homeName || 'Home',
        searchText: [homeName, addressParts].filter(Boolean).join(' ').toLowerCase(),
      };
    });

  const [forHome, setForHome] = useState(false);
  const sent = () => { void queryClient.invalidateQueries({ queryKey: mailboxKeys.all }); };

  if (!forHome) {
    return <WriteLetter letter={letter} hasHome={(homesReply?.homes ?? []).length > 0} onClose={onClose} onForHome={availableHomes.length ? () => setForHome(true) : null}
      onSent={(name) => { sent(); toast.success(`Your letter to ${name} is on its way. It arrives with the next morning’s delivery.`); }} />;
  }
  return (
    <ComposeMailModal
      currentUserId={me?.id ?? ''}
      availableHomes={availableHomes}
      scopeHomeId=""
      letter={null}
      onClose={onClose}
      onSent={sent}
      setActionError={(message) => { if (message) toast.error(message); }}
      setActionSuccess={(message) => { if (message) toast.success(message); }}
    />
  );
}
