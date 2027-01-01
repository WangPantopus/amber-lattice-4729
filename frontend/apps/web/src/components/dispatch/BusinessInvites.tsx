'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, CalendarDays, ChevronRight, ImageIcon, MapPin, Zap } from 'lucide-react';
import * as api from '@pantopus/api';
import type { dispatch } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { apiError } from '@/components/money/money';
import { businessDispatchPath, dispatchErrorText, dispatchKeys, useDispatchOn, windowText } from '@/lib/dispatch';
import { isRefusal } from '@/lib/optionalRead';
import FulfillerActions from './FulfillerActions';
import { CrewQuoteSheet } from './help/CrewDay';

const QuoteForms = dynamic(() => import('@/components/quotes/QuoteForms'), { ssr: false });

type Invite = dispatch.DispatchInviteCard;
const URGENCY: Record<string, string> = { emergency: 'Urgent', soon: 'Soon', flexible: 'Flexible' };

/**
 * Private quote requests and the jobs they became, in the business's Quotes tab (spec §4 2A steps 4–5, §5.2): what
 * the person asked, their area and the facts the server allows, never a name or a street. The business answers with
 * its usual quote form, or says "Not this time" in one tap without a reason; the person never learns of that.
 * Nothing at all while dispatch is off for this member, or nothing is open.
 */
export default function BusinessInvites({ businessId, canQuote }: { businessId: string; canQuote: boolean }) {
  const on = useDispatchOn(canQuote);
  return on && canQuote ? <CurrentRequests key={businessId} businessId={businessId} /> : null;
}

