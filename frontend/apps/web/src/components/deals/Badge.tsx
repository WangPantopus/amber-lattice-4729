import type { deals } from '@pantopus/api';

const TONE: Record<string, string> = {
  gray: 'bg-app-surface-sunken text-app-text-secondary dark:bg-app-surface-raised', blue: 'bg-primary-100 text-primary-800 dark:bg-primary-900/60 dark:text-primary-200',
  amber: 'bg-amber-100 text-amber-900 dark:bg-amber-900/30 dark:text-amber-300', green: 'bg-app-success-bg text-app-success',
};

/** Where a deal stands, in one word from one place on the server (docs/product/deal-agent/18-badge-contract.md). Never made up here, never kept. */
export default function Badge({ badge, className = '' }: { badge?: deals.Badge | null; className?: string }) {
  if (!badge) return null;
  return (
    <span className={`inline-flex flex-wrap items-baseline gap-x-2 ${className}`} data-testid="badge" data-key={badge.key}>
      <span className={`inline-block rounded-full px-2.5 py-0.5 text-[13px] font-semibold leading-5 ${TONE[badge.tone] ?? TONE.gray}`}>{badge.label}</span>
      {badge.line ? <span className="text-[14px] leading-5 text-app-text-secondary">{badge.line}</span> : null}
    </span>
  );
}
