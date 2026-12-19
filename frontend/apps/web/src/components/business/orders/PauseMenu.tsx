'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Pause, Play } from 'lucide-react';
import { storefrontOrders } from '@pantopus/api';
import type { CommerceSettings, PauseLength } from '@pantopus/api/endpoints/storefrontOrders';
import { toast } from '@/components/ui/toast-store';
import { clockTime, orderProblem } from '@/components/storefront/storeWords';

const LENGTHS: { key: PauseLength; label: string }[] = [
  { key: 30, label: '30 minutes' },
  { key: 60, label: '1 hour' },
  { key: 'rest_of_day', label: 'Rest of today' },
];

/** "Pause orders" for a rush: no new ones for a while; what is already in the queue stays. */
export default function PauseMenu({ businessId, settings, onChanged }: { businessId: string; settings: CommerceSettings; onChanged: (settings: CommerceSettings) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key); };
  }, [open]);

  const pause = async (length: PauseLength) => {
    setOpen(false);
    setBusy(true);
    try {
      const { commerce_settings: now } = await storefrontOrders.updateCommerceSettings(businessId, { pause_minutes: length });
      onChanged(now);
      toast.success(now.paused ? `New orders are paused until ${clockTime(now.pause_orders_until) ?? 'you turn them on again'}.` : 'Taking orders again.');
    } catch (error) {
      toast.error(orderProblem(error).text);
    } finally {
      setBusy(false);
    }
  };
  const button = 'inline-flex h-10 items-center gap-1.5 rounded-lg border border-app-border-strong px-3 text-sm font-medium text-app-text hover:bg-app-hover disabled:opacity-50';
  if (settings.paused) return <button type="button" disabled={busy} onClick={() => void pause(0)} className={button} data-testid="resume-orders"><Play className="h-4 w-4" aria-hidden /> Take orders again</button>;
  return (
    <div ref={box} className="relative">
      <button type="button" disabled={busy} onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} className={button} data-testid="pause-orders">
        <Pause className="h-4 w-4" aria-hidden /> Pause orders <ChevronDown className="h-4 w-4" aria-hidden />
      </button>
      {open && (
        <div role="menu" aria-label="Pause orders for" className="absolute right-0 z-20 mt-1 w-48 rounded-xl border border-app-border bg-app-surface p-1 shadow-lg">
          {LENGTHS.map((row) => <button key={String(row.key)} type="button" role="menuitem" onClick={() => void pause(row.key)} className="block h-10 w-full rounded-lg px-3 text-left text-sm text-app-text hover:bg-app-hover">{row.label}</button>)}
        </div>
      )}
    </div>
  );
}
