'use client';

import { useEffect, useLayoutEffect, useCallback, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { LucideIcon } from 'lucide-react';
import { useDialogFocusTrap } from '@/lib/useDialogFocusTrap';

interface ModalShellProps {
  open: boolean;
  onClose: () => void;
  /** Lucide icon component rendered in the header badge */
  icon?: LucideIcon;
  iconColor?: string;
  iconBgColor?: string;
  title: string;
  subtitle?: string;
  /** Cancel / go-back button */
  cancelLabel?: string;
  onCancel: () => void;
  cancelDisabled?: boolean;
  /** Primary action button */
  submitLabel: string;
  onSubmit: () => void;
  submitDisabled?: boolean;
  submitting?: boolean;
  /** Optional lucide icon before the submit label */
  submitIcon?: LucideIcon;
  /** Red for an action that takes something away. */
  submitVariant?: 'primary' | 'destructive';
  /** Width override (Tailwind class) */
  maxWidth?: string;
  children: ReactNode;
}

export default function ModalShell({
  open,
  onClose,
  icon: Icon,
  iconColor = '#10b981',
  iconBgColor = '#ecfdf5',
  title,
  subtitle,
  cancelLabel = 'Go Back',
  onCancel,
  cancelDisabled = false,
  submitLabel,
  onSubmit,
  submitDisabled = false,
  submitting = false,
  submitIcon: SubmitIcon,
  submitVariant = 'primary',
  maxWidth = 'max-w-lg',
  children,
}: ModalShellProps) {
  const titleId = useId();
  const subtitleId = useId();
  const returnFocusRef = useRef<HTMLElement | null>(null);

  // Capture the opener before a caller's deferred autofocus and the portal mount.
  useLayoutEffect(() => {
    if (open) returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, [open]);

  const closeWhenReady = useCallback(
    () => {
      if (!submitting) onClose();
    },
    [onClose, submitting],
  );

  // Lock body scroll
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  // Rendered on document.body, above the header (z-50) and sidebar (z-40, z-[60] hover-expanded) like SlidePanel:
  // AppShell's <main> is its own stacking context (relative z-0), so from inside it the backdrop could not cover
  // them, and they stayed clickable behind the dialog.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const dialogRef = useDialogFocusTrap<HTMLDivElement>(closeWhenReady, returnFocusRef, open && mounted);

  if (!open || !mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/40 backdrop-blur-[2px]"
        onClick={() => { if (!submitting) onClose(); }}
      />

      {/* Modal */}
      <div
        className={`relative w-full ${maxWidth} bg-app-surface rounded-2xl shadow-2xl border border-app-border-subtle overflow-hidden flex flex-col max-h-[90vh]`}
        role="dialog"
        ref={dialogRef}
        tabIndex={-1}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={subtitle ? subtitleId : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Scrollable header + body */}
        <div className="overflow-y-auto flex-1">
          {/* Header */}
          <div className="px-6 pt-6 pb-4">
            <div className="flex items-start gap-4">
              {Icon && (
                <div
                  className="flex-shrink-0 w-12 h-12 rounded-xl flex items-center justify-center"
                  style={{ backgroundColor: iconBgColor }}
                >
                  <Icon size={24} style={{ color: iconColor }} />
                </div>
              )}
              <div className="flex-1 min-w-0">
                <h2 id={titleId} className="text-lg font-semibold text-app-text">{title}</h2>
                {subtitle && (
                  <p id={subtitleId} className="text-sm text-app-text-secondary mt-0.5">{subtitle}</p>
                )}
              </div>
              {/* Close button */}
              <button
                onClick={() => { if (!submitting) onClose(); }}
                disabled={submitting}
                aria-label="Close"
                className="flex-shrink-0 p-1.5 text-app-text-muted hover:text-app-text hover:bg-app-hover rounded-lg transition disabled:opacity-50"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="px-6 pb-4">
            {children}
          </div>
        </div>

        {/* Footer (sticky) */}
        <div className="flex items-center gap-3 px-6 py-4 border-t border-app-border-subtle bg-app-surface">
          <button
            type="button"
            onClick={onCancel}
            disabled={cancelDisabled || submitting}
            className="flex-1 px-4 py-2.5 border border-app-border rounded-lg text-app-text-strong font-medium hover:bg-app-hover transition disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onSubmit}
            disabled={submitDisabled || submitting}
            className={`flex-1 px-4 py-2.5 text-white rounded-lg font-medium transition disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 ${
              submitVariant === 'destructive' ? 'bg-red-600 hover:bg-red-700' : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
          >
            {submitting ? (
              <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
            ) : (
              <>
                {SubmitIcon && <SubmitIcon size={16} />}
                {submitLabel}
              </>
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
