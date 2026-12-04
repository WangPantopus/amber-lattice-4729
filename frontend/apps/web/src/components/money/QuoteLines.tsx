'use client';

import type { businessMoney } from '@pantopus/api';

/** The server's lines (subtotal, tax, tip, total; or a payment's fees and share), drawn as they come. */
export default function QuoteLines({ lines, className = '' }: { lines: businessMoney.MoneyLine[]; className?: string }) {
  return (
    <dl className={`divide-y divide-app-border-subtle ${className}`}>
      {lines.map((line) => {
        const strong = ['total', 'yours', 'paid'].includes(line.key);
        return (
          <div key={line.key} className="flex items-center justify-between py-2">
            <dt className={`text-sm ${strong ? 'font-semibold text-app-text' : 'text-app-text-secondary'}`}>{line.label}</dt>
            <dd className={`text-sm tabular-nums ${strong ? 'font-semibold text-app-text' : 'text-app-text'}`}>{line.text}</dd>
          </div>
        );
      })}
    </dl>
  );
}
