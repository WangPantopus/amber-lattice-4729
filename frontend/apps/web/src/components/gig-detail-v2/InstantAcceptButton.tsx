'use client';

import { useState } from 'react';
import * as api from '@pantopus/api';
import { askingAdult } from '@/lib/askingAdult';
import { toast } from '@/components/ui/toast-store';
import { money } from '@/components/gigs/priceWords';

interface InstantAcceptButtonProps {
  gigId: string;
  price?: number;
  onAccepted: () => void;
}

export default function InstantAcceptButton({ gigId, price = 0, onAccepted }: InstantAcceptButtonProps) {
  const [state, setState] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState('');
  const [yours, setYours] = useState("It's yours.");

  const handlePress = async () => {
    if (state === 'loading' || state === 'success') return;
    setState('loading');
    setErrorMsg('');
    try {
      const resp = await askingAdult(() => api.gigs.instantAccept(gigId));
      const words = !resp.requiresPaymentSetup
        ? `It's yours.${price > 0 ? ` ${money(price)} is held for you.` : ''}`
        : "It's yours, but don't set off yet: the payment isn't held. We've asked them to fix it.";
      setYours(words);
      setState('success');
      if (resp.requiresPaymentSetup) toast.warning(words, 8000);
      else toast.success(words);
      setTimeout(onAccepted, 800);
    } catch (err: any) {
      // The API client reports the HTTP status as `statusCode`.
      const status = err?.statusCode || err?.status || err?.response?.status;
      const message = err?.message || (status === 409
        ? 'This task is no longer available. Refresh and try again.'
        : 'Something went wrong. Please try again.');
      setErrorMsg(message);
      if (status === 409) toast.warning(message);
      else toast.error(message);
      setState('error');
    }
  };

  if (state === 'success') {
    return (
      <div className="bg-green-700 text-white text-center py-4 rounded-xl font-bold text-lg animate-pulse">
        &#10003; {yours}
      </div>
    );
  }

  return (
    <div>
      <button
        onClick={handlePress}
        disabled={state === 'loading'}
        className="w-full bg-green-700 text-white py-4 rounded-xl font-bold text-lg hover:bg-green-800 disabled:opacity-60 transition"
      >
        {state === 'loading' ? (
          <span className="flex items-center justify-center gap-2">
            <span className="animate-spin h-5 w-5 border-2 border-white border-t-transparent rounded-full" />
            Accepting&hellip;
          </span>
        ) : (
          price > 0 ? `Accept for ${money(price)}` : 'I Can Help! \uD83E\uDD1D'
        )}
      </button>
      {errorMsg && <p className="text-red-600 text-sm text-center mt-2">{errorMsg}</p>}
    </div>
  );
}
