'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import {
  Briefcase,
  ShoppingBag,
  MessageSquare,
  Mail,
  DollarSign,
  Clock,
  Tag,
  Sparkles,
  ExternalLink,
  CheckCircle,
  AlertTriangle,
  FileText,
  CreditCard,
  Bell,
  FolderOpen,
  Share2,
  UtensilsCrossed,
  CalendarDays,
  Camera,
  Gift,
} from 'lucide-react';
import type {
  AIChatDraft,
  GigDraft,
  ListingDraft,
  PostDraft,
  MailSummary,
  SupportTrainChatDraft,
  PickupScheduleChatDraft,
  MomentChatDraft,
  LetterChatDraft,
  ChristmasCardChatDraft,
  AIActionCardDraft,
  IdeaAnswer,
} from '@pantopus/types';
import { launchFeatures } from '@/lib/featureFlags';
import { queryKeys } from '@/lib/query-keys';
import { useMe } from '@/lib/me';
import { AI_LETTER_DRAFT_KEY, AI_MOMENT_DRAFT_KEY, LETTER_KIND_NAMES, handOffDraft, letterIntentOf } from '@/lib/aiDraftHandoff';
import { startAssistantCard } from '@/components/mailbox/cards/cardDraft';
import { cardPicture } from '@/components/mailbox/cards/cardArt';
import IdeaCard from '@/components/findingThings/IdeaCard';
import type { deals } from '@pantopus/api';
import { AIActionCard } from './AIActionCard';
import DealStartCard from './DealStartCard';

interface AIDraftCardProps {
  draft: AIChatDraft;
  /** Puts what was asked back in the box. */
  onChangeAsk?: (words?: string) => void;
}

export function AIDraftCard({ draft, onChangeAsk }: AIDraftCardProps) {
  switch (draft.type) {
    case 'idea':
    case 'order':
      return <IdeaCard answer={draft.draft as IdeaAnswer} onChangeAsk={onChangeAsk} />;
    // Launch cuts #4 (open task posts) and #3 (listings): their drafts are not shown.
    case 'gig':
      return launchFeatures.openGigs ? <GigDraftCard draft={draft.draft as GigDraft} /> : null;
    case 'listing':
      return launchFeatures.marketplace ? <ListingDraftCard draft={draft.draft as ListingDraft} /> : null;
    case 'post':
      return <PostDraftCard draft={draft.draft as PostDraft} />;
    case 'support_train':
      return <SupportTrainDraftCard draft={draft.draft as SupportTrainChatDraft} />;
    case 'pickup_schedule':
      return <PickupScheduleDraftCard draft={draft.draft as PickupScheduleChatDraft} />;
    case 'mail_summary':
      return <MailSummaryCard summary={draft.draft as MailSummary} />;
    // Drafts the app's own screens open filled in; the person sends from there. The chat lists "letter" and
    // "christmas_card" only while this build has those screens (useAIChat), and these follow the same keys.
    case 'moment':
      return <MomentDraftCard draft={draft.draft as MomentChatDraft} />;
    case 'letter':
      return launchFeatures.mailbox && launchFeatures.mailExtras ? <LetterDraftCard draft={draft.draft as LetterChatDraft} /> : null;
    case 'christmas_card':
      return launchFeatures.mailbox && launchFeatures.holidayCards ? <ChristmasCardDraftCard draft={draft.draft as ChristmasCardChatDraft} /> : null;
    // One tap does it: host or change a plan, add a home task, change notification settings (phase 1, section 4).
    case 'action':
      return <ActionOrDeal card={draft.draft as AIActionCardDraft & { deal?: deals.DealCard }} state={draft.state} />;
    default:
      return null;
  }
}

/** A search, a comparison or a sale has its whole permission on it; every other action card is as it was. */
function ActionOrDeal({ card, state }: { card: AIActionCardDraft & { deal?: deals.DealCard }; state: AIChatDraft['state'] }) {
  return card.card === 'deal_start' && card.deal ? <DealStartCard card={card} deal={card.deal} state={state} /> : <AIActionCard card={card} state={state} />;
}

// ─── Gig Draft Card ──────────────────────────────────────────

