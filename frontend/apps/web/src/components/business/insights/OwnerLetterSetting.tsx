'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';

type Choice = Awaited<ReturnType<typeof api.businesses.getOwnerLetter>>['owner_letter'];
const CHOICES: Array<{ key: Choice; label: string; line: string }> = [
  { key: 'weekly', label: 'Weekly', line: 'On Mondays, about the week before' },
  { key: 'monthly', label: 'Monthly', line: 'On the first, about the month before' },
  { key: 'off', label: 'Off', line: 'No letter. Insights is always there' },
];

/**
 * How often Pantopus's letter about the business comes to its owner's Mail. It shows only to the owner it comes to; nothing
 * shows while it can't be read, since nothing else on this page waits for it.
 */
export default function OwnerLetterSetting({ businessId }: { businessId: string }) {
  const cache = useQueryClient();
  const key = ['business-owner-letter', businessId];
  const { data } = useQuery({ queryKey: key, queryFn: () => api.businesses.getOwnerLetter(businessId), retry: 1 });
  const save = useMutation({
    mutationFn: (choice: Choice) => api.businesses.setOwnerLetter(businessId, choice),
    onSuccess: (now) => { cache.setQueryData(key, now); toast.success(now.owner_letter === 'off' ? 'The letter is off' : `The letter comes ${now.owner_letter === 'monthly' ? 'once a month' : 'on Mondays'}`); },
    onError: () => toast.error('Couldn’t save that. Please try again.'),
  });
  if (!data?.yours) return null;
  const chosen = save.isPending ? save.variables : data.owner_letter;
  return (
    <fieldset className="rounded-xl border border-app bg-surface p-5" disabled={save.isPending} data-testid="owner-letter">
      <legend className="float-left mb-1 w-full text-sm font-semibold text-app">Your letter about the business</legend>
      <p className="clear-both text-sm text-app-secondary">Sales, your best seller, new customers and one thing to try, in your Mail. Only you get it.</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        {CHOICES.map((c) => (
          <label key={c.key} className={`flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-lg border p-3 ${chosen === c.key ? 'border-violet-600 bg-app-business-bg' : 'border-app-strong hover:bg-surface-raised'}`}>
            <input type="radio" name="owner-letter" value={c.key} checked={chosen === c.key} onChange={() => save.mutate(c.key)} className="mt-0.5 h-4 w-4 accent-violet-600" />
            <span className="text-sm font-semibold text-app">{c.label}<span className="block text-[13px] font-normal text-app-secondary">{c.line}</span></span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
