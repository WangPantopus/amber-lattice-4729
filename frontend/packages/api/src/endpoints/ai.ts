// ============================================================
// AI AGENT ENDPOINTS
// Chat agent, draft generation, mail summarization, place brief
// ============================================================

import type { LearningBlock, Touched } from './dealLearning';
import type { Badge, Progress } from './deals';
import { get, post, patch, del, getApiBaseUrl, fetchAuthHeaders, refreshAuthSession } from '../client';
import type {
  AIDraftGigRequest,
  AIDraftGigResponse,
  AIDraftListingRequest,
  AIDraftListingResponse,
  ListingDraft,
  AIDraftPostRequest,
  AIDraftPostResponse,
  AIPostSuggestionRequest,
  AIPostSuggestionResponse,
  AISummarizeMailRequest,
  MailSummary,
  PlaceBrief,
  NeighborhoodPulse,
  AIAskBusiness,
  AIConversation,
  AIConversationMessages,
  AIActionCardState,
  AIChatRequest,
  Idea,
  IdeaAnswer,
  IdeaPlace,
  IdeaWant,
  OrderAsk,
} from '@pantopus/types';

// ─── Streaming Chat ──────────────────────────────────────────

/** An older API cannot answer about this screen. The manual page still works. */
export async function supportsCrewDayReads(): Promise<boolean> {
  try {
    const response = await get<{ crew_day_reads?: number }>('/api/ai/health');
    return response.crew_day_reads === 1;
  } catch {
    return false;
  }
}

/** An older API would drop `business_id` and answer for the person: nothing is asked inside a business there. Throws when it can't be read. */
export async function supportsBusinessAsk(): Promise<boolean> {
  return (await get<{ business_ask?: number }>('/api/ai/health')).business_ask === 1;
}

/**
 * Stream a chat message to the AI agent via SSE.
 * Returns an object with methods to subscribe to events and abort.
 */