function GigDraftCard({ draft }: { draft: GigDraft }) {
  const router = useRouter();

  const handleEdit = () => {
    const params = new URLSearchParams();
    params.set(
      'prefill',
      JSON.stringify({
        title: draft.title,
        description: draft.description,
        category: draft.category,
        price: draft.price,
        tags: draft.tags,
        is_urgent: draft.is_urgent,
      })
    );
    router.push(`/app/gigs/new?${params.toString()}`);
  };

  return (
    <div className="w-full rounded-xl border border-violet-200 bg-gradient-to-br from-violet-50/80 to-app-surface dark:from-violet-950/40 overflow-hidden">
      {/* Header */}
      <div className="flex items-center gap-2 px-3.5 py-2 bg-violet-100/50 border-b border-violet-100">
        <Briefcase className="w-3.5 h-3.5 text-violet-600" />
        <span className="text-xs font-semibold text-violet-700 uppercase tracking-wide">
          Gig Draft
        </span>
        <Sparkles className="w-3 h-3 text-violet-400 ml-auto" />
      </div>

      {/* Body */}
      <div className="px-3.5 py-3 space-y-2">
        <h4 className="font-semibold text-app-text text-sm leading-snug">
          {draft.title}
        </h4>
        <p className="text-xs text-app-text-secondary leading-relaxed line-clamp-3">
          {draft.description}
        </p>

        {/* Chips */}
        <div className="flex flex-wrap gap-1.5 pt-1">
          {draft.price != null && (
            <Chip icon={<DollarSign className="w-3 h-3" />} label={`$${draft.price}`} />
          )}
          {draft.category && (
            <Chip icon={<Tag className="w-3 h-3" />} label={draft.category} />
          )}
          {draft.schedule_type && (
            <Chip
              icon={<Clock className="w-3 h-3" />}
              label={
                draft.schedule_type === 'asap'
                  ? '⚡ ASAP'
                  : draft.schedule_type === 'today'
                  ? '📅 Today'
                  : draft.schedule_type === 'scheduled'
                  ? '🗓️ Scheduled'
                  : '🕒 Flexible'
              }
            />
          )}
          {draft.is_urgent && (
            <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-700 text-[10px] font-medium">
              Urgent
            </span>
          )}
        </div>
      </div>

      {/* Actions */}
      <div className="flex border-t border-violet-100">
        <button
          onClick={handleEdit}
          className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-medium text-violet-700 hover:bg-violet-50 transition-colors"
        >
          <ExternalLink className="w-3 h-3" />
          Edit &amp; Post as Gig
        </button>
      </div>
    </div>
  );
}

// ─── Listing Draft Card ──────────────────────────────────────

function ListingDraftCard({ draft }: { draft: ListingDraft }) {
  // Copy to clipboard for manual form fill (CreateListingModal is a modal, so deep-linking is complex)
  const handleUse = () => {
    // Store in sessionStorage so the modal can pick it up
    if (typeof window !== 'undefined') {
      sessionStorage.setItem('ai_listing_draft', JSON.stringify(draft));
      // Dispatch a custom event so the marketplace page knows to open the modal
      window.dispatchEvent(new CustomEvent('ai:open-listing-modal', { detail: draft }));
    }
  };

  return (
    <div className="w-full rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50/80 to-app-surface dark:from-emerald-950/40 overflow-hidden">
      <div className="flex items-center gap-2 px-3.5 py-2 bg-emerald-100/50 border-b border-emerald-100">
        <ShoppingBag className="w-3.5 h-3.5 text-emerald-600" />
        <span className="text-xs font-semibold text-emerald-700 uppercase tracking-wide">
          Listing Draft
        </span>
        <Sparkles className="w-3 h-3 text-emerald-400 ml-auto" />
      </div>

      <div className="px-3.5 py-3 space-y-2">
        <h4 className="font-semibold text-app-text text-sm leading-snug">
          {draft.title}
        </h4>
        {draft.description && (
          <p className="text-xs text-app-text-secondary leading-relaxed line-clamp-3">
            {draft.description}
          </p>
        )}

        <div className="flex flex-wrap gap-1.5 pt-1">
          {draft.isFree ? (
            <Chip icon={<DollarSign className="w-3 h-3" />} label="Free" color="green" />
          ) : draft.price != null ? (
            <Chip icon={<DollarSign className="w-3 h-3" />} label={`$${draft.price}`} />
          ) : null}
          {draft.category && (
            <Chip icon={<Tag className="w-3 h-3" />} label={draft.category} />
          )}
          {draft.condition && (
            <Chip label={draft.condition.replace('_', ' ')} />
          )}
        </div>
      </div>

      <div className="flex border-t border-emerald-100">
        <button
          onClick={handleUse}
          className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-medium text-emerald-700 hover:bg-emerald-50 transition-colors"
        >
          <ExternalLink className="w-3 h-3" />
          Create Listing
        </button>
      </div>
    </div>
  );
}

