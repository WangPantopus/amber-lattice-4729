'use client';

import { useState, useEffect, useRef } from 'react';
import * as api from '@pantopus/api';
import QRCode from '../../ui/QRCode';
import type { GuestPass } from '@pantopus/api';
import SlidePanel from '../SlidePanel';
import PassContents, { passNeedsWifi, useSavedPassParts } from './PassContents';
import { failureMessage } from './shareFailure';

// ---- Template defaults ----

const TEMPLATE_DEFAULTS: Record<
  GuestPass['kind'],
  { label: string; icon: string; hours: number; sections: string[]; description: string }
> = {
  wifi_only: {
    label: 'WiFi Only',
    icon: '📶',
    hours: 2,
    sections: ['wifi'],
    description: 'Just the WiFi password — perfect for a quick visit.',
  },
  guest: {
    label: 'Guest Pass',
    icon: '🏠',
    hours: 48,
    sections: ['wifi', 'entry_instructions', 'house_rules', 'parking'],
    description: 'Everything a visitor needs: WiFi, entry info, house rules, and parking.',
  },
  vendor: {
    label: 'Vendor Access',
    icon: '🔧',
    hours: 8,
    sections: ['entry_instructions', 'emergency', 'parking'],
    description: 'Entry instructions and emergency contacts for service providers.',
  },
  airbnb: {
    label: 'Airbnb / Extended Stay',
    icon: '🛏️',
    hours: 72,
    sections: ['wifi', 'entry_instructions', 'house_rules', 'parking', 'trash_day', 'local_tips', 'emergency'],
    description: 'The full guest guide with all available sections.',
  },
};

const ALL_SECTIONS = [
  { key: 'wifi', label: 'WiFi', icon: '📶' },
  { key: 'entry_instructions', label: 'Entry Instructions', icon: '🚪' },
  { key: 'house_rules', label: 'House Rules', icon: '📋' },
  { key: 'parking', label: 'Parking', icon: '🅿️' },
  { key: 'trash_day', label: 'Trash Day', icon: '🗑️' },
  { key: 'local_tips', label: 'Local Tips', icon: '📍' },
  { key: 'emergency', label: 'Emergency Info', icon: '🚨' },
];

type Step = 'template' | 'configure' | 'preview' | 'result';

/** A pass being set up (the configure or preview step), handed up when the panel unmounts with it open. */
export type GuestPassDraft = {
  step: 'configure' | 'preview';
  kind: GuestPass['kind'];
  customTitle: string;
  durationHours: string;
  passcode: string;
  maxViews: string;
  sections: string[];
};

