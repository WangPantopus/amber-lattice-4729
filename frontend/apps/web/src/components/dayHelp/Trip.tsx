'use client';

import { Lock } from 'lucide-react';
import { Row, RowList, Section, type Look } from '@/components/takenCareOf/parts';

export interface DatedRow { id: string; top: string; day: string; title: string; line: string; onOpen?: () => void; href?: string }

/** Rows led by their date: a trip's days, or what is coming up at home. */
export function DatedRows({ rows }: { rows: DatedRow[] }) {
  return <RowList>{rows.map((row) => <Row key={row.id} title={row.title} line={row.line} href={row.href} onOpen={row.onOpen}
    lead={<span className="w-11 shrink-0 text-center"><span className="block text-[12px] font-bold uppercase leading-4 tracking-wide text-app-text-secondary">{row.top}</span><span className="block text-[19px] font-bold leading-6 tabular-nums text-app-text">{row.day}</span></span>} />)}</RowList>;
}

/** A trip, in Plans. It ends with home while they are away, and who has been told. */
export default function Trip({ days, home, told }: { days: DatedRow[]; home: { id: string; look: Look; title: string; line: string; onOpen?: () => void }[]; told: string }) {
  return (
    <div data-testid="trip">
      <div className="mb-6"><DatedRows rows={days} /></div>
      <Section title="Home while you’re away">
        <RowList>{home.map((row) => <Row key={row.id} look={row.look} title={row.title} line={row.line} onOpen={row.onOpen} />)}</RowList>
        <p className="mt-3 flex items-center gap-2 px-1 text-[14px] text-app-text-secondary"><Lock aria-hidden className="h-4 w-4 shrink-0" />{told}</p>
      </Section>
    </div>
  );
}
