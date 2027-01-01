'use client';

import Link from 'next/link';
import { ChartNoAxesColumn } from 'lucide-react';

/** "View insights" on something of your own: a post, a Moment, a plan, a listing or a task. Draw it only for its owner. */
export default function InsightsLink({ path, className, icon = true, onClick }: { path: string; className?: string; icon?: boolean; onClick?: () => void }) {
  return (
    <Link href={`/app/insights/${path}`} onClick={onClick} data-testid="view-insights"
      className={className ?? 'inline-flex min-h-[44px] items-center gap-2 text-sm font-semibold text-app-link hover:underline'}>
      {icon ? <ChartNoAxesColumn className="h-4 w-4 shrink-0" aria-hidden="true" /> : null}View insights
    </Link>
  );
}
