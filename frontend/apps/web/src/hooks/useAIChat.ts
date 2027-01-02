'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import * as api from '@pantopus/api';
import type { AIAskBusiness, AIChatMessage, AIChatDraft, AIChatContext, AIHistoryItem, IdeaAnswer } from '@pantopus/types';
import { ideaIsOver } from '@/lib/findingThings';
import { clinicalDirectoryMessage } from '@/lib/clinicalDirectory';
import { launchFeatures } from '@/lib/featureFlags';
import { dealAgentOn, findingThingsOn, itemDealsOn, takenCareOfOn } from '@/lib/takenCareOf';

// What this app shows beyond the original draft cards (AIDraftCard, AIMessageBubble); the server offers the matching
// tools only to apps that list them.
// "action": one-tap cards (host or change a plan, add a home task, change notification settings; AIActionCard), and
// "state": what was done on each of them, on any of the person's devices, when the history is read again.
// "link": buttons under a reply that open a screen (lib/appLinks.ts).
// "moment", "letter", "christmas_card": drafts this app's own composers open filled in: the Moments composer, Mail's
// letter compose and the Christmas card screen. The last two only while this build has those screens.
// "dispatch": "What do you need?" cards (Track A): draft an ask and send it to the businesses the person picks on the
// card. The server offers them only while dispatch is on for the person; the card itself is an "action" card.
// "identity": the phones show Mail and the Wallet only after Face ID or the
// passcode, and tell the assistant when that check has passed. On the web those
// pages open with the sign-in alone, so the sign-in is the check.
// "ask_bar" (with `taken_care_of` on): Today has the one Ask bar in place of the four quick buttons, so directions name
// the right place. "memory", "follow_up", "rules" come with it: the web then has the pages those cards' things live on.
// "deals" (with `deal_agent` on as well): "Find work for me" is a page here (/app/deals/find-work).
// "idea" and "order" use IdeaCard for nearby suggestions, pickup orders and the location question.
const BASE_CARDS = [
  'pickup_schedule',
  'action',
  'state',
  'link',
  'pickup_search',
  'moment',
  ...(launchFeatures.mailbox && launchFeatures.mailExtras ? ['letter'] : []),
  ...(launchFeatures.mailbox && launchFeatures.holidayCards ? ['christmas_card'] : []),
  // Buttons to a card for any occasion, on its own page (/cards/birthday), while this build has those pages.
  ...(launchFeatures.cardTable ? ['card_sheet'] : []),
  'identity',
  'dispatch',
];
const aiCards = () => (takenCareOfOn() ? [...BASE_CARDS, 'ask_bar', 'memory', 'follow_up', 'rules', ...(findingThingsOn() ? ['idea', 'order'] : []), ...(itemDealsOn() ? ['item_deals'] : []), ...(dealAgentOn() ? ['deals'] : []), ...(dealAgentOn() || itemDealsOn() ? ['deal_card'] : [])] : BASE_CARDS);

// Inside a business: its own pages behind "business_page", and a card only while the server has one to offer.
const BUSINESS_CARDS = ['action', 'state', 'link', 'business_page', 'visit_moves'];

/** Ask inside a business: who it is for as the server says it, or why nothing can be asked there now. */
export type AskPlace =
  | { state: 'own' }
  | { state: 'reading' }
  | { state: 'open'; business: AIAskBusiness }
  | { state: 'closed'; message: string; /** A new one may be started (a right changed, not the place on the team). */ again: boolean }
  | { state: 'unread'; message: string };

/** A message of the person's from history: their words, or a line for photos or documents sent alone. */
function sentText(item: AIHistoryItem): string {
  if (item.text) return item.text;
  const sent = [
    item.photos === 1 ? 'a photo' : item.photos && item.photos > 1 ? `${item.photos} photos` : null,
    item.documents === 1 ? 'a document' : item.documents && item.documents > 1 ? `${item.documents} documents` : null,
  ].filter(Boolean);
  return sent.length ? `Sent ${sent.join(' and ')}` : '';
}

