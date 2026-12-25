'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

/** One thing the + menu offers. */
export interface ChatAttachEntry {
  key: string;
  icon: ReactNode;
  label: string;
  /** A second line under it. */
  hint?: string;
  /** The icon's tile; a business's own entries (violet) by default. */
  color?: string;
  onSelect: () => void;
}

export default function ChatAttachmentMenu({ entries, disabled = false }: { entries: ChatAttachEntry[]; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false);
    };
    const keyHandler = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', handler);
    document.addEventListener('keydown', keyHandler);
    return () => {
      document.removeEventListener('mousedown', handler);
      document.removeEventListener('keydown', keyHandler);
    };
  }, [open]);

  return (
    <div className="relative" ref={menuRef}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        disabled={disabled}
        className="w-10 h-10 rounded-full bg-primary-50 text-primary-600 flex items-center justify-center hover:bg-primary-100 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        title="Attach"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <svg className={`w-5 h-5 transition-transform ${open ? 'rotate-45' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
        </svg>
      </button>

      {open && (
        <div className="absolute bottom-full left-0 mb-2 w-64 bg-surface rounded-xl shadow-xl border border-app overflow-hidden z-20 animate-in fade-in slide-in-from-bottom-2 duration-150">
          {entries.map(entry => (
            <button
              key={entry.key}
              data-testid={`chat-attach-${entry.key}`}
              onClick={() => { setOpen(false); entry.onSelect(); }}
              className="w-full flex items-center gap-3 px-4 py-3 hover-bg-app transition-colors text-left"
            >
              <span className={`w-8 h-8 rounded-lg flex items-center justify-center text-sm ${entry.color || 'bg-violet-50 text-violet-700'}`}>{entry.icon}</span>
              <span className="min-w-0"><span className="block text-sm font-medium text-app-text-strong">{entry.label}</span>
                {entry.hint && <span className="block text-xs text-app-text-secondary">{entry.hint}</span>}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
