'use client';

import type { tableRequests } from '@pantopus/api';
import { LOOKS } from '@/components/dayHelp/looks';
import { Row, RowList } from '@/components/takenCareOf/parts';
import { webPathForAppLink } from '@/lib/appLinks';
import { AskAt } from './AskForTable';

/** On the host's own plan (contract 15, 6.7): ask the café there for a table, or how it stands. The server sends it to nobody else. */
export default function PlanTableRow({ row }: { row: tableRequests.PlanTableRow | null | undefined }) {
  if (!row) return null;
  const { ask } = row;
  const draw = (open: { href: string } | { onOpen: () => void }) => <RowList><Row look={LOOKS.shop} title={row.title} line={row.line} {...open} testId="plan.tableRow" /></RowList>;
  if (ask) {
    const name = ask.business_name || row.title.replace(/^Ask (.+) for a table$/, '$1');
    return (
      <AskAt key={`${ask.plan_id}|${ask.at}|${ask.people}`} businessId={ask.business_id} name={name} places={[{ id: ask.location_id, name, time_zone: ask.time_zone }]}
        start={{ planId: ask.plan_id, at: ask.at, people: ask.people }} trigger={(onOpen) => draw({ onOpen })} />
    );
  }
  const href = webPathForAppLink(row.link);
  return href ? draw({ href }) : null;
}
