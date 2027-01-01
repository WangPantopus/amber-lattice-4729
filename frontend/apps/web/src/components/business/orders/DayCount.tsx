'use client';

import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { getPickupDay } from '@pantopus/api/endpoints/storefrontOrders';
import { apiError } from '@/components/money/money';
import { RowView } from '../mail/CampaignResults';

/**
 * One pickup day in the server's own words, under a line that opens it: what was picked up and who came back since. Read each time
 * it is opened or the day is changed, and nothing of an earlier reading is shown while a new one loads.
 */
export default function DayCount({ businessId }: { businessId: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();

  return (
    <section className="rounded-2xl border border-app-border bg-app-surface" data-testid="day-count">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="flex min-h-11 w-full items-center justify-between gap-3 px-4 py-2 text-left text-sm font-semibold text-app-text">
        Count one pickup day <ChevronDown className={`h-4 w-4 shrink-0 text-app-text-secondary transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      <div id={id} hidden={!open} className="border-t border-app-border px-4 py-3">
        {open && <Read businessId={businessId} />}
      </div>
    </section>
  );
}

function Read({ businessId }: { businessId: string }) {
  // Nothing until the person picks one: the server then opens on the latest day with orders.
  const [day, setDay] = useState<string | null>(null);
  const [today, setToday] = useState<string>();
  const read = useQuery({
    queryKey: ['business-orders', businessId, 'pickup-day', day],
    queryFn: async () => {
      const answer = await getPickupDay(businessId, day);
      setToday(answer.today);
      return answer;
    },
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });

  return (
    <div className="max-w-md space-y-2.5">
      <label className="flex items-center gap-2 text-sm text-app-text">
        Pickup day
        <input type="date" value={day ?? read.data?.day ?? ''} max={today} onChange={(event) => setDay(event.target.value || null)}
          className="h-11 rounded-lg border border-app-border-strong bg-app-surface px-3 text-sm text-app-text" data-testid="day-count-day" />
      </label>
      {read.isError ? (
        <p role="alert" className="text-sm text-app-text">{apiError(read.error).message} <button type="button" onClick={() => void read.refetch()} className="font-semibold underline">Try again</button></p>
      ) : !read.data ? (
        <p role="status" className="text-sm text-app-text-secondary">Loading…</p>
      ) : (
        <>
          <h3 className="text-[13px] font-bold text-app-text">{read.data.title}</h3>
          {read.data.rows.map((row, index) => <RowView key={index} row={row} />)}
          <p className="text-xs leading-5 text-app-text-secondary">{read.data.note}</p>
        </>
      )}
    </div>
  );
}
