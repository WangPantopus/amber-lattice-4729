import { Package, Truck } from 'lucide-react';

/** The ways beside pickup, over what the shop sells: what each costs, from when it is free and the smallest order. Nothing for a shop with pickup alone. */
export default function ShopWays({ ways }: { ways?: { kind: string; text: string }[] }) {
  if (!ways?.length) return null;
  return (
    <ul aria-label="Besides pickup" className="divide-y divide-app-border-subtle rounded-xl border border-app-border bg-app-surface px-3" data-testid="shop-ways">
      {ways.map(({ kind, text }) => {
        const Icon = kind === 'delivery' ? Truck : Package;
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
