'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { myHomesQuery } from '@/lib/myHomes';
import * as api from '@pantopus/api';
import StillThere from './StillThere';
import { useRemoval } from './useRemoval';
import { removalMessage, validRemovalInput, type RemovalSummary } from './removalModel';
import { usernameHandle } from '@pantopus/utils';

const button = 'rounded-lg border border-app-border px-3 py-2 text-sm font-medium disabled:opacity-50';
const destructive = button + ' border-red-700 bg-red-700 text-white';
const primary = button + ' bg-blue-700 text-white';
export default function MemberRemovalRecovery({ homeId, targetId, self = false }: { homeId?: string; targetId?: string; self?: boolean }) {
  const vm = useRemoval(JSON.stringify([homeId, targetId, self]));
  const [cancelConfirm, setCancelConfirm] = useState<string | null>(null);
  // The person whose removal (or your own leaving) you just finished isn't offered again here.
  const [finished, setFinished] = useState<string | null>(null);
  const draft = vm.pending, outcome = draft?.outcome, context = vm.context;
  // Their own request to join, waiting or turned down: there is no household access to lose.
  const own = (context ?? draft?.reviewed)?.target;
  const { data: listed } = useQuery(myHomesQuery());
  const asked = own ? own.is_self && ['pending_approval', 'pending_postcard', 'pending_doc', 'pending', 'unverified'].includes(own.verification_status ?? '')
    : self && listed?.homes?.find((home) => home.id === homeId)?.access_kind === 'verification';
  // Kept from before they leave: afterwards the home isn't in their list any more.
  const [leftAddress, setLeftAddress] = useState<string | null>(null);
  const listedAddress = listed?.homes?.find((home) => home.id === (context?.home_id ?? draft?.home_id))?.address ?? null;
  useEffect(() => { if (listedAddress) setLeftAddress(listedAddress); }, [listedAddress]);
  const reviewToken = context?.decision_token;
  const reviewHeading = useRef<HTMLHeadingElement>(null), cancelHeading = useRef<HTMLParagraphElement>(null);
  const reviewStart = useRef<HTMLButtonElement>(null), hadReview = useRef(false);
  useEffect(() => {
    if (reviewToken) { hadReview.current = true; reviewHeading.current?.focus(); }
    else if (hadReview.current) { hadReview.current = false; reviewStart.current?.focus(); }
  }, [reviewToken]);
  useEffect(() => { if (cancelConfirm) cancelHeading.current?.focus(); }, [cancelConfirm]);
  const terminal = !!outcome && outcome.state !== 'pending';
  const selected = { home_id: homeId, target_user_id: self ? vm.actorId : targetId };
  const input = validRemovalInput(selected) ? { home_id: selected.home_id.toLowerCase(), target_user_id: selected.target_user_id.toLowerCase() } : null;
  // Someone who has left can no longer read that Home's member list, so there is nothing to check.
  const leftHome = draft?.reviewed.target.is_self === true && outcome?.state === 'completed';
  const currentInput = draft ? { home_id: draft.home_id, target_user_id: draft.target_user_id } : context ? { home_id: context.home_id, target_user_id: context.target_user_id } : input;
  const finishedHere = !!input && finished === `${input.home_id}:${input.target_user_id}`;
  // Straight to the window with the names in it: the page before it named neither the home nor the person. Once an
  // opening, so Cancel stays cancelled.
  const opened = useRef('');
  const opens = input ? `${input.home_id}:${input.target_user_id}` : '';
  const readyToOpen = vm.ready && !vm.blocked && !vm.busy && !draft && !context && !finishedHere && !vm.error;
  const prepare = vm.prepare;
  useEffect(() => {
    if (!readyToOpen || !opens || opened.current === opens) return;
    opened.current = opens;
    const [home_id, target_user_id] = opens.split(':');
    void prepare({ home_id, target_user_id });
  }, [readyToOpen, opens, prepare]);
  const finish = async (requestId: string) => {
    const done = await vm.acknowledge(requestId);
    if (done?.outcome?.state === 'completed') setFinished(`${done.home_id}:${done.target_user_id}`);
  };
  return <div className="space-y-5">
    {vm.accountLabel && <p className="text-sm text-app-text-secondary">Signed in as {vm.accountLabel}</p>}
    {vm.error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{vm.error}</p>}
    {self && homeId && vm.error === removalMessage('TRANSFER_REQUIRED')
      && <Link href={`/app/homes/${homeId}/owners`} className={primary}>Transfer ownership</Link>}
    {vm.blocked ? <button className={button} onClick={vm.reopen}>Reload</button>
      : !vm.ready ? <p role="status">Loading…</p>
        : draft ? <section aria-label="Your last removal" className="space-y-4 rounded-xl border border-app-border p-4">
          <h2 className="text-lg font-semibold">{outcome?.state === 'completed' ? asked ? 'It’s off your list' : draft.reviewed.target.is_self ? 'You left this Home' : 'Member removed' : outcome?.state === 'cancelled' ? 'Attempt discarded' : outcome?.state === 'rejected' ? 'Couldn’t finish this' : 'Check your last removal'}</h2>
          {asked ? <p className="text-sm font-medium"><AskedHome id={draft.home_id} /></p> : <ReviewSummary summary={draft.reviewed} historical/>}
          {input && (input.home_id !== draft.home_id || input.target_user_id !== draft.target_user_id)
            && <p role="note" className="text-sm">You have an unfinished removal. Finish it before starting another.</p>}
          {outcome?.state === 'completed' ? <p role="status" className="text-sm">{asked ? 'Your request here has ended.' : draft.reviewed.target.is_self ? `You left this Home on ${new Date(outcome.completed_at!).toLocaleString()}.` : `Removed on ${new Date(outcome.completed_at!).toLocaleString()}. They no longer have access to this Home.`}</p>
            : outcome?.state === 'cancelled' ? <p role="status" className="text-sm">Nothing changed. This attempt was discarded before it took effect.</p>
              : outcome?.state === 'rejected' ? <p role="status" className="text-sm">{removalMessage(outcome.code)}</p>
                : <p className="text-sm">We couldn’t confirm whether this went through. Check again, or try again.</p>}
          {leftHome && <StillThere homeId={draft.home_id} address={leftAddress} />}
          {vm.canAcknowledge ? <button className={primary} disabled={vm.busy} onClick={() => void finish(draft.request_id)}>Done</button>
            : <div className="flex flex-wrap gap-2">
              <button className={button} disabled={vm.busy} onClick={() => void vm.recover('status', draft.request_id)}>Check again</button>
              <button className={primary} disabled={vm.busy} onClick={() => void vm.recover('retry', draft.request_id)}>Try again</button>
              <button className={button} disabled={vm.busy} onClick={() => setCancelConfirm(draft.request_id)}>Discard attempt</button>
            </div>}
          {!terminal && cancelConfirm === draft.request_id && <div role="alertdialog" aria-modal="false" aria-label="Discard this attempt" className="space-y-3 rounded-lg border border-app-border p-3"
            onKeyDown={event => { if (event.key === 'Escape' && !vm.busy) { event.preventDefault(); setCancelConfirm(null); } }}>
            <p ref={cancelHeading} tabIndex={-1} className="text-sm">If it already went through, it stays. Discarding doesn’t remove anyone.</p>
            <div className="flex flex-wrap gap-2"><button className={button} disabled={vm.busy} onClick={() => setCancelConfirm(null)}>Keep it</button>
              <button className={primary} disabled={vm.busy} onClick={() => { setCancelConfirm(null); void vm.recover('cancel', draft.request_id); }}>Discard</button></div>
          </div>}
        </section>
          : context ? <section role="alertdialog" aria-modal="false" aria-label={asked ? 'Take it off your list' : context.target.is_self ? 'Leave this Home' : 'Remove member'} className="space-y-4 rounded-xl border border-app-border p-4"
            onKeyDown={event => { if (event.key === 'Escape' && !vm.busy) { event.preventDefault(); vm.cancelReview(); } }}>
            <h2 ref={reviewHeading} tabIndex={-1} className="text-lg font-semibold">{asked ? 'Take it off your list' : context.target.is_self ? 'Leave this Home' : 'Remove member'}</h2>
            {asked ? <p className="text-sm font-medium"><AskedHome id={context.home.id} /></p> : <ReviewSummary summary={context}/>}
            <p className="text-sm">{asked ? 'This ends what is left of your request here. You can ask to join again later.' : context.target.is_self ? 'You’ll lose access to this Home. To come back later, add this Home again or ask someone in the household to invite you.' : 'They’ll lose access to this Home. You can invite them again later.'}</p>
            {asked ? null : <OpenTasks homeId={context.home_id} personId={context.target_user_id} self={context.target.is_self} />}
            <div className="flex flex-wrap gap-2"><button className={button} disabled={vm.busy} onClick={vm.cancelReview}>Cancel</button>
              <button className={destructive} disabled={vm.busy} onClick={() => void vm.submit(context.decision_token)}>{vm.busy ? 'Saving…' : asked ? 'Take it off' : context.target.is_self ? 'Leave Home' : 'Remove member'}</button></div>
          </section>
            : <section className="space-y-3 rounded-xl border border-app-border p-4">
              {input && !finishedHere ? <><p className="text-sm">Check the details before you confirm.</p><button ref={reviewStart} className={button} disabled={vm.busy} onClick={() => void vm.prepare(input)}>{asked ? 'Take it off my list' : self ? 'Leave this Home' : 'Remove this member'}</button></>
                : <><h2 className="font-semibold">Nothing to finish here</h2><p className="text-sm">To remove someone, choose them in Members. To leave a Home, choose Leave in My Homes.</p></>}
            </section>}
    {vm.ready && !vm.blocked && currentInput && !asked && !leftHome && !(self && finishedHere) && <section aria-label="Member list" className="space-y-3 rounded-xl border border-app-border p-4">
      <h2 className="font-semibold">Member list now</h2>
      {vm.roster.state === 'checked' ? <p role="status" className="text-sm">{vm.roster.listed ? 'This member is still in the member list.' : 'This member is no longer in the member list.'}</p>
        : vm.roster.state === 'unavailable' ? <p role="alert" className="text-sm text-amber-800">Couldn’t check the member list. Try again.</p>
          : <p role="status" className="text-sm">{vm.roster.state === 'loading' ? 'Checking the member list…' : 'Check the member list to see who’s in the household now.'}</p>}
      <button className={button} disabled={vm.busy || vm.roster.state === 'loading'} onClick={() => void vm.checkRoster(currentInput)}>Check member list</button>
      <Link href={`/app/homes/${currentInput.home_id}/members`} className="ml-3 inline-block text-sm text-blue-700 dark:text-blue-400 underline">Open Members</Link>
    </section>}
    <p className="text-sm text-app-text-secondary">If you close this before a removal finishes, you can check it later from My Homes.</p>
  </div>;
}
/** A home without a name of its own is told by its address. */
function HomeAddress({ id }: { id: string }) {
  const { data } = useQuery(myHomesQuery());
  return <>{data?.homes?.find((home) => home.id === id)?.address || 'This home'}</>;
}
/** What they were going to do here: those tasks go back to the household (give_back_home_tasks). Nothing when unread or none. */
function OpenTasks({ homeId, personId, self }: { homeId: string; personId: string; self: boolean }) {
  const [open, setOpen] = useState(0);
  useEffect(() => {
    let active = true;
    setOpen(0);
    void Promise.resolve().then(() => api.homeProfile.getHomeTasks(homeId)).then(({ tasks }) => {
      if (active) setOpen((tasks as { assigned_to?: string | null; status?: string }[])
        .filter((task) => task.assigned_to === personId && (task.status === 'open' || task.status === 'in_progress')).length);
    }).catch(() => {});
    return () => { active = false; };
  }, [homeId, personId]);
  if (!open) return null;
  return <p className="text-sm">{self ? 'You have' : 'They have'} {open} open {open === 1 ? 'task' : 'tasks'} here. {open === 1 ? 'It goes' : 'They go'} back to the household for anyone to take.</p>;
}
/** A home they only asked to join is named by the address they gave, as on My Homes. */
function AskedHome({ id }: { id: string }) {
  const { data } = useQuery(myHomesQuery());
  return <>{data?.homes?.find((home) => home.id === id)?.name || 'This home'}</>;
}
function ReviewSummary({ summary, historical = false }: { summary: RemovalSummary; historical?: boolean }) {
  const t = summary.target;
  // Their name, else a username they chose; a made-up username (user_…) is never shown.
  const name = t.display_name || usernameHandle(t.username) || t.name || 'Selected household member';
  return <dl className="space-y-2 text-sm">
    <div><dt className="font-medium">Home</dt><dd className="break-words">{summary.home.name || <HomeAddress id={summary.home.id} />}</dd></div>
    <div><dt className="font-medium">Member</dt><dd className="break-words">{name}{t.is_self ? ' (you)' : ''}</dd></div>
    <div><dt className="font-medium">Role</dt><dd>{t.role_base === 'lease_resident' ? 'Resident' : t.role_base ? t.role_base.charAt(0).toUpperCase() + t.role_base.slice(1).replaceAll('_', ' ') : 'Not recorded'}</dd></div>
    {t.access_start_at && <div><dt>Access starts</dt><dd>{new Date(t.access_start_at).toLocaleString()}</dd></div>}
    {(t.access_end_at || t.end_at) && <div><dt>Access ends</dt><dd>{new Date(t.access_end_at || t.end_at!).toLocaleString()}</dd></div>}
  </dl>;
}
