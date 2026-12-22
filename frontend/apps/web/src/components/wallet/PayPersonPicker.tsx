'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Search, Store } from 'lucide-react';
import * as api from '@pantopus/api';
import type { Relationship, RelationshipUser } from '@pantopus/api/endpoints/relationships';
import BottomSheet from '@/components/ui/BottomSheet';
import { doorwayHref } from '@/lib/doorway';
import { queryKeys } from '@/lib/query-keys';

// "Pay" and "Request" on Pay & Wallet (navigation simplification, spec 2.3): pick a connection and their one-to-one
// conversation opens with its own "Pay" or "Request money" sheet already open (components/chat/PersonMoney.tsx, the
// money loop's flow: always for a named thing, paid by card). "Pay" also offers a business, through Order, book & shop.

export type PayMode = 'pay' | 'request';

function nameOf(user: RelationshipUser): string {
  return user.name || [user.first_name, user.last_name].filter(Boolean).join(' ') || (user.username ? `@${user.username}` : 'Someone');
}

export default function PayPersonPicker({ mode, onClose }: { mode: PayMode; onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  // The same read, under the same key, as the Connections page.
  const connections = useQuery({
    queryKey: queryKeys.connections(),
    queryFn: async (): Promise<Relationship[]> => (await api.relationships.getConnections()).relationships || [],
    staleTime: 30_000,
  });
  // Once the sheet is drawn and knows which button opened it (it gives focus back there when it closes).
  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  const people = useMemo(() => {
    const seen = new Set<string>();
    const all = (connections.data ?? []).map((rel) => rel.other_user).filter((user): user is RelationshipUser => Boolean(user?.id))
      .filter((user) => (seen.has(user.id) ? false : (seen.add(user.id), true)));
    const q = query.trim().toLowerCase();
    return q ? all.filter((user) => `${nameOf(user)} ${user.username ?? ''}`.toLowerCase().includes(q)) : all;
  }, [connections.data, query]);

  const open = (user: RelationshipUser) => {
    onClose();
    router.push(`/app/chat/conversation/${encodeURIComponent(user.id)}?money=${mode}`);
  };
  const title = mode === 'pay' ? 'Pay someone' : 'Request money';

  return (
    <BottomSheet open onClose={onClose} title={title} subhead={mode === 'pay' ? 'Pick a person you know, or a business.' : 'Pick who you’re asking, then say what it’s for.'}>
      <div className="pb-[env(safe-area-inset-bottom)]" data-testid={`pay-picker-${mode}`}>
        {/* The search stays in reach over a long list. */}
        <div className="sticky -top-4 z-10 -mt-4 bg-surface pb-2 pt-4">
          <label className="flex items-center gap-2 rounded-xl border border-app-border bg-app-surface-muted px-3 py-2">
            <Search className="h-4 w-4 shrink-0 text-app-text-muted" aria-hidden />
            <input ref={input} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your connections"
              className="min-w-0 flex-1 bg-transparent text-sm text-app-text placeholder:text-app-text-muted focus:outline-none" />
          </label>
        </div>
        <div className="-mx-2 pt-1">
          {mode === 'pay' && (
            <Link href={doorwayHref()} onClick={onClose} className="mb-1 flex items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-app-hover" data-testid="pay-picker-business">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-app-business-bg text-app-business" aria-hidden><Store className="h-5 w-5" /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-app-text">A business</span>
                <span className="block text-xs text-app-text-secondary">Find it in Order, book &amp; shop</span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-app-text-muted" aria-hidden />
            </Link>
          )}
          {connections.isPending ? (
            <div role="status" className="flex justify-center py-8" aria-label="Loading"><div className="h-6 w-6 animate-spin rounded-full border-2 border-emerald-600 border-t-transparent" /></div>
          ) : connections.isError ? (
            <p className="px-2 py-6 text-center text-sm text-app-text-secondary" role="alert">
              Your connections didn’t load. <button type="button" className="font-semibold underline" onClick={() => void connections.refetch()}>Try again</button>
            </p>
          ) : people.length === 0 ? (
            <p className="px-2 py-6 text-center text-sm text-app-text-secondary">
              {query.trim() ? 'No connection matches that name.' : 'Money goes between people you’re connected with.'}{' '}
              <Link href="/app/connections" onClick={onClose} className="font-semibold text-app-link hover:underline">Connections</Link>
            </p>
          ) : (
            <ul>
              {people.map((user) => (
                <li key={user.id}>
                  <button type="button" onClick={() => open(user)} className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-app-hover" data-testid={`pay-picker-person-${user.id}`}>
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary-600 text-sm font-semibold text-white" aria-hidden>
                      {user.profile_picture_url
                        // eslint-disable-next-line @next/next/no-img-element
                        ? <img src={user.profile_picture_url} alt="" className="h-full w-full object-cover" />
                        : nameOf(user).replace('@', '').charAt(0).toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-app-text">{nameOf(user)}</span>
                      {(user.city || user.state) && <span className="block truncate text-xs text-app-text-secondary">{[user.city, user.state].filter(Boolean).join(', ')}</span>}
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-app-text-muted" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </BottomSheet>
  );
}
