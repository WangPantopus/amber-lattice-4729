'use client';

import { useState } from 'react';
import { Camera } from 'lucide-react';
import { orderProblem } from '@/components/storefront/storeWords';
import { SOFT_BUTTON } from '@/components/takenCareOf/parts';

/** The photo of what came back. Its link ends after ten minutes, so it is asked for when it is opened and never kept. */
export default function ReturnPhoto({ label, load }: { label: string; load: () => Promise<{ photo_url: string }> }) {
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const open = async () => {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      setUrl((await load()).photo_url);
    } catch (error) {
      setProblem(orderProblem(error).text);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-3">
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- a private link that ends
        <img src={url} alt={label} onError={() => { setUrl(null); setProblem('The photo didn’t load. Open it again.'); }} className="max-h-80 w-auto max-w-full rounded-xl" data-testid="return-photo" />
      ) : <button type="button" disabled={busy} onClick={() => void open()} className={`${SOFT_BUTTON} gap-2`} data-testid="return-photo-open"><Camera className="h-4 w-4" aria-hidden /> {busy ? 'Opening…' : label}</button>}
      {problem ? <p role="alert" className="mt-2 text-sm text-app-text">{problem}</p> : null}
    </div>
  );
}