// ─── Post Draft Card ─────────────────────────────────────────

function PostDraftCard({ draft }: { draft: PostDraft }) {
  const router = useRouter();
  // The feed's composer reads the stored draft when it opens; nothing listened
  // for the old in-page event, so the button did nothing.
  const handleUse = () => {
    if (typeof window !== 'undefined') {
      sessionStorage.setItem('ai_post_draft', JSON.stringify(draft));
    }
    router.push('/app/feed?compose=1');
  };

  return (
    <div className="w-full rounded-xl border border-blue-200 bg-gradient-to-br from-blue-50/80 to-app-surface dark:from-blue-950/40 overflow-hidden">
      <div className="flex items-center gap-2 px-3.5 py-2 bg-blue-100/50 border-b border-blue-100">
        <MessageSquare className="w-3.5 h-3.5 text-blue-600" />
        <span className="text-xs font-semibold text-blue-700 uppercase tracking-wide">
          Post Draft
        </span>
        <Sparkles className="w-3 h-3 text-blue-400 ml-auto" />
      </div>

      <div className="px-3.5 py-3 space-y-2">
        {draft.title && (
          <h4 className="font-semibold text-app-text text-sm leading-snug">
            {draft.title}
          </h4>
        )}
        <p className="text-xs text-app-text-secondary leading-relaxed line-clamp-4">
          {draft.content}
        </p>

        <div className="flex flex-wrap gap-1.5 pt-1">
          {draft.purpose && (
            <Chip label={draft.purpose} />
          )}
          {draft.visibility && (
            <Chip label={`📍 ${draft.visibility}`} />
          )}
          {draft.postType && draft.postType !== 'general' && (
            <Chip label={draft.postType.replace(/_/g, ' ')} />
          )}
        </div>
      </div>

      <div className="flex border-t border-blue-100">
        <button
          onClick={handleUse}
          className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-medium text-blue-700 hover:bg-blue-50 transition-colors"
        >
          <ExternalLink className="w-3 h-3" />
          Create Post
        </button>
      </div>
    </div>
  );
}

// ─── Support Train Card ──────────────────────────────────────

/** The key the Support Train start page reads its story from (once). */
export const AI_SUPPORT_TRAIN_STORY_KEY = 'ai_support_train_story';

function SupportTrainDraftCard({ draft }: { draft: SupportTrainChatDraft }) {
  const router = useRouter();
  // The story goes by session storage, not the URL: it can name someone's health.
  const handleUse = () => {
    try {
      sessionStorage.setItem(AI_SUPPORT_TRAIN_STORY_KEY, draft.story || '');
    } catch {
      // Storage blocked: the start page simply opens empty.
    }
    router.push('/app/support-trains/new');
  };

  return (
    <div className="w-full rounded-xl border border-violet-200 bg-gradient-to-br from-violet-50/80 to-app-surface dark:from-violet-950/40 overflow-hidden">
      <div className="flex items-center gap-2 px-3.5 py-2 bg-violet-100/50 border-b border-violet-100">
        <UtensilsCrossed className="w-3.5 h-3.5 text-violet-600" />
        <span className="text-xs font-semibold text-violet-700 uppercase tracking-wide">
          Support Train
        </span>
        <Sparkles className="w-3 h-3 text-violet-400 ml-auto" />
      </div>

      <div className="px-3.5 py-3">
        <p className="text-xs text-app-text-secondary leading-relaxed line-clamp-4">
          {draft.story}
        </p>
      </div>

      <div className="flex border-t border-violet-100">
        <button
          onClick={handleUse}
          className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-medium text-violet-700 hover:bg-violet-50 transition-colors"
        >
          <ExternalLink className="w-3 h-3" />
          Set up the Support Train
        </button>
      </div>
    </div>
  );
}

// ─── Moment Card ─────────────────────────────────────────────

const MOMENT_STAYS: Record<number, string> = { 1: 'Up for 1 hour', 6: 'Up for 6 hours', 24: 'Up for 24 hours', 48: 'Up for 48 hours' };