function CurrentRequests({ businessId }: { businessId: string }) {
  const invites = useQuery({
    queryKey: dispatchKeys.invites(businessId),
    queryFn: () => api.dispatch.listMyInvites({ business_id: businessId }),
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const jobs = useQuery({
    queryKey: dispatchKeys.jobs(businessId),
    queryFn: () => api.dispatch.listMyJobs({ business_id: businessId, status: 'active' }),
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: false,
  });
  // Both reads require quotes.manage. A failed refresh keeps the previous
  // data in the query cache, including any request with an open quote form.
  if (isRefusal(invites.error) || isRefusal(jobs.error)) return null;
  if (invites.isError || jobs.isError || invites.isPaused || jobs.isPaused) {
    return (
      <p role="status" className="mb-6 text-sm text-app-text-secondary">
        We couldn’t check your private requests and jobs.{' '}
        <button type="button" className="font-medium text-violet-600 hover:underline"
          onClick={() => { void invites.refetch(); void jobs.refetch(); }}>
          Try again
        </button>
      </p>
    );
  }
  if (!invites.isFetchedAfterMount || !jobs.isFetchedAfterMount) return null;
  const open = (invites.data?.invites ?? []).filter((invite) => invite?.id && invite.dispatch_id);
  const active = (jobs.data?.dispatches ?? []).filter((job) => job?.id);
  if (open.length === 0 && active.length === 0) return null;
  return (
    <div className="mb-6 space-y-5">
      {active.length > 0 ? (
        <section data-testid="dispatch-jobs" aria-labelledby="dispatch-jobs-heading">
          <h3 id="dispatch-jobs-heading" className="mb-2 text-sm font-semibold text-app-text">Jobs from requests</h3>
          <ul className="space-y-3">{active.map((job) => <JobRow key={job.id} job={job} businessId={businessId} />)}</ul>
        </section>
      ) : null}
      {open.length > 0 ? (
        <section data-testid="dispatch-invites" aria-labelledby="dispatch-invites-heading">
          <h3 id="dispatch-invites-heading" className="mb-1 text-sm font-semibold text-app-text">Private requests</h3>
          <p className="mb-3 text-xs text-app-text-secondary">Sent to you privately. You see the area, not the address or who asked, until they pick your quote.</p>
          <ul className="space-y-3">{open.map((invite) => <InviteRow key={invite.id} invite={invite} businessId={businessId} />)}</ul>
        </section>
      ) : null}
    </div>
  );
}

function InviteRow({ invite, businessId }: { invite: Invite; businessId: string }) {
  const queryClient = useQueryClient();
  const [quoting, setQuoting] = useState(false);
  const [busy, setBusy] = useState(false);
  const readAgain = () => {
    void queryClient.invalidateQueries({ queryKey: dispatchKeys.invites(businessId) });
    void queryClient.invalidateQueries({ queryKey: ['business-quotes', businessId] });
    void queryClient.invalidateQueries({ queryKey: ['today', 'needs-you'] });
  };

  const decline = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api.dispatch.declineInvite(invite.id, businessId);
      // Gone from the list at once: nothing more is asked.
      queryClient.setQueryData<{ invites: Invite[] }>(dispatchKeys.invites(businessId), (old) => (old ? { ...old, invites: old.invites.filter((i) => i.id !== invite.id) } : old));
      readAgain();
    } catch (error) {
      const e = apiError(error);
      toast.error(dispatchErrorText(e.code, e.message));
      readAgain();
      setBusy(false);
    }
  };

  const facts = [
    invite.area_label || invite.distance_text ? { icon: MapPin, text: [invite.area_label, invite.distance_text].filter(Boolean).join(' · ') } : null,
    windowText(invite.preferred_window) ? { icon: CalendarDays, text: windowText(invite.preferred_window) as string } : null,
    invite.urgency && URGENCY[invite.urgency] ? { icon: Zap, text: URGENCY[invite.urgency] } : null,
    invite.photo_count ? { icon: ImageIcon, text: invite.photo_count === 1 ? '1 photo' : `${invite.photo_count} photos` } : null,
    invite.license_required ? { icon: BadgeCheck, text: 'Licensed pros only' } : null,
  ].filter(Boolean) as { icon: typeof MapPin; text: string }[];

  return (
    <li data-testid={`dispatch-invite-${invite.id}`} data-state={invite.status} className="overflow-hidden rounded-xl border border-violet-200 bg-app-surface dark:border-violet-800">
      <Link href={businessDispatchPath(businessId, invite.dispatch_id)} className="block p-4 hover:bg-app-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-500">
        <span className="mb-1.5 flex items-center justify-between gap-3">
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${invite.status === 'quoted' ? 'bg-amber-100 text-amber-800' : 'bg-violet-100 text-violet-700'}`}>
            {invite.status_text || (invite.status === 'quoted' ? 'Quote sent' : 'New request')}
          </span>
          <span className="flex items-center gap-1">
            {invite.quote_text ? <span className="text-lg font-bold tabular-nums text-app-text">{invite.quote_text}</span> : null}
            <ChevronRight aria-hidden className="h-4 w-4 text-app-text-muted" />
          </span>
        </span>
        {invite.category_label ? <span className="block text-sm font-semibold text-app-text">{invite.category_label}</span> : null}
        {invite.summary ? <span className="mt-0.5 line-clamp-3 block whitespace-pre-wrap text-sm text-app-text-secondary">{invite.summary}</span> : null}
        {invite.crew_day?.group_id ? (
          <span className="mt-1.5 block text-xs font-semibold text-violet-700 dark:text-violet-300">
            {`Crew Day${invite.crew_day.window?.label ? ` · ${invite.crew_day.window.label}` : ''}${invite.crew_day.home_count ? ` · ${invite.crew_day.home_count} ${invite.crew_day.home_count === 1 ? 'home' : 'homes'} so far` : ''}`}
          </span>
        ) : null}
        {facts.length > 0 ? (
          <span className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-app-text-secondary">
            {facts.map(({ icon: Icon, text }) => <span key={text} className="inline-flex items-center gap-1"><Icon aria-hidden className="h-3.5 w-3.5" />{text}</span>)}
          </span>
        ) : null}
      </Link>
      <div className="flex flex-col gap-2 border-t border-app-border px-4 py-3 sm:flex-row">
        <button type="button" data-testid="dispatch-invite-quote" disabled={busy} onClick={() => setQuoting(true)}
          className="flex h-10 flex-1 items-center justify-center rounded-lg bg-violet-600 px-3 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">
          {invite.status === 'quoted' ? 'Change quote' : 'Send a quote'}
        </button>
        {invite.crew_day?.group_id ? (
          <Link href={`/app/businesses/${encodeURIComponent(businessId)}/crew-days/${encodeURIComponent(invite.crew_day.group_id)}`} data-testid="dispatch-invite-crewday"
            className="flex h-10 flex-1 items-center justify-center rounded-lg border border-app-border px-3 text-sm font-semibold text-app-text hover:bg-app-hover">
            See the day
          </Link>
        ) : null}
        {invite.status === 'sent' ? (
          <button type="button" data-testid="dispatch-invite-decline" disabled={busy} onClick={() => void decline()}
            className="flex h-10 flex-1 items-center justify-center rounded-lg border border-app-border px-3 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">
            Not this time
          </button>
        ) : null}
      </div>
      {quoting && invite.crew_day?.group_id ? (
        <CrewQuoteSheet invite={invite} businessId={businessId} onClose={() => setQuoting(false)} onSent={readAgain} />
      ) : quoting ? (
        <QuoteForms
          dialog={{
            kind: 'invite', businessId,
            invite: {
              id: invite.id,
              subhead: [invite.category_label, invite.area_label].filter(Boolean).join(' · '),
              quoteId: invite.status === 'quoted' ? invite.quote_id : null,
              wantedText: windowText(invite.preferred_window),
            },
          }}
          onClose={() => setQuoting(false)}
          onSent={readAgain}
        />
      ) : null}
    </li>
  );
}

function JobRow({ job, businessId }: { job: dispatch.DispatchDTO; businessId: string }) {
  const queryClient = useQueryClient();
  return (
    <li data-testid={`dispatch-job-${job.id}`} data-status={job.status} className="overflow-hidden rounded-xl border border-app-border bg-app-surface">
      <Link href={businessDispatchPath(businessId, job.id)} className="flex items-start gap-3 p-4 hover:bg-app-hover">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-app-text">{job.scope?.category_label || 'Job'}</span>
          {job.status_text ? <span className="mt-0.5 block text-sm text-app-text-secondary">{job.status_text}</span> : null}
          {windowText(job.scheduled_window) ? <span className="mt-1 flex items-center gap-1.5 text-xs text-app-text"><CalendarDays aria-hidden className="h-3.5 w-3.5" />{windowText(job.scheduled_window)}</span> : null}
        </span>
        {job.price_text ? <span className="text-lg font-bold tabular-nums text-app-text">{job.price_text}</span> : null}
        <ChevronRight aria-hidden className="mt-1 h-4 w-4 shrink-0 text-app-text-muted" />
      </Link>
      {job.actions?.mark_in_motion || job.actions?.report_done ? (
        <div className="border-t border-app-border px-4 py-3">
          <FulfillerActions value={{ ...job, actions: { mark_in_motion: job.actions?.mark_in_motion, report_done: job.actions?.report_done } }} businessId={businessId}
            onChanged={() => void queryClient.invalidateQueries({ queryKey: dispatchKeys.jobs(businessId) })} />
        </div>
      ) : null}
    </li>
  );
}
