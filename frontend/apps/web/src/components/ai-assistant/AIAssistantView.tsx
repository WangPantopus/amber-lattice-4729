'use client';

import { useState, useRef, useEffect, useLayoutEffect, useCallback, KeyboardEvent } from 'react';
import Link from 'next/link';
import {
  Sparkles,
  Send,
  Plus,
  StopCircle,
  ChevronLeft,
  Trash2,
  Store,
} from 'lucide-react';
import { useAIChat } from '@/hooks/useAIChat';
import type { AIChatContext } from '@pantopus/types';
import { useConfirm } from '@/hooks/useConfirm';
import { AIMessageBubble } from './AIMessageBubble';
import { launchFeatures } from '@/lib/featureFlags';
import { useFeatureFlagState } from '@/hooks/useFeatureFlag';
import { useMomentsAccess } from '@/components/moments/useMomentsAccess';
import WhatDoYouNeed from '@/components/dispatch/WhatDoYouNeed';
import { useDispatchOn } from '@/lib/dispatch';
import { takeAskLead, takeForAsk } from '@/lib/findingThings';
import { keepQuestion, readQuestion } from '@/components/deals/drafts';
import { useMe } from '@/lib/me';
import { useFindingThings } from '@/lib/takenCareOf';

/** "posts, Moments and letters": the things the assistant writes for this person, as their app has them. */
function writes(momentsOn: boolean, plansOn: boolean): string {
  const things = [
    'posts',
    momentsOn && 'Moments',
    plansOn && 'plans',
    launchFeatures.mailbox && launchFeatures.mailExtras && 'letters',
    launchFeatures.mailbox && launchFeatures.holidayCards && 'Christmas cards',
    'Support Trains',
  ].filter(Boolean) as string[];
  return things.length > 1 ? `${things.slice(0, -1).join(', ')} and ${things[things.length - 1]}` : things[0];
}

interface AIAssistantViewProps {
  /** Pre-fill the input with text (e.g. from Magic Task "Chat with Pantopus" link) */
  initialMessage?: string;
  /** Navigate back to chat list */
  onBack?: () => void;
  /** The screen the assistant was opened from (Place's "Ask Pantopus about your home"). */
  context?: AIChatContext | null;
  /** Inside this business (Business Mode): only about it, with its own conversations. Key the view by it. */
  businessId?: string | null;
}