// A Moment the assistant wrote. The Moments composer opens with it; where it is pinned and Post are the composer's.
function MomentDraftCard({ draft }: { draft: MomentChatDraft }) {
  const router = useRouter();
  const handleUse = () => {
    handOffDraft(AI_MOMENT_DRAFT_KEY, draft);
    router.push('/app/moments');
  };
  const words = draft.kind === 'text' ? draft.text : draft.caption;

  return (
    <div className="w-full rounded-xl border border-teal-200 bg-gradient-to-br from-teal-50/80 to-app-surface dark:from-teal-950/40 overflow-hidden">
      <div className="flex items-center gap-2 px-3.5 py-2 bg-teal-100/50 border-b border-teal-100">
        <Camera className="w-3.5 h-3.5 text-teal-600" />
        <span className="text-xs font-semibold text-teal-700 uppercase tracking-wide">
          Moment Draft
        </span>
        <Sparkles className="w-3 h-3 text-teal-400 ml-auto" />
      </div>

      <div className="px-3.5 py-3 space-y-2">
        {words ? (
          <p className="text-sm text-app-text leading-relaxed whitespace-pre-wrap break-words">{words}</p>
        ) : null}
        {draft.kind === 'photo' && (
          <p className="text-xs text-app-text-secondary leading-relaxed">
            {words ? 'The caption for a photo or video you add in Moments.' : 'You add the photo or video in Moments.'}
          </p>
        )}
        <div className="flex flex-wrap gap-1.5 pt-1">
          <Chip icon={<Clock className="w-3 h-3" />} label={MOMENT_STAYS[draft.hours] || MOMENT_STAYS[24]} />
          <Chip label={draft.audience === 'connections' ? 'Your connections' : 'Everyone nearby'} />
        </div>
      </div>

      <div className="flex border-t border-teal-100">
        <button
          onClick={handleUse}
          className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-medium text-teal-700 hover:bg-teal-50 transition-colors"
        >
          <ExternalLink className="w-3 h-3" />
          Open in Moments
        </button>
      </div>
    </div>
  );
}

// ─── Letter Card ─────────────────────────────────────────────

// A letter the assistant wrote. Mail's letter compose opens with who it is to and the letter; it is sent from there.
function LetterDraftCard({ draft }: { draft: LetterChatDraft }) {
  const router = useRouter();
  const handleUse = () => {
    handOffDraft(AI_LETTER_DRAFT_KEY, draft);
    router.push('/app/mailbox/personal');
  };
  const name = draft.recipient?.name || (draft.recipient?.username ? `@${draft.recipient.username}` : '');

  return (
    <div className="w-full rounded-xl border border-amber-200 bg-gradient-to-br from-amber-50/80 to-app-surface dark:from-amber-950/40 overflow-hidden">
      <div className="flex items-center gap-2 px-3.5 py-2 bg-amber-100/50 border-b border-amber-100">
        <Mail className="w-3.5 h-3.5 text-amber-600" />
        <span className="text-xs font-semibold text-amber-700 uppercase tracking-wide">
          Letter Draft
        </span>
        <Sparkles className="w-3 h-3 text-amber-400 ml-auto" />
      </div>

      <div className="px-3.5 py-3 space-y-2">
        {name && (
          <h4 className="font-semibold text-app-text text-sm leading-snug">To {name}</h4>
        )}
        <p className="text-xs text-app-text-secondary leading-relaxed whitespace-pre-wrap break-words line-clamp-[12]">
          {draft.body}
        </p>
        <div className="flex flex-wrap gap-1.5 pt-1">
          <Chip label={LETTER_KIND_NAMES[letterIntentOf(draft.intent)]} />
        </div>
      </div>

      <div className="flex border-t border-amber-100">
        <button
          onClick={handleUse}
          className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-medium text-amber-700 hover:bg-amber-50 transition-colors"
        >
          <ExternalLink className="w-3 h-3" />
          Open in Mail
        </button>
      </div>
    </div>
  );
}

// ─── Christmas Card ──────────────────────────────────────────