/**
 * The thread as it streamed, from the conversation's history: the items between two of the person's messages are one
 * reply (its words, then its drafts and cards, then its buttons), as they were when they arrived. A brief or nudge
 * Pantopus sent starts a reply of its own.
 */
function messagesFromHistory(items: AIHistoryItem[]): AIChatMessage[] {
  const out: AIChatMessage[] = [];
  let reply: AIChatMessage | null = null;
  items.forEach((item, index) => {
    const id = `history-${index}`;
    const timestamp = item.at || new Date().toISOString();
    if (item.role === 'user') {
      reply = null;
      out.push({ id, role: 'user', content: sentText(item), timestamp });
      return;
    }
    if (item.nudge) reply = null;
    if (!reply) {
      reply = { id, role: 'assistant', content: '', drafts: [], links: [], timestamp };
      out.push(reply);
    }
    const current: AIChatMessage = reply;
    if (item.text) current.content = current.content ? `${current.content}\n\n${item.text}` : item.text;
    // Keep expired suggestions, prices and pickup times out of restored conversations.
    const passed = (item.draft?.type === 'idea' || item.draft?.type === 'order')
      && ideaIsOver(item.draft.draft as IdeaAnswer);
    if (item.draft && !passed) current.drafts = [...(current.drafts || []), { type: item.draft.type, draft: item.draft.draft, valid: true, state: item.state ?? null }];
    if (item.links?.length) current.links = [...(current.links || []), ...item.links];
  });
  return out.filter((message) => message.role === 'user' || message.content || message.drafts?.length || message.links?.length);
}

/**
 * Hook for the AI Chat Agent with SSE streaming.
 *
 * Manages:
 *   - messages[]     — Full conversation history (client-side)
 *   - conversationId — Persisted across sessions via AIConversation table
 *   - isStreaming     — Whether tokens are currently arriving
 *   - sendMessage()  — Sends a message and processes the stream
 *   - startNew()     — Starts a fresh conversation
 *
 * With `businessId` everything is that business's: its conversations of this person, and nothing of their own. One
 * hook serves one of the two for its whole life (the page is keyed by the business).
 */
