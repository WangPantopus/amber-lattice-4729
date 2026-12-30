'use client';

import { useEffect, useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { getBatchResults, type BatchResults as Results } from '@pantopus/api/endpoints/storefrontOrders';
import { RowView } from '../mail/CampaignResults';

/**
 * What became of a batch, in the server's own words, under a line that opens it: nothing above the line ever moves. Read when it is
 * opened, again each time, and when the item is offered anew (`round`).
 */
export default function BatchResults({ businessId, itemId, round }: { businessId: string; itemId: string; round: number }) {
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<Results | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const id = useId();

  useEffect(() => {
    if (!open) return undefined;
    let here = true;
    setFailed(false);
    getBatchResults(businessId, itemId).then((read) => { if (here) setResults(read); }, () => { if (here) setFailed(true); });
    return () => { here = false; };
  }, [open, tries, businessId, itemId, round]);

  return (
    <section className="rounded-xl border border-app-border" data-testid="batch-results">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm font-semibold text-app-text">
        How it went <ChevronDown className={`h-4 w-4 shrink-0 text-app-text-secondary transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      <div id={id} hidden={!open} className="space-y-4 border-t border-app-border px-3 py-3">
        {failed ? (
          <p role="alert" className="text-sm text-app-text">We couldn’t read this just now. <button type="button" onClick={() => setTries(tries + 1)} className="font-semibold underline">Try again</button></p>
        ) : !results ? <p role="status" className="text-sm text-app-text-secondary">Loading…</p> : (
          <>
            {results.sections.map((section) => (
              <div key={section.key} className="space-y-2.5">
                <h4 className="text-[13px] font-bold text-app-text">{section.title}</h4>
                {section.rows.map((row, index) => <RowView key={index} row={row} />)}
              </div>
            ))}
            {results.note && <p className="text-xs leading-5 text-app-text-secondary">{results.note}</p>}
          </>
        )}
      </div>
    </section>
  );
}
