'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { apiError } from '@/components/money/money';

/**
 * Pause or resume what Pantopus does for this business by itself, for its whole team. Not anybody's own "Pause all". The server
 * writes the words (services/ai/businessPause.js), says who may, and answers how it is now, also when a colleague was first.
 */
export default function AssistantPauseSetting({ businessId }: { businessId: string }) {
  const cache = useQueryClient();
  const key = ['business-assistant-pause', businessId];
  const { data, error, refetch, isFetching } = useQuery({ queryKey: key, queryFn: () => api.businesses.getAssistantPause(businessId), retry: 1 });
  const save = useMutation({
    mutationFn: (paused: boolean) => api.businesses.setAssistantPause(businessId, paused),
    onSuccess: (now) => { cache.setQueryData(key, now); toast.success(now.paused ? 'Pantopus’s help is paused' : 'Pantopus’s help is on again'); },
    onError: (err) => { toast.error(apiError(err).message || 'Couldn’t save that. Please try again.'); void refetch(); },
  });
  const button = 'min-h-[44px] shrink-0 rounded-lg border border-app-strong px-4 text-sm font-semibold text-app hover:bg-surface-raised disabled:opacity-60';
  const pause = async () => {
    if (data && await confirmStore.open({ title: data.question.title, description: data.question.text, confirmLabel: 'Pause all', cancelLabel: 'Not now' })) save.mutate(true);
  };
  if (!data && (!error || apiError(error).status === 403)) return null;
  return (
    <section className="rounded-xl border border-app bg-surface p-5" aria-label="Help from Pantopus" data-testid="assistant-pause">
      <div className="flex flex-wrap items-center justify-between gap-3 sm:flex-nowrap">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-app">Help from Pantopus</h3>
          <p className="mt-1 text-sm text-app-secondary" role="status">{data ? data.paused?.line ?? data.line : 'Couldn’t load this right now.'}</p>
        </div>
        {!data
          ? <button type="button" className={button} disabled={isFetching} onClick={() => void refetch()}>Try again</button>
          : data.paused
            ? <button type="button" className={button} disabled={save.isPending} onClick={() => save.mutate(false)} data-testid="assistant-resume">{save.isPending ? 'Resuming…' : 'Resume'}</button>
            : <button type="button" className={button} disabled={save.isPending} onClick={() => void pause()} data-testid="assistant-pause-all">{save.isPending ? 'Pausing…' : 'Pause all'}</button>}
      </div>
    </section>
  );
}
