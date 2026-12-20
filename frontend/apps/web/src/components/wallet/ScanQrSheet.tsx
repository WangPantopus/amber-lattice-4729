'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { QrCode, X } from 'lucide-react';

// "Scan QR" on Pay & Wallet, web (navigation simplification, lead's answer to Q1): a computer has no camera scanner here,
// and a counter or coupon QR is a Pantopus link that a phone's own camera opens. So this says how, and opens a pasted
// link when it is a Pantopus one (this site or pantopus.com). No camera, no new server call.

const PANTOPUS_HOST = /(^|\.)pantopus\.com$/i;

/** The in-app path a pasted value names, or null when it isn't a Pantopus link. */
export function pantopusPath(value: string, origin: string): string | null {
  const text = value.trim();
  if (!text || /[\s\\\u0000-\u001f\u007f]/.test(text)) return null;
  let url: URL;
  try {
    url = new URL(text.startsWith('/') && !text.startsWith('//') ? text : /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`, origin);
  } catch {
    return null;
  }
  const own = url.origin === origin || ((url.protocol === 'https:' || url.protocol === 'http:') && PANTOPUS_HOST.test(url.hostname));
  if (!own) return null;
  const path = `${url.pathname}${url.search}${url.hash}`;
  return path.startsWith('/') && !path.startsWith('//') ? path : null;
}

export default function ScanQrSheet({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [link, setLink] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const open = () => {
    const path = pantopusPath(link, window.location.origin);
    if (!path) { setProblem('That isn’t a Pantopus link'); input.current?.focus(); return; }
    onClose();
    router.push(path);
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label="Scan QR" data-testid="scan-qr-sheet">
      <button type="button" aria-label="Close" className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative w-full max-w-md rounded-t-3xl border border-app-border bg-app-surface p-5 shadow-2xl sm:rounded-3xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" aria-hidden>
            <QrCode className="h-6 w-6" />
          </span>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-app-text-muted hover:bg-app-hover hover:text-app-text"><X className="h-5 w-5" /></button>
        </div>
        <h2 className="text-base font-semibold text-app-text">Scan QR</h2>
        <p className="mt-1 text-sm text-app-text-secondary">
          Point your phone’s camera at a Pantopus counter or coupon QR: it opens the payment page in Pantopus.
        </p>
        <form className="mt-5" onSubmit={(e) => { e.preventDefault(); open(); }}>
          <label htmlFor="scan-qr-link" className="text-sm font-semibold text-app-text">Have the link? Paste it</label>
          <div className="mt-2 flex gap-2">
            <input
              ref={input}
              id="scan-qr-link"
              value={link}
              onChange={(e) => { setLink(e.target.value); setProblem(null); }}
              placeholder="https://pantopus.com/pay/…"
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? 'scan-qr-problem' : undefined}
              className="min-w-0 flex-1 rounded-xl border border-app-border bg-app-surface-muted px-3 py-2 text-sm text-app-text placeholder:text-app-text-muted focus:border-emerald-500 focus:outline-none"
            />
            <button type="submit" disabled={!link.trim()} className="shrink-0 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50">Open</button>
          </div>
          {problem && <p id="scan-qr-problem" role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">{problem}</p>}
        </form>
      </div>
    </div>
  );
}