export function AIAssistantView({ initialMessage, onBack, context = null, businessId = null }: AIAssistantViewProps) {
  const {
    place,
    openPlace,
    messages,
    isRestoring,
    isStreaming,
    statusText,
    error,
    sendMessage,
    startNewConversation,
    deleteConversations,
    abort,
  } = useAIChat({ context, businessId });
  const business = place.state === 'open' ? place.business : null;
  // Nothing can be asked inside a business until the server said for which one, and as whom.
  const waits = businessId !== null && !business;
  // Read here too: this page can be the first one opened, and useAIChat asks for the idea card only once it is known.
  useFindingThings();
  const { confirm } = useConfirm();
  const [deleting, setDeleting] = useState(false);
  const plansOn = useFeatureFlagState('plans').enabled;
  const momentsOn = !!useMomentsAccess().data?.enabled;
  // "What do you need?" (Track A): its card opens the welcome while dispatch is on for this person.
  const dispatchOn = useDispatchOn();
  const [dispatchGone, setDispatchGone] = useState(false);

  const [input, setInput] = useState('');
  // "What needs doing?", from the choice that opened this page: above the empty box, until something is said.
  const [lead, setLead] = useState<ReturnType<typeof takeAskLead>>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const hasSentInitial = useRef(false);

  // Auto-send initial message if provided
  useEffect(() => {
    if (initialMessage && !hasSentInitial.current) {
      hasSentInitial.current = true;
      sendMessage(initialMessage);
    }
  }, [initialMessage, sendMessage]);

  // What was being written here before the page was left comes back. Before the next effect: words handed over go first.
  const asker = useMe().data?.id ?? null;
  const readBack = useRef(false);
  useEffect(() => {
    if (!asker) return;
    if (!readBack.current) {
      readBack.current = true;
      const before = input ? '' : readQuestion(asker, businessId);
      if (before) { setInput(before); return; }
    }
    keepQuestion(asker, businessId, input);
  }, [asker, businessId, input]);

  // Words handed over by an idea's "Ask Pantopus": in the box, not sent.
  useEffect(() => {
    // They were written for the person's own Ask: they wait there.
    if (businessId) return;
    const asked = takeAskLead();
    if (asked) setLead(asked);
    const given = takeForAsk();
    if (!given && !asked) return;
    if (given) setInput(given);
    inputRef.current?.focus();
  }, [businessId]);
  const changeAsk = (index: number, given?: string) => {
    const asked = messages.slice(0, index).reverse().find((message) => message.role === 'user')?.content ?? '';
    setInput(given ?? asked);
    inputRef.current?.focus();
  };

  // Handed-off questions and edits change the value without a DOM input event.
  // Older browsers need an explicit height when field-sizing is unavailable.
  useLayoutEffect(() => {
    const box = inputRef.current;
    if (!box || globalThis.CSS?.supports?.('field-sizing', 'content')) return;
    box.style.height = 'auto';
    const borders = box.offsetHeight - box.clientHeight;
    box.style.height = `${box.scrollHeight + borders}px`;
  }, [input]);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const handleSend = useCallback(() => {
    const text = input.trim();
    if (!text || isStreaming || deleting || waits) return;
    if (!sendMessage(text)) return;
    setInput('');
    setLead(null);
  }, [input, isStreaming, deleting, waits, sendMessage]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    },
    [handleSend]
  );

  const handleNewConversation = useCallback(() => {
    startNewConversation();
    setInput('');
    inputRef.current?.focus();
  }, [startNewConversation]);

  const handleDeleteConversation = useCallback(async () => {
    const yes = await confirm({
      title: 'Delete this conversation?',
      description: businessId
        ? `Pantopus Assistant won't remember it. All your chats inside ${business?.name ?? 'this business'} are deleted, closed ones too. Your own chats stay.`
        : "Pantopus Assistant won't remember it. Any earlier chats with the assistant are deleted too.",
      confirmLabel: 'Delete',
      variant: 'destructive',
    });
    if (!yes) return;
    setDeleting(true);
    try {
      await deleteConversations();
    } finally {
      setDeleting(false);
    }
  }, [business, businessId, confirm, deleteConversations]);

  return (
    <div className="flex flex-col h-full bg-app-surface">
      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-app-border-subtle bg-gradient-to-r from-violet-50 to-indigo-50 dark:from-violet-950/40 dark:to-indigo-950/40">
        {onBack && (
          <button aria-label="Back"
            onClick={onBack}
            className="md:hidden p-1.5 rounded-lg hover:bg-app-surface/60 transition-colors"
          >
            <ChevronLeft className="w-5 h-5 text-app-text-secondary" />
          </button>
        )}
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-violet-500 to-indigo-600 flex items-center justify-center flex-shrink-0">
            {businessId ? <Store className="w-4 h-4 text-white" aria-hidden /> : <Sparkles className="w-4 h-4 text-white" />}
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-app-text truncate" data-testid={businessId ? 'ask.business' : undefined}>
              {businessId ? (business ? `Asking for ${business.name}` : 'Ask Pantopus') : 'Pantopus Assistant'}
            </h2>
            <p className="text-xs text-app-text-muted">
              {isStreaming ? (statusText || 'Thinking…') : businessId ? (business ? `This business only · ${business.role_text}` : 'For this business') : 'Ask about your home, your area or anything in Pantopus'}
            </p>
          </div>
        </div>
        <button
          onClick={handleNewConversation}
          disabled={waits}
          aria-label="New conversation"
          className="p-2 rounded-lg hover:bg-app-surface/60 transition-colors text-app-text-muted hover:text-app-text-strong disabled:opacity-50"
          title="New conversation"
        >
          <Plus className="w-4 h-4" />
        </button>
        <button
          onClick={handleDeleteConversation}
          disabled={deleting || (waits && place.state !== 'closed')}
          aria-label="Delete conversation"
          className="p-2 rounded-lg hover:bg-app-surface/60 transition-colors text-app-text-muted hover:text-app-text-strong disabled:opacity-50"
          title="Delete conversation"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>

      {/* Messages */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-4 py-4 space-y-4"
      >
        {/* The person's conversation is being read back: a quiet stand-in, not the welcome, which would flash first. */}
        {messages.length === 0 && isRestoring && (
          <div className="space-y-4 animate-pulse" aria-busy="true" aria-label="Loading your conversation">
            <div className="ml-auto h-9 w-2/5 rounded-2xl bg-app-surface-sunken" />
            <div className="h-16 w-3/5 rounded-2xl bg-app-surface-sunken" />
          </div>
        )}

        {/* Closed, or not readable just now: the reason, and the ways on. */}
        {(place.state === 'closed' || place.state === 'unread') && (
          <div role="alert" className="mx-auto flex h-full max-w-md flex-col items-center justify-center px-6 text-center" data-testid="ask.closed">
            <p className="text-base font-semibold text-app-text">{place.message}</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {place.state === 'unread' || place.again ? (
                <button type="button" onClick={openPlace} className="min-h-11 rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700">
                  {place.state === 'unread' ? 'Try again' : 'Start a new one'}
                </button>
              ) : null}
              <Link href="/app/chat/ai-assistant" className="inline-flex min-h-11 items-center rounded-xl border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-surface-sunken">Open your own Ask</Link>
            </div>
          </div>
        )}

        {messages.length === 0 && !isRestoring && business && (
          <div className="flex flex-col items-center justify-center h-full text-center px-6">
            <h3 className="text-lg font-semibold text-app-text mb-2">Ask about {business.name}</h3>
            <p className="text-sm text-app-text-muted mb-6 max-w-sm">
              Your answers go by your role here: {business.role_text}. Only you see this conversation. Your home, your mail and your own chats aren’t part of it.
            </p>
            <div className="flex flex-wrap gap-2 justify-center">
              {BUSINESS_PROMPTS.map((text) => (
                <button key={text} type="button" onClick={() => { setInput(text); inputRef.current?.focus(); }}
                  className="min-h-11 rounded-full border border-violet-100 bg-violet-50 px-4 text-sm text-violet-700 transition-colors hover:bg-violet-100">
                  {text}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.length === 0 && !isRestoring && !businessId && (
          <div className="flex flex-col items-center justify-center h-full text-center px-6">
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-violet-100 to-indigo-100 flex items-center justify-center mb-4">
              <Sparkles className="w-8 h-8 text-violet-500" />
            </div>
            <h3 className="text-lg font-semibold text-app-text mb-2">
              Hi! I&apos;m Pantopus
            </h3>
            <p className="text-sm text-app-text-muted mb-6 max-w-sm">
              {`I can find things anywhere in Pantopus, and write ${writes(momentsOn, plansOn)} for you to look over before anything goes out. Just say what you need.`}
            </p>
            {dispatchOn && !dispatchGone ? (
              <div className="mb-5 flex w-full justify-center"><WhatDoYouNeed variant="assistant" onGone={() => setDispatchGone(true)} /></div>
            ) : null}
            <div className="flex flex-wrap gap-2 justify-center">
              {QUICK_PROMPTS.map((prompt) => (
                <button
                  key={prompt.label}
                  onClick={() => {
                    setInput(prompt.text);
                    inputRef.current?.focus();
                  }}
                  className="px-3 py-1.5 text-xs rounded-full bg-violet-50 text-violet-700 hover:bg-violet-100 transition-colors border border-violet-100"
                >
                  {prompt.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg, index) => (
          <AIMessageBubble key={msg.id} message={msg} onChangeAsk={(given) => changeAsk(index, given)} isStreaming={isStreaming && msg === messages[messages.length - 1] && msg.role === 'assistant'} statusText={statusText} />
        ))}

        {error && (
          <div role="alert" className="mx-auto max-w-md px-4 py-2.5 rounded-xl bg-red-50 text-red-700 text-sm text-center">
            {error}
          </div>
        )}
      </div>

      {/* Input */}
      <div className={`${place.state === 'closed' ? 'hidden ' : ''}border-t border-app-border-subtle px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-app-surface-raised/50`}>
        {lead ? (
          <div className="mx-auto mb-3 max-w-3xl" role="status" data-testid="ask.lead">
            <p className="text-[17px] font-bold leading-6 text-app-text">{lead.title}</p>
            {lead.line ? <p className="text-[15px] leading-6 text-app-text-secondary">{lead.line}</p> : null}
          </div>
        ) : null}
        <div className="flex items-end gap-2 max-w-3xl mx-auto">
          <div className="flex-1 relative">
            <textarea
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              rows={1}
              placeholder={business ? `Ask about ${business.name}…` : 'Describe what you need…'}
              className="w-full resize-none rounded-xl border border-app-border bg-app-surface pl-4 pr-12 py-2.5 text-base md:text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400 placeholder:text-app-text-muted min-h-10 max-h-32 [field-sizing:content] scrollbar-thin"
              disabled={isStreaming || deleting || waits}
            />
          </div>

          {isStreaming ? (
            <button
              onClick={abort}
              className="flex-shrink-0 w-10 h-10 rounded-xl bg-red-600 hover:bg-red-700 text-white flex items-center justify-center transition-colors"
              title="Stop generating"
            >
              <StopCircle className="w-4 h-4" />
            </button>
          ) : (
            <button
              onClick={handleSend}
              disabled={!input.trim() || waits}
              className="flex-shrink-0 w-10 h-10 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:bg-app-border disabled:cursor-not-allowed text-white disabled:text-app-text-muted flex items-center justify-center transition-colors"
              title="Send"
            >
              <Send className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Quick prompt suggestions ────────────────────────────────

// Inside a business: what every role there may ask. The answer goes by the role.
const BUSINESS_PROMPTS = ['What needs me today?', 'Who is coming this week?', 'What do our newest reviews say?', 'What are our hours?'];

// Launch cuts #4 (task drafts for open posting) and #3 (listings): their prompts are hidden.
const QUICK_PROMPTS = [
  ...(launchFeatures.openGigs ? [{ label: '🛋️ Help me move something', text: 'I need help moving furniture' }] : []),
  ...(launchFeatures.marketplace ? [{ label: '🏷️ Sell an item', text: 'I want to sell' }] : []),
  { label: '📢 Post nearby', text: 'I want to tell people near me about' },
  // The assistant looks through the person's Mail (on the web the sign-in is Mail's check). Launch cut #10.
  ...(launchFeatures.mailbox ? [{ label: '📬 What came in the mail?', text: 'What came in my mail this week?' }] : []),
  { label: '🗑️ When\'s my pickup?', text: 'When is my next garbage pickup?' },
  { label: '🌤️ What\'s happening nearby?', text: 'What\'s happening near my home?' },
  ...(launchFeatures.openGigs ? [{ label: '🧹 Need cleaning help', text: 'I need someone to clean my house' }] : []),
];
