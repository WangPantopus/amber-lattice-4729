'use client';

import { useId, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { launchFeatures } from '@/lib/featureFlags';
import { businessAccessQuery } from '../useBusinessData';
import { ROLE_PERMISSION_GROUPS, ROLE_PERMISSIONS } from './rolePermissions';

/**
 * What one person on the team may do, switch by switch, over what their role gives (as the phones' Manage permissions).
 * A switch saves as it is pressed. It goes by the seat: who holds it is never shown here.
 */
export default function SeatPermissions({ businessId, seatId, seatName, plansBusiness }: {
  businessId: string;
  seatId: string;
  seatName: string;
  plansBusiness: boolean;
}) {
  const headingId = useId();
  const queryClient = useQueryClient();
  const key = ['business-seat-permissions', businessId, seatId] as const;
  const read = useQuery({ queryKey: key, queryFn: () => api.businessSeats.getSeatPermissions(businessId, seatId), staleTime: 0, retry: false });
  const me = useQuery(businessAccessQuery(businessId)).data;
  const [busy, setBusy] = useState<string | null>(null);
  const held = new Set(read.data?.permissions || []);

  const toggle = async (permission: string, allowed: boolean) => {
    if (busy) return;
    setBusy(permission);
    try {
      await api.businessSeats.setSeatPermission(businessId, seatId, { permission, allowed });
    } catch (e: unknown) {
      toast.error(e instanceof Error && e.message ? e.message : 'That didn’t go through. Please try again.');
    } finally {
      // Read again rather than guessed, after a failure too: some permissions follow others (answering messages follows
      // running tasks), and a lost answer may have been saved.
      await queryClient.invalidateQueries({ queryKey: key });
      setBusy(null);
    }
  };

  const shown = ROLE_PERMISSIONS.filter((p) => (p.needs !== 'plans_business' || plansBusiness)
    && (p.needs !== 'public_scheduling' || launchFeatures.publicScheduling)
    // The server lists every permission it has for whoever holds them all; one without orders refuses this one.
    && (p.needs !== 'orders' || me?.permissions.includes(p.key) || held.has(p.key)));

  return (
    <section aria-labelledby={headingId} data-testid="seat-permissions">
      <h4 id={headingId} className="text-sm font-medium text-app-strong">What {seatName} can do</h4>
      <p className="mt-0.5 mb-2 text-xs text-app-secondary">These change this person only, and save right away.</p>
      {read.isPending ? (
        <div className="space-y-2" role="status" aria-label="Loading permissions">
          {[0, 1, 2, 3].map((i) => <div key={i} className="h-8 animate-pulse rounded-lg bg-surface-muted" />)}
        </div>
      ) : read.isError && !read.data ? (
        <div role="alert" className="text-sm text-app-secondary">
          We couldn&apos;t load these. <button type="button" onClick={() => void read.refetch()} className="font-medium text-violet-600 hover:underline">Try again</button>
        </div>
      ) : (
        <div className="space-y-4">
          {ROLE_PERMISSION_GROUPS.map((group) => {
            const rows = shown.filter((p) => p.group === group);
            if (rows.length === 0) return null;
            return (
              <div key={group}>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-app-secondary mb-1">{group}</p>
                <ul className="rounded-lg border border-app divide-y divide-app">
                  {rows.map((p) => {
                    const on = held.has(p.key);
                    // Nobody can give what they don't have (the server refuses it too); taking away is fine.
                    const locked = !on && !(me?.isOwner || me?.permissions.includes(p.key));
                    return (
                      <li key={p.key} className="flex items-center justify-between gap-3 px-3 py-2">
                        <span className="text-sm text-app">{p.label}</span>
                        <button type="button" role="switch" aria-checked={on} aria-label={p.label} disabled={busy !== null || locked}
                          title={locked ? 'You don’t have this permission yourself' : undefined}
                          onClick={() => void toggle(p.key, !on)}
                          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-2 ${
                            on ? 'bg-violet-600' : 'bg-gray-300 dark:bg-gray-600'} ${busy === p.key ? 'opacity-60' : ''} ${locked ? 'cursor-not-allowed opacity-40' : ''}`}>
                          <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : ''}`} aria-hidden />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
