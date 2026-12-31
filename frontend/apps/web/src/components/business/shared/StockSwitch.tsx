import type { CatalogItem } from '@pantopus/api';

const PROVIDER: Record<string, string> = { square: 'Square', shopify: 'Shopify', stripe_products: 'Stripe' };

/** "Square synced": the register this item is kept in step with. */
export function SyncedPill({ item }: { item: Pick<CatalogItem, 'external_provider'> }) {
  if (!item.external_provider) return null;
  return <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-700">{PROVIDER[item.external_provider] ?? item.external_provider} synced</span>;
}

/** Where each size has its own count: "Small 3 · Medium 5 · Large sold out", and whether they are to be counted again. */
export function SizeLine({ item }: { item: Pick<CatalogItem, 'option_counts'> }) {
  const counts = item.option_counts;
  if (!counts) return null;
  return (
    <p className="text-xs text-app-secondary" data-testid="size-line">
      {counts.options.map((option, at) => <span key={option.option_id}>{at > 0 && '\u00a0· '}<span className="whitespace-nowrap">{option.name} {option.sold_out ? 'sold out' : option.left}</span></span>)}
      {counts.doubtful && <span className="block font-medium text-amber-700">Count each {counts.group_name || 'one'} again.</span>}
    </p>
  );
}

/** One tap between "In stock" and "Sold out". */
export default function StockSwitch({ item, busy, onToggle }: { item: Pick<CatalogItem, 'id' | 'name' | 'in_stock' | 'track_inventory' | 'stock_quantity'>; busy: boolean; onToggle: (inStock: boolean) => void }) {
  const on = item.in_stock !== false;
  const left = on && item.track_inventory && typeof item.stock_quantity === 'number' ? ` · ${item.stock_quantity} left` : '';
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={`${item.name} in stock`} disabled={busy} onClick={() => onToggle(!on)} data-testid={`stock-${item.id}`}
      className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold disabled:opacity-60 ${
        on ? 'border-app-border text-app-text hover:bg-app-hover' : 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'}`}>
      <span aria-hidden className={`h-2 w-2 rounded-full ${on ? 'bg-green-600' : 'bg-red-600'}`} />
      {on ? `In stock${left}` : 'Sold out'}
    </button>
  );
}
