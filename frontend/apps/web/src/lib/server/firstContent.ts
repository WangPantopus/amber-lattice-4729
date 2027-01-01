// Server only: reads a tab's first content with the visitor's own session (lib/firstContent.ts).
//
// Every read is the visitor's: it carries only their access cookie, is never kept
// in any fetch cache (`no-store`, on pages that render per request), and a refusal
// or failure leaves the screen to load its data in the browser, as it does without
// first content. Nothing here may be shared between requests.
import { cookies, headers } from 'next/headers';
// The core, not '@tanstack/react-query': that package's index also re-exports its
// fifteen 'use client' hooks, and every client module a server module reaches goes
// out to the browser with the page (importing it here added up to 5 KB gz to each tab).
import { QueryClient, dehydrate, type DehydratedState, type QueryKey } from '@tanstack/query-core';
import { FIRST_CONTENT_ENABLED, FIRST_CONTENT_HEADER, OPEN_READS_BEAT_MS, firstContentTag, type OpenReads } from '@/lib/firstContent';
import { visitorAddress } from './visitorAddress';

// The API the web's rewrites forward to (next.config.js), read directly from here.
const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
// A document's reads hold its first bytes (components/first-content/FirstContent.tsx),
// so they share a short deadline: normally they answer in tens of milliseconds, and a
// slow API never holds up the frame. The API goes on working on a read nobody waits for
// any more, so one still unanswered then (PlaceIntelligence's providers may take 3.5 s
// by design) isn't given up for the browser to ask again: the document hands its answer
// over when it comes (openReads below).
const READ_BUDGET_MS = 400;
// Then the browser asks itself. Within the API client's own limit (30 s, packages/api).
const HAND_OVER_MS = 25_000;

/** One of a document's reads: its reply's text, or null when it failed. */
type VisitorRead = { text: Promise<string | null>; answered: boolean; leftToBrowser: boolean };

export type FirstContentSession = {
  access: string;
  /** firstContentTag of the request's CSRF cookie: which account the content is for. */
  tag: string;
  /** The visitor's address, forwarded as the web's rewrites do (with the edge secret only). */
  forwardedFor: string | null;
  /** Settles once the time this document waits for its reads is spent. */
  deadline: Promise<null>;
  /** This document's reads, by the address the browser asks for them; null when none may be handed over. */
  reads: Map<string, VisitorRead> | null;
};

/**
 * The session of a tab's document request (the middleware marks those), or null:
 * first content off, a client navigation or prefetch, or no access cookie (signed
 * out, or an expired session the document recovers in place). `handsOver`: the browser
 * may take these reads' answers as its own first requests' (lib/early-reads.ts).
 */
export async function firstContentSession(handsOver: boolean): Promise<FirstContentSession | null> {
  if (!FIRST_CONTENT_ENABLED) return null;
  const [requestHeaders, requestCookies] = await Promise.all([headers(), cookies()]);
  if (requestHeaders.get(FIRST_CONTENT_HEADER) !== '1') return null;
  const access = requestCookies.get('pantopus_access')?.value;
  if (!access || requestCookies.get('pantopus_session')?.value !== '1') return null;
  const forwarded = visitorAddress(requestHeaders);
  return {
    access,
    tag: firstContentTag(requestCookies.get('pantopus_csrf')?.value),
    forwardedFor: forwarded,
    deadline: new Promise((resolve) => { setTimeout(() => resolve(null), READ_BUDGET_MS); }),
    reads: handsOver ? new Map() : null,
  };
}

export class FirstContentReadError extends Error {
  constructor(readonly status: number | null) {
    super(`First content read failed (${status ?? 'no response'})`);
    this.name = 'FirstContentReadError';
  }
}

type Params = Record<string, string | number | boolean | null | undefined>;

/** GET an API path as the visitor. Throws FirstContentReadError on any non-2xx answer, and when the document's time is up. */
export async function readAsVisitor<T>(session: FirstContentSession, path: string, params?: Params): Promise<T> {
  const url = new URL(path, API_BASE);
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined && value !== null) url.searchParams.append(key, String(value));
  }
  const edgeSecret = process.env.EDGE_PROXY_SECRET;
  const read = fetch(url, {
    headers: {
      accept: 'application/json, text/plain, */*',
      'x-token-transport': 'cookie',
      cookie: `pantopus_access=${session.access}`,
      ...(edgeSecret ? { 'x-pantopus-edge': edgeSecret, ...(session.forwardedFor ? { 'x-forwarded-for': session.forwardedFor } : {}) } : {}),
    },
    cache: 'no-store',
    redirect: 'manual',
    signal: AbortSignal.timeout(session.reads ? HAND_OVER_MS : READ_BUDGET_MS),
  }).then(async (response) => ({ status: response.status, text: response.ok ? await response.text() : null }))
    .catch(() => ({ status: null, text: null }));
  const kept: VisitorRead = { text: read.then((reply) => reply.text), answered: false, leftToBrowser: false };
  session.reads?.set(`${url.pathname}${url.search}`, kept);
  const reply = await Promise.race([read, session.deadline]);
  if (!reply) throw new FirstContentReadError(null);
  kept.answered = true;
  if (reply.text === null) throw new FirstContentReadError(reply.status);
  return JSON.parse(reply.text) as T;
}

/** The browser's screen asks for this one itself, whatever its cache holds: it gets the answer this document already has. */
export function leaveToBrowser(session: FirstContentSession, address: string): void {
  const read = session.reads?.get(address);
  if (read) read.leftToBrowser = true;
}

/** The answers the browser's own first requests take: reads still under way, and those left to it. */
export function openReads(session: FirstContentSession): OpenReads | null {
  const open = [...session.reads ?? []].filter(([, read]) => !read.answered || read.leftToBrowser);
  if (open.length === 0) return null;
  const all = Promise.all(open.map(([, read]) => read.text));
  const beat = (): OpenReads['beat'] => new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ next: beat() }), OPEN_READS_BEAT_MS);
    void all.then(() => { clearTimeout(timer); resolve(null); });
  });
  return { answers: Object.fromEntries(open.map(([address, read]) => [address, read.text])), beat: beat() };
}

/** A read's answer, or undefined when it failed (that entry is left to the browser). */
export async function settled<T>(read: Promise<T>): Promise<T | undefined> {
  try {
    return await read;
  } catch {
    return undefined;
  }
}

/** Query-cache entries, as React Query hands them to the browser. */
export class FirstContentEntries {
  private readonly client = new QueryClient();
  private count = 0;

  set(queryKey: QueryKey, data: unknown, updatedAt = Date.now()): void {
    if (data === undefined) return;
    this.client.setQueryData(queryKey, data, { updatedAt });
    this.count += 1;
  }

  dehydrate(): DehydratedState | null {
    const state = this.count > 0 ? dehydrate(this.client) : null;
    this.client.clear();
    return state;
  }
}
