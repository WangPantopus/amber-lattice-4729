'use client';

import Link from '@/components/takenCareOf/OnlineLink';
import { useDealAgent } from '@/lib/takenCareOf';
import { InfoCard } from './parts';
import { FIND_WORK_PATH } from './paths';

/** In the row of links over the Tasks list and its map, while `deal_agent` is on. */
export function FindWorkLink() {
  if (!useDealAgent().on) return null;
  return (
    <>
      <span className="text-app-text-muted">·</span>
      <Link href={FIND_WORK_PATH} data-testid="tasks.findWork" className="font-semibold text-primary-600 transition hover:text-primary-700 dark:text-primary-300 dark:hover:text-primary-200">Find work with Pantopus</Link>
    </>
  );
}

/** On the newer Tasks list, while `deal_agent` is on. */
export default function FindWorkCard({ className = '' }: { className?: string }) {
  if (!useDealAgent().on) return null;
  return <div className={className}><InfoCard title="Find work with Pantopus" line="Say which jobs fit. You choose which to apply for." href={FIND_WORK_PATH} testId="tasks.findWork" /></div>;
}
