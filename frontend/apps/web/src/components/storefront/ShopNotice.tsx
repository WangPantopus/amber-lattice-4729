'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { Info, X } from 'lucide-react';

/** One line over a business's page that stays until it is closed: why what a link asked for isn't here, or what couldn't be loaded. */
export default function ShopNotice({ children, action, onClose, testId }: {
  children: ReactNode;
  action?: { label: string; onClick: () => void };
  onClose?: () => void;
  testId: string;
}) {
  // The page may already have moved to its menu: this is what they came for, so it comes into view.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollIntoView({ block: 'center' }); }, []);
  return (
    <div ref={box} className="mx-auto max-w-[1152px] px-4 pt-3 sm:px-8">
      <div role="status" data-testid={testId} className="flex items-start gap-3 rounded-xl border border-violet-200 bg-violet-50 p-3 text-sm text-app-text">
        <Info className="mt-0.5 h-5 w-5 shrink-0 text-violet-700" aria-hidden />
        <p className="min-w-0 flex-1">
          {children}
          {action && <> <button type="button" onClick={action.onClick} className="font-semibold text-violet-700 underline">{action.label}</button></>}
        </p>
        {onClose && <button type="button" aria-label="Close" onClick={onClose} className="-m-1.5 shrink-0 rounded-lg p-2 text-app-text-secondary hover:bg-app-hover"><X className="h-4 w-4" aria-hidden /></button>}
      </div>
    </div>
  );
}
