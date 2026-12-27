'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Bookmark } from 'lucide-react';
import { saved as savedApi } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { savedChanged, savedToast } from './saved';

/** Save on a plan's page: keeps the plan in Saved without asking to join it. */
export default function SavePlanButton({ planId, saved }: { planId: string; saved: boolean }) {
  const router = useRouter();
  const client = useQueryClient();
  // The person's own last answer, over what the page was read with.
  const [mine, setMine] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const on = mine ?? saved;
  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    setMine(!on);
    try {
      if (on) await savedApi.remove('plan', planId);
      else await savedApi.savePlan(planId);
      savedToast(!on, (path) => router.push(path), 'plans');
      savedChanged(client);
    } catch {
      setMine(on);
      toast.error(on ? 'Couldn’t take it off Saved. Try again.' : 'Couldn’t save this plan. Try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" onClick={() => void toggle()} aria-pressed={on} data-testid="plan-save"
      className={`inline-flex min-h-[2.75rem] items-center gap-1.5 rounded-xl border px-4 text-sm font-semibold transition ${on
        ? 'border-primary-200 bg-primary-50 text-primary-700 dark:border-primary-800 dark:bg-primary-900/30 dark:text-primary-200' : 'border-app bg-surface text-app-strong hover-bg-app'}`}>
      <Bookmark className={`h-4 w-4 ${on ? 'fill-current' : ''}`} aria-hidden="true" />
      {on ? 'Saved' : 'Save'}
    </button>
  );
}
