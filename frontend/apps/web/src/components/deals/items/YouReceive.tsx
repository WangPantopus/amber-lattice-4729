'use client';

// "You receive $344.25 after the card fee", right under a price while somebody types it (17-founder-review.md, 1.5). The server's sentence for this seller, asked for
// after a pause. Nothing is worked out here, and nothing stands there until it has answered.

import { useEffect, useState } from 'react';
import { dealItems, type deals } from '@pantopus/api';

const PAUSE_MS = 600;
/** The same under a price that is read, wherever a seller reads an offer: the server's own last row, or its sentence for what they asked for instead. */
export function Receives({ money, className = '' }: { money: { rows: deals.MoneyRow[]; counter?: dealItems.Sum | null } | null | undefined; className?: string }) {
  const row = money?.rows.find((one) => one.strong && one.label.startsWith('You receive'));
  // "You received" is of something that wasn't paid by card: nothing came off.
  const line = money?.counter?.line ?? (row ? `${row.label} ${row.value}${row.label === 'You receive' ? ' after the card fee' : ''}` : null);
  return line ? <span className={`block break-words text-[15px] font-semibold leading-6 text-app-text ${className}`} data-testid="receives">{line}</span> : null;
}

export default function YouReceive({ cents, className = '' }: { cents: number | null; className?: string }) {
  const [read, setRead] = useState<dealItems.Sum | null>(null);
  useEffect(() => {
    if (!cents) return undefined;
    let current = true;
    const timer = setTimeout(() => { dealItems.whatYouReceive([cents]).then(({ sums }) => { if (current) setRead(sums[0] ?? null); }, () => { if (current) setRead(null); }); }, PAUSE_MS);
    return () => { current = false; clearTimeout(timer); };
  }, [cents]);
  return cents && read?.amount_cents === cents ? <p role="status" className={`text-[14px] font-semibold leading-5 text-app-text ${className}`} data-testid="youReceive">{read.line}</p> : null;
}
