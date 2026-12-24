'use client';

import { Send } from 'lucide-react';
import { shareStore, type SharedThing } from './share-store';

/** "Share" on a screen that had none: opens the one share dialog. */
export default function ShareButton({ className = '', ...thing }: SharedThing & { className?: string }) {
  return (
    <button type="button" data-testid="share-thing" onClick={() => shareStore.open(thing)}
      className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-full border border-app-border-strong px-4 text-sm font-semibold text-app-text-strong hover:bg-app-hover ${className}`}>
      <Send className="h-4 w-4" aria-hidden /> Share
    </button>
  );
}
