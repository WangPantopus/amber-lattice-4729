import { Package, Truck, Undo2 } from 'lucide-react';

const ICON: Record<string, typeof Truck> = { delivery: Truck, returns: Undo2 };

/** Over what the shop sells: the ways beside pickup (what each costs, from when it is free, the smallest order) and whether things can go back. Nothing where there is neither. */
export default function ShopWays({ ways = [], returns }: { ways?: { kind: string; text: string }[]; returns?: string }) {
  const rows = [...ways, ...(returns ? [{ kind: 'returns', text: returns }] : [])];
  if (!rows.length) return null;
  return (
    <ul aria-label={ways.length ? 'Besides pickup' : 'Returns'} className="divide-y divide-app-border-subtle rounded-xl border border-app-border bg-app-surface px-3" data-testid="shop-ways">
      {rows.map(({ kind, text }) => {
        const Icon = ICON[kind] ?? Package;
        return (
          <li key={kind} className="flex gap-3 py-2.5 text-sm text-app-text">
            <Icon className="mt-0.5 h-4 w-4 shrink-0 text-violet-700 dark:text-violet-300" aria-hidden />
            <span className="min-w-0">{text}</span>
          </li>
        );
      })}
    </ul>
  );
}
