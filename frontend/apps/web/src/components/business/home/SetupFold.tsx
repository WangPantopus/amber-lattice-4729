'use client';

import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

const keyFor = (businessId: string) => `pantopus_onboarding_folded_${businessId}`;

function leftFolded(businessId: string): boolean {
  try {
    return localStorage.getItem(keyFor(businessId)) === 'true';
  } catch {
    return false;
  }
}

/**
 * The setup list on a business's Home, which folds to one line ("Getting started · 6 of 8") and stays the way it was
 * left on this device, from its first moment on screen (give it the business as its key). A finished list is not drawn at
 * all, as before.
 */
export default function SetupFold({ businessId, title, done, total, onDismiss, children }: {
  businessId: string;
  title: string;
  done: number;
  total: number;
  /** The list's own Dismiss, where it has one. */
  onDismiss?: () => void;
  children: ReactNode;
}) {
  const [folded, setFolded] = useState(() => leftFolded(businessId));
  const listId = useId();
  const toggle = () => {
    setFolded(!folded);
    try { localStorage.setItem(keyFor(businessId), String(!folded)); } catch { /* it opens again next time */ }
  };
  return (
    <section aria-label={title} className="rounded-xl border border-app bg-surface" data-testid="setup-fold">
      <div className="flex items-center gap-1 pr-3">
        <button type="button" onClick={toggle} aria-expanded={!folded} aria-controls={listId} className="flex min-h-[48px] min-w-0 flex-1 items-center gap-2 rounded-xl px-5 py-2.5 text-left">
          <span className="min-w-0 text-sm font-semibold text-app">{title} <span className="font-normal text-app-secondary">· {done} of {total}</span></span>
          <ChevronDown className={`h-4 w-4 shrink-0 text-app-secondary transition ${folded ? '' : 'rotate-180'}`} aria-hidden />
        </button>
        {onDismiss && (
          <button type="button" onClick={onDismiss} aria-label={`Dismiss the ${title} list`} className="min-h-[40px] px-2 text-sm font-medium text-app-muted hover:text-app-secondary">Dismiss</button>
        )}
      </div>
      <div id={listId} hidden={folded} className="px-5 pb-5">
        <div className="mb-3 h-2 w-full rounded-full bg-surface-muted" aria-hidden>
          <div className="h-2 rounded-full bg-sky-600 transition-all" style={{ width: `${total > 0 ? (done / total) * 100 : 0}%` }} />
        </div>
        {children}
      </div>
    </section>
  );
}
