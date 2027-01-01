'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Search } from 'lucide-react';
import * as api from '@pantopus/api';
import { apiError, requestId } from '@/components/money/money';
import { askingAdult } from '@/lib/askingAdult';
import { dispatchKeys, dispatchPath, useDispatchOn } from '@/lib/dispatch';
import { CARD, FIELD, PRIMARY } from './itemParts';

/**
 * "Looking for something?" (2C.13): the person's own words ("a jogging stroller under $120", "borrow a ladder"); the
 * server reads price, free, borrow or rent from them. The next page shows what matches nearby, privately, or one calm
 * sentence and a quiet heads-up when one comes up: never an empty list.
 */
export default function FindItem() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const on = useDispatchOn();
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const sent = useRef<{ text: string; id: string } | null>(null);
  const submit = async () => {
    const text = prompt.trim();
    if (text.length < 2 || busy) return;
    if (!sent.current || sent.current.text !== text) sent.current = { text, id: requestId() };
    const { id } = sent.current;
    setBusy(true);
    setProblem(null);
    try {
      const answer = await askingAdult(() => api.dispatchGoods.createWant({ prompt: text, client_request_id: id }));
      queryClient.setQueryData(dispatchKeys.one(answer.dispatch.id), answer);
      router.push(dispatchPath(answer.dispatch.id));
    } catch (error) {
      setProblem(apiError(error).message);
      setBusy(false);
    }
  };
  if (!on) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <p className="text-sm text-app-text-secondary">This isn’t available.</p>
        <Link href="/app/today" className="mt-4 inline-block text-sm font-semibold text-primary-600 hover:underline">Go to Today</Link>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-2xl px-4 py-6" data-testid="find.page">
      <div className="mb-4 flex items-center gap-3">
        <button aria-label="Back" onClick={() => router.back()} className="rounded-lg p-1.5 transition hover:bg-app-hover"><ArrowLeft className="h-5 w-5 text-app-text" /></button>
        <h1 className="text-xl font-bold text-app-text">Looking for something?</h1>
      </div>
      <form className={CARD} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label htmlFor="find-input" className="mb-1 block text-sm font-semibold text-app-text">What are you looking for?</label>
        <input id="find-input" data-testid="find.input" value={prompt} maxLength={200} onChange={(e) => { setPrompt(e.target.value); setProblem(null); }}
          placeholder="A jogging stroller under $120, or to borrow a ladder" className={FIELD} />
        <p className="mt-2 text-xs text-app-text-secondary">Only things people near you have put up are shown, and nobody sees who is looking.</p>
        {problem ? <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">{problem}</p> : null}
        <button type="submit" data-testid="find.submit" disabled={busy || prompt.trim().length < 2} className={`${PRIMARY} mt-3 inline-flex w-full items-center justify-center gap-1.5 sm:w-auto`}>
          <Search aria-hidden className="h-4 w-4" />{busy ? 'Looking…' : 'Look nearby'}
        </button>
      </form>
    </div>
  );
}
