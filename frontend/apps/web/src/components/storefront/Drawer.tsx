'use client';

import { useEffect, useId, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, X } from 'lucide-react';
import { useDialogFocusTrap } from '@/lib/useDialogFocusTrap';

/** A panel at the right (the whole screen on a phone) with its button kept in view: the bag, and the counter's tools. */
export default function Drawer({ title, onClose, onBack, footer, children, wide = false, locked = false }: {
  title: string;
  onClose: () => void;
  onBack?: () => void;
  footer?: ReactNode;
  children: ReactNode;
  wide?: boolean;
  /** Something is under way that closing would lose. */
  locked?: boolean;
}) {
  const titleId = useId();
  const [mounted, setMounted] = useState(false);
  // What opened it, for the way back (read as it is first drawn: by the time it has the focus it is too late).
  const [opener] = useState(() => (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement ? document.activeElement : null));
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = before; };
  }, []);
  const close = () => { if (!locked) onClose(); };
  const panel = useDialogFocusTrap<HTMLElement>(close, opener, mounted);
  if (!mounted) return null;
  return createPortal(
    <div className="fixed inset-0 z-[60] flex justify-end bg-black/40" onClick={close}>
      <aside ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onClick={(e) => e.stopPropagation()}
        className={`flex h-full w-full flex-col bg-app-surface shadow-2xl outline-none ${wide ? 'sm:max-w-2xl' : 'sm:max-w-md'}`}>
        <header className="flex shrink-0 items-center gap-2 border-b border-app-border-subtle px-4 py-3 sm:px-5">
          {onBack && (
            <button type="button" aria-label="Back" onClick={onBack} disabled={locked} className="-ml-1 rounded-lg p-2 text-app-text-secondary hover:bg-app-hover disabled:opacity-40"><ArrowLeft className="h-5 w-5" aria-hidden /></button>
          )}
          <h2 id={titleId} className="min-w-0 flex-1 truncate text-base font-semibold text-app-text">{title}</h2>
          <button type="button" aria-label="Close" onClick={close} disabled={locked} className="rounded-lg p-2 text-app-text-secondary hover:bg-app-hover disabled:opacity-40"><X className="h-5 w-5" aria-hidden /></button>
        </header>
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">{children}</div>
        {footer && <footer className="shrink-0 border-t border-app-border-subtle p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-5">{footer}</footer>}
      </aside>
    </div>,
    document.body,
  );
}
