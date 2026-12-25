// What the page about a table, Needs you, Taken care of and the plan's own page share: one tap, asked first where it is
// final, and what is so afterwards.

import type { QueryClient } from '@tanstack/react-query';
import { tableRequests } from '@pantopus/api';
import type { plans } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { needsYouChanged } from '@/components/takenCareOf/keys';

/** The words the app holds (contract 15, section 10). */
export const DID_NOT_SEND = 'That didn’t send. Try again.';
/** Its answer was lost, and so was the look at what came of it. The same answer twice is one answer. */
export const MAYBE_SENT = 'We don’t know yet if that went through. You can try again: it counts once.';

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

/** `request` with another id than was asked about: that one took its place, and nothing was done to it. */
export interface Moved { request: tableRequests.TableRequest | null; problem: string | null }

/** Letting a table go can't be taken back, so it asks once. `offered`: the café has only offered another time. */
export async function mayMove(kind: string, offered = false): Promise<boolean> {
  if (kind === 'table_let_go' && offered) return askFirst({ title: 'Say no to this time?', confirmLabel: 'Say no', cancelLabel: 'Not yet', givesUp: true });
  return kind !== 'table_let_go' || askFirst({ title: 'Let the table go?', confirmLabel: 'Let it go', cancelLabel: 'Not now', variant: 'destructive' });
}

export async function moveTable(client: QueryClient, kind: string, id: string, change?: string): Promise<Moved> {
  const read = (request: tableRequests.TableRequest | null) => {
    // By its own id: a table that was exchanged meanwhile answers with the request that took its place.
    if (request) client.setQueryData(tableKey(request.id), request);
    needsYouChanged(client);
    void client.invalidateQueries({ queryKey: ['plans'] });
  };
  try {
    const request = await tableRequests.moveTable(id, MOVES[kind], kind === 'table_take' ? change : undefined);
    read(request);
    return { request, problem: null };
  } catch (error) {
    // Only the answer may have been lost: what is so now decides, not what this page last heard.
    if (!isRefusal(error)) {
      const found = await tableRequests.getTable(id).catch(() => null);
      if (found) read(found);
      return { request: found, problem: !found ? MAYBE_SENT : found.state === LEADS_TO[kind] ? null : DID_NOT_SEND };
    }
    const now = movedOn<tableRequests.TableRequest>(error);
    if (now || statusOf(error) === 409) read(now);
    // The café was faster, and said yes: what is so, and whether it should go all the same.
    const { confirm } = (error as { data?: { confirm?: tableRequests.TableConfirm | null } } | null)?.data ?? {};
    if (confirm && kind !== 'table_let_go') {
      const gone = await askFirst({ title: confirm.title, description: confirm.line ?? undefined, confirmLabel: confirm.yes, cancelLabel: confirm.no, variant: 'destructive' });
      return gone ? moveTable(client, 'table_let_go', id) : { request: now, problem: null };
    }
    return { request: now, problem: whyNot(error) };
  }
}

/** "Keep it", after the plan has changed: for this change nobody asks again. Twice is once, so a lost answer is simply sent once more. */
export async function keepTable(client: QueryClient, id: string, change: string): Promise<Moved> {
  const read = (request: tableRequests.TableRequest | null) => {
    if (request) client.setQueryData(tableKey(request.id), request);
    needsYouChanged(client);
  };
  const keep = async () => { const request = await tableRequests.keepTable(id, change); read(request); return { request, problem: null }; };
  const refused = (error: unknown) => { const now = movedOn<tableRequests.TableRequest>(error); read(now); return { request: now, problem: whyNot(error, MAYBE_SENT) }; };
  return keep().catch((error) => (isRefusal(error) ? refused(error) : keep().catch(refused)));
}

/** One id for each table and new time, until its answer is known: asked twice, it is one request. */
const askedAgain = new Map<string, string>();

/** "Ask for noon instead": the café is asked for the plan's new time, and the old table goes back. The new request has an id of its own. */
export function askAgain(client: QueryClient, id: string, at: string): Promise<Moved> {
  const key = `${id}|${at}`;
  // The second click of a double click waits for the first one's answer.
  const running = asking.get(key) ?? askOnceMore(client, id, at, key).finally(() => asking.delete(key));
  asking.set(key, running);
  return running;
}
const asking = new Map<string, Promise<Moved>>();

async function askOnceMore(client: QueryClient, id: string, at: string, key: string): Promise<Moved> {
  const requestId = askedAgain.get(key) ?? crypto.randomUUID();
  askedAgain.set(key, requestId);
  const keep = (request: tableRequests.TableRequest) => { client.setQueryData(tableKey(request.id), request); needsYouChanged(client); void client.invalidateQueries({ queryKey: ['plans'] }); return request; };
  const ask = async () => {
    const request = keep(await tableRequests.askTableAgain(id, at, requestId));
    askedAgain.delete(key);
    void client.invalidateQueries({ queryKey: tableKey(id) });
    return { request, problem: null };
  };
  const refused = (error: unknown) => {
    askedAgain.delete(key);
    const now = movedOn<tableRequests.TableRequest>(error);
    return { request: now && keep(now), problem: whyNot(error) };
  };
  try {
    return await ask();
  } catch (error) {
    if (isRefusal(error)) return refused(error);
    // Only the answer may have been lost. The same one once more brings it, or makes sure it goes.
    try {
      return await ask();
    } catch (again) {
      if (isRefusal(again)) return refused(again);
      const found = await tableRequests.getTable(id).catch(() => null);
      if (found) keep(found);
      // The old table has gone back: it went through, and its page says so.
      const went = !!found && !found.actions.some((action) => action.kind === 'table_ask_again');
      return { request: null, problem: went ? null : MAYBE_SENT };
    }
  }
}

/**
 * "Let the table go too?", after the host moved or canceled a plan a café has a table for (contract 15, 6.3). Pantopus never lets
 * it go by itself: closing the question keeps it.
 */
export async function askAboutTable(client: QueryClient, question: plans.TableQuestion | null | undefined): Promise<void> {
  const failed: string[] = [];
  for (let one = question; one; one = one.next) {
    const problem = await askAboutOne(client, one);
    if (problem) failed.push(question?.next && [DID_NOT_SEND, MAYBE_SENT].includes(problem) ? `${one.line} ${problem}` : problem);
  }
  // Said once nothing is asked any more: a message behind the next question would be missed.
  failed.forEach((problem) => toast.error(problem));
}

/** Answers why it didn't go through. */
async function askAboutOne(client: QueryClient, question: plans.TableQuestion): Promise<string | null> {
  const go = question.actions.find((action) => isTableMove(action.kind));
  if (!go) return null;
  const keep = question.actions.find((action) => action.kind === 'keep');
  // Only their own tap on it keeps the table for good. Closed without an answer, it comes back in Needs you.
  let kept = false;
  if (!(await askFirst({ title: question.title, description: question.line, confirmLabel: go.label, cancelLabel: keep?.label ?? 'Keep it', givesUp: true, onNo: () => { kept = true; } }))) {
    if (kept && keep?.change) await keepTable(client, keep.request_id, keep.change);
    return null;
  }
  const { request, problem } = await moveTable(client, go.kind, go.request_id);
  // Exchanged meanwhile, on another screen: nothing was let go.
  if (!problem && request && request.id !== go.request_id) return `You had already asked for another time. ${request.title}.`;
  if (!problem && request) toast.success(request.title);
  return problem;
}
