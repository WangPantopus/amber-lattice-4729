'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, MapPin, Store, Tag } from 'lucide-react';
import { localRequests } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import BottomSheet from '@/components/ui/BottomSheet';
import { toast } from '@/components/ui/toast-store';
import { localRequestKeys, localRequestsPath, useLocalRequestsOn } from '@/lib/localRequests';
import { isRefusal } from '@/lib/optionalRead';

const QuoteForms = dynamic(() => import('@/components/quotes/QuoteForms'), { ssr: false });
const REASONS: [localRequests.PassReason, string][] = [
  ['too_far', 'Too far'], ['too_busy', 'Too busy'], ['not_our_work', 'Not our kind of work'], ['price', 'The price is too low'],
];

/** New public tasks that fit what the business chose, above its quotes. Nothing while the switch is off for this member. */
export default function LocalRequestsList({ businessId, canQuote }: { businessId: string; canQuote: boolean }) {
  const on = useLocalRequestsOn(canQuote);
  return on ? <Requests key={businessId} businessId={businessId} /> : null;
}

function Requests({ businessId }: { businessId: string }) {
  const read = useQuery({
    queryKey: localRequestKeys.open(businessId), queryFn: () => localRequests.listOpen(businessId),
    staleTime: 0, refetchOnWindowFocus: true, retry: false,
  });
  if (isRefusal(read.error)) return null;
  if (read.isError && !read.data) {
    return (
      <p role="status" className="mb-6 text-sm text-app-text-secondary">
        We couldn’t check your local requests.{' '}
        <button type="button" onClick={() => void read.refetch()} className="font-medium text-violet-600 hover:underline">Try again</button>
      </p>
    );
  }
  if (!read.data) return null;
  const { leads, on, paused, paused_until_text: until } = read.data;
  const state = !on ? 'Choose kinds of work to see new local tasks here.'
    : paused ? `Paused${until ? ` until ${until}` : ''}. No new ones are shown.`
      : leads.length ? 'New tasks that fit your work. You see the area, not the address.' : 'None right now. New tasks that fit your work show here.';
  return (
    <section data-testid="local-requests" aria-labelledby="local-requests-heading" className="mb-6">
      <div className="flex items-center justify-between gap-3">
        <h3 id="local-requests-heading" className="text-sm font-semibold text-app-text">Local requests{leads.length > 0 ? ` (${leads.length})` : ''}</h3>
        <Link href={localRequestsPath(businessId)} className="inline-flex min-h-11 items-center text-sm font-medium text-violet-700 hover:underline">{on ? 'Settings' : 'Set up'}</Link>
      </div>
      <p className="text-xs text-app-text-secondary">{state}</p>
      {leads.length > 0 && <ul className="mt-3 space-y-3">{leads.map((lead) => <Lead key={lead.id} lead={lead} businessId={businessId} />)}</ul>}
    </section>
  );
}

function Lead({ lead, businessId }: { lead: localRequests.LocalRequest; businessId: string }) {
  const client = useQueryClient();
  const [open, setOpen] = useState<'quote' | 'pass' | null>(null);
  const [reason, setReason] = useState<localRequests.PassReason | null>(null);
  const [busy, setBusy] = useState(false);
  const readAgain = () => {
    void client.invalidateQueries({ queryKey: localRequestKeys.open(businessId) });
    void client.invalidateQueries({ queryKey: ['business-quotes', businessId] });
  };
  const pass = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await localRequests.pass(businessId, lead.id, reason);
      client.setQueryData<localRequests.LocalRequestList>(localRequestKeys.open(businessId), (old) => old && { ...old, leads: old.leads.filter((one) => one.id !== lead.id), count: Math.max(0, old.count - 1) });
      readAgain();
    } catch (error) {
      toast.error(apiError(error).message || 'We couldn’t save that. Please try again.');
      setBusy(false);
    }
  };
  const facts = [
    lead.distance_text && { icon: MapPin, text: lead.distance_text }, lead.place_text && { icon: Store, text: lead.place_text }, lead.when_text && { icon: CalendarDays, text: lead.when_text }, { icon: Tag, text: lead.price_text },
  ].filter(Boolean) as { icon: typeof MapPin; text: string }[];
  return (
    <li data-testid={`local-request-${lead.id}`} className="overflow-hidden rounded-xl border border-violet-200 bg-app-surface dark:border-violet-800">
      <div className="p-4">
        <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-violet-700">{lead.kind_label}</span>
        <h4 className="mt-1.5 text-sm font-semibold text-app-text [overflow-wrap:anywhere]">{lead.title}</h4>
        <p className="mt-0.5 line-clamp-3 whitespace-pre-wrap text-sm text-app-text-secondary [overflow-wrap:anywhere]">{lead.description}</p>
        <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-app-text-secondary">
          {facts.map(({ icon: Icon, text }) => <span key={text} className="inline-flex items-center gap-1"><Icon className="h-3.5 w-3.5" aria-hidden />{text}</span>)}
        </p>
        <p className="mt-2 text-xs text-app-text-secondary">
          Other businesses may have this request, too.{' '}
          <Link href={lead.task_path} className="font-medium text-violet-700 hover:underline">See the task</Link>
        </p>
      </div>
      <div className="flex gap-2 border-t border-app-border px-4 py-3">
        <button type="button" disabled={busy} onClick={() => setOpen('quote')} data-testid="local-request-quote"
          className="flex min-h-11 flex-1 items-center justify-center rounded-lg bg-violet-600 px-3 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">Send a quote</button>
        <button type="button" disabled={busy} onClick={() => setOpen('pass')} data-testid="local-request-pass"
          className="flex min-h-11 flex-1 items-center justify-center rounded-lg border border-app-border px-3 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">Pass</button>
      </div>
      {open === 'quote' && (
        <QuoteForms onClose={() => setOpen(null)} onSent={readAgain}
          dialog={{ kind: 'lead', businessId, lead: { id: lead.id, title: lead.title, subhead: lead.title, wantedText: lead.when_text } }} />
      )}
      <BottomSheet open={open === 'pass'} onClose={() => { if (!busy) setOpen(null); }} title="Pass on this one?" subhead="They aren’t told, and we won’t show you this task again.">
        <fieldset className="space-y-1">
          <legend className="mb-1 text-sm text-app-text-secondary">Why? You can skip this.</legend>
          {REASONS.map(([key, words]) => (
            <label key={key} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-app-text">
              <input type="radio" name={`pass-${lead.id}`} checked={reason === key} onChange={() => setReason(key)} className="h-5 w-5 accent-violet-600" />{words}
            </label>
          ))}
        </fieldset>
        <button type="button" onClick={() => void pass()} disabled={busy} data-testid="local-request-pass-confirm"
          className="mt-3 min-h-12 w-full rounded-xl bg-violet-600 px-4 font-semibold text-white hover:bg-violet-700 disabled:opacity-50">{busy ? 'Passing…' : 'Pass'}</button>
      </BottomSheet>
    </li>
  );
}
