'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Lock, MapPin, Package } from 'lucide-react';
import * as api from '@pantopus/api';
import type { dispatch } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { apiError } from '@/components/money/money';
import { dispatchKeys, windowText } from '@/lib/dispatch';

/**
 * A helper collecting a thing for someone (2C.14 chained pickup): what to collect and when; the address and note only
 * when the server opens them (the item's own rule, while the run is on); "Collected" locks the address for everyone.
 * Never the price, an offer or anyone's name. Drawn only on a favor the helper took that is a pickup run.
 */
export default function RunnerPickup({ value }: { value: dispatch.DispatchDTO }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const read = useQuery({
    queryKey: ['dispatch', 'goods', 'pickup-run', value.id],
    queryFn: () => api.dispatchGoods.getRunnerPickup(value.id),
    enabled: value.viewer_role === 'fulfiller' && value.route_mode === 'favor',
    staleTime: 0,
    retry: false,
  });
  const pickup = read.data?.pickup ?? null;
  if (!pickup) return null;
  const title = pickup.scope?.item_specs?.title || 'The item';
  const photo = pickup.scope?.item_specs?.photos?.[0]?.url ?? null;
  const address = pickup.address?.line1 ? [pickup.address.line1, pickup.address.line2, pickup.address.city].filter(Boolean).join(', ') : null;
  const collected = async () => {
    setBusy(true);
    try {
      const answer = await api.dispatchGoods.markCollected(pickup.run_id || value.id);
      queryClient.setQueryData(['dispatch', 'goods', 'pickup-run', value.id], answer);
      void queryClient.invalidateQueries({ queryKey: dispatchKeys.one(value.id) });
      toast.success('Collected. Take it to them and mark the job done.');
    } catch (error) {
      toast.error(apiError(error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section data-testid="runner.pickup" className="rounded-2xl border border-app bg-surface p-5 dark:bg-surface-dark">
      <h2 className="flex items-center gap-2 text-[15px] font-bold text-app-text"><Package aria-hidden className="h-4 w-4 text-primary-600" />{`Collect: ${title}`}</h2>
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photo} alt="" className="mt-3 h-28 w-28 rounded-xl object-cover" />
      ) : null}
      <ul className="mt-3 space-y-2 text-[15px] text-app-text">
        {windowText(pickup.pickup?.window) ? <li>{`Pickup ${windowText(pickup.pickup?.window)}`}</li> : null}
        {address ? <li data-testid="runner.address" className="flex items-start gap-2"><MapPin aria-hidden className="mt-1 h-4 w-4 shrink-0 text-app-text-secondary" />{address}</li> : null}
        {pickup.access?.instructions ? <li className="flex items-start gap-2"><KeyRound aria-hidden className="mt-1 h-4 w-4 shrink-0 text-app-text-secondary" />{pickup.access.instructions}</li> : null}
      </ul>
      {!address && !pickup.pickup?.handoff_recorded ? (
        <p className="mt-2 flex items-start gap-1.5 text-xs text-app-text-secondary"><Lock aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />The address shows closer to the pickup time.</p>
      ) : null}
      {pickup.actions?.collected ? (
        <button type="button" data-testid="runner.collected" disabled={busy} onClick={() => void collected()}
          className="mt-4 min-h-[44px] w-full rounded-xl bg-primary-600 px-4 text-[15px] font-semibold text-white hover:bg-primary-700 disabled:opacity-60">
          {busy ? 'Saving…' : 'Collected'}
        </button>
      ) : null}
    </section>
  );
}
