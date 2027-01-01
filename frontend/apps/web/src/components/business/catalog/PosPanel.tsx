'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { posSync } from '@pantopus/api';
import type { PosConnection } from '@pantopus/api/endpoints/posSync';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { plural } from '@/components/business/insights/insightsFormat';
import { apiError } from '@/components/money/money';
import { posKey, registersRead } from './posCache';

const DETAIL: Record<string, string> = {
  square: 'Items, prices and stock from Square, kept in step.',
  shopify: 'Products, prices and stock from your Shopify store, kept in step.',
  stripe_products: 'The products you already have in Stripe, in one tap.',
};
// What the provider's page came back with (addendum S2).
const RETURN_TEXT: Record<string, string> = {
  POS_CONNECT_CANCELLED: 'Nothing was connected. You can try again whenever you like.',
  POS_STATE_EXPIRED: 'That took longer than ten minutes. Please connect again.',
  POS_ACCOUNT_IN_USE: 'That account is already connected to another business on Pantopus.',
  POS_NOT_CONFIGURED: 'This one is coming soon.',
  POS_UPSTREAM_UNAVAILABLE: 'It isn’t answering right now. Please try again in a few minutes.',
};

/** "Synced 5 min ago" */
function when(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(minutes)) return null;
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${plural(Math.round(minutes / 60), 'hour', 'hours')} ago`;
  return `on ${new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
}

export interface PosReturn { provider: string; ok: boolean; code: string | null; ticket: string | null }