export function streamChat(
  data: AIChatRequest,
  handlers: {
    onConversation?: (data: { conversationId: string; isNew: boolean; business?: AIAskBusiness }) => void;
    /** What the assistant is doing while a tool runs ("Drafting your post…"). */
    onStatus?: (data: { tool: string; message: string }) => void;
    onTextDelta?: (delta: string) => void;
    onDraft?: (data: { type: string; draft: unknown; valid: boolean }) => void;
    /** A button under the reply that opens a screen in the app (sent only to apps that list "link" in `cards`). */
    onLink?: (data: { label: string; url: string }) => void;
    onError?: (data: { error: string; message: string }) => void;
    onDone?: (data: { conversationId: string; usage: { inputTokens: number; outputTokens: number }; toolCalls: number }) => void;
  }
) {
  const controller = new AbortController();

  const dispatchSseEvent = (eventName: string, payload: string) => {
    try {
      const parsed = JSON.parse(payload);
      switch (eventName) {
        case 'conversation':
          handlers.onConversation?.(parsed);
          break;
        case 'status':
          handlers.onStatus?.(parsed);
          break;
        case 'text_delta':
          handlers.onTextDelta?.(parsed.delta);
          break;
        case 'draft':
          handlers.onDraft?.(parsed);
          break;
        case 'link':
          handlers.onLink?.(parsed);
          break;
        case 'error':
          handlers.onError?.(parsed);
          break;
        case 'done':
          handlers.onDone?.(parsed);
          break;
        case 'close':
          break;
      }
    } catch {
      // Skip malformed JSON payloads.
    }
  };

  const parseSseChunk = (chunk: string) => {
    const blocks = chunk.split('\n\n');
    for (const block of blocks) {
      if (!block.trim()) continue;
      let eventName = '';
      let payload = '';
      const lines = block.split('\n');
      for (const line of lines) {
        if (line.startsWith('event: ')) {
          eventName = line.slice(7).trim();
        } else if (line.startsWith('data: ')) {
          payload = line.slice(6);
        }
      }
      if (eventName && payload) dispatchSseEvent(eventName, payload);
    }
  };

  const send = () => fetch(`${getApiBaseUrl()}/api/ai/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...fetchAuthHeaders('POST'),
    },
    credentials: 'include',
    body: JSON.stringify(data),
    signal: controller.signal,
  });

  const run = async () => {
    let response = await send();
    // This raw fetch misses the axios client's refresh-and-retry. Once the hour-long access token
    // lapses, refresh the session the same way and send once more.
    if (response.status === 401) {
      const refreshed = await refreshAuthSession({ trigger: 'ai_chat' }).catch(() => null);
      if (refreshed?.status === 'success') response = await send();
    }

    if (!response.ok) {
      const errorBody = await response.json().catch(() => ({ error: 'NETWORK_ERROR' }));
      handlers.onError?.({
        error: errorBody.error || 'NETWORK_ERROR',
        message: errorBody.message || 'Failed to connect to AI.',
      });
      return;
    }

    const reader = response.body?.getReader();
    if (!reader) {
      // React Native/Expo fetch may not expose ReadableStream.
      // Fallback: consume the full SSE payload and replay events after completion.
      const fullText = await response.text().catch(() => '');
      if (!fullText) {
        handlers.onError?.({ error: 'NO_STREAM', message: 'Streaming not supported.' });
        return;
      }
      parseSseChunk(fullText);
      return;
    }

    const decoder = new TextDecoder();
    let buffer = '';
    // An event can straddle two network chunks (its blank line arriving in the
    // next one), so its name and data outlive a single chunk.
    let currentEvent = '';
    let currentData = '';

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        // Parse SSE events from buffer
        const lines = buffer.split('\n');
        buffer = lines.pop() || ''; // Keep incomplete last line in buffer

        for (const line of lines) {
          if (line.startsWith('event: ')) {
            currentEvent = line.slice(7).trim();
          } else if (line.startsWith('data: ')) {
            currentData = line.slice(6);
          } else if (line === '' && currentEvent && currentData) {
            // End of event — dispatch
            dispatchSseEvent(currentEvent, currentData);
            currentEvent = '';
            currentData = '';
          }
        }
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        handlers.onError?.({ error: 'STREAM_ERROR', message: 'Connection lost.' });
      }
    }
  };

  run().catch((err) => {
    if (err.name !== 'AbortError') {
      handlers.onError?.({ error: 'NETWORK_ERROR', message: 'Failed to connect to AI.' });
    }
  });

  return {
    abort: () => controller.abort(),
  };
}

// ─── Single-turn Drafts ──────────────────────────────────────

/**
 * Generate a gig/task draft from free text.
 */
export async function draftGig(data: AIDraftGigRequest): Promise<AIDraftGigResponse> {
  return post<AIDraftGigResponse>('/api/ai/draft/gig', data);
}

/**
 * Generate a listing draft from free text.
 */
export async function draftListing(data: AIDraftListingRequest): Promise<AIDraftListingResponse> {
  return post<AIDraftListingResponse>('/api/ai/draft/listing', data);
}

/**
 * Generate a listing draft from images (Snap & Sell).
 */
export async function draftListingFromImages(data: {
  images: string[];
  text?: string;
  latitude?: number;
  longitude?: number;
}): Promise<{
  draft: ListingDraft;
  confidence: number;
  priceSuggestion?: { low: number; median: number; high: number; basis: string; comparable_count: number } | null;
}> {
  return post('/api/ai/draft/listing-vision', data);
}

/**
 * Generate a post draft from free text.
 */
export async function draftPost(data: AIDraftPostRequest): Promise<AIDraftPostResponse> {
  return post<AIDraftPostResponse>('/api/ai/draft/post', data);
}

/**
 * The composer's AI assist: the whole post suggested from the person's photos (JPEGs, up to 4), the place they picked
 * and what they've written so far. The server reads the photos in memory and keeps nothing; nothing is posted.
 */
export async function suggestPost(
  fields: AIPostSuggestionRequest,
  photos: Blob[] = [],
): Promise<AIPostSuggestionResponse> {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === 'string' && value.trim()) form.append(key, value);
  }
  photos.slice(0, 4).forEach((photo, index) => form.append('photos', photo, `photo-${index}.jpg`));
  return post<AIPostSuggestionResponse>('/api/ai/draft/post-suggestion', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    // The server answers within 25 s; the photos take a moment to go up first.
    timeout: 45000,
    // A failed suggestion shows on the composer's assist card.
    suppressDevErrorOverlay: true,
  });
}

// ─── Mail Summarization ──────────────────────────────────────

/**
 * Summarize a mail item with action extraction.
 */
export async function summarizeMail(data: AISummarizeMailRequest): Promise<MailSummary> {
  return post<MailSummary>('/api/ai/summarize/mail', data);
}

// ─── Place Brief ─────────────────────────────────────────────

/**
 * Get a place brief with external data synthesis.
 */
export async function getPlaceBrief(placeId: string): Promise<PlaceBrief> {
  return get<PlaceBrief>('/api/ai/place-brief', { placeId });
}

// ─── Neighborhood Pulse ─────────────────────────────────────

/**
 * Get a neighborhood pulse for a home (cold-start intelligence).
 */
export async function getNeighborhoodPulse(homeId: string): Promise<NeighborhoodPulse> {
  return get<NeighborhoodPulse>('/api/ai/pulse', { homeId });
}

// ─── Conversation Management ─────────────────────────────────

/**
 * List the user's AI conversations: their own, or with `business_id` the ones they had inside that business.
 */
export async function getConversations(options?: { order?: 'oldest' | 'newest'; business_id?: string }): Promise<{ conversations: AIConversation[]; business?: AIAskBusiness }> {
  return get<{ conversations: AIConversation[]; business?: AIAskBusiness }>('/api/ai/conversations', options);
}

/**
 * A conversation's history, so the assistant page shows it again after the person leaves and comes back. `cards` is
 * the chat request's list: the server returns only the cards this app can show (phase 1 contract, section 3).
 */
export async function getConversationMessages(id: string, cards: string[], businessId?: string | null): Promise<AIConversationMessages> {
  return get<AIConversationMessages>(`/api/ai/conversations/${encodeURIComponent(id)}/messages`, { cards: cards.join(','), ...(businessId ? { business_id: businessId } : {}) });
}

/**
 * What was done on an action card, so the person's other devices show it (phase 3 contract, section 4.2): `done` with
 * the button (and its row) after its request went through, `dismissed` after "Not now". 404 CARD_UNKNOWN means the
 * server kept no record of the card; callers ignore it.
 */
export async function reportCardState(
  cardId: string,
  report: { status: 'done'; action_id: string; item_id?: string | null; link?: string | null } | { status: 'dismissed' },
): Promise<{ state: AIActionCardState }> {
  return post<{ state: AIActionCardState }>(`/api/ai/cards/${encodeURIComponent(cardId)}/state`, report, { suppressDevErrorOverlay: true });
}

/**
 * Delete all the person had inside one business, closed ones too. They needn't be on its team any more; their own stay.
 */
export async function deleteBusinessConversations(businessId: string): Promise<{ message: string }> {
  return del<{ message: string }>(`/api/ai/conversations?business_id=${encodeURIComponent(businessId)}`);
}

/**
 * Delete an AI conversation.
 */
export async function deleteConversation(id: string): Promise<{ message: string }> {
  return del<{ message: string }>(`/api/ai/conversations/${id}`);
}

/** One thing that waits on the person (GET /api/ai/needs-you): the apps' Today "Needs you" rows. */
export interface NeedsYouItem {
  id: string;
  type: string;
  title: string;
  subtitle: string | null;
  due_at?: string | null;
  /** The apps' link (pantopus://…): each client opens its own screen for it. */
  link?: string | null;
  subject?: { type: string; id: string | null; home_id?: string | null } | null;
}

/** What waits on the person, most urgent first (at most 20). */
export async function getNeedsYou(): Promise<{ items: NeedsYouItem[]; partial?: boolean }> {
  return get('/api/ai/needs-you');
}

// ─── What Pantopus remembers ─────────────────────────────────

/** One thing the person asked Pantopus to remember. Theirs alone: nobody in their household sees it. */
export interface MemoryItem {
  id: string;
  fact: string;
  topic: string;
  /** Only a "fact" can be edited; a "plan_alert" is forgotten and asked for again; a "preference" has a page of its own. */
  kind: string;
  preference?: { id: string; title: string; state: string; state_line: string } | null;
  sensitive: boolean;
  home: { id: string; label: string } | null;
  /** False once the person has left the home it is about. */
  in_use: boolean;
  from: { conversation_id: string; at: string } | null;
  created_at: string;
  updated_at: string;
}

export interface MemoryList {
  items: MemoryItem[];
  count: number;
  limit: number;
  /** A year after the oldest item was saved or confirmed. */
  review_due_at: string | null;
}

/** These pages show their own errors. */
const QUIET = { suppressDevErrorOverlay: true };

/** `preferences`: this page can open one. Without it they come as plain facts. */
export async function getMemory(preferences = false): Promise<MemoryList> {
  return get<MemoryList>('/api/ai/memory', preferences ? { opens: 'preference' } : undefined, QUIET);
}

export async function editMemory(id: string, fact: string): Promise<{ item: MemoryItem }> {
  return patch<{ item: MemoryItem }>(`/api/ai/memory/${encodeURIComponent(id)}`, { fact }, QUIET);
}

export async function forgetMemory(id: string): Promise<void> {
  await del(`/api/ai/memory/${encodeURIComponent(id)}`, undefined, QUIET);
}

/** `touched`: also say what it did to searches that rested on one of them. */
export async function forgetAllMemory(touched = false): Promise<{ deleted: number; touched?: Touched[] }> {
  return del<{ deleted: number; touched?: Touched[] }>(`/api/ai/memory${touched ? '?touched=true' : ''}`, undefined, QUIET);
}

/** "Looks right": every item counts as confirmed today. */
export async function confirmMemory(): Promise<{ review_due_at: string | null }> {
  return post<{ review_due_at: string | null }>('/api/ai/memory/reviewed', {}, QUIET);
}

// ─── Today, made simpler (`taken_care_of`; docs/product/autopilot-v2/10-first-part-contract.md) ───

export interface NeedAction {
  /** "open", "task_done", "still_coming" or "pickup_days"; a client leaves out one it doesn't know. */
  kind: string;
  label: string;
  style: string;
  link?: string | null;
  home_id?: string;
  task_id?: string;
  plan_id?: string;
  coming?: boolean;
  week_id?: string;
  /** With "plan_tell_open": what the group is told about ("weather" or "table"). */
  about?: string;
  /** With "table_take" and "table_let_go", and with "plan_tell_open" about a table. */
  request_id?: string;
  /** With "table_elsewhere": what to ask another café for. */
  at?: string;
  people?: number;
  /** With "plan_change": the time to fill in, or the list of places to open at. */
  starts_at?: string | null;
  place?: boolean;
  /** With "booking_new_time_yes" and "booking_new_time_no": the time that was on the screen. */
  booking_id?: string;
  start_at?: string;
  /** With "table_keep", and with "table_take" beside a plan that has moved: which change of the plan they do it in spite of. */
  change?: string;
}

/** One thing that needs the person. Its words and its place in the order are the server's. */
export interface NeedItem {
  id: string;
  type: string;
  group: string;
  title: string;
  subtitle: string | null;
  line: string | null;
  deadline: string | null;
  /** From then on it isn't shown, even from a kept copy. */
  hide_after: string | null;
  link: string | null;
  subject: { type: string; id: string | null; home_id?: string | null } | null;
  actions: NeedAction[];
}

export interface NeedsYouToday {
  /** Missing: the switch is off for this person. */
  view?: string;
  as_of: string;
  time_zone: string;
  /** "items", "quiet" (the only one that may say "You're all set") or "partial". */
  state: string;
  lead: NeedItem | null;
  more: NeedItem[];
  more_line: string | null;
  /** The same line for a page that keeps another item first: it counts and names all the others. */
  more_line_kept?: string | null;
  page_line: string | null;
  groups: { key: string; title: string }[];
  quiet: { title: string; line: string | null } | null;
  problem: { title: string; line: string | null } | null;
  elsewhere: { count: number; line: string } | null;
  taking_care: { count: number; paused: boolean; line: string | null } | null;
  /** With `finding_things` on, when nothing needs the person: one plan or event soon. */
  idea?: Idea | null;
  /** With `home_while_away` on. While away: one line about home, which only this person may see. */
  away?: { title: string; line: string; link: string; private: true; /** Something there is still open: `quiet` is null then. */ open?: boolean } | null;
  /** This device tells another time than home does. */
  home_clock?: { time_zone: string; label: string; times_line: string } | null;
}

/** This device's time zone: used only for a person whose home or place Pantopus doesn't know. */
function deviceZone(): { device_time_zone?: string } {
  try {
    return { device_time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  } catch {
    return {};
  }
}

/** `opens`: the kinds of links this client can open; the server leaves the rest out. `kept`: the item first on the screen now, which `more_line_kept` leaves out. */
export async function getNeedsYouToday(homeId: string | null, opens: string[], kept: string | null = null): Promise<NeedsYouToday> {
  return get<NeedsYouToday>('/api/ai/needs-you', { view: 'today', ...(homeId ? { home_id: homeId } : {}), opens: opens.join(','), ...(kept ? { kept } : {}), ...deviceZone() }, QUIET);
}

// ─── Finding things (`finding_things`; docs/product/autopilot-v2/11-finding-things-contract.md) ───

export type { Idea, IdeaAction, IdeaAnswer, IdeaOrder, IdeaPlace, IdeaWant, OrderAsk } from '@pantopus/types';

/** One idea. A POST, so a place is never in an address; `signal` is "Stop". */
export async function findIdea(ask: { want: IdeaWant; where?: IdeaPlace; shown: string[] } & OrderAsk, opens: string[], signal?: AbortSignal): Promise<IdeaAnswer> {
  return post<IdeaAnswer>('/api/ideas', { ...ask, opens, ...deviceZone() }, { ...QUIET, signal, timeout: 15_000 });
}

// ─── Your week (`your_week`; docs/product/autopilot-v2/12-your-week-contract.md) ───

export interface WeekDay {
  date: string;
  label: string;
  /** null: no forecast. */
  high: number | null;
  condition: string | null;
  has: { title: string; line: string | null; link: string | null }[];
}

export interface WeekRow {
  id: string;
  title: string;
  reason: string;
  date: string;
  label: string;
  high: number | null;
  ticked: boolean;
  /** "open", "added", "on_list" or "left_out" (not ticked when the others were added): only an open one can be ticked. */
  state: string;
  note: string | null;
}

/** `line` is null when nothing could be added: then only `problem` is said. */
export interface WeekAdded { id: string | null; line: string | null; seen_line: string | null; can_undo: boolean; problem: string | null }

export interface WeekAction {
  /** A client leaves out one it doesn't know. */
  kind: string;
  label: string;
  style: string;
  link?: string | null;
  plan_id?: string;
  request_ids?: string[];
}

export interface WeekQuestion {
  id: string;
  /** "plan_request" or "ask_home". */
  type: string;
  title: string;
  /** Why it is asked. Only this person sees it. */
  line: string | null;
  /** The exact words the other person gets. */
  message: { label: string; text: string } | null;
  people: { user_id: string; name: string; picture_url: string | null }[];
  actions: WeekAction[];
}

export interface Week {
  /** "ready", "thin", "early", "over", "paused" or "set". */
  state: string;
  id: string | null;
  title: string;
  line: string | null;
  as_of: string;
  time_zone: string;
  /** From then on it isn't shown, even from a saved copy. */
  closes_at: string | null;
  days: WeekDay[];
  house: { title: string; rows: WeekRow[]; seen_by: string | null; added: WeekAdded | null } | null;
  questions: WeekQuestion[];
  questions_line: string | null;
  /** Who was asked in this week and hasn't answered yet, also when the page is opened again. */
  asked?: { id: string; title: string; line: string | null; link: string | null }[];
  /** Not everything could be checked. */
  problem?: { title: string; line: string | null } | null;
  end: { title: string; line: string | null } | null;
}

const WEEK = '/api/ai/week';
export async function getWeek(homeId: string | null): Promise<Week> {
  return get<Week>(WEEK, { ...(homeId ? { home_id: homeId } : {}), ...deviceZone() }, QUIET);
}
/** Each answers with the whole page again. */
export async function addToWeek(weekId: string, rowIds: string[]): Promise<Week> {
  return post<Week>(`${WEEK}/add`, { week_id: weekId, row_ids: rowIds }, QUIET);
}
export async function undoWeek(weekId: string, addedId: string): Promise<Week> {
  return post<Week>(`${WEEK}/undo`, { week_id: weekId, added_id: addedId }, QUIET);
}
export async function askFromWeek(weekId: string, questionId: string, userId: string): Promise<Week> {
  return post<Week>(`${WEEK}/ask`, { week_id: weekId, question_id: questionId, user_id: userId }, QUIET);
}
/** "I'll do it": the question is closed, and nobody is asked. */
export async function weekMine(weekId: string, questionId: string): Promise<Week> {
  return post<Week>(`${WEEK}/mine`, { week_id: weekId, question_id: questionId }, QUIET);
}
/** "Not now": the item leaves Needs you for this week. */
export async function weekNotNow(weekId: string): Promise<void> {
  await post(`${WEEK}/not-now`, { week_id: weekId }, QUIET);
}

export interface TakenCareControl {
  kind: string;
  label: string;
  style: string;
  id: string | null;
  link: string | null;
  on_row: boolean;
  /** Asked first, in these words; null: done at once. */
  confirm: { title: string; body: string; yes: string; no: string } | null;
  /** With "plan_tell_open". */
  plan_id?: string;
  about?: string;
  /** And which table, when it is about one. */
  request_id?: string;
}

export interface TakenCareRow {
  id: string;
  kind: string;
  title: string;
  line: string;
  next_at: string | null;
  /** "on", "paused" (with everything else) or "off". */
  state: string;
  /** Only on a plan's row: "dry", "likely" (rain or snow) or null. */
  weather?: string | null;
  why: string | null;
  detail: { sentence: string; next: string | null; note: string | null };
  lately: { at: string; day: string; line: string; link: string | null }[];
  controls: TakenCareControl[];
  /** On a deal's row ("deal_work", "deal_bids"): its id, which change of it this is, and its own page. */
  deal_id?: string;
  revision?: number;
  /** "assist", or "negotiate" when it also makes offers for discussion. */
  level?: string;
  /** On a deal's row that is on: what was really done so far. */
  progress?: Progress | null;
  /** Where the deal stands, on a row that needs something from them. */
  badge?: Badge | null;
  link?: string | null;
  /** On a buyer's search that others at home can see: "Shared with your home". */
  home_line?: string;
  /** Something that repeats: "Every week, until Mar 18". */
  often?: string | null;
  /** "Checked at 7:00 PM." or "We couldn’t check at 7:00 PM. We’ll try again.", on a row that is on and that Pantopus looks at by itself. */
  check_line?: string | null;
  /** The last look that went well, and a later one that didn't. */
  checked_at?: string | null;
  check_failed_at?: string | null;
}

export interface TakenCareReceipt {
  id: string;
  kind: string;
  title: string;
  line: string;
  at: string;
  day: string;
  link: string | null;
}

export interface TakenCareOf {
  /** In the month after, once something was completed in it. One quiet row, without a dot or a count. */
  recap?: { title: string; link: string } | null;
  as_of: string;
  time_zone: string;
  paused: { since: string; line: string } | null;
  count: number;
  empty: boolean;
  coming_up: TakenCareRow[];
  done_today: TakenCareReceipt[];
  done_problem: string | null;
  has_earlier: boolean;
  off: TakenCareRow[];
  /** With `home_while_away` on: the way to that page, always in the same words. */
  away_row?: { title: string; line: string | null; link: string } | null;
  /** The deal agent is on for this person: "Pause all" says first what it stops. */
  deals?: boolean;
  /** With `deal_learning`: one question, one suggestion and the week behind, each of them or null. */
  learning?: LearningBlock | null;
}

export async function getTakenCareOf(): Promise<TakenCareOf> {
  return get<TakenCareOf>('/api/ai/taken-care-of', deviceZone(), QUIET);
}

/** What was done before today, newest first; pass `next_before` back until it is null. */
export async function getTakenCareOfEarlier(before?: string | null): Promise<{ items: TakenCareReceipt[]; next_before: string | null }> {
  return get('/api/ai/taken-care-of/earlier', { ...(before ? { before } : {}), ...deviceZone() }, QUIET);
}

/** Pause all, or resume: both answer with the whole page, already changed. */
export async function pauseTakenCareOf(paused: boolean): Promise<TakenCareOf> {
  return post<TakenCareOf>(`/api/ai/taken-care-of/${paused ? 'pause' : 'resume'}`, {}, { ...QUIET, params: deviceZone() });
}

/** Pause or turn on a rule, or keep a weekly plan going. `paused`: it is on, and waits until everything is resumed. */
export async function changeRule(id: string, change: { enabled: boolean } | { extend: true }): Promise<{ paused?: boolean }> {
  return patch<{ paused?: boolean }>(`/api/ai/rules/${encodeURIComponent(id)}`, change, QUIET);
}

export async function deleteRule(id: string): Promise<void> {
  await del(`/api/ai/rules/${encodeURIComponent(id)}`, undefined, QUIET);
}

export async function cancelFollowUp(id: string): Promise<void> {
  await del(`/api/ai/follow-ups/${encodeURIComponent(id)}`, undefined, QUIET);
}

// ─── Inside a business: another time for one visit ───────────

/** What became of a proposed time. `checking`: approved, and nobody can say yet whether the visit moved. */
export type VisitProposalStatus = 'open' | 'checking' | 'moved' | 'not_moved' | 'changed' | 'expired' | 'set_aside' | 'dismissed';

interface VisitTime { start_at: string; end_at: string }

export interface VisitProposal {
  id: string;
  revision: number;
  status: VisitProposalStatus;
  /** Null while it waits for an answer; otherwise what happened, in words. */
  message: string | null;
  code?: string;
  expires_at: string;
  business: { id: string; name: string };
  visit: { id: string; service_name: string; customer_name: string | null; with_name: string | null };
  from: VisitTime;
  to: VisitTime;
  /** What the customer is told, or that Pantopus can't tell them. */
  customer_line: string | null;
  notes: string[];
}

const visitPath = (bookingId: string) => `/api/ai/business/visits/${encodeURIComponent(bookingId)}`;
const proposalPath = (id: string) => `/api/ai/business/proposals/${encodeURIComponent(id)}`;

/** Up to three times one visit of this business could move to. Changes nothing. */
export async function getVisitTimes(bookingId: string, businessId: string): Promise<{ visit: VisitTime & { id: string; service_name: string }; times: VisitTime[] }> {
  return get(`${visitPath(bookingId)}/times`, { business_id: businessId }, QUIET);
}

/** Asks Pantopus to propose one of them. Nothing moves until it is approved. */
export async function proposeVisitTime(bookingId: string, businessId: string, startAt: string): Promise<{ proposal: VisitProposal }> {
  return post(`${visitPath(bookingId)}/proposals`, { business_id: businessId, start_at: startAt }, QUIET);
}

export async function getVisitProposal(id: string, businessId: string): Promise<{ proposal: VisitProposal }> {
  return get(proposalPath(id), { business_id: businessId }, QUIET);
}

/** The yes. It names the proposal only: the server has the terms. A refusal is a 409 whose body has the proposal too. */
export async function approveVisitProposal(id: string, businessId: string): Promise<{ proposal: VisitProposal }> {
  return post(`${proposalPath(id)}/approve`, { business_id: businessId }, QUIET);
}

export async function dismissVisitProposal(id: string, businessId: string): Promise<{ proposal: VisitProposal }> {
  return post(`${proposalPath(id)}/dismiss`, { business_id: businessId }, QUIET);
}