export default function CreateGuestPass({
  open,
  onClose,
  homeId,
  preselectedKind,
  onCreated,
  onIssued,
  draft,
  onDraftUnmount,
}: {
  open: boolean;
  onClose: () => void;
  homeId: string;
  preselectedKind?: GuestPass['kind'] | null;
  onCreated: () => void;
  onIssued?: () => void;
  /** Reopens a pass that was being set up before the panel unmounted (the dashboard's access re-check). */
  draft?: GuestPassDraft | null;
  onDraftUnmount?: (draft: GuestPassDraft) => void;
}) {
  const [step, setStep] = useState<Step>('template');
  const savedParts = useSavedPassParts(homeId);

  // Configure fields
  const [kind, setKind] = useState<GuestPass['kind']>('guest');
  const [customTitle, setCustomTitle] = useState('');
  const [durationHours, setDurationHours] = useState('48');
  const [passcode, setPasscode] = useState('');
  const [maxViews, setMaxViews] = useState('');
  const [sections, setSections] = useState<string[]>([]);

  // Result
  const [resultPass, setResultPass] = useState<GuestPass | null>(null);
  const [resultToken, setResultToken] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [resultPasscode, setResultPasscode] = useState('');
  const generation = useRef(0);
  const pending = useRef<number | null>(null);
  // One create intent per opening of the panel: a retry after an error reuses it, so the server updates that
  // intent's pass instead of minting a second live link.
  const requestId = useRef<string | null>(null);
  const owner = useRef<string | null>(homeId);
  useEffect(() => {
    owner.current = homeId;
    return () => { owner.current = null; };
  }, [homeId]);

  // Reset on open
  useEffect(() => {
    generation.current++;
    pending.current = null;
    requestId.current = null;
    setCreating(false);
    if (open) {
      if (draft) {
        setKind(draft.kind);
        setCustomTitle(draft.customTitle);
        setDurationHours(draft.durationHours);
        setPasscode(draft.passcode);
        setMaxViews(draft.maxViews);
        setSections([...draft.sections]);
        setStep(draft.step);
      } else if (preselectedKind) {
        const tpl = TEMPLATE_DEFAULTS[preselectedKind];
        setKind(preselectedKind);
        setCustomTitle('');
        setDurationHours(String(tpl.hours));
        setPasscode('');
        setMaxViews('');
        setSections([...tpl.sections]);
        setStep('configure');
      } else {
        setStep('template');
        setKind('guest');
        setCustomTitle('');
        setDurationHours('48');
        setPasscode('');
        setMaxViews('');
        setSections([...TEMPLATE_DEFAULTS.guest.sections]);
      }
      setResultPass(null);
      setResultToken('');
      setResultPasscode('');
      setError('');
      setCopied(false);
    }
    return () => { generation.current++; pending.current = null; };
  }, [open, preselectedKind, homeId, draft]);

  // A pass still being set up is handed up when the panel unmounts with it open; a created pass never is.
  const latestDraft = useRef<GuestPassDraft | null>(null);
  const handUp = useRef(onDraftUnmount);
  useEffect(() => {
    latestDraft.current = open && (step === 'configure' || step === 'preview')
      ? { step, kind, customTitle, durationHours, passcode, maxViews, sections: [...sections] }
      : null;
    handUp.current = onDraftUnmount;
  });
  useEffect(() => () => {
    if (latestDraft.current) handUp.current?.(latestDraft.current);
  }, []);

  // Pick template
  const handlePickTemplate = (k: GuestPass['kind']) => {
    const tpl = TEMPLATE_DEFAULTS[k];
    setKind(k);
    setDurationHours(String(tpl.hours));
    setSections([...tpl.sections]);
    setStep('configure');
  };

  // Toggle section
  const toggleSection = (key: string) => {
    setSections((prev) =>
      prev.includes(key) ? prev.filter((s) => s !== key) : [...prev, key]
    );
  };

  // A new passcode needs at least 6 characters (the API refuses shorter ones).
  const passcodeTooShort = passcode.trim().length > 0 && passcode.trim().length < 6;

  const validateDetails = () => {
    const hours = Number(durationHours);
    const views = Number(maxViews);
    const message = !durationHours.trim() || !Number.isFinite(hours) || hours < 1 || hours > 720
      ? 'Choose a duration between 1 and 720 hours.'
      : maxViews.trim() && (!Number.isInteger(views) || views < 1 || views > 100000)
        ? 'Max views must be a whole number between 1 and 100,000, or blank for unlimited.'
        : customTitle.trim().length > 200 ? 'Keep the title to 200 characters or fewer.' : '';
    setError(message);
    return !message;
  };

  // Create pass
  const handleCreate = async () => {
    if (!open || pending.current !== null || passcodeTooShort || !validateDetails()) return;
    const request = generation.current;
    const issuedHome = homeId;
    const issuedPasscode = passcode.trim();
    pending.current = request;
    requestId.current ??= crypto.randomUUID();
    setCreating(true);
    setError('');
    try {
      const res = await api.homeIam.createGuestPass(homeId, {
        label: customTitle.trim() || TEMPLATE_DEFAULTS[kind].label,
        kind,
        included_sections: sections,
        custom_title: customTitle.trim() || undefined,
        duration_hours: Number(durationHours),
        passcode: issuedPasscode || undefined,
        max_views: maxViews ? Number(maxViews) : undefined,
        request_id: requestId.current,
      });
      // A saved pass remains revocable even if its form was dismissed. Refresh
      // that Home's list without closing or replacing a newer draft.
      if (owner.current === issuedHome) onIssued?.();
      if (request !== generation.current) return;
      setResultPass(res.pass);
      setResultToken(res.token);
      setResultPasscode(issuedPasscode);
      setStep('result');

    } catch (err: unknown) {
      if (request !== generation.current) return;
      // This client rejects with a plain object, so `instanceof Error` would
      // replace the API's actual reason with generic copy the issuer cannot act on.
      setError(failureMessage(err, 'Failed to create guest pass'));
    } finally {
      if (request === generation.current) {
        pending.current = null;
        setCreating(false);
      }
    }
  };

  const getShareUrl = (token: string) => {
    if (typeof window !== 'undefined') {
      return `${window.location.origin}/guest/${encodeURIComponent(token)}`;
    }
    return `/guest/${encodeURIComponent(token)}`;
  };

  const handleCopyLink = async () => {
    const url = getShareUrl(resultToken);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {
      // Fallback
    }
  };

  const handleWebShare = async () => {
    const url = getShareUrl(resultToken);
    const title = resultPass?.custom_title || resultPass?.label || 'Guest Pass';
    if (navigator.share) {
      try {
        await navigator.share({ title, text: `Here's your guest pass for our home`, url });
      } catch {
        // User cancelled
      }
    }
  };

  const tpl = TEMPLATE_DEFAULTS[kind];
  const resultHours = resultPass?.end_at
    ? (new Date(resultPass.end_at).getTime() - new Date(resultPass.start_at).getTime()) / 3600000
    : null;

  return (
    <SlidePanel
      open={open}
      onClose={onClose}
      title={step === 'result' ? 'Pass Created!' : 'Create Guest Pass'}
      subtitle={step === 'template' ? 'Choose a template to start' : undefined}
      width="max-w-lg"
    >
      <div className="space-y-5">
        {error && <div className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</div>}

        {/* Step 1: Template Picker */}
        {step === 'template' && (
          <div className="space-y-3">
            {(Object.entries(TEMPLATE_DEFAULTS) as [GuestPass['kind'], typeof TEMPLATE_DEFAULTS[GuestPass['kind']]][]).map(
              ([k, t]) => (
                <button
                  key={k}
                  onClick={() => handlePickTemplate(k)}
                  className="w-full bg-app-surface rounded-xl border border-app-border p-4 text-left hover:border-app-border hover:shadow-sm transition flex items-start gap-4"
                >
                  <span className="text-3xl flex-shrink-0">{t.icon}</span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-app-text">{t.label}</div>
                    <div className="text-xs text-app-text-secondary mt-0.5">{t.description}</div>
                    <div className="flex items-center gap-3 mt-2 flex-wrap">
                      <span className="text-[10px] bg-app-surface-sunken text-app-text-secondary rounded px-2 py-0.5">
                        {t.hours}h duration
                      </span>
                      <span className="text-[10px] bg-app-surface-sunken text-app-text-secondary rounded px-2 py-0.5">
                        {t.sections.length} section{t.sections.length !== 1 ? 's' : ''}
                      </span>
                    </div>
                  </div>
                  <span className="text-gray-300 flex-shrink-0 mt-2">→</span>
                </button>
              )
            )}
          </div>
        )}

        {/* Step 2: Configure */}
        {step === 'configure' && (
          <div className="space-y-4">
            {/* Template badge */}
            <div className="flex items-center gap-2 bg-app-surface-raised rounded-lg px-3 py-2">
              <span className="text-lg">{tpl.icon}</span>
              <span className="text-sm font-medium text-app-text-strong">{tpl.label}</span>
              <button
                onClick={() => setStep('template')}
                className="ml-auto text-[10px] text-blue-600 hover:text-blue-700"
              >
                Change
              </button>
            </div>

            {/* Custom Title */}
            <div>
              <label className="block text-xs font-medium text-app-text-secondary mb-1">Title (optional)</label>
              <input
                aria-label="Title (optional)"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                className="w-full rounded-lg border border-app-border px-3 py-2 text-sm"
                placeholder={`e.g. "Weekend guest pass for Sarah"`}
              />
            </div>

            {/* Duration */}
            <div>
              <label className="block text-xs font-medium text-app-text-secondary mb-1">Duration (hours)</label>
              <div className="flex gap-2">
                {[2, 8, 24, 48, 72, 168].map((h) => (
                  <button
                    key={h}
                    onClick={() => setDurationHours(String(h))}
                    aria-pressed={durationHours === String(h)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                      durationHours === String(h)
                        ? 'bg-gray-900 text-white'
                        : 'bg-app-surface-sunken text-app-text-secondary hover:bg-app-hover'
                    }`}
                  >
                    {h < 24 ? `${h}h` : `${h / 24}d`}
                  </button>
                ))}
                <input
                  type="number"
                  aria-label="Duration (hours)"
                  value={durationHours}
                  onChange={(e) => setDurationHours(e.target.value)}
                  min={1}
                  max={720}
                  className="w-20 rounded-lg border border-app-border px-2 py-1.5 text-xs text-center"
                />
              </div>
            </div>

            {/* Included Sections */}
            <div>
              <label className="block text-xs font-medium text-app-text-secondary mb-1">Included Sections</label>
              <div className="flex flex-wrap gap-2">
                {ALL_SECTIONS.map((sec) => (
                  <button
                    key={sec.key}
                    onClick={() => toggleSection(sec.key)}
                    aria-pressed={sections.includes(sec.key)}
                    className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition ${
                      sections.includes(sec.key)
                        ? 'bg-gray-900 text-white'
                        : 'bg-app-surface-sunken text-app-text-secondary hover:bg-app-hover'
                    }`}
                  >
                    <span>{sec.icon}</span>
                    <span>{sec.label}</span>
                  </button>
                ))}
              </div>
              <div className="mt-2"><PassContents kind={kind} sections={sections} saved={savedParts} /></div>
            </div>

            {/* Security Options */}
            <div className="border-t border-app-border-subtle pt-4 space-y-3">
              <h4 className="text-xs font-semibold text-app-text-secondary uppercase tracking-wider">Security</h4>

              <div>
                <label className="block text-xs font-medium text-app-text-secondary mb-1">Passcode (optional)</label>
                <input
                  type="text"
                  aria-label="Passcode (optional)"
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  className="w-full rounded-lg border border-app-border px-3 py-2 text-sm font-mono"
                  placeholder="Leave blank for no passcode"
                  maxLength={128}
                />
                <p className="text-[10px] text-app-text-muted mt-0.5">At least 6 characters. Guest must enter this code to view the pass</p>
              </div>

              <div>
                <label className="block text-xs font-medium text-app-text-secondary mb-1">Max Views (optional)</label>
                <input
                  type="number"
                  aria-label="Max Views (optional)"
                  max={100000}
                  value={maxViews}
                  onChange={(e) => setMaxViews(e.target.value)}
                  min={1}
                  className="w-full rounded-lg border border-app-border px-3 py-2 text-sm"
                  placeholder="Unlimited"
                />
                <p className="text-[10px] text-app-text-muted mt-0.5">Pass expires after this many views</p>
              </div>
            </div>

            {/* Actions */}
            <div className="flex gap-3 pt-2">
              <button
                onClick={() => setStep('template')}
                className="flex-1 py-2 rounded-lg border border-app-border text-sm text-app-text-secondary hover:bg-app-hover transition"
              >
                Back
              </button>
              <button
                onClick={() => { if (validateDetails()) setStep('preview'); }}
                className="flex-1 py-2 rounded-lg bg-app-surface-sunken text-sm font-medium text-app-text-strong hover:bg-app-hover transition"
              >
                Preview
              </button>
              <button
                onClick={handleCreate}
                disabled={creating || sections.length === 0 || passcodeTooShort || passNeedsWifi(kind, savedParts)}
                className="flex-1 py-2 rounded-lg bg-gray-900 text-white text-sm font-medium hover:bg-gray-800 disabled:opacity-50 transition"
              >
                {creating ? 'Creating...' : 'Create'}
              </button>
            </div>
          </div>
        )}

        {/* Step 3: Preview */}
        {step === 'preview' && (
          <div className="space-y-4">
            <div className="bg-app-surface-raised rounded-xl p-5 space-y-3">
              <div className="text-center">
                <div className="text-3xl mb-2">{tpl.icon}</div>
                <h3 className="text-base font-semibold text-app-text">
                  {customTitle || tpl.label}
                </h3>
                <p className="text-xs text-app-text-secondary mt-0.5">
                  Guest pass preview — {durationHours}h duration
                </p>
              </div>

              <div className="space-y-2">
                {sections.map((secKey) => {
                  const sec = ALL_SECTIONS.find((s) => s.key === secKey);
                  if (!sec) return null;
                  return (
                    <div key={secKey} className="bg-app-surface rounded-lg px-3 py-2.5 flex items-center gap-2">
                      <span className="text-sm">{sec.icon}</span>
                      <span className="text-sm text-app-text-strong">{sec.label}</span>
                    </div>
                  );
                })}
              </div>

              {passcode && (
                <div className="flex items-center gap-2 text-xs text-app-text-secondary">
                  <span>🔒</span>
                  <span>Passcode protected</span>
                </div>
              )}
              {maxViews && (
                <div className="flex items-center gap-2 text-xs text-app-text-secondary">
                  <span>👁️</span>
                  <span>Limited to {maxViews} views</span>
                </div>
              )}
            </div>

            <div className="flex gap-3 pt-2">
              <button
                onClick={() => setStep('configure')}
                className="flex-1 py-2 rounded-lg border border-app-border text-sm text-app-text-secondary hover:bg-app-hover transition"
              >
                Back
              </button>
              <button
                onClick={handleCreate}
                disabled={creating || sections.length === 0 || passcodeTooShort}
                className="flex-1 py-2 rounded-lg bg-gray-900 text-white text-sm font-medium hover:bg-gray-800 disabled:opacity-50 transition"
              >
                {creating ? 'Creating...' : 'Create Pass'}
              </button>
            </div>
          </div>
        )}

        {/* Step 4: Result — share link + QR */}
        {step === 'result' && resultPass && (
          <div className="space-y-5">
            <div className="text-center">
              <div className="w-14 h-14 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-3">
                <span className="text-2xl">✓</span>
              </div>
              <h3 className="text-base font-semibold text-app-text">Guest Pass Created!</h3>
              <p className="text-xs text-app-text-secondary mt-0.5">
                Share this link with your guest. It expires in {resultHours} hours.
              </p>
            </div>

            {/* Share Link */}
            <div className="bg-app-surface-raised rounded-xl p-4 space-y-3">
              <label className="block text-xs font-medium text-app-text-secondary">Share Link</label>
              <div className="flex items-center gap-2">
                <code className="flex-1 text-xs font-mono bg-app-surface border border-app-border rounded-lg px-3 py-2 truncate select-all">
                  {getShareUrl(resultToken)}
                </code>
                <button
                  onClick={handleCopyLink}
                  className="px-3 py-2 rounded-lg bg-gray-900 text-white text-xs font-medium hover:bg-gray-800 transition flex-shrink-0"
                >
                  {copied ? 'Copied!' : 'Copy'}
                </button>
              </div>
            </div>

            {/* QR Code */}
            <div className="flex justify-center">
              <div className="bg-app-surface rounded-xl border border-app-border p-4">
                <QRCode value={getShareUrl(resultToken)} size={200} label="Guest pass QR code" />
                <p className="text-[10px] text-app-text-muted text-center mt-2">Scan to open guest pass</p>
              </div>
            </div>

            {/* Share buttons */}
            <div className="flex gap-3">
              {typeof navigator !== 'undefined' && 'share' in navigator && (
                <button
                  onClick={handleWebShare}
                  className="flex-1 py-2.5 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition flex items-center justify-center gap-2"
                >
                  <span>📤</span>
                  Share via Messages
                </button>
              )}
              <button
                onClick={handleCopyLink}
                className="flex-1 py-2.5 rounded-lg border border-app-border text-sm font-medium text-app-text-strong hover:bg-app-hover transition flex items-center justify-center gap-2"
              >
                <span>📋</span>
                {copied ? 'Copied!' : 'Copy Link'}
              </button>
            </div>

            {/* Summary */}
            <div className="bg-app-surface-raised rounded-lg px-4 py-3 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-app-text-secondary">Type</span>
                <span className="text-app-text-strong font-medium capitalize">{resultPass.kind.replace('_', ' ')}</span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-app-text-secondary">Duration</span>
                <span className="text-app-text-strong font-medium">{resultHours}h</span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-app-text-secondary">Sections</span>
                <span className="text-app-text-strong font-medium">{resultPass.included_sections?.length ?? 0}</span>
              </div>
              {resultPasscode && (
                <div className="flex items-center justify-between text-xs">
                  <span className="text-app-text-secondary">Passcode</span>
                  <span className="text-app-text-strong font-medium font-mono">{resultPasscode}</span>
                </div>
              )}
              {resultPass.max_views != null && (
                <div className="flex items-center justify-between text-xs">
                  <span className="text-app-text-secondary">Max Views</span>
                  <span className="text-app-text-strong font-medium">{resultPass.max_views}</span>
                </div>
              )}
            </div>

            <button
              onClick={() => { onCreated(); }}
              className="w-full py-2.5 rounded-lg bg-gray-900 text-white text-sm font-medium hover:bg-gray-800 transition"
            >
              Done
            </button>
          </div>
        )}
      </div>
    </SlidePanel>
  );
}
