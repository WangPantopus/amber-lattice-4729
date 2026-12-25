'use client';

import type { deals } from '@pantopus/api';
import { Check, House } from 'lucide-react';

/** "What's included in the job", on the task's page: the helper's part, and what the poster has. Nothing for a task from before. */
export default function JobRows({ rows, className = '' }: { rows: unknown; className?: string }) {
  if (!Array.isArray(rows) || !rows.length) return null;
  return (
    <section className={className} aria-labelledby="job-rows" data-testid="jobRows">
      <h2 id="job-rows" className="mb-3 text-xl font-semibold text-app-text">What’s included in the job</h2>
      <ul className="space-y-2">
        {(rows as deals.RequirementRow[]).map((row) => {
          const Icon = row.by === 'poster' ? House : Check;
          return <li key={row.key} className="flex items-start gap-2.5 text-[16px] leading-6 text-app-text"><Icon aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-primary-700" strokeWidth={2.25} /><span className="min-w-0 break-words">{row.label}</span></li>;
        })}
      </ul>
    </section>
  );
}
