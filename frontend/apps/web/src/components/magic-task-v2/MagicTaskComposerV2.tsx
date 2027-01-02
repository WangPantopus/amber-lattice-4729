'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Building2, X } from 'lucide-react';
import { clinicalDirectoryMessage } from '@/lib/clinicalDirectory';
import * as api from '@pantopus/api';
import { codeOf, isRefusal, wordsIn } from '@/components/deals/words';
import { askPosted, mustAsk, newForm, sameAgain, type FormTry, type Known } from '@/components/gigs/PostedOnce';
import { useDialogFocusTrap } from '@/lib/useDialogFocusTrap';
import { askingAdult } from '@/lib/askingAdult';
import { toast } from '@/components/ui/toast-store';
import type {
  AlreadyPosted,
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
type Receipt = { gig: MagicPostResponse['gig'] | null; sentAt: number; said?: AlreadyPosted; known?: Known };

interface MagicTaskComposerV2Props {
  isOpen: boolean;
  onClose: () => void;
}

export default function MagicTaskComposerV2({ isOpen, onClose }: MagicTaskComposerV2Props) {
  const router = useRouter();

  // ── Core state ──────────────────────────────────────────
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<{ source: string; response: MagicDraftResponse } | null>(null);
  // A new suggestion must never silently undo someone's edits to public wording.
  const [wording, setWording] = useState<{ title?: string; description?: string }>({});
  const draft = preview?.source === text.trim()
    ? { ...preview.response, draft: { ...preview.response.draft, ...wording } }
    : null;
  // Check locally before mounting the preview, including any corrected public wording.
  const title = draft?.draft.title ?? wording.title;
  const description = draft?.draft.description ?? wording.description;
  const notice = clinicalDirectoryMessage(text) ?? clinicalDirectoryMessage(title, description)
    ?? clinicalDirectoryMessage(title) ?? clinicalDirectoryMessage(description);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  /** One task for this form, however often it is sent. Another one once the window was closed. */
  const form = useRef<FormTry | null>(null);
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
  const ready = !notice && wordCount >= 3 && !!draft?.draft.title?.trim() && !!draft.draft.description?.trim()
    && !!selectedLocation && !busy;
  const canPost = ready && !receipt;
  const showInspiration = text.trim().length === 0;

  // ── Reset on close ──────────────────────────────────────
  useEffect(() => {
    if (!isOpen) {
      form.current = null;
      // Delay reset so animation completes
      const t = setTimeout(() => {
        setText('');
        setPreview(null);
        setWording({});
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

  /** Right after a lost answer, and on "Check again". True: it isn't there, and may go out with the same id. */
  const settle = async (mine: FormTry, sentAt: number): Promise<boolean> => {
    const { found, known } = await askPosted(mine);
    mine.known = known;
    setReceipt(found ? { gig: found.gig as MagicPostResponse['gig'], sentAt, said: found.already_posted } : { gig: null, sentAt, known });
    return !found && known === 'safe';
  };
  const checkAgain = async () => {
    if (!form.current || sending.current) return;
    sending.current = true;
    setBusy(true);
    try { await settle(form.current, receipt?.sentAt ?? Date.now()); } finally { sending.current = false; setBusy(false); }
  };

  const handlePost = async () => {
    // Also from "Try again", over a try whose answer never came.
    if (!draft || !selectedLocation || !ready || receipt?.gig || sending.current) return;
    const mine = (form.current ??= newForm());
    const triedBefore = mine.tried;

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
    if (finalDraft.privacy_level === 'exact_immediately') finalDraft.privacy_level = 'exact_after_accept';
    // Only attach a specific time window when the user actually picked a scheduled slot.
    // Otherwise, 'asap'/'today' should leave time_window_start empty.
    if (scheduleType === 'scheduled') {
      const start = new Date(scheduledDate);
      if (!Number.isFinite(start.getTime()) || (start.getTime() <= Date.now() && !sameAgain(mine))) {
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
      if (mustAsk(mine) && !(await settle(mine, Date.now()))) return;
      const result = await askingAdult(() => {
        // The age confirmation can delay the actual submission.
        sentAt = Date.now();
        mine.tried = true;
        return api.magicTask.magicPost({
          client_request_id: mine.requestId,
          text: text.trim(),
          draft: finalDraft,
          location,
          ...(selectedLocation.mode === 'remote' ? { task_format: 'remote' as const } : {}),
          source_flow: 'magic',
          ai_confidence: draft.confidence,
          ...(draft.draft.budget_range ? { ai_draft_json: { budget_range: draft.draft.budget_range } } : {}),
        });
      });
      const gig = result?.gig;
      if (typeof gig?.id !== 'string' || !gig.id.trim()) { await settle(mine, sentAt); return; }
      const said = result.already_posted;
      // "Undo" belongs to the try that posted it.
      setReceipt({ gig: said ? { ...gig, can_undo: false } : gig, sentAt, said });
    } catch (err: unknown) {
      if (codeOf(err) === 'AUTH_SESSION_CHANGED') onClose();
      else if (isRefusal(err)) { mine.tried = triedBefore; setReceipt(null); toast.error(wordsIn(err)); }
      else await settle(mine, sentAt);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const startManually = () => {
    if (sending.current || text.trim()) return;
    router.push('/app/gigs/new');
    onClose();
  };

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
                onChange={(value) => {
                  setText(value);
                  if (!value.trim()) setWording({});
                }}
                disabled={busy}
              />

              {!notice && (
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
              )}

              <InspirationPrompts
                visible={showInspiration}
                onSelect={handleInspirationSelect}
              />
            </div>

            {/* Right side — AI panel */}
            <div className="v2-right">
              {notice ? (
                <section role="status" className="m-5 rounded-2xl border border-app-border bg-app-surface p-5 text-app-text">
                  <Building2 className="mb-3 h-7 w-7 text-app-link" aria-hidden />
                  <h3 className="text-xl font-semibold">Health care</h3>
                  <p className="mt-3 text-base">{notice}</p>
                  <p className="mt-3 text-sm text-app-text-secondary">This request stays out of Tasks.</p>
                  {Object.keys(wording).length > 0 && (
                    <button type="button" className="mt-3 min-h-11 font-semibold underline"
                      onClick={() => setWording({})}>Discard wording edits</button>
                  )}
                </section>
              ) : (
                <LiveAIPanel
                  text={text}
                  onDraftReady={handleDraftReady}
                  onWordingChange={(field, value) => setWording((kept) => ({ ...kept, [field]: value }))}
                  hasEdits={Object.keys(wording).length > 0}
                  customPrice={priceOption === 'custom' ? customPrice : null}
                  onPost={handlePost}
                  onStartManually={startManually}
                  draft={draft}
                  isPosting={busy}
                  canPost={canPost}
                />
              )}
            </div>
          </div>
        </div>

        {receipt && (
          <PostConfirmation
            key={receipt.gig?.id ?? 'unconfirmed'}
            said={receipt.said}
            trying={busy && !receipt.gig}
            known={receipt.known}
            onAgain={() => { void handlePost(); }}
            onCheck={() => { void checkAgain(); }}
            gig={receipt.gig}
            sentAt={receipt.sentAt}
            draftTitle={draft?.draft.title}
            onClose={onClose}
            onEdit={() => { if (form.current) form.current.tried = false; setReceipt(null); }}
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