/** Square, Shopify and Stripe Products: connect one, see what came in, choose what stays in step. */
export default function PosPanel({ businessId, canManage, payoutsHref, returned, onSynced }: {
  businessId: string;
  /** catalog.manage: anyone else who edits the catalog can look and sync. */
  canManage: boolean;
  payoutsHref: string | null;
  /** Back from the provider's own page. */
  returned?: PosReturn | null;
  onSynced: () => void;
}) {
  const queryClient = useQueryClient();
  const list = useQuery({
    ...registersRead(businessId),
    staleTime: 0,
    retry: 1,
    refetchInterval: (query) => (query.state.data?.some((row) => row.last_sync_status === 'syncing') ? 2000 : false),
  });
  const readAgain = useCallback(() => queryClient.invalidateQueries({ queryKey: posKey(businessId) }), [queryClient, businessId]);
  const put = useCallback((connection: PosConnection) => queryClient.setQueryData<PosConnection[]>(posKey(businessId),
    (now) => now?.map((row) => (row.provider === connection.provider ? connection : row))), [queryClient, businessId]);

  // A sync that just ended brought items in: the catalog behind this is read again.
  const syncing = list.data?.some((row) => row.last_sync_status === 'syncing') ?? false;
  const wasSyncing = useRef(false);
  useEffect(() => {
    if (wasSyncing.current && !syncing) onSynced();
    wasSyncing.current = syncing;
  }, [syncing, onSynced]);

  // The last step of connecting: whoever started it hands in the ticket the provider's page came back with, once.
  const finished = useRef(false);
  const [finishing, setFinishing] = useState(Boolean(returned?.ok && returned.ticket));
  // Why it didn't connect stays on the panel: somebody just back from another site would miss it in passing.
  const [problem, setProblem] = useState('');
  useEffect(() => {
    if (!returned || finished.current) return;
    finished.current = true;
    if (!returned.ok || !returned.ticket) {
      setFinishing(false);
      setProblem(RETURN_TEXT[returned.code ?? ''] ?? 'That didn’t connect. Please try again.');
      return;
    }
    posSync.finishConnect(businessId, returned.provider, returned.ticket).then(({ connection }) => {
      put(connection);
      toast.success(`${connection.label} is connected. Bringing your items in…`);
    }, (error) => setProblem(apiError(error).message)).finally(() => { setFinishing(false); void readAgain(); });
  }, [returned, businessId, put, readAgain]);

  if (finishing) return <p role="status" className="py-12 text-center text-sm text-app-text-secondary">Finishing the connection…</p>;
  if (list.isPending) return <div className="space-y-3" aria-label="Loading">{[0, 1, 2].map((n) => <div key={n} className="h-24 animate-pulse rounded-2xl bg-app-surface-sunken" />)}</div>;
  if (!list.data) return <p role="alert" className="text-sm text-app-text-secondary">{apiError(list.error).message} <button type="button" onClick={() => void list.refetch()} className="font-semibold underline">Try again</button></p>;
  return (
    <div className="space-y-3" data-testid="pos-panel">
      {problem && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-app-text" data-testid="pos-return-problem">{problem}</p>}
      {!canManage && <p className="text-sm text-app-text-secondary">Your role can sync. Ask the owner or an admin to connect a register.</p>}
      {list.data.map((row) => <Provider key={row.provider} businessId={businessId} row={row} canManage={canManage} payoutsHref={payoutsHref} onChanged={put} onStale={() => void readAgain()} onSynced={onSynced} />)}
    </div>
  );
}

function Provider({ businessId, row, canManage, payoutsHref, onChanged, onStale, onSynced }: {
  businessId: string;
  row: PosConnection;
  canManage: boolean;
  payoutsHref: string | null;
  onChanged: (connection: PosConnection) => void;
  onStale: () => void;
  onSynced: () => void;
}) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [shop, setShop] = useState('');
  const [problem, setProblem] = useState('');
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setProblem('');
    try { await work(); } catch (error) { setProblem(apiError(error).message); onStale(); } finally { setBusy(false); }
  };
  const connect = () => run(async () => {
    const answer = await posSync.connect(businessId, row.provider, row.needs_shop_domain ? { shop_domain: shop.trim() || row.shop_domain || '' } : {});
    if (answer.authorize_url) {
      // The provider's own page, and nothing else a server could hand us.
      const to = new URL(answer.authorize_url);
      if (to.protocol !== 'https:') throw new Error('That address isn’t right. Please try again.');
      window.location.assign(to.toString());
      return;
    }
    if (answer.authorize_url === undefined) toast.success(`${plural(answer.synced_items_count, 'item', 'items')} from ${row.label}.`);
    onStale();
    onSynced();
  });
  const change = (data: Parameters<typeof posSync.updateConnection>[2]) => run(async () => { onChanged((await posSync.updateConnection(businessId, row.provider, data)).connection); });
  // Items somebody set to other places move only once the shop has read which, and said yes to that many.
  const choosePlace = (placeId: string) => run(async () => {
    for (let seen: number | undefined; ;) {
      try {
        onChanged((await posSync.updateConnection(businessId, row.provider, { place_id: placeId, ...(seen ? { replace_places: seen } : {}) })).connection);
        onSynced();
        return;
      } catch (error) {
        const refused = apiError(error);
        const { count, place } = (error as { data?: { details?: { count?: number; place?: string } } } | null)?.data?.details ?? {};
        if (refused.code !== 'POS_PLACES_SET' || !count || count === seen) throw error;
        if (!(await confirmStore.open({ title: `Sell ${count === 1 ? 'it' : 'them'} at ${place} only?`, description: refused.message, confirmLabel: 'Yes, only there', cancelLabel: 'Change nothing', givesUp: true }))) return;
        seen = count;
      }
    }
  });
  const sync = () => run(async () => {
    const answer = await posSync.syncNow(businessId, row.provider);
    const moved = answer.created_count + answer.updated_count + answer.archived_count;
    toast.success(moved ? `Synced: ${answer.created_count} new, ${answer.updated_count} updated${answer.archived_count ? `, ${answer.archived_count} removed` : ''}.` : 'Synced. Nothing had changed.');
    onStale();
    onSynced();
  });
  const disconnect = async () => {
    if (!(await confirmStore.open({ title: `Disconnect ${row.label}?`, description: 'Your items stay in your catalog, and you can edit them here. Prices and stock stop updating by themselves.', confirmLabel: 'Disconnect', variant: 'destructive' }))) return;
    await run(async () => { await posSync.disconnect(businessId, row.provider, { keep_items: true }); toast.success(`${row.label} is disconnected.`); onStale(); onSynced(); });
  };

  const expired = row.connected && row.status === 'needs_reauth';
  const soon = !row.configured && row.unavailable_reason !== 'payouts_not_ready';
  const syncing = row.last_sync_status === 'syncing';
  const placeless = (row.available_locations?.length ?? 0) > 1 && !row.external_location_id;
  const toggles = [
    { key: 'sync_catalog' as const, label: 'Items and prices', on: row.sync_catalog },
    { key: 'sync_inventory' as const, label: 'Stock', on: row.sync_inventory },
    ...(row.push_orders_available ? [{ key: 'push_orders' as const, label: 'Send accepted orders to it (first name and order number only)', on: row.push_orders }] : []),
  ];
  return (
    <section className={`rounded-2xl border p-4 ${row.connected ? 'border-violet-200' : 'border-app-border'} bg-app-surface`} aria-label={row.label} data-testid={`pos-${row.provider}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-app-text">
            {row.label}
            {row.connected && <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${expired ? 'bg-amber-100 text-amber-700' : 'bg-green-100 text-green-700'}`}>{expired ? 'Sign in again' : 'Connected'}</span>}
            {soon && <span className="rounded-full bg-app-surface-sunken px-2 py-0.5 text-xs font-semibold text-app-text-secondary">Coming soon</span>}
          </h3>
          <p className="mt-0.5 text-sm text-app-text-secondary">
            {row.connected ? [row.merchant_label, row.synced_items_count != null && plural(row.synced_items_count, 'item', 'items'), syncing ? 'syncing now…' : when(row.last_synced_at) && `synced ${when(row.last_synced_at)}`].filter(Boolean).join(' · ')
              : row.unavailable_reason === 'payouts_not_ready' ? 'Set up card payments first, then bring your Stripe products in.' : DETAIL[row.provider] ?? ''}
          </p>
        </div>
        {!row.connected && row.configured && canManage && !row.needs_shop_domain && <button type="button" disabled={busy} onClick={() => void connect()} className="h-10 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">{busy ? 'One moment…' : row.provider === 'stripe_products' ? 'Bring them in' : 'Connect'}</button>}
        {!row.connected && row.unavailable_reason === 'payouts_not_ready' && payoutsHref && <Link href={payoutsHref} className="inline-flex h-10 items-center rounded-lg border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover">Set up card payments</Link>}
        {expired && canManage && <button type="button" disabled={busy} onClick={() => void connect()} className="h-10 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">Reconnect</button>}
        {row.connected && !expired && <button type="button" disabled={busy || syncing || placeless} onClick={() => void sync()} className="h-10 rounded-lg border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">{busy || syncing ? 'Syncing…' : 'Sync now'}</button>}
      </div>

      {!row.connected && row.configured && canManage && row.needs_shop_domain && (
        <form className="mt-3 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (shop.trim()) void connect(); }}>
          <div className="min-w-0 flex-1">
            <label htmlFor={`${id}-shop`} className="mb-1 block text-xs font-medium text-app-text-secondary">Your shop’s address</label>
            <input id={`${id}-shop`} value={shop} onChange={(e) => setShop(e.target.value)} placeholder="your-shop.myshopify.com" autoCapitalize="none" spellCheck={false} className="h-10 w-full rounded-lg border border-app-border bg-app-surface px-3 text-base text-app-text sm:text-sm" />
          </div>
          <button type="submit" disabled={busy || !shop.trim()} className="h-10 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">{busy ? 'One moment…' : 'Connect'}</button>
        </form>
      )}

      {row.connected && !expired && (
        <div className="mt-3 space-y-3 border-t border-app-border-subtle pt-3">
          {(row.available_locations?.length ?? 0) > 1 && (
            <div>
              <label htmlFor={`${id}-place`} className="mb-1 block text-xs font-medium text-app-text-secondary">Which location</label>
              <select id={`${id}-place`} value={row.external_location_id ?? ''} disabled={busy || !canManage} onChange={(e) => void change({ external_location_id: e.target.value })} className="h-10 w-full rounded-lg border border-app-border bg-app-surface px-3 text-sm text-app-text">
                {!row.external_location_id && <option value="">Choose a location to start</option>}
                {row.available_locations?.map((place) => <option key={place.id} value={place.id}>{place.name}</option>)}
              </select>
            </div>
          )}
          {row.place && (
            <div data-testid={`pos-${row.provider}-place`}>
              <label htmlFor={`${id}-ours`} className="mb-1 block text-xs font-medium text-app-text-secondary">{row.place.question}</label>
              <select id={`${id}-ours`} aria-describedby={`${id}-ours-text`} value={row.place.problem ? '' : row.place.chosen ?? ''} disabled={busy || !canManage} onChange={(e) => void choosePlace(e.target.value)} className="h-10 w-full rounded-lg border border-app-border bg-app-surface px-3 text-sm text-app-text">
                {(!row.place.chosen || row.place.problem) && <option value="" disabled>Choose a place</option>}
                {row.place.places.map((place) => <option key={place.id} value={place.id}>{place.name}</option>)}
                <option value="all">All of my places</option>
              </select>
              <p id={`${id}-ours-text`} role={row.place.problem ? 'alert' : undefined} className={`mt-1 text-xs ${row.place.problem ? 'text-amber-700' : 'text-app-text-secondary'}`}>{row.place.problem ?? row.place.text}</p>
            </div>
          )}
          {toggles.map((toggle) => (
            <label key={toggle.key} className="flex cursor-pointer items-center justify-between gap-3 text-sm text-app-text">
              {toggle.label}
              <input type="checkbox" role="switch" className="h-5 w-5 accent-violet-600" checked={toggle.on === true} disabled={busy || !canManage} onChange={(e) => void change({ [toggle.key]: e.target.checked })} />
            </label>
          ))}
          {row.sync_inventory && row.provider !== 'stripe_products' && (
            <p className="text-xs text-app-text-secondary" data-testid={`pos-${row.provider}-count-note`}>
              {row.label} doesn’t hear what is ordered on Pantopus. We hold back what is ordered and not picked up yet. When you hand it over, take it off the count there too.
            </p>
          )}
          {canManage && <button type="button" disabled={busy} onClick={() => void disconnect()} className="text-sm font-semibold text-red-600 hover:underline">Disconnect</button>}
        </div>
      )}
      {row.last_sync_error && row.connected && !syncing && <p role="status" className="mt-2 text-xs text-amber-700">{row.last_sync_error}</p>}
      {problem && <p role="alert" className="mt-2 text-sm text-red-600">{problem}</p>}
    </section>
  );
}
