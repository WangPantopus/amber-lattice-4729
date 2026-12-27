'use client';

// "What do you need?" (Track A, Real-World Dispatch Stage 2) on the web: whether it is on for this person, and the
// reads every dispatch screen shares. Off is today's web exactly: no entry, no card, no row, no request beyond the one
// flag read.

import { useSyncExternalStore } from 'react';
import { type QueryClient, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { dispatch as dispatchApi, getAuthToken } from '@pantopus/api';
import type { dispatch, users } from '@pantopus/api';
import { useMe } from '@/lib/me';
import { isRefusal } from '@/lib/optionalRead';

export const dispatchKeys = {
  all: ['dispatch'] as const,
  one: (id: string, businessId?: string | null) => ['dispatch', 'one', id, businessId ?? 'me'] as const,
  mine: (status: 'active' | 'closed') => ['dispatch', 'mine', status] as const,
  invites: (businessId: string | null) => ['dispatch', 'invites', businessId ?? 'me'] as const,
  jobs: (businessId: string | null) => ['dispatch', 'jobs', businessId ?? 'me'] as const,
};

// The profile's `dispatch` key (contract addendum, ta-core B), from the profile the app already loads.
let gate: users.DispatchGate | null = null;
let listening = false;
const listeners = new Set<() => void>();

function listen(): void {
  if (listening) return;
  listening = true;
  // Absent where the API is a test double: dispatch stays off.
  api.users?.onProfileDispatch?.((value) => {
    if (value?.enabled === gate?.enabled && value?.paid_help === gate?.paid_help && value?.paid_goods === gate?.paid_goods && value?.user_id === gate?.user_id) return;
    gate = value;
    listeners.forEach((fn) => fn());
  });
}

function subscribe(listener: () => void): () => void {
  listen();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function currentGate(): users.DispatchGate | null {
  listen();
  return gate;
}

/**
 * Whether dispatch is on for this person: the profile's `dispatch` key, present only while the server has it on for
 * them. A missing key (off, or a server older than Track A) is off, and off draws nothing.
 */
export function useDispatchGate(enabled = true): users.DispatchGate | null {
  // The profile is read wherever it isn't yet; its answer carries the key.
  const me = useMe({ enabled: enabled && typeof window !== 'undefined' && !!getAuthToken() }).data;
  const value = useSyncExternalStore(subscribe, currentGate, () => null);
  // Only the account it was read for: while another account's profile is loading (or signed in), stay off until its own says.
  if (!enabled || !value) return null;
  if (value.user_id && value.user_id !== me?.id) return null;
  return value;
}

export function useDispatchOn(enabled = true): boolean {
  return useDispatchGate(enabled)?.enabled === true;
}

/** The person's open "What do you need?" requests (a draft is not one yet): one read for every screen that lists or counts them. */
export function useMyDispatches(enabled = true) {
  const on = useDispatchOn(enabled);
  const read = useQuery({
    queryKey: dispatchKeys.mine('active'),
    queryFn: () => dispatchApi.listMine({ status: 'active' }),
    enabled: enabled && on,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const list = on ? (read.data?.dispatches ?? []).filter((d) => d?.id && d.status !== 'drafting') : [];
  return { list, known: !on || !read.isPending, failed: on && read.isError && !isRefusal(read.error) };
}

/** Their finished requests, newest first, a page at a time: done, called off, or ended without anybody. */
export function useFinishedDispatches(enabled = true) {
  const on = useDispatchOn(enabled);
  const read = useInfiniteQuery({
    queryKey: dispatchKeys.mine('closed'),
    queryFn: ({ pageParam }) => dispatchApi.listMine({ status: 'closed', cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor || null,
    enabled: enabled && on,
    staleTime: 30_000,
    retry: false,
  });
  // One that closes between two pages can come twice.
  const list = on ? [...new Map((read.data?.pages ?? []).flatMap((page) => page.dispatches ?? []).filter((d) => d?.id).map((d) => [d.id, d])).values()] : [];
  return { list, known: !on || !read.isPending, hasMore: on && read.hasNextPage, loadingMore: read.isFetchingNextPage, more: () => void read.fetchNextPage() };
}

/** What a request waits for its person to do: compare quotes, or give another answer (a payment to finish, changed terms, work marked done). */
export function dispatchWaits(d: dispatch.DispatchDTO): 'quotes' | 'answer' | null {
  if (d.pending_approval || d.actions?.pay) return 'answer';
  if (d.actions?.approve && (d.quotes ?? []).some((quote) => quote.state !== 'accepted')) return 'quotes';
  return d.status === 'changed' || d.status === 'reported_done' ? 'answer' : null;
}

/** The quotes that belong to these requests. The person's transactions list them too: they count with their request, once. */
export const requestQuoteIds = (requests: dispatch.DispatchDTO[]): Set<string> =>
  new Set(requests.flatMap((d) => (d.quotes ?? []).flatMap((quote) => quote.quote_id ?? [])));

/** The web's page for one dispatch: the requester's, or a business's for its invite or job. */
export const dispatchPath = (id: string) => `/app/dispatch/${encodeURIComponent(id)}`;
export const businessDispatchPath = (businessId: string, id: string) =>
  `/app/businesses/${encodeURIComponent(businessId)}/dispatch/${encodeURIComponent(id)}`;

/** Puts what the server just returned for a dispatch into its entry, so the page shows it at once. */
export function putDispatch(queryClient: QueryClient, value: dispatch.DispatchDTO | null | undefined, businessId?: string | null) {
  if (!value?.id) return;
  queryClient.setQueryData<Partial<dispatch.DispatchDraftAnswer> & { dispatch: dispatch.DispatchDTO }>(
    dispatchKeys.one(value.id, businessId),
    // A draft that moved on is no longer a draft: its picker goes with it.
    (old) => (old && value.status === 'drafting' ? { ...old, dispatch: value } : { dispatch: value }),
  );
  void queryClient.invalidateQueries({ queryKey: ['dispatch', 'mine'] });
  void queryClient.invalidateQueries({ queryKey: ['today', 'needs-you'] });
}

/** A 409 carries the dispatch as it now is: drawn instead of the stale screen. */
export function putRefusalDispatch(queryClient: QueryClient, error: unknown, businessId?: string | null) {
  const moved = (error as { data?: { dispatch?: dispatch.DispatchDTO } } | null)?.data?.dispatch;
  if (moved?.id) putDispatch(queryClient, moved, businessId);
}

/** Statuses after which nothing more happens. */
export const CLOSED_STATUSES = new Set(['confirmed', 'recorded', 'cancelled', 'refunded', 'unfilled']);

/**
 * One dispatch for this viewer. `pollUntil` (a time in ms): read again every 3 s until then while a chosen quote waits
 * for its deposit, which the server books once the payment lands (a webhook can be late). Never open-ended: the page
 * sets it when a deposit was just paid.
 */
export function useDispatch(id: string | null, businessId?: string | null, enabled = true, pollUntil = 0) {
  return useQuery({
    queryKey: dispatchKeys.one(id ?? '', businessId),
    queryFn: async () => {
      try {
        return await dispatchApi.getDispatch(id as string, businessId);
      } catch (error) {
        // A thing someone could take (2C) is read through its own route by the people it was matched to.
        // (and an item still a draft, which the general read can't answer: it says 400 there).
        const status = (error as { statusCode?: number; status?: number })?.statusCode;
        if (businessId || (status !== 404 && status !== 400)) throw error;
        const item = await api.dispatchGoods.getItem(id as string).catch(() => null);
        if (!item?.dispatch) throw error;
        return item as unknown as { dispatch: dispatch.DispatchDTO };
      }
    },
    enabled: enabled && !!id,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => (query.state.data?.dispatch?.pending_approval && Date.now() < pollUntil ? 3000 : false),
    retry: false,
  });
}

/** One sentence for a refusal, where the server's own words aren't meant for this screen. */
export function dispatchErrorText(code: string | undefined, fallback: string): string {
  switch (code) {
    case 'TERMS_CHANGED': return 'The business changed this quote since you saw it. Look over the new terms and choose again.';
    case 'ALREADY_APPROVED': return 'You already chose a quote for this.';
    case 'ACCESS_KEY_MISSING': return 'Your note can’t be kept safely right now. Approve without it, or try again later.';
    case 'VERIFIED_HOME_REQUIRED': return 'Verify your home first: then Pantopus can ask businesses near it for you.';
    case 'PAYMENT_IN_PROGRESS': return 'Your deposit is going through. Try again in a moment.';
    case 'DEPOSIT_PAID': return 'Your deposit is paid, so the business calls the job off and refunds it. Message them, or tell Pantopus something’s wrong.';
    case 'CANDIDATE_NOT_ELIGIBLE': return 'One of those businesses can’t be asked right now. Pick again.';
    case 'INVITE_CLOSED': return 'This request is closed.';
    case 'NOBODY_AVAILABLE': return 'Nobody near you can take this one right now. You can ask a business, or post on Pulse.';
    case 'PAYMENT_NOT_AUTHORIZED': return 'Your card hold isn’t in place. Add your card again to go on.';
    case 'CREW_DAY_FULL': return 'That Crew Day is full now.';
    case 'CREW_DAY_CLOSED': return 'That Crew Day has started.';
    default: return fallback;
  }
}

/** A window's words: the server's label, or its times when it sent none ("Sun, Dec 20, 10:00 AM–12:00 PM"). */
export function windowText(w: dispatch.DispatchWindow | null | undefined): string | null {
  if (!w) return null;
  if (w.label) return w.label;
  const start = w.start_at ? new Date(w.start_at) : null;
  if (!start || !Number.isFinite(start.getTime())) return null;
  const end = w.end_at ? new Date(w.end_at) : null;
  const day = start.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const time = (at: Date) => at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return end && Number.isFinite(end.getTime()) ? `${day}, ${time(start)}–${time(end)}` : `${day}, ${time(start)}`;
}
