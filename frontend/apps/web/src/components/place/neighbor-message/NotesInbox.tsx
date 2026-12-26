'use client';

// Notes from homes near you: the list both phones have on Place ("Your inbox"). The server gives the reader's own notes,
// newest first, and never says who sent one; a note opens on its own page, where it is answered, muted or reported.

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Inbox, ShieldCheck } from 'lucide-react';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { DetailHeader } from '@/components/archetypes/place';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import { ShimmerBlock } from '@/components/ui/Shimmer';

const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export default function NotesInbox() {
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); if (!getAuthToken()) router.push('/login'); }, [router]);
  const notes = useQuery({ queryKey: ['neighbor-messages', 'received'], queryFn: () => api.neighborMessages.getReceivedNeighborMessages(), enabled: mounted });
  return (
    <div className="mx-auto max-w-2xl">
      <DetailHeader title="Notes from homes near you" address="You see the note, never who sent it" backHref="/app/place" />
      <div className="px-4 pb-10 pt-2 sm:px-5">
        {notes.isError ? (
          <ErrorState message="Couldn't load your notes." onRetry={() => void notes.refetch()} />
        ) : !notes.data ? (
          <div className="space-y-2" aria-hidden="true">{[0, 1, 2].map((row) => <ShimmerBlock key={row} className="h-[72px] w-full rounded-2xl" />)}</div>
        ) : notes.data.length === 0 ? (
          <EmptyState icon={Inbox} title="No notes yet" description="When a verified home near you sends one, it waits here." actionLabel="Message a home near you" onAction={() => router.push('/app/place/neighbor-message')} />
        ) : (
          <ul className="space-y-2">
            {notes.data.map((note) => (
              <li key={note.id}>
                <Link href={`/app/place/neighbor-message/${note.id}`} className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface p-4 shadow-sm transition hover:bg-app-hover">
                  <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-app-border bg-app-surface-sunken text-app-home"><ShieldCheck size={20} strokeWidth={2} aria-hidden="true" /></span>
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-[15px] text-app-text ${note.read_at ? 'font-medium' : 'font-bold'}`}>{note.body}</span>
                    <span className="mt-0.5 block text-[12.5px] text-app-text-muted">{dayOf(note.created_at)}{note.reply ? ' · You replied' : ''}{note.read_at ? '' : ' · New'}</span>
                  </span>
                  <ChevronRight size={18} strokeWidth={2.25} className="shrink-0 text-app-text-muted" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
