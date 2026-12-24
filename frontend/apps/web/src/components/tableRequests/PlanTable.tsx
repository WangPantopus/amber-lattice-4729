'use client';

// On the host's own plan: the table asked for at a café, and, once the plan has moved or is off, whether to let it go too.
// Pantopus never lets it go by itself (contract 15, section 6.3).

import { useState } from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import type { plans } from '@pantopus/api';
import { SOFT_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { toast } from '@/components/ui/toast-store';
import { TABLES_PATH } from '@/lib/takenCareOf';
import { mayMove, moveTable } from './moves';

export default function PlanTable({ table }: { table: NonNullable<plans.Detail['table']> }) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const letGo = async () => {
    if (busy || !(await mayMove('table_let_go'))) return;
    setBusy(true);
    const { request, problem } = await moveTable(client, 'table_let_go', table.request_id);
    if (problem) toast.error(problem); else if (request) toast.success(request.title);
    setBusy(false);
  };
  return (
    <section aria-label="Your table" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl bg-surface-muted p-4" data-testid="plan.table">
      <p className="min-w-0 flex-1 basis-52 text-[15px]"><span className="block font-medium">{table.line}</span>{table.ask ? <span className="block">{table.ask}</span> : null}</p>
      {table.ask ? <button type="button" onClick={() => { void letGo(); }} disabled={busy} className={SOFT_BUTTON}>{busy ? 'Saving…' : 'Let it go'}</button> : null}
      <Link href={`${TABLES_PATH}/${table.request_id}`} className={TEXT_BUTTON}>See the table</Link>
    </section>
  );
}