export function useAIChat({ context = null, businessId = null }: { context?: AIChatContext | null; businessId?: string | null } = {}) {
  const [place, setPlace] = useState<AskPlace>(businessId ? { state: 'reading' } : { state: 'own' });
  const [round, setRound] = useState(0);
  // The screen the assistant was opened from ("Ask Pantopus about your home"): sent with each message of this
  // visit, so "this" and "here" mean that place. The server reads it with that screen's own access checks.
  const contextRef = useRef<AIChatContext | null>(context);
  contextRef.current = context;
  const [messages, setMessages] = useState<AIChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What the assistant is doing while a tool runs ("Drafting your post…").
  const [statusText, setStatusText] = useState<string | null>(null);
  const abortRef = useRef<{ abort: () => void } | null>(null);
  const streamTextRef = useRef('');
  // While the person's latest conversation is read back; once they send or start over, it is left alone.
  const [isRestoring, setIsRestoring] = useState(true);
  const touchedRef = useRef(false);

  // The thread comes back when the person returns to the page (after opening a draft or a button, or a reload): the
  // newest conversation, continued by the next message, as the phones do (GET /api/ai/conversations, then its
  // history with this page's `cards`). A server or a database without it leaves the thread empty, as before.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (businessId && !(await api.ai.supportsBusinessAsk())) {
          if (!cancelled) setPlace({ state: 'unread', message: 'Asking inside a business isn’t available just now. Please try again later.' });
          return;
        }
        const { conversations, business } = await api.ai.getConversations(businessId ? { business_id: businessId } : undefined);
        if (businessId) {
          if (cancelled) return;
          if (business?.id !== businessId) throw new Error('Not this business');
          setPlace({ state: 'open', business });
        }
        const latest = conversations?.[0];
        if (!latest || cancelled || touchedRef.current) return;
        const history = await api.ai.getConversationMessages(latest.id, businessId ? BUSINESS_CARDS : aiCards(), businessId);
        if (cancelled || touchedRef.current || (businessId && history.business?.id !== businessId)) return;
        setConversationId(latest.id);
        setMessages(messagesFromHistory(history.messages || []));
      } catch (err) {
        // Nothing to restore: the page starts empty. Inside a business nothing can be asked until the server said for which.
        if (!businessId || cancelled) return;
        const { code, message } = (err ?? {}) as { code?: string; message?: string };
        setPlace((now) => (code === 'BUSINESS_CLOSED' ? { state: 'closed', message: message || 'You can’t ask about this business any more.', again: now.state === 'open' }
          : now.state === 'open' ? now : { state: 'unread', message: 'We couldn’t open this just now. Please try again.' }));
      } finally {
        if (!cancelled) setIsRestoring(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [businessId, round]);

  /** Read again whether and as whom they may ask in this business, after it was closed or couldn't be read. */
  const openPlace = useCallback(() => {
    if (!businessId) return;
    touchedRef.current = false;
    setError(null);
    setMessages([]);
    setConversationId(null);
    setPlace({ state: 'reading' });
    setIsRestoring(true);
    setRound((n) => n + 1);
  }, [businessId]);

  /**
   * Send a message to the AI agent and stream the response.
   */
  const sendMessage = useCallback(
    (text: string, coarseLocation?: { city?: string; state?: string }) => {
      if (businessId && place.state !== 'open') return false;
      const guidance = clinicalDirectoryMessage(text);
      if (guidance) {
        setError(guidance);
        return false;
      }
      touchedRef.current = true;
      setIsRestoring(false);
      // Abort any in-flight stream
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }

      setError(null);
      setStatusText(null);
      setIsStreaming(true);
      streamTextRef.current = '';

      // Add user message immediately
      const userMsg: AIChatMessage = {
        id: `user-${Date.now()}`,
        role: 'user',
        content: text,
        timestamp: new Date().toISOString(),
      };

      // Add placeholder assistant message for streaming
      const assistantId = `assistant-${Date.now()}`;
      const assistantMsg: AIChatMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        drafts: [],
        timestamp: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, userMsg, assistantMsg]);

      // Set once the server answered for anybody but this business: nothing of that answer is shown or kept.
      let notHere = false;
      const handle = api.ai.streamChat(
        {
          message: text,
          conversationId: conversationId || undefined,
          ...(businessId
            ? { business_id: businessId, cards: BUSINESS_CARDS }
            : { coarseLocation, cards: aiCards(), ...(contextRef.current ? { context: contextRef.current } : {}) }),
        },
        {
          onConversation: (data) => {
            if (businessId) {
              // An answer for anybody else is never shown here.
              if (data.business?.id !== businessId) {
                notHere = true;
                handle.abort();
                abortRef.current = null;
                setIsStreaming(false);
                setMessages((prev) => prev.filter((m) => m.id !== assistantId));
                setError('This business can’t be asked about right now. Please try again later.');
                return;
              }
              setPlace({ state: 'open', business: data.business });
            }
            setConversationId(data.conversationId);
          },

          onStatus: (data) => {
            if (notHere) return;
            setStatusText(data.message || null);
          },

          onTextDelta: (delta) => {
            if (notHere) return;
            setStatusText(null);
            streamTextRef.current += delta;
            const currentText = streamTextRef.current;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: currentText } : m
              )
            );
          },

          onDraft: (data) => {
            if (notHere) return;
            setStatusText(null);
            const draft: AIChatDraft = {
              type: data.type as AIChatDraft['type'],
              draft: data.draft as AIChatDraft['draft'],
              valid: data.valid,
            };
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, drafts: [...(m.drafts || []), draft] }
                  : m
              )
            );
          },

          // A button under this reply. It arrives after the words it belongs to.
          onLink: (data) => {
            if (notHere || !data || typeof data.label !== 'string' || typeof data.url !== 'string') return;
            const link = { label: data.label, url: data.url };
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, links: [...(m.links || []), link] } : m
              )
            );
          },

          onError: (data) => {
            if (notHere) return;
            setStatusText(null);
            setIsStreaming(false);
            if (businessId && (data.error === 'BUSINESS_CLOSED' || data.error === 'OTHER_WORKSPACE')) {
              // What was said may be more than they may see now.
              abortRef.current = null;
              setMessages([]);
              setConversationId(null);
              setPlace({ state: 'closed', message: data.message, again: true });
              return;
            }
            setError(data.message || data.error);
          },

          onDone: () => {
            setStatusText(null);
            setIsStreaming(false);
            abortRef.current = null;
          },
        }
      );

      abortRef.current = handle;
      return true;
    },
    [conversationId, businessId, place.state]
  );

  /**
   * Start a new conversation — clears messages and resets state.
   */
  const startNewConversation = useCallback(() => {
    touchedRef.current = true;
    setIsRestoring(false);
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setMessages([]);
    setConversationId(null);
    setIsStreaming(false);
    setStatusText(null);
    setError(null);
    streamTextRef.current = '';
  }, []);

  /**
   * "Delete conversation": every conversation of their own the assistant keeps for this
   * person goes (DELETE /api/ai/conversations/:id), this one and any earlier
   * one (other visits, the apps), which the apps would otherwise show again.
   * Then the thread starts over. If something is left, the thread stays and
   * `error` says so.
   */
  const deleteConversations = useCallback(async (): Promise<boolean> => {
    touchedRef.current = true;
    setIsRestoring(false);
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setIsStreaming(false);
    setStatusText(null);
    setError(null);
    const deleted = new Set<string>();
    const activeId = conversationId;
    try {
      // Inside a business in one request: closed conversations there are never listed, and they go too.
      if (businessId) {
        await api.ai.deleteBusinessConversations(businessId);
        startNewConversation();
        setPlace((now) => (now.state === 'closed' ? { ...now, message: 'Your chats inside this business are deleted.' } : now));
        return true;
      }
      // Read oldest first across every page, keeping the displayed thread until it is the only one left.
      for (let round = 0; round < 20; round += 1) {
        const { conversations } = await api.ai.getConversations({ order: 'oldest' });
        const onlyActive = conversations.length === 1 && conversations[0].id === activeId;
        const ids = conversations.map((c) => c.id).filter((id) => !deleted.has(id) && (id !== activeId || onlyActive));
        if (conversations.length === 0) {
          startNewConversation();
          return true;
        }
        // Listed again after its delete went through: the server kept it.
        if (ids.length === 0) break;
        for (const id of ids) {
          await api.ai.deleteConversation(id);
          deleted.add(id);
          // A later verification read can fail too; never keep showing a thread we know is gone.
          if (id === activeId) startNewConversation();
        }
      }
      setError("Couldn't delete the conversation. Try again.");
    } catch (err) {
      // The displayed thread goes only once it is the last one listed, so after its delete only the check failed.
      if (activeId && deleted.has(activeId)) return true;
      const status = (err as { statusCode?: number } | null)?.statusCode;
      setError(status === 429
        ? "Couldn't delete it all yet. Try again in a minute."
        : "Couldn't delete the conversation. Try again.");
    }
    return false;
  }, [conversationId, businessId, startNewConversation]);

  /**
   * Open one of the person's conversations: it is continued by the next message, and its history shows.
   */
  const loadConversation = useCallback((id: string) => {
    touchedRef.current = true;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setMessages([]);
    setConversationId(id);
    setIsStreaming(false);
    setError(null);
    streamTextRef.current = '';
    api.ai.getConversationMessages(id, businessId ? BUSINESS_CARDS : aiCards(), businessId)
      .then((history) => setMessages((current) => (current.length ? current : messagesFromHistory(history.messages || []))))
      .catch(() => {});
  }, [businessId]);

  /**
   * Abort any in-flight stream.
   */
  const abort = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setIsStreaming(false);
    setStatusText(null);
  }, []);

  return {
    place,
    openPlace,
    messages,
    conversationId,
    isRestoring,
    isStreaming,
    statusText,
    error,
    sendMessage,
    startNewConversation,
    deleteConversations,
    loadConversation,
    abort,
  };
}