// A Christmas card the assistant put together: the picture, who it is to, the note and when it arrives. The card
// screen opens with all four set; signing, stamps and "Seal and send" are that screen's.
function ChristmasCardDraftCard({ draft }: { draft: ChristmasCardChatDraft }) {
  const router = useRouter();
  const { data: me } = useMe();
  const to = draft.to || ({} as ChristmasCardChatDraft['to']);
  const toName = 'user_id' in to ? to.name : 'email' in to ? to.email : '';
  const designId = draft.design?.id || '';

  const handleUse = () => {
    const entry = 'user_id' in to
      ? { kind: 'person' as const, userId: to.user_id, name: to.name || '' }
      : 'email' in to ? { kind: 'email' as const, email: to.email } : null;
    // The card screen keeps the card being written for this tab; the assistant's card goes in as that card. If it
    // can't be kept (who you are hasn't loaded, or storage is blocked), the screen opens with the picture chosen.
    const kept = Boolean(me?.id && entry) && startAssistantCard(me!.id, {
      designId,
      to: entry!,
      message: draft.message || '',
      arrival: draft.arrival,
    });
    router.push(kept || !designId ? '/app/mailbox/cards' : `/app/mailbox/cards?design=${encodeURIComponent(designId)}`);
  };

  return (
    <div className="w-full rounded-xl border border-red-200 bg-gradient-to-br from-red-50/80 to-app-surface dark:from-red-950/40 overflow-hidden">
      <div className="flex items-center gap-2 px-3.5 py-2 bg-red-100/50 border-b border-red-100">
        <Gift className="w-3.5 h-3.5 text-red-700" />
        <span className="text-xs font-semibold text-red-800 uppercase tracking-wide">
          Christmas Card
        </span>
        <Sparkles className="w-3 h-3 text-red-400 ml-auto" />
      </div>

      <div className="px-3.5 py-3 flex gap-3">
        {designId && (
          <div className="w-24 flex-shrink-0">
            {/* The card's picture ships with the app, by its id. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={cardPicture(designId, 'thumb')}
              alt={draft.design?.caption ? `The card's picture: ${draft.design.caption}` : "The card's picture"}
              className="block w-full rounded-[3px] shadow-md"
            />
          </div>
        )}
        <div className="min-w-0 flex-1 space-y-1.5">
          {draft.design?.caption && (
            <p className="text-xs italic text-app-text-secondary leading-snug">{draft.design.caption}</p>
          )}
          {toName && (
            <h4 className="font-semibold text-app-text text-sm leading-snug break-words">To {toName}</h4>
          )}
          <p className="text-xs text-app-text-secondary leading-relaxed whitespace-pre-wrap break-words">
            {draft.message}
          </p>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {draft.arrival_label && <Chip icon={<Clock className="w-3 h-3" />} label={draft.arrival_label} />}
          </div>
          {draft.arrival_changed && (
            <p className="text-xs text-amber-700 leading-snug">{draft.arrival_changed}</p>
          )}
        </div>
      </div>

      <div className="flex border-t border-red-100">
        <button
          onClick={handleUse}
          className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-medium text-red-800 hover:bg-red-50 transition-colors"
        >
          <ExternalLink className="w-3 h-3" />
          Open the card
        </button>
      </div>
    </div>
  );
}

// ─── Pickup Days Card ────────────────────────────────────────

// The household's pickup days as the assistant read them. Save writes them
// through the pickup-day route, as the Today editor does; nothing is saved before.
function PickupScheduleDraftCard({ draft }: { draft: PickupScheduleChatDraft }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [error, setError] = useState<string | null>(null);

  const handleSave = async () => {
    if (status !== 'idle') return;
    setStatus('saving');
    setError(null);
    try {
      await api.setPickupDay(draft.home_id, {
        weekday: draft.garbage_weekday,
        recycling_frequency: draft.recycling_frequency,
        ...(draft.recycling_frequency !== 'not_set' && draft.recycling_next_date
          ? { recycling_next_date: draft.recycling_next_date }
          : {}),
      });
      setStatus('saved');
      void queryClient.invalidateQueries({ queryKey: queryKeys.placeIntelligence(draft.home_id) });
    } catch (err) {
      setStatus('idle');
      setError(err instanceof Error && err.message ? err.message : 'Could not save your pickup days. Try again.');
    }
  };

  return (
    <div className="w-full rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50/80 to-app-surface dark:from-emerald-950/40 overflow-hidden">
      <div className="flex items-center gap-2 px-3.5 py-2 bg-emerald-100/50 border-b border-emerald-100">
        <CalendarDays className="w-3.5 h-3.5 text-emerald-600" />
        <span className="text-xs font-semibold text-emerald-700 uppercase tracking-wide">
          {draft.title || 'Pickup days'}
        </span>
        <Sparkles className="w-3 h-3 text-emerald-400 ml-auto" />
      </div>

      <div className="px-3.5 py-3 space-y-2">
        <p className="text-sm text-app-text leading-relaxed">{draft.summary}</p>
        {error && (
          <p className="text-xs text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>

      <div className="flex border-t border-emerald-100">
        {status === 'saved' ? (
          <button
            onClick={() => router.push('/app/today')}
            className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-medium text-emerald-700 hover:bg-emerald-50 transition-colors"
          >
            <CheckCircle className="w-3 h-3" />
            Saved. See them on Today
          </button>
        ) : (
          <button
            onClick={handleSave}
            disabled={status === 'saving'}
            className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-medium text-emerald-700 hover:bg-emerald-50 transition-colors disabled:opacity-60"
          >
            <CalendarDays className="w-3 h-3" />
            {status === 'saving' ? 'Saving…' : 'Save to my home'}
          </button>
        )}
      </div>
    </div>
  );
}

// ─── Mail Summary Card ───────────────────────────────────────

function MailSummaryCard({ summary }: { summary: MailSummary }) {
  const urgencyColors = {
    none: 'bg-app-surface-sunken text-app-text-secondary',
    due_soon: 'bg-amber-100 text-amber-700',
    overdue: 'bg-red-100 text-red-700',
    time_sensitive: 'bg-orange-100 text-orange-700',
  };

  const actionIcons: Record<string, React.ReactNode> = {
    pay: <CreditCard className="w-3 h-3" />,
    remind: <Bell className="w-3 h-3" />,
    file: <FolderOpen className="w-3 h-3" />,
    create_task: <CheckCircle className="w-3 h-3" />,
    acknowledge: <FileText className="w-3 h-3" />,
    dispute: <AlertTriangle className="w-3 h-3" />,
    share_household: <Share2 className="w-3 h-3" />,
  };

  return (
    <div className="w-full rounded-xl border border-amber-200 bg-gradient-to-br from-amber-50/80 to-app-surface dark:from-amber-950/40 overflow-hidden">
      <div className="flex items-center gap-2 px-3.5 py-2 bg-amber-100/50 border-b border-amber-100">
        <Mail className="w-3.5 h-3.5 text-amber-600" />
        <span className="text-xs font-semibold text-amber-700 uppercase tracking-wide">
          Mail Summary
        </span>
        <span
          className={`ml-auto px-2 py-0.5 rounded-full text-[10px] font-medium ${
            urgencyColors[summary.urgency] || urgencyColors.none
          }`}
        >
          {summary.urgency === 'none' ? 'No urgency' : summary.urgency.replace('_', ' ')}
        </span>
      </div>

      <div className="px-3.5 py-3 space-y-3">
        <p className="text-sm text-app-text leading-relaxed">
          {summary.summary}
        </p>

        {/* Key facts */}
        {summary.key_facts?.length > 0 && (
          <div className="space-y-1">
            {summary.key_facts.map((fact, i) => (
              <div key={i} className="flex items-center gap-2 text-xs">
                <span className="text-app-text-muted font-medium min-w-[80px]">
                  {fact.field}:
                </span>
                <span className="text-app-text">{fact.value}</span>
              </div>
            ))}
          </div>
        )}

        {/* Recommended actions */}
        {summary.recommended_actions?.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {/* Suggestions only: the summary carries no mail id to act on, so
                these read as text rather than buttons that do nothing. */}
            {summary.recommended_actions.map((action, i) => (
              <span
                key={i}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-app-surface border border-amber-200 text-xs font-medium text-amber-800"
                title={action.reason}
              >
                {actionIcons[action.type] || <CheckCircle className="w-3 h-3" />}
                {action.title}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Shared Chip Component ───────────────────────────────────

function Chip({
  icon,
  label,
  color,
}: {
  icon?: React.ReactNode;
  label: string;
  color?: 'green';
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium ${
        color === 'green'
          ? 'bg-green-100 text-green-700'
          : 'bg-app-surface-sunken text-app-text-secondary'
      }`}
    >
      {icon}
      {label}
    </span>
  );
}
