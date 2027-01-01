'use client';

import { useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { giftCards } from '@pantopus/api';
import { MY_GIFT_CARDS_KEY } from '@/components/loyalty/useRewards';
import { apiError } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';

/** Adding a gift card with the code from its email. */
export default function ClaimGiftCard() {
  const id = useId();
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  return (
    <form className="rounded-xl border border-app-border bg-app-surface p-4" data-testid="claim-gift-card" onSubmit={async (event) => {
      event.preventDefault();
      if (!code.trim() || busy) return;
      setBusy(true);
      setProblem('');
      try {
        const { gift_card: card, already_claimed: already } = await giftCards.claimGiftCard(code.trim());
        setCode('');
        toast.success(already ? 'You already have this gift card.' : `Added: ${card.balance_text} for ${card.business.name}.`);
        await queryClient.invalidateQueries({ queryKey: MY_GIFT_CARDS_KEY });
      } catch (error) {
        setProblem(apiError(error).message);
      } finally {
        setBusy(false);
      }
    }}>
      <label htmlFor={id} className="mb-1 block text-sm font-semibold text-app-text">Add a gift card</label>
      <div className="flex gap-2">
        <input id={id} value={code} disabled={busy} onChange={(event) => { setCode(event.target.value); setProblem(''); }} autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={40}
          placeholder="PNT-7K2M-9QX4-B6TR" aria-describedby={problem ? `${id}-problem` : undefined}
          className="h-11 min-w-0 flex-1 rounded-lg border border-app-border bg-app-surface px-3 text-base uppercase text-app-text placeholder:normal-case sm:text-sm" />
        <button type="submit" disabled={busy || !code.trim()} className="h-11 shrink-0 rounded-lg bg-violet-600 px-5 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">{busy ? 'Adding…' : 'Add'}</button>
      </div>
      {problem ? <p id={`${id}-problem`} role="alert" className="mt-1.5 text-sm text-red-600">{problem}</p>
        : <p className="mt-1.5 text-xs text-app-text-secondary">The code is in the email it came with.</p>}
    </form>
  );
}
