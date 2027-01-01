'use client';

import { ArrowDown } from 'lucide-react';
import { QUIET_BUTTON } from '@/components/takenCareOf/parts';

/** On a narrow page the bid comes after everything about the task: the way straight to it. */
export default function ToYourBid() {
  const go = () => {
    const bid = document.getElementById('your-bid');
    bid?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    bid?.focus({ preventScroll: true });
  };
  return <button type="button" onClick={go} className={`mt-3 gap-2 lg:hidden ${QUIET_BUTTON}`} data-testid="toYourBid">Your bid<ArrowDown aria-hidden className="h-4 w-4" /></button>;
}
