'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { X } from 'lucide-react';
import * as api from '@pantopus/api';
import { codeOf, isRefusal, wordsIn } from '@/components/deals/words';
import { useDialogFocusTrap } from '@/lib/useDialogFocusTrap';
import { askingAdult } from '@/lib/askingAdult';
import { toast } from '@/components/ui/toast-store';
import type {
  MagicDraftResponse,
  MagicPostResponse,
  ScheduleType,
} from '@pantopus/types';

import HeroInput from './HeroInput';
import LiveAIPanel from './LiveAIPanel';
import QuickModifiers, { type SelectedLocation } from './QuickModifiers';
import InspirationPrompts from './InspirationPrompts';
import PostConfirmation from './PostConfirmation';

const REMOTE_LOCATION: SelectedLocation = { mode: 'remote' };

// No ID means the request may have gone through but we haven't received a usable receipt.
type Receipt = { gig: MagicPostResponse['gig'] | null; sentAt: number };

interface MagicTaskComposerV2Props {
  isOpen: boolean;
  onClose: () => void;
}

export default function MagicTaskComposerV2({ isOpen, onClose }: MagicTaskComposerV2Props) {
  const router = useRouter();

  // ── Core state ──────────────────────────────────────────
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<{ source: string; response: MagicDraftResponse } | null>(null);
  const draft = preview?.source === text.trim() ? preview.response : null;
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const close = () => { if (!busy && !sending.current) onClose(); };
  const dialog = useDialogFocusTrap<HTMLDivElement>(close, null, isOpen);

  // ── Modifier state ──────────────────────────────────────
  const [scheduleType, setScheduleType] = useState<ScheduleType>('asap');
  // An explicit choice, even a location still being resolved, takes precedence over the preview.
  const [chosenLocation, setSelectedLocation] = useState<SelectedLocation | null>();
  const selectedLocation: SelectedLocation | null = chosenLocation !== undefined
    ? chosenLocation
    : draft?.draft.task_archetype === 'remote_task' ? REMOTE_LOCATION : null;
  const [priceOption, setPriceOption] = useState<'ai' | 'custom'>('ai');
  const [customPrice, setCustomPrice] = useState('');
  const [scheduledDate, setScheduledDate] = useState('');

  // ── Derived state ───────────────────────────────────────
  const wordCount = text.trim().split(/\s+/).filter(Boolean).length;
  const canPost = wordCount >= 3 && !!draft && !!selectedLocation && !busy && !receipt;
  const showInspiration = text.trim().length === 0;

  // ── Reset on close ──────────────────────────────────────
  useEffect(() => {
    if (!isOpen) {
      // Delay reset so animation completes
      const t = setTimeout(() => {
        setText('');
        setPreview(null);
        setReceipt(null);
        setBusy(false);
        setScheduleType('asap');
        setSelectedLocation(undefined);
        setPriceOption('ai');
        setCustomPrice('');
        setScheduledDate('');
      }, 300);
      return () => clearTimeout(t);
    }
  }, [isOpen]);

  // ── Handlers ────────────────────────────────────────────
  const handleDraftReady = useCallback((source: string, response: MagicDraftResponse) => {
    setPreview({ source, response });
  }, []);

  const handlePost = useCallback(async () => {
    if (!draft || !selectedLocation || !canPost || sending.current) return;

    // Build location payload. Remote tasks have no physical location, so we send null and the
    // backend skips all geo processing. For physical tasks, backend's normalizeMagicPostLocation()
    // requires { latitude, longitude, address } to be present and finite, or it drops the location.
    const location =
      selectedLocation.mode === 'remote'
        ? null
        : {
            mode: selectedLocation.mode,
            latitude: selectedLocation.latitude,
            longitude: selectedLocation.longitude,
            address: selectedLocation.address,
            city: selectedLocation.city ?? null,
            state: selectedLocation.state ?? null,
            zip: selectedLocation.zip ?? null,
            homeId: selectedLocation.homeId ?? null,
            place_id: selectedLocation.place_id ?? null,
          };

    // Apply modifier overrides to draft
    const finalDraft = { ...draft.draft };
    finalDraft.schedule_type = scheduleType;
    // Only attach a specific time window when the user actually picked a scheduled slot.
    // Otherwise, 'asap'/'today' should leave time_window_start empty.
    if (scheduleType === 'scheduled') {
      const start = new Date(scheduledDate);
      if (!Number.isFinite(start.getTime()) || start.getTime() <= Date.now()) {
        toast.error('Check the day and time before posting.');
        return;
      }
      finalDraft.time_window_start = start.toISOString();
    } else {
      finalDraft.time_window_start = null;
    }
    if (priceOption === 'custom') {
      if (!customPrice.trim() || !Number.isFinite(Number(customPrice)) || Number(customPrice) <= 0) {
        toast.error('Enter your price before posting.');
        return;
      }
      finalDraft.pay_type = 'fixed';
      finalDraft.budget_fixed = Number(customPrice);
    }

    sending.current = true;
    setBusy(true);
    let sentAt = 0;
    try {
      const result = await askingAdult(() => {
        // The age confirmation can delay the actual submission.
        sentAt = Date.now();
        return api.magicTask.magicPost({
          text: text.trim(),
          draft: finalDraft,
          location,
          ...(selectedLocation.mode === 'remote' ? { task_format: 'remote' as const } : {}),
          source_flow: 'magic',
          ai_confidence: draft.confidence,
          ai_draft_json: draft.draft as unknown as Record<string, unknown>,
        });
      });
      const gig = result?.gig;
      setReceipt({ gig: typeof gig?.id === 'string' && gig.id.trim() ? gig : null, sentAt });
    } catch (err: unknown) {
      if (codeOf(err) === 'AUTH_SESSION_CHANGED') onClose();
      else if (isRefusal(err)) toast.error(wordsIn(err));
      else setReceipt({ gig: null, sentAt });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }, [draft, text, canPost, scheduleType, selectedLocation, priceOption, customPrice, scheduledDate, onClose]);

  const handleEditDetails = useCallback(() => {
    if (sending.current) return;
    if (!draft) {
      router.push('/app/gigs/new');
      onClose();
      return;
    }

    // Resolve the price the user effectively chose:
    //   1. Custom override → that value
    //   2. AI's fixed budget → use it
    //   3. AI's suggested range → midpoint
    //   4. otherwise → leave empty (destination form will validate)
    let resolvedPrice: number | null = null;
    if (priceOption === 'custom' && customPrice) {
      const n = parseFloat(customPrice);
      if (Number.isFinite(n) && n > 0) resolvedPrice = n;
    }
    if (resolvedPrice == null && draft.draft.budget_fixed) {
      resolvedPrice = draft.draft.budget_fixed;
    }
    if (resolvedPrice == null && draft.draft.budget_range) {
      const min = Number(draft.draft.budget_range.min);
      const max = Number(draft.draft.budget_range.max);
      if (Number.isFinite(min) && Number.isFinite(max) && max >= min && max > 0) {
        resolvedPrice = Math.round((min + max) / 2);
      }
    }

    // Resolve deadline from the user's schedule choice. Only set it for explicit
    // 'scheduled' picks — 'asap'/'today' don't imply a hard deadline.
    let deadlineIso: string | null = null;
    if (scheduleType === 'scheduled' && scheduledDate) {
      const d = new Date(scheduledDate);
      if (!isNaN(d.getTime())) deadlineIso = d.toISOString();
    }

    // Resolve physical location (Remote sentinel intentionally omitted — the
    // destination form requires an address, so leaving it blank surfaces the
    // validation error and lets the user pick).
    const physical = selectedLocation && selectedLocation.mode !== 'remote' ? selectedLocation : null;

    // The destination page reads a single `prefill` query param containing JSON.
    const prefill: Record<string, unknown> = {
      title: draft.draft.title,
      description: draft.draft.description,
      category: draft.draft.category,
      tags: Array.isArray(draft.draft.tags) ? draft.draft.tags : [],
      is_urgent: !!draft.draft.is_urgent,
      cancellation_policy: draft.draft.cancellation_policy || 'standard',
    };
    if (resolvedPrice != null) prefill.price = resolvedPrice;
    if (draft.draft.estimated_hours != null) prefill.estimated_duration = draft.draft.estimated_hours;
    if (deadlineIso) prefill.deadline = deadlineIso;
    if (physical) {
      prefill.latitude = physical.latitude;
      prefill.longitude = physical.longitude;
      prefill.address = physical.address;
      prefill.city = physical.city ?? null;
      prefill.state = physical.state ?? null;
      prefill.zip = physical.zip ?? null;
      prefill.mode = physical.mode;
      prefill.homeId = physical.homeId ?? null;
      prefill.place_id = physical.place_id ?? null;
    }

    const params = new URLSearchParams({ prefill: JSON.stringify(prefill) });
    router.push(`/app/gigs/new?${params.toString()}`);
    onClose();
  }, [draft, router, onClose, priceOption, customPrice, scheduleType, scheduledDate, selectedLocation]);

  const handleInspirationSelect = useCallback((prompt: string) => {
    setText(prompt);
  }, []);

  if (!isOpen) return null;

  return (
    <div className="v2-overlay" onClick={close}>
      <div ref={dialog} className="v2-modal" data-receipt={!!receipt} role="dialog" aria-modal="true" aria-label={receipt ? 'Your task' : 'Post a task'}
        aria-busy={busy} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <button type="button" aria-label="Close" className="v2-close" disabled={busy} onClick={close}>
          <X size={20} aria-hidden />
        </button>

        {/* Keep the preview mounted so editing after Undo does not generate a different draft. */}
        <div hidden={!!receipt} className="h-full" inert={busy || !!receipt}>
          <div className="v2-compose-layout">
            {/* Left side — input area */}
            <div className="v2-left">
              <HeroInput
                value={text}
                onChange={setText}
                disabled={busy}
              />

              <QuickModifiers
                scheduleType={scheduleType}
                onScheduleChange={setScheduleType}
                selectedLocation={selectedLocation}
                onSelectedLocationChange={setSelectedLocation}
                priceOption={priceOption}
                onPriceChange={setPriceOption}
                customPrice={customPrice}
                onCustomPriceChange={setCustomPrice}
                scheduledDate={scheduledDate}
                onScheduledDateChange={setScheduledDate}
              />

              <InspirationPrompts
                visible={showInspiration}
                onSelect={handleInspirationSelect}
              />
            </div>

            {/* Right side — AI panel */}
            <div className="v2-right">
              <LiveAIPanel
                text={text}
                onDraftReady={handleDraftReady}
                onPost={handlePost}
                onEditDetails={handleEditDetails}
                draft={draft}
                isPosting={busy}
                canPost={canPost}
              />
            </div>
          </div>
        </div>

        {receipt && (
          <PostConfirmation
            gig={receipt.gig}
            sentAt={receipt.sentAt}
            draftTitle={draft?.draft.title}
            onClose={onClose}
            onEdit={() => setReceipt(null)}
            onUndoingChange={setBusy}
          />
        )}
      </div>

      <style jsx>{`
        .v2-overlay {
          position: fixed;
          inset: 0;
          z-index: 9999;
          background: rgba(0, 0, 0, 0.5);
          display: flex;
          align-items: center;
          justify-content: center;
          animation: overlayIn 0.2s ease;
        }
        @keyframes overlayIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        .v2-modal {
          position: relative;
          width: 90vw;
          max-width: 960px;
          height: 85vh;
          max-height: 720px;
          background: rgb(var(--app-surface));
          color: rgb(var(--app-text));
          color-scheme: light dark;
          border-radius: 20px;
          overflow: hidden;
          box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.35);
          animation: modalIn 0.3s ease;
        }
        @media (min-width: 769px) {
          .v2-modal[data-receipt='true'] {
            height: auto;
            max-width: 820px;
            display: flex;
            flex-direction: column;
          }
        }
        @keyframes modalIn {
          from { opacity: 0; transform: translateY(20px) scale(0.97); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        .v2-close {
          position: absolute;
          top: 16px;
          right: 16px;
          z-index: 10;
          width: 44px;
          height: 44px;
          display: flex;
          align-items: center;
          justify-content: center;
          border: none;
          background: rgb(var(--app-surface-sunken));
          border-radius: 50%;
          cursor: pointer;
          color: rgb(var(--app-text-secondary));
          transition: background 0.15s, color 0.15s;
        }
        .v2-close:hover {
          background: rgb(var(--app-border));
          color: rgb(var(--app-text));
        }
        .v2-compose-layout {
          display: flex;
          height: 100%;
        }
        .v2-left {
          flex: 0 0 58%;
          display: flex;
          flex-direction: column;
          gap: 20px;
          padding: 40px 32px;
          overflow-y: auto;
        }
        .v2-right {
          flex: 0 0 42%;
          background: rgb(var(--app-surface-raised));
          border-left: 1px solid rgb(var(--app-border));
          display: flex;
          flex-direction: column;
        }
        /* Responsive: stack on smaller screens */
        @media (max-width: 768px) {
          .v2-modal {
            width: 100vw;
            height: 100vh;
            height: 100dvh;
            max-width: none;
            max-height: none;
            border-radius: 0;
          }
          .v2-compose-layout {
            flex-direction: column;
            overflow-y: auto;
          }
          .v2-left {
            flex: none;
            padding: 64px 20px 16px;
          }
          .v2-right {
            flex: 1;
            border-left: none;
            border-top: 1px solid rgb(var(--app-border));
          }
        }
      `}</style>
    </div>
  );
}
