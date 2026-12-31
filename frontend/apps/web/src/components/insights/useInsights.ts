'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { insights } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';

type Action = insights.InsightAction;

export const insightsKey = (path: string) => ['insights', path] as const;

/** One page of the person's own insights. The one shown stays while another period loads, or when it can't be read again. */
export function useInsightPage(path: string) {
  return useQuery({
    queryKey: insightsKey(path),
    queryFn: () => api.insights.getInsights(path),
    placeholderData: keepPreviousData,
    // Always read again on a visit: a number here is compared with what the person just did.
    staleTime: 0,
    retry: (count, error) => count < 1 && ![400, 404].includes((error as { statusCode?: number })?.statusCode ?? 0),
  });
}

/** Where a button opens, or null for one that does its work in place. */
function addressOf(action: Action): string | null {
  const id = action.id ? encodeURIComponent(action.id) : '';
  switch (action.kind) {
    case 'insights': return action.path ? `/app/insights/${action.path}` : null;
    case 'home_money': return `/app/place/money${id ? `?home=${id}` : ''}`;
    case 'find_order': return '/app/discover';
    case 'payouts': return '/app/settings/payments?tab=payouts';
    case 'edit_post': return `/app/feed/post/${id}`;
    case 'open_plan': return `/app/plans/${id}`;
    case 'plan_again': return `/app/plans/new?again=${id}${action.about === 'same_people' ? '&samePeople=1' : ''}`;
    case 'edit_listing': return `/app/marketplace/${id}/edit`;
    case 'new_listing': return '/app/marketplace?create=true';
    case 'see_offers': return action.about === 'task' ? `/app/gigs/${id}` : `/app/listing-offers?listingId=${id}`;
    case 'edit_task': return id ? `/app/gigs/new?editGigId=${id}&quiet=1` : null;
    case 'new_task': return '/app/gigs-v2/new';
    case 'find_tasks': return `/app/gigs${action.category ? `?category=${encodeURIComponent(action.category)}` : ''}`;
    default: return null;
  }
}
const IN_PLACE = new Set(['came', 'came_other', 'came_skip', 'mark_solved']);
const knows = (action: Action) => IN_PLACE.has(action.kind) || addressOf(action) !== null;

/** What the buttons of one page do: open something, or the one thing they say, after which the page is as the server now has it. */
export function useInsightControls(path: string) {
  const router = useRouter();
  const client = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const onAction = useCallback(async (action: Action) => {
    const address = addressOf(action);
    if (address) { router.push(address); return; }
    if (!IN_PLACE.has(action.kind) || !action.id) return;
    setBusy(action.kind);
    try {
      if (action.kind === 'mark_solved') {
        await api.posts.resolveQuestion(action.id);
        await client.invalidateQueries({ queryKey: insightsKey(path) });
        toast.success('Marked solved.');
      } else {
        client.setQueryData(insightsKey(path), await api.insights.sayWhoCame(action.id, action.kind === 'came' ? action.count ?? 0 : null));
      }
    } catch (error) {
      toast.error((error as Error)?.message || "That didn't work. Please try again.");
    } finally {
      setBusy(null);
    }
  }, [client, path, router]);
  return { onAction, busy, knows };
}
