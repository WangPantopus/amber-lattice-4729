// What the page about a table, Needs you, Taken care of and the plan's own page share: one tap, asked first where it is
// final, and what is so afterwards.

import type { QueryClient } from '@tanstack/react-query';
import { tableRequests } from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';
import { needsYouChanged } from '@/components/takenCareOf/keys';

/** The words the app holds (contract 15, section 10). */
export const DID_NOT_SEND = 'That didn’t send. Try again.';

export const tableKey = (id: string) => ['table-request', id] as const;
export const cafeTablesKey = (businessId: string) => ['business-table-requests', businessId] as const;

const MOVES: Record<string, tableRequests.TableMove> = { table_take: 'take', table_let_go: 'let-go', table_withdraw: 'withdraw' };
/** What each one leads to. */
const LEADS_TO: Record<string, string> = { table_take: 'taken', table_let_go: 'let_go', table_withdraw: 'withdrawn' };
/** How often a page about a table looks again by itself: nobody may be touching the screen on a café's counter. */
export const LOOK_AGAIN_MS = 60_000;
export const isTableMove = (kind: string): boolean => kind in MOVES;

export const statusOf = (error: unknown) => (error as { statusCode?: number } | null)?.statusCode;
/** Why the server said no, in its words; anything else is a try that didn't reach it. */
export function whyNot(error: unknown, lost = DID_NOT_SEND): string {
  const message = (error as { message?: string } | null)?.message;
  return isRefusal(error) && message ? message : lost;
}
/** A clear no. Anything else may have arrived, and only its answer was lost. */
export function isRefusal(error: unknown): boolean {
  const status = statusOf(error);
  return !!status && status >= 400 && status < 500 && status !== 408;
}
/** Somebody was faster, or the time is over: the request as it stands now. */
export function movedOn<T>(error: unknown): T | null {
  const request = (error as { data?: { request?: T } } | null)?.data?.request;
  return statusOf(error) === 409 && request ? request : null;
}

export interface Moved { request: tableRequests.TableRequest | null; problem: string | null }

/** Letting a table go can't be taken back, so it asks once. `offered`: the café has only offered another time. */
export async function mayMove(kind: string, offered = false): Promise<boolean> {
  if (kind === 'table_let_go' && offered) return confirmStore.open({ title: 'Say no to this time?', confirmLabel: 'Say no', cancelLabel: 'Not yet' });
  return kind !== 'table_let_go' || confirmStore.open({ title: 'Let the table go?', confirmLabel: 'Let it go', cancelLabel: 'Keep it', variant: 'destructive' });
}

export async function moveTable(client: QueryClient, kind: string, id: string): Promise<Moved> {
  const read = (request: tableRequests.TableRequest | null) => {
    if (request) client.setQueryData(tableKey(id), request);
    needsYouChanged(client);
    void client.invalidateQueries({ queryKey: ['plans'] });
  };
  try {
    const request = await tableRequests.moveTable(id, MOVES[kind]);
    read(request);
    return { request, problem: null };
  } catch (error) {
    // Only the answer may have been lost: what is so now decides, not what this page last heard.
    if (!isRefusal(error)) {
      const found = await tableRequests.getTable(id).catch(() => null);
      if (found) read(found);
      return { request: found, problem: found?.state === LEADS_TO[kind] ? null : DID_NOT_SEND };
    }
    const now = movedOn<tableRequests.TableRequest>(error);
    if (now || statusOf(error) === 409) read(now);
    return { request: now, problem: whyNot(error) };
  }
}
