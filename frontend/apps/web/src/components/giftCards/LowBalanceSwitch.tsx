'use client';

import { useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { giftCards } from '@pantopus/api';
import type { LowBalanceReminder, MyGiftCards } from '@pantopus/api/endpoints/giftCards';
import { MY_GIFT_CARDS_KEY } from '@/components/loyalty/useRewards';
import { apiError } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';

/** "Tell me when a gift card gets low", for all of this person's gift cards. Its words are the server's; it saves at once. */
export default function LowBalanceSwitch({ reminder }: { reminder: LowBalanceReminder }) {
  const id = useId();
  const queryClient = useQueryClient();
  // What was asked for, until the server has answered.
  const [asked, setAsked] = useState<boolean | null>(null);
  const shown = asked ?? reminder.on;
  const change = async () => {
    if (asked !== null) return;
    setAsked(!reminder.on);
    try {
      // A read of the list on its way would bring the old answer back.
      await queryClient.cancelQueries({ queryKey: MY_GIFT_CARDS_KEY });
      const { low_balance } = await giftCards.setLowBalanceReminder(!reminder.on);
      queryClient.setQueryData<MyGiftCards | null>(MY_GIFT_CARDS_KEY, (old) => (old ? { ...old, low_balance } : old));
    } catch (error) {
      toast.error(apiError(error).message);
    } finally {
      setAsked(null);
    }
  };
  return (
    <div className="flex items-start justify-between gap-4 rounded-xl border border-app-border bg-app-surface p-4" data-testid="gift-card-low">
      <div className="min-w-0">
        <p id={id} className="text-sm font-semibold text-app-text">{reminder.title}</p>
        <p id={`${id}-text`} className="mt-1 text-sm text-app-text-secondary">{reminder.text}</p>
      </div>
      <button type="button" role="switch" aria-checked={shown} aria-labelledby={id} aria-describedby={`${id}-text`} disabled={asked !== null} onClick={() => void change()} data-testid="gift-card-low-switch"
        className={`relative mt-0.5 inline-flex h-7 w-12 shrink-0 items-center rounded-full transition before:absolute before:-inset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600 ${shown ? 'bg-violet-600' : 'bg-gray-400 dark:bg-gray-600'}`}>
        <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition ${shown ? 'translate-x-6' : 'translate-x-1'}`} aria-hidden />
      </button>
    </div>
  );
}
